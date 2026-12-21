import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  DeleteServerSpecOptions, IServerSpecRepository, LoadedServerSpec, ServerSpec, ServerSpecDeleteResult, WriteServerSpecOptions,
} from '../../../application/ports/outbound/IServerSpecRepository.js';
import {
  assertServerSpecDocument, ServerSpecError, type ServerSpecDocument,
} from '../../../domain/server-spec/ServerSpecDocument.js';
import { WorldAssignmentError } from '../../../domain/services/worldAssignment.js';
import { checkClaim, conflict, LOCK, inUse, volumePods } from './world-claims.js';
import { SERVER_NAME_PATTERN } from '../../../domain/value-objects/ServerName.js';
import { ROLE_LABEL, SERVER_LABEL } from '../workloadNames.js';
import { checkNamespace, KubernetesApiError, type KubernetesClient, type KubernetesResource } from './client.js';
import { absent, owned, type Metadata } from './runtime.js';
import { hostnames, kubernetesWorldClaim, resources, type KubernetesServerOptions } from './resources.js';

interface Resource {
  metadata: Metadata & { ownerReferences?: unknown[] };
  data?: Record<string, string>;
  spec?: { storageClassName?: string; accessModes?: string[]; replicas?: number; template?: { spec?: { volumes?: { persistentVolumeClaim?: { claimName: string } }[] } } };
}

function workload(name: string) {
  if (!SERVER_NAME_PATTERN.test(name)) throw new ServerSpecError('invalid_spec', 'Invalid server name');
  return 'mc-' + name;
}

function checked(spec: unknown, name: string) {
  const doc = assertServerSpecDocument(spec, 'create', { server: name, file: 'ConfigMap/' + workload(name) });
  if (doc.name !== name) conflict('ServerSpec name differs from its ConfigMap');
  if (Object.keys(doc.env).some(key => /PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|^(EULA|ENABLE_RCON|RCON_.*|SERVER_PORT)$/i.test(key))) {
    throw new ServerSpecError('invalid_spec', 'Credentials and runtime-owned settings cannot be stored in a ServerSpec', name);
  }
  return doc;
}

function readSpec(cm: Resource, name: string) {
  let spec: unknown;
  try {
    spec = JSON.parse(cm.data?.spec ?? '');
  } catch {
    throw new ServerSpecError('undetermined', 'Cannot read the stored ServerSpec', name);
  }
  return checked(spec, name);
}

// One API writer (ADR-0004). Serialize the uniqueness check and resource fan-out
// across repository instances. Every write also carries a Kubernetes precondition.
const pending = new Map<string, Promise<void>>();

export class KubernetesServerSpecRepository implements IServerSpecRepository {
  constructor(private readonly client: KubernetesClient, private readonly options: KubernetesServerOptions = {}) {
    checkNamespace(client.namespace);
  }

  uses(client: KubernetesClient) { return this.client === client; }

  async assertUnassigned(world: string) {
    for (const cm of await this.configs()) {
      if (cm.data?.targetWorld === world || readSpec(cm, cm.metadata.name.slice(3)).world.level === world) {
        conflict('World is reserved by an existing server');
      }
    }
  }

  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const ns = this.client.namespace;
    const result = (pending.get(ns) ?? Promise.resolve()).then(work);
    const done = result.then(() => {}, () => {});
    pending.set(ns, done);
    try {
      return await result;
    } catch (error) {
      if (error instanceof KubernetesApiError && error.status === 409) conflict('Resource changed during reconciliation');
      throw error;
    } finally {
      if (pending.get(ns) === done) pending.delete(ns);
    }
  }

  private async get(resource: KubernetesResource, name: string) {
    const item = await this.client.request<Resource>(resource, { name }).catch(absent);
    if (item && !owned(item.metadata, this.client.namespace, name)) conflict('Unmanaged ' + resource + '/' + name);
    return item;
  }

  private async configs() {
    const { items } = await this.client.request<{ items: Resource[] }>('configmaps', {
      query: { labelSelector: ROLE_LABEL + '=server' },
    });
    return items.filter(cm => owned(cm.metadata, this.client.namespace, cm.metadata.name));
  }

  async list() {
    return (await this.configs()).map(cm => ({ name: cm.metadata.name.slice(3) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async load(name: string): Promise<LoadedServerSpec | null> {
    const cm = await this.get('configmaps', workload(name));
    if (!cm) return null;
    const warnings = cm.data?.phase === 'ready' ? [] : ['Server reconciliation is incomplete'];
    return { document: readSpec(cm, name), revision: cm.metadata.resourceVersion, warnings };
  }

  async save(spec: ServerSpec) {
    await this.write(checked(spec, spec.name));
  }

  private create(resource: KubernetesResource, body: unknown) {
    return this.client.request<Resource>(resource, { method: 'POST', body });
  }

  private patch(resource: KubernetesResource, item: Resource, body: { metadata?: object; data?: object; spec?: object }) {
    const { name, resourceVersion } = item.metadata;
    return this.client.request<Resource>(resource, { method: 'PATCH', name,
      body: { ...body, metadata: { ...body.metadata, resourceVersion } } });
  }

  private async claim(doc: ServerSpecDocument, cm: Resource | null, deleting = false) {
    const desired = resources(doc, this.client.namespace, this.options).claim;
    const { name } = desired.metadata;
    const claim = await this.client.request<Resource>('persistentvolumeclaims', { name }).catch(absent);
    if (!claim) {
      if (deleting || cm?.data?.claimUid) conflict('Cannot replace a missing world claim');
      return null;
    }
    const meta = claim.metadata;
    checkClaim(claim, this.client.namespace, doc.world.level, desired.spec.storageClassName);
    if (meta.annotations?.[LOCK]) conflict('World is locked by a Job');
    const assigned = meta.labels?.[SERVER_LABEL];
    if ((assigned && assigned !== doc.name) || (cm?.data?.claimUid && cm.data.claimUid !== meta.uid) ||
        (cm?.data?.phase === 'ready' && !assigned)) {
      conflict('Cannot verify world assignment');
    }
    return claim;
  }

  async write(input: ServerSpecDocument, options: WriteServerSpecOptions = {}) {
    const doc = structuredClone(checked(input, input.name));
    if (options.create) doc.world.storage = 'data';
    if (doc.world.storage !== 'data') throw new ServerSpecError('storage_change', 'Kubernetes requires server data storage');
    const desired = resources(doc, this.client.namespace, this.options);
    const { name } = desired.metadata;
    return this.exclusive(async () => {
      const current = await this.get('configmaps', name);
      if (current?.data?.phase === 'assigning') conflict('World reassignment is in progress');
      if (current?.data?.phase === 'deleting') conflict('Deletion is in progress');
      const old = current && readSpec(current, doc.name);
      if (current && options.create && !(current.data?.phase === 'pending' && isDeepStrictEqual(old, doc))) {
        throw new ServerSpecError('already_exists', 'Server already exists', doc.name);
      }
      if (!current && !options.create) throw new ServerSpecError('not_found', 'Server not found', doc.name);
      if (options.expectedRevision !== undefined && options.expectedRevision !== (current?.metadata.resourceVersion ?? null)) {
        conflict('Server revision changed');
      }
      if (old && old.world.level !== doc.world.level) conflict('Reassign the world before changing LEVEL');
      const hosts = new Set(hostnames(doc, this.options.domain));
      for (const cm of await this.configs()) {
        if (cm.metadata.name === name) continue;
        const other = readSpec(cm, cm.metadata.name.slice(3));
        if (other.world.level === doc.world.level || cm.data?.targetWorld === doc.world.level) conflict('World already assigned');
        if (hostnames(other, this.options.domain).some(host => hosts.has(host))) conflict('Hostname already assigned');
      }

      const pvc = await this.claim(doc, current);
      if (pvc && !pvc.metadata.labels?.[SERVER_LABEL] && inUse(await volumePods(this.client), pvc.metadata.name)) {
        conflict('World is still mounted');
      }
      const secret = await this.get('secrets', name);
      const service = await this.get('services', name);
      const sts = await this.get('statefulsets', name);
      if (!current && (secret || service || sts)) conflict('Existing resources have no matching ServerSpec');
      if (secret && !secret.data?.RCON_PASSWORD) conflict('Missing RCON credential');
      if (current?.data?.claimUid && !secret) conflict('Cannot replace a missing server credential');
      const data = { spec: JSON.stringify(doc), phase: 'pending' };
      const cm = current ? await this.patch('configmaps', current, { data }) :
        await this.create('configmaps', { apiVersion: 'v1', kind: 'ConfigMap', metadata: desired.metadata, data });
      const claim = pvc ?? await this.create('persistentvolumeclaims', desired.claim);
      if (!claim.metadata.labels?.[SERVER_LABEL]) {
        await this.patch('persistentvolumeclaims', claim, { metadata: { labels: { [SERVER_LABEL]: doc.name } } });
      }
      if (!secret) {
        const password = randomBytes(32).toString('hex');
        await this.create('secrets', { apiVersion: 'v1', kind: 'Secret', metadata: desired.metadata,
          data: { RCON_PASSWORD: Buffer.from(password).toString('base64') } });
      }
      if (service) await this.patch('services', service, desired.service);
      else await this.create('services', desired.service);
      if (sts) await this.patch('statefulsets', sts, desired.statefulSet);
      else await this.create('statefulsets', {
        ...desired.statefulSet, spec: { ...desired.statefulSet.spec, replicas: 0 },
      });
      await this.patch('configmaps', cm, { data: { phase: 'ready', claimUid: claim.metadata.uid } });
    });
  }

  /** Called inside exclusive() before reserving a world for offline work. */
  async verifyStopped(server: string, world: string, claimUid: string, stop = false) {
    const name = workload(server);
    const cm = await this.get('configmaps', name);
    if (cm?.data?.phase !== 'ready' || cm.data.claimUid !== claimUid || readSpec(cm, server).world.level !== world) {
      conflict('Cannot verify active server assignment');
    }
    const set = await this.get('statefulsets', name);
    if (!set || set.metadata.deletionTimestamp) conflict('Server workload is unavailable');
    if (set.spec?.template?.spec?.volumes?.[0]?.persistentVolumeClaim?.claimName !== kubernetesWorldClaim(world)) {
      conflict('Server workload is bound to a different world');
    }
    if (!stop && set.spec?.replicas !== 0) {
      throw new WorldAssignmentError('server_running', 'Stop the server first', [server]);
    }
  }

  /** Foreground deletion also fences mc-router. Scaling to zero alone does not. */
  async fence(server: string, stop: boolean) {
    const name = workload(server);
    const set = await this.get('statefulsets', name);
    if (set && !set.metadata.deletionTimestamp) {
      if (!stop && set.spec?.replicas !== 0) {
        throw new WorldAssignmentError('server_running', 'Stop the server first', [server]);
      }
      const { uid, resourceVersion } = set.metadata;
      await this.client.request('statefulsets', { method: 'DELETE', name,
        body: { propagationPolicy: 'Foreground', preconditions: { uid, resourceVersion } } });
    }
    return !(await this.get('statefulsets', name)) &&
      !(await this.client.request('pods', { name: name + '-0' }).catch(absent));
  }

  /** Idempotent after a lost create response. Never change a router-owned replica count. */
  private async restore(doc: ServerSpecDocument) {
    const desired = resources(doc, this.client.namespace, this.options);
    const set = await this.get('statefulsets', desired.metadata.name);
    if (!set) {
      await this.create('statefulsets', {
        ...desired.statefulSet, spec: { ...desired.statefulSet.spec, replicas: 0 },
      });
    } else if (set.metadata.deletionTimestamp ||
        set.spec?.template?.spec?.volumes?.[0]?.persistentVolumeClaim?.claimName !== desired.claim.metadata.name) {
      conflict('Unexpected workload during world recovery');
    }
  }

  async restoreAfterJob(server: string, world: string, uid: string) {
    const cm = await this.get('configmaps', workload(server));
    if (cm?.data?.phase !== 'ready' || cm.data.claimUid !== uid) conflict('Server was replaced');
    const doc = readSpec(cm, server);
    if (doc.world.level !== world) conflict('Server assignment changed');
    await this.restore(doc);
  }

  /** Both worlds remain reserved by the ConfigMap while a partial swap is retried. */
  async reassign(server: string, level: string, previous: string, seed?: string, release = false) {
    return this.exclusive(async () => {
      const name = workload(server);
      const current = await this.get('configmaps', name);
      if (!current || !['ready', 'assigning'].includes(current.data?.phase ?? '')) conflict('Server is not ready');
      const old = readSpec(current, server);
      if (old.world.level !== previous) conflict('Server assignment changed');
      const next = structuredClone(old);
      next.world.level = level;
      if (seed !== undefined) next.env.SEED = seed;
      checked(next, server);
      const source = await this.claim(old, current);
      let target = await this.claim(next, null);
      if (!target && source && release && level === server && current.data?.phase === 'ready') {
        await this.verifyStopped(server, previous, source.metadata.uid);
        await this.assertUnassigned(level);
        const fallback = resources(next, this.client.namespace, this.options).claim;
        // Keep an interrupted allocation reusable until the swap is journalled.
        Reflect.deleteProperty(fallback.metadata.labels, SERVER_LABEL);
        target = await this.create('persistentvolumeclaims', fallback);
      }
      if (!source || !target) conflict('World claim not found');
      const same = previous === level;
      const resume = current.data?.phase === 'assigning';
      if (resume && (current.data?.targetUid !== target.metadata.uid || current.data.targetSpec !== JSON.stringify(next))) {
        conflict('Another world reassignment is pending');
      }
      let intent = current;
      if (!resume) {
        if (same && seed === undefined) return;
        if (!same && target.metadata.labels?.[SERVER_LABEL]) conflict('Target is already assigned');
        for (const other of await this.configs()) {
          if (other.metadata.name === name) continue;
          if (other.data?.targetWorld === level || readSpec(other, other.metadata.name.slice(3)).world.level === level) {
            conflict('Target is already reserved');
          }
        }
        await this.verifyStopped(server, previous, source.metadata.uid);
        if (inUse(await volumePods(this.client), source.metadata.name, target.metadata.name)) conflict('World is still mounted');
        intent = await this.patch('configmaps', current, { data: {
          phase: 'assigning', targetWorld: level, targetUid: target.metadata.uid, targetSpec: JSON.stringify(next),
        } });
      }
      if (!(await this.fence(server, false))) await this.waitForStop(name);
      if (inUse(await volumePods(this.client), source.metadata.name, target.metadata.name)) conflict('World is still mounted');
      if (!same && !target.metadata.labels?.[SERVER_LABEL]) {
        // The provisioner updates a new fallback during binding. Re-read its
        // identity, labels and lock before retrying the conditional patch.
        for (let attempt = 0; ; attempt++) {
          try {
            await this.patch('persistentvolumeclaims', target, { metadata: { labels: { [SERVER_LABEL]: server } } });
            break;
          } catch (error) {
            if (!(error instanceof KubernetesApiError && error.status === 409) || attempt >= 4) throw error;
            await delay(100);
            const refreshed = await this.claim(next, null);
            if (!refreshed || refreshed.metadata.uid !== target.metadata.uid) conflict('Target world was replaced');
            target = refreshed;
          }
        }
      }
      if (!same && source.metadata.labels?.[SERVER_LABEL]) {
        await this.patch('persistentvolumeclaims', source, { metadata: { labels: { [SERVER_LABEL]: null } } });
      }
      await this.restore(next);
      await this.patch('configmaps', intent, { data: {
        phase: 'ready', spec: JSON.stringify(next), claimUid: target.metadata.uid,
        targetWorld: null, targetUid: null, targetSpec: null,
      } });
    });
  }

  private async remove(resource: KubernetesResource, item: Resource) {
    const { uid, resourceVersion, name } = item.metadata;
    await this.client.request(resource, { method: 'DELETE', name, body: { preconditions: { uid, resourceVersion } } });
  }

  /** The caller has already requested foreground deletion of the StatefulSet. */
  private async waitForStop(name: string) {
    const end = Date.now() + 90000;
    while (Date.now() < end) {
      const set = await this.get('statefulsets', name);
      if (set && !set.metadata.deletionTimestamp) conflict('Remove the workload before deleting its definition');
      const pod = await this.client.request<Resource>('pods', { name: name + '-0' }).catch(absent);
      if (!set && !pod) return;
      await delay(1000);
    }
    conflict('Server is still terminating. Retry deletion.');
  }

  async delete(server: string, options: DeleteServerSpecOptions = {}): Promise<ServerSpecDeleteResult> {
    if (options.deleteWorld) throw new ServerSpecError('invalid_spec', 'Kubernetes retains world claims', server);
    const name = workload(server);
    return this.exclusive(async () => {
      const current = await this.get('configmaps', name);
      if (current?.data?.phase === 'assigning') conflict('World reassignment is in progress');
      if (!current) throw new ServerSpecError('not_found', 'Server not found', server);
      const doc = readSpec(current, server);
      const { level } = doc.world;
      const result = { level, keptWorld: level, movedWorlds: [], deletedWorlds: [] };
      const initial = await this.claim(doc, current, true);
      if (!initial) conflict('Missing world claim');
      const service = await this.get('services', name);
      const secret = await this.get('secrets', name);
      if (options.dryRun) {
        await this.get('statefulsets', name);
        return result;
      }
      await this.waitForStop(name);
      if (inUse(await volumePods(this.client), initial.metadata.name)) conflict('World is still mounted');
      // Longhorn updates the claim during detachment. Check identity again
      // before removing any credentials, then use the latest version for CAS.
      const claim = await this.claim(doc, current, true);
      if (!claim || claim.metadata.uid !== initial.metadata.uid) conflict('World claim replaced during shutdown');
      const cm = await this.patch('configmaps', current, { data: { phase: 'deleting' } });
      if (service) await this.remove('services', service);
      if (secret) await this.remove('secrets', secret);
      if (claim.metadata.labels?.[SERVER_LABEL]) {
        await this.patch('persistentvolumeclaims', claim, { metadata: { labels: { [SERVER_LABEL]: null } } });
      }
      await this.remove('configmaps', cm);
      return result;
    });
  }
}

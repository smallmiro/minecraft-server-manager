import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  DeleteServerSpecOptions, IServerSpecRepository, LoadedServerSpec, ServerSpec, ServerSpecDeleteResult, WriteServerSpecOptions,
} from '../../../application/ports/outbound/IServerSpecRepository.js';
import {
  assertServerSpecDocument, ServerSpecError, type ServerSpecDocument,
} from '../../../domain/server-spec/ServerSpecDocument.js';
import { SERVER_NAME_PATTERN } from '../../../domain/value-objects/ServerName.js';
import { ROLE_LABEL, SERVER_LABEL } from '../workloadNames.js';
import { checkNamespace, KubernetesApiError, type KubernetesClient, type KubernetesResource } from './client.js';
import { absent, owned, type Metadata } from './runtime.js';
import { hostnames, resources, type KubernetesServerOptions } from './resources.js';

interface Resource {
  metadata: Metadata & { ownerReferences?: unknown[] };
  data?: Record<string, string>;
  spec?: { storageClassName?: string; accessModes?: string[] };
}

function conflict(message: string): never {
  throw new ServerSpecError('conflict', message);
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

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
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
    const assigned = meta.labels?.[SERVER_LABEL];
    if (meta.name !== name || meta.namespace !== this.client.namespace ||
        meta.deletionTimestamp || meta.ownerReferences?.length ||
        meta.labels?.[ROLE_LABEL] !== 'world' || meta.annotations?.['io.mcctl.world'] !== doc.world.level ||
        (assigned && assigned !== doc.name) || (cm?.data?.claimUid && cm.data.claimUid !== meta.uid) ||
        (cm?.data?.phase === 'ready' && !assigned) ||
        claim.spec?.storageClassName !== desired.spec.storageClassName ||
        !claim.spec.accessModes?.includes('ReadWriteOnce')) {
      conflict('Cannot verify world claim ownership and storage');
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
        if (other.world.level === doc.world.level) conflict('World already assigned');
        if (hostnames(other, this.options.domain).some(host => hosts.has(host))) conflict('Hostname already assigned');
      }

      const pvc = await this.claim(doc, current);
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

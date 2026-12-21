import { createHash } from 'node:crypto';
import { ServerSpecError } from '../../../domain/server-spec/ServerSpecDocument.js';
import { ROLE_LABEL, SERVER_LABEL } from '../workloadNames.js';
import { KubernetesApiError, type KubernetesClient } from './client.js';
import { kubernetesWorldClaim } from './resources.js';
import { absent } from './runtime.js';
import { operationRecord, summary, validName, type Operation, type KubernetesWorldOperation } from './world-journal.js';
import { KubernetesServerSpecRepository } from './server-spec.js';
import { KubernetesWorldAssignmentAdapter } from './world-assignment.js';
import { checkClaim, conflict, inUse, LOCK, PVC, volumePods, WORLD, type Claim } from './world-claims.js';
import {
  workerJob, workerResult, type KubernetesWorldJobInput, type KubernetesWorldJobOptions,
  type KubernetesWorldJobResult, type WorkerJob,
} from './world-worker.js';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const operationName = (id: string) => 'mcctl-op-' + digest(id).slice(0, 32);
function validate(input: KubernetesWorldJobInput) {
  if (!validName(input.id) || !['inspect', 'migrate', 'backup', 'restore', 'map'].includes(input.action) ||
      typeof input.world !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.world) ||
      /_(nether|the_end)$/.test(input.world) ||
      (input.action === 'restore' && !validName(input.backupId)) ||
      (['inspect', 'migrate'].includes(input.action) && (!validName(input.sourceClaim) ||
        typeof input.sourceServer !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.sourceServer)))) {
    throw new ServerSpecError('invalid_spec', 'Invalid world Job request');
  }
}

/**
 * The ConfigMap journals each operation and result across API restarts. The PVC
 * annotation is the write barrier shared with spec writes and reassignment.
 * No time-based lock expiry: a worker may still own the mount after an outage.
 */
export class KubernetesWorldJobs {
  readonly assignments: KubernetesWorldAssignmentAdapter;

  constructor(
    private readonly client: KubernetesClient,
    private readonly repo: KubernetesServerSpecRepository,
    private readonly options: KubernetesWorldJobOptions,
  ) {
    if (!options.image || !repo.uses(client)) throw new Error('Use one Kubernetes client and a configured worker image');
    this.assignments = new KubernetesWorldAssignmentAdapter(repo);
  }

  get archiveClaim() { return this.options.archiveClaim; }

  async listOperations(): Promise<KubernetesWorldOperation[]> {
    const { items } = await this.client.request<{ items: Operation[] }>('configmaps', {
      query: { labelSelector: ROLE_LABEL + '=world-operation' },
    });
    return items.map(op => operationRecord(op, this.client.namespace, operationName))
      .filter((op): op is KubernetesWorldOperation => op !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  }

  async listWorlds() {
    const { items } = await this.client.request<{ items: Claim[] }>(PVC, { query: { labelSelector: ROLE_LABEL + '=world' } });
    return items.filter(c => !c.metadata.deletionTimestamp && c.metadata.labels?.[ROLE_LABEL] === 'world' && c.metadata.namespace === this.client.namespace)
      .map(c => {
        const { annotations, labels, name: claim } = c.metadata;
        const world = annotations?.[WORLD];
        if (!world) conflict('World claim is missing its LEVEL');
        checkClaim(c, this.client.namespace, world, this.options.storageClass);
        return { world, claim, server: labels?.[SERVER_LABEL], locked: !!annotations?.[LOCK] };
      }).sort((a, b) => a.world.localeCompare(b.world));
  }

  private async externalUid(name: string, role: string) {
    if (!validName(name)) throw new ServerSpecError('invalid_spec', 'Invalid external claim name');
    const claim = await this.client.request<Claim>(PVC, { name }).catch(absent);
    const meta = claim?.metadata;
    if (!meta?.uid || meta.name !== name || meta.namespace !== this.client.namespace ||
        meta.deletionTimestamp || meta.labels?.[ROLE_LABEL] !== role) {
      conflict('Expected a labelled ' + role + ' claim in the server namespace');
    }
    if (role === 'archives' && !claim?.spec?.accessModes?.includes('ReadWriteMany')) {
      conflict('Archives require a ReadWriteMany claim');
    }
    return meta.uid;
  }

  private async createTarget(world: string, operation: string) {
    return this.client.request<Claim>(PVC, { method: 'POST', body: {
      apiVersion: 'v1', kind: 'PersistentVolumeClaim',
      metadata: { name: kubernetesWorldClaim(world), namespace: this.client.namespace,
        labels: { [ROLE_LABEL]: 'world' }, annotations: { [WORLD]: world, [LOCK]: operation } },
      spec: { accessModes: ['ReadWriteOnce'], storageClassName: this.options.storageClass ?? 'longhorn',
        resources: { requests: { storage: this.options.worldSize ?? '10Gi' } } },
    } });
  }

  private async lock(claim: Claim, value: string | null) {
    const { name, resourceVersion } = claim.metadata;
    return this.client.request<Claim>(PVC, { name, method: 'PATCH',
      body: { metadata: { resourceVersion, annotations: { [LOCK]: value } } } });
  }

  private update(op: Operation, data: Record<string, string | null>) {
    const { name, resourceVersion } = op.metadata;
    return this.client.request<Operation>('configmaps', { name, method: 'PATCH',
      body: { metadata: { resourceVersion }, data } });
  }

  run(request: KubernetesWorldJobInput): Promise<KubernetesWorldJobResult> {
    const { retry, message, ...input } = structuredClone(request);
    return this.repo.exclusive(async () => {
      // A Longhorn bind or detach may race the PVC resourceVersion precondition.
      // Re-read the entire intent and ownership on each optimistic retry.
      for (let attempt = 0; ; attempt++) {
        try {
          return await this.reconcile(input, retry === true, summary(message));
        } catch (error) {
          if (!(error instanceof KubernetesApiError) || error.status !== 409 || attempt >= 2) throw error;
        }
      }
    });
  }

  private async reconcile(input: KubernetesWorldJobInput, retry: boolean, message?: string): Promise<KubernetesWorldJobResult> {
    validate(input);
    const { id, action, world } = input;
    const namespace = this.client.namespace;
    const name = operationName(id);
    // Stop consent is a control flag. A router race can require consent on a later poll.
    const parameters = Object.entries(input).filter(([key]) => key !== 'stop');
    const fingerprint = digest(JSON.stringify(parameters.sort(([a], [b]) => a.localeCompare(b))));
    const running = { id, status: 'running' as const };
    let op = await this.client.request<Operation>('configmaps', { name }).catch(absent);
    if (op && (op.metadata.name !== name || op.metadata.namespace !== namespace || op.metadata.deletionTimestamp ||
        op.metadata.labels?.[ROLE_LABEL] !== 'world-operation' || op.data?.fingerprint !== fingerprint)) {
      conflict('Job ID is already in use');
    }
    if (op?.data.done) {
      if (action === 'inspect' && op.data.externalUid !== await this.externalUid(input.sourceClaim!, 'migration-source')) {
        conflict('Inspected claim has changed. Start a new inspection');
      }
      const result: KubernetesWorldJobResult = JSON.parse(op.data.outcome!);
      if (result.status === 'succeeded' || !retry) return result;
      op = await this.update(op, {
        attempt: String(Number(op.data.attempt) + 1), done: null, outcome: null, jobUid: null,
      });
    }
    if (op?.data.outcome) return this.finish(op, input);
    const target = kubernetesWorldClaim(world);
    let claim = action === 'inspect' ? null : await this.client.request<Claim>(PVC, { name: target }).catch(absent);
    if (action !== 'inspect' && action !== 'migrate') {
      if (!claim && !op) throw new ServerSpecError('not_found', 'World claim not found');
      if (!this.archiveClaim) throw new ServerSpecError('invalid_spec', 'An archive claim is required');
    }
    const externalUid = action === 'inspect' || action === 'migrate'
      ? await this.externalUid(input.sourceClaim!, 'migration-source')
      : this.options.archiveClaim ? await this.externalUid(this.options.archiveClaim, 'archives') : '';
    if (op && externalUid !== op.data.externalUid) conflict('Job input or archive claim changed');

    if (!op && action === 'migrate') {
      // Reject a replacement even in the gap between API inspection and reservation.
      const inspection = await this.client.request<Operation>('configmaps', {
        name: operationName(id + '-inspect'),
      }).catch(absent);
      if (inspection && inspection.data.externalUid !== externalUid) conflict('Inspected claim has changed');
    }
    const server = claim?.metadata.labels?.[SERVER_LABEL] ?? '';
    const held = claim?.metadata.annotations?.[LOCK];
    if (claim) {
      checkClaim(claim, namespace, world, this.options.storageClass);
      if (held && (held !== name || !op)) conflict('World is locked');
      if (action === 'migrate' && (!held || server)) conflict('Migration requires a new world claim');
      if (server && !held) await this.repo.verifyStopped(server, world, claim.metadata.uid, input.stop === true);
      if (!server) await this.repo.assertUnassigned(world);
    } else if (action !== 'inspect') {
      if (action !== 'migrate' || op?.data.claimUid) conflict('World claim is missing');
      await this.repo.assertUnassigned(world);
    }
    if (op && (server !== op.data.server || (op.data.claimUid && op.data.claimUid !== claim?.metadata.uid))) {
      conflict('World was replaced or reassigned');
    }
    if (!op) {
      op = await this.client.request<Operation>('configmaps', { method: 'POST', body: {
        apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace, labels: { [ROLE_LABEL]: 'world-operation' } },
        data: {
          id, action, world, createdAt: new Date().toISOString(), ...(message && { message }),
          ...(action === 'restore' && { backupId: input.backupId }),
          fingerprint, externalUid, server, attempt: '1', claimUid: claim?.metadata.uid ?? '',
        },
      } });
    }
    if (!claim && action === 'migrate') claim = await this.createTarget(world, name);
    if (claim && !op.data.claimUid) op = await this.update(op, { claimUid: claim.metadata.uid });
    if (claim && !claim.metadata.annotations?.[LOCK]) await this.lock(claim, name);
    if (server && !(await this.repo.fence(server, input.stop === true))) return running;

    const jobName = name + '-' + op.data.attempt;
    let job = await this.client.request<WorkerJob>('jobs', { name: jobName }).catch(absent);
    if (!job) {
      if (op.data.jobUid) conflict('Job disappeared before its result was recorded');
      if (claim && inUse(await volumePods(this.client), target)) return running;
      job = await this.client.request<WorkerJob>('jobs', { method: 'POST',
        body: workerJob(input, this.options, jobName, namespace, op.metadata.uid) });
    }
    if (job.metadata.name !== jobName || job.metadata.namespace !== namespace || job.metadata.deletionTimestamp ||
        job.metadata.labels?.[ROLE_LABEL] !== 'world-job' || job.metadata.labels['io.mcctl.operation'] !== op.metadata.uid ||
        (op.data.jobUid && job.metadata.uid !== op.data.jobUid)) conflict('Unexpected world Job identity');
    if (!op.data.jobUid) op = await this.update(op, { jobUid: job.metadata.uid });
    if (!job.status?.conditions?.length) return running;
    const pods = await volumePods(this.client);
    if (claim && inUse(pods, target)) return running;
    const result = workerResult(input, job, pods);
    if (result.status === 'running') return result;
    op = await this.update(op, { outcome: JSON.stringify(result) });
    return this.finish(op, input);
  }

  private async cleanup(op: Operation) {
    const name = op.metadata.name + '-' + op.data.attempt;
    const job = await this.client.request<WorkerJob>('jobs', { name }).catch(absent);
    const meta = job?.metadata;
    // A replacement under the same name belongs to someone else.
    if (!meta?.uid || meta.uid !== op.data.jobUid || meta.name !== name || meta.deletionTimestamp ||
        meta.namespace !== this.client.namespace || meta.labels?.[ROLE_LABEL] !== 'world-job' ||
        meta.labels['io.mcctl.operation'] !== op.metadata.uid) return;
    await this.client.request('jobs', { method: 'DELETE', name, body: {
      propagationPolicy: 'Background', preconditions: { uid: meta.uid, resourceVersion: meta.resourceVersion },
    } }).catch(absent);
  }

  private async finish(op: Operation, input: KubernetesWorldJobInput): Promise<KubernetesWorldJobResult> {
    const result: KubernetesWorldJobResult = JSON.parse(op.data.outcome!);
    const unsafe = result.status === 'failed' &&
      (input.action === 'migrate' || (input.action === 'restore' && result.result?.unchanged !== true));
    if (op.data.claimUid && !unsafe) {
      const claim = await this.client.request<Claim>(PVC, { name: kubernetesWorldClaim(input.world) });
      checkClaim(claim, this.client.namespace, input.world, this.options.storageClass);
      if (claim.metadata.uid !== op.data.claimUid) conflict('World claim was replaced');
      if (claim.metadata.annotations?.[LOCK] === op.metadata.name) {
        if ((claim.metadata.labels?.[SERVER_LABEL] ?? '') !== op.data.server) conflict('World was reassigned');
        if (op.data.server) await this.repo.restoreAfterJob(op.data.server, input.world, op.data.claimUid);
        await this.lock(claim, null);
      }
    }
    // outcome was journaled before the lock or the completed Job can be removed.
    await this.cleanup(op);
    await this.update(op, { done: 'true' });
    return result;
  }
}

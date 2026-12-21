import { safeReport } from './world-journal.js';
import { ROLE_LABEL } from '../workloadNames.js';
import { kubernetesWorldClaim } from './resources.js';
import type { Metadata } from './runtime.js';
import type { VolumePod } from './world-claims.js';

export interface KubernetesWorldJobInput {
  id: string;
  action: 'inspect' | 'migrate' | 'backup' | 'restore' | 'map';
  world: string;
  sourceClaim?: string;
  sourceServer?: string;
  backupId?: string;
  message?: string;
  retry?: boolean;
  stop?: boolean;
  [key: string]: unknown;
}

export interface KubernetesWorldJobResult {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  result?: Record<string, unknown>;
  message?: string;
}

export interface KubernetesWorldJobOptions {
  image: string;
  storageClass?: string;
  worldSize?: string;
  archiveClaim?: string;
  command?: string[];
}

export interface WorkerJob {
  metadata: Metadata;
  status?: { conditions?: { type: string; status: string; reason?: string }[] };
}

export function workerJob(
  input: KubernetesWorldJobInput, options: KubernetesWorldJobOptions, name: string,
  namespace: string, operationUid: string,
) {
  const volumes: object[] = [];
  const volumeMounts: object[] = [];
  function mount(name: string, claimName: string, readOnly = false) {
    volumes.push({ name, persistentVolumeClaim: { claimName, ...(readOnly && { readOnly }) } });
    volumeMounts.push({ name, mountPath: '/' + name, ...(readOnly && { readOnly }) });
  }
  if (input.action === 'inspect' || input.action === 'migrate') {
    mount('input', input.sourceClaim!, true);
  } else if (options.archiveClaim) {
    mount('archives', options.archiveClaim, input.action === 'restore');
  }
  if (input.action !== 'inspect') mount('data', kubernetesWorldClaim(input.world), input.action === 'backup' || input.action === 'map');
  const labels = { [ROLE_LABEL]: 'world-job', 'io.mcctl.operation': operationUid };
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace, labels },
    spec: {
      backoffLimit: 0, activeDeadlineSeconds: 7200,
      template: {
        metadata: { labels },
        spec: {
          automountServiceAccountToken: false, restartPolicy: 'Never', volumes,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000 },
          containers: [{
            name: 'worker', image: options.image, command: options.command ?? ['node', 'dist/worker/world.js'],
            securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } },
            env: [{ name: 'MCCTL_JOB', value: JSON.stringify(input).replaceAll('$', () => '$$') }],
            volumeMounts,
          }],
        },
      },
    },
  };
}

/** A successful Job alone is insufficient. Require the worker's own bounded termination record. */
export function workerResult(
  input: KubernetesWorldJobInput, job: WorkerJob, pods: VolumePod[],
): KubernetesWorldJobResult {
  const { id, action, world } = input;
  const terminal = job.status?.conditions?.find(c =>
    (c.type === 'Complete' || c.type === 'Failed') && c.status === 'True');
  const workers = pods.filter(p => p.metadata.ownerReferences?.some(r =>
    r.kind === 'Job' && r.controller && r.uid === job.metadata.uid));
  if (!terminal || workers.some(p => !['Succeeded', 'Failed'].includes(p.status?.phase ?? ''))) {
    return { id, status: 'running' };
  }
  const pod = workers.find(p => p.status?.phase === (terminal.type === 'Complete' ? 'Succeeded' : 'Failed'));
  const exit = pod?.status?.containerStatuses?.find(c => c.name === 'worker')?.state?.terminated;
  const failure = { id, status: 'failed' as const, message: terminal.reason === 'DeadlineExceeded'
    ? 'World Job exceeded its deadline' : 'Worker failed or verification record was missing' };
  let result: Record<string, unknown>;
  try {
    result = JSON.parse(exit?.message ?? '');
  } catch {
    return failure;
  }
  if (result?.id !== id || result.action !== action || result.world !== world) return failure;
  if (action === 'backup' || action === 'restore' || action === 'map') {
    if (action === 'restore' && result.backupId !== undefined && result.backupId !== input.backupId) return failure;
    const clean: Record<string, unknown> = { id, action, world, ...safeReport(result) };
    if (terminal.type === 'Complete' && exit?.exitCode === 0 && clean.ok === true &&
        (clean.verified === true || (action === 'backup' && clean.skipped === true))) {
      return { id, status: 'succeeded', result: clean };
    }
    // One Pod cannot vouch for other writers if the controller launched duplicates.
    if (action === 'restore' && (workers.length !== 1 || clean.ok !== false || terminal.type !== 'Failed' || !exit?.exitCode)) {
      delete clean.unchanged;
    }
    return { ...failure, result: clean, ...(typeof clean.error === 'string' && { message: clean.error }) };
  }
  if (result.ok === true && (action === 'migrate' || action === 'inspect') &&
      (result.sourceClaim !== input.sourceClaim || result.sourceServer !== input.sourceServer)) return failure;
  if (terminal.type === 'Complete' && exit?.exitCode === 0 && result.ok === true &&
      (action !== 'migrate' || result.verified === true)) {
    return { id, status: 'succeeded', result };
  }
  return { ...failure, result, ...(typeof result.error === 'string' && { message: result.error }) };
}

import { randomUUID } from 'node:crypto';
import type { ServerName } from '../../../domain/value-objects/ServerName.js';
import { SERVER_NAME_PATTERN } from '../../../domain/value-objects/ServerName.js';
import {
  RuntimeUnavailableError,
  type IContainerRuntimePort, type RuntimeActionResult, type WorkloadState,
} from '../../../application/ports/outbound/IContainerRuntimePort.js';
import { ROLE_LABEL, SERVER_LABEL, workloadNameOf } from '../workloadNames.js';
import { KubernetesApiError, type KubernetesClient } from './client.js';

type Name = string | ServerName;
export interface Metadata {
  name: string;
  namespace: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  uid: string;
  resourceVersion: string;
  deletionTimestamp?: string;
  ownerReferences?: { uid: string; controller?: boolean; kind: string }[];
}

interface StatefulSet {
  metadata: Metadata;
  spec: { replicas: number; serviceName: string; updateStrategy?: { type: string } };
}

interface Pod {
  metadata: Metadata;
  status?: {
    phase?: string;
    conditions?: { type: string; status: string }[];
    containerStatuses?: { state?: { waiting?: { reason?: string } } }[];
  };
}

const selector = { labelSelector: ROLE_LABEL + '=server' };

export function owned(meta: Metadata, namespace: string, workload: string, expectedName = workload): boolean {
  return meta.namespace === namespace && meta.name === expectedName &&
    meta.labels?.[ROLE_LABEL] === 'server' && meta.labels[SERVER_LABEL] === workload.slice(3) &&
    workload.startsWith('mc-') && SERVER_NAME_PATTERN.test(workload.slice(3));
}

function matches(pod: Pod, set: StatefulSet) {
  const { namespace, name, uid } = set.metadata;
  return owned(pod.metadata, namespace, name, name + '-0') &&
    pod.metadata.ownerReferences?.some(ref => ref.controller && ref.kind === 'StatefulSet' && ref.uid === uid);
}

function state(set: StatefulSet, pod?: Pod): WorkloadState {
  const hostname = set.metadata.annotations?.['mc-router.itzg.me/externalServerName'] ?? '-';
  if (set.spec.replicas === 0) return { status: 'exited', health: 'none', hostname };
  if (!pod || !matches(pod, set) || pod.metadata.deletionTimestamp) {
    return { status: 'created', health: 'starting', hostname };
  }
  const failed = pod.status?.phase === 'Failed' || pod.status?.containerStatuses?.some(c =>
    ['CrashLoopBackOff', 'ImagePullBackOff', 'ErrImagePull'].includes(c.state?.waiting?.reason ?? ''));
  if (failed) return { status: 'dead', health: 'unhealthy', hostname };
  const ready = pod.status?.phase === 'Running' &&
    pod.status.conditions?.some(c => c.type === 'Ready' && c.status === 'True');
  return ready ? { status: 'running', health: 'healthy', hostname } :
    { status: 'created', health: 'starting', hostname };
}

export function absent(error: unknown): null {
  if (error instanceof KubernetesApiError && error.status === 404) return null;
  throw error;
}

/** All Kubernetes I/O is asynchronous. Synchronous host-only callers must use the API. */
export class KubernetesRuntimeAdapter implements IContainerRuntimePort {
  constructor(private readonly client: KubernetesClient) {}

  private async set(name: Name) {
    const workload = workloadNameOf(name);
    if (!workload.startsWith('mc-') || !SERVER_NAME_PATTERN.test(workload.slice(3))) return null;
    const set = await this.client.request<StatefulSet>('statefulsets', { name: workload }).catch(absent);
    return set && owned(set.metadata, this.client.namespace, workload) ? set : null;
  }

  private pod(set: StatefulSet) {
    return this.client.request<Pod>('pods', { name: set.metadata.name + '-0' }).catch(absent);
  }

  async getStatusAsync(name: Name) {
    const set = await this.set(name);
    if (!set) return 'not_found' as const;
    const pod = set.spec.replicas ? await this.pod(set) : null;
    return state(set, pod ?? undefined).status;
  }

  async listStates() {
    const [sets, pods] = await Promise.all([
      this.client.request<{ items: StatefulSet[] }>('statefulsets', { query: selector }),
      this.client.request<{ items: Pod[] }>('pods', { query: selector }),
    ]);
    const byName = new Map(pods.items.map(p => [p.metadata.name, p]));
    const states = new Map<string, WorkloadState>();
    for (const set of sets.items) {
      const name = set.metadata.name;
      if (owned(set.metadata, this.client.namespace, name)) states.set(name, state(set, byName.get(name + '-0')));
    }
    return states;
  }

  async listAsync(options?: { running?: boolean; strict?: boolean }) {
    return [...await this.listStates()].filter(([, value]) => !options?.running || value.status === 'running')
      .map(([name]) => name).sort();
  }

  private async change(name: Name, action: 'start' | 'stop' | 'restart' | 'recreate' | 'remove',
    ifNotRunning = false): Promise<RuntimeActionResult> {
    try {
      const set = await this.set(name);
      if (!set) return action === 'remove' ? { success: true } :
        { success: false, reason: 'not_found', error: 'No managed StatefulSet for this server' };

      const { uid, resourceVersion, name: workload, deletionTimestamp } = set.metadata;
      if (deletionTimestamp) return { success: false, reason: 'conflict', error: 'Server is being removed' };
      if (action === 'remove') {
        await this.client.request('statefulsets', { method: 'DELETE', name: workload,
          body: { propagationPolicy: 'Foreground', preconditions: { uid, resourceVersion } } });
      } else {
        // Recreate only rolls an active Pod. A stopped server stays at zero.
        if (action === 'recreate') {
          if (set.spec.replicas === 0) return { success: true };
          if (ifNotRunning) return { success: true, skipped: 'running' };
        }
        const roll = action === 'restart' || action === 'recreate';
        // OnDelete defers config changes until an explicit restart. An
        // annotation alone would leave the original Pod serving forever.
        if (roll && set.spec.replicas && set.spec.updateStrategy?.type === 'OnDelete') {
          const pod = await this.pod(set);
          if (!pod || pod.metadata.deletionTimestamp) return { success: true };
          if (!matches(pod, set) || !pod.metadata.uid || !pod.metadata.resourceVersion) {
            return { success: false, reason: 'conflict', error: 'Pod ownership is uncertain' };
          }
          const { name, uid, resourceVersion } = pod.metadata;
          await this.client.request('pods', { name, method: 'DELETE', body: { preconditions: { uid, resourceVersion } } });
          return { success: true };
        }
        await this.client.request('statefulsets', { method: 'PATCH', name: workload,
          body: {
            metadata: { resourceVersion },
            spec: {
              replicas: action === 'stop' ? 0 : 1,
              ...(roll && { template: { metadata: { annotations: { 'io.mcctl.restart': randomUUID() } } } }),
            },
          },
        });
      }
      return { success: true };
    } catch (err) {
      if (err instanceof KubernetesApiError && err.status === 409) {
        return { success: false, reason: 'conflict', error: 'Server changed. Retry the operation.' };
      }
      if (err instanceof KubernetesApiError && err.status === 404) {
        return action === 'remove' ? { success: true } :
          { success: false, reason: 'not_found', error: 'Server was removed' };
      }
      return { success: false, reason: 'unavailable', error: err instanceof RuntimeUnavailableError ?
        err.message : 'Kubernetes API unavailable' };
    }
  }

  start(name: Name) { return this.change(name, 'start'); }
  stop(name: Name) { return this.change(name, 'stop'); }
  restart(name: Name) { return this.change(name, 'restart'); }
  recreate(name: Name, options?: { ifNotRunning?: boolean }) {
    return this.change(name, 'recreate', options?.ifNotRunning);
  }
  remove(name: Name) { return this.change(name, 'remove'); }

  private async logs(name: Name, query: Record<string, string>, onChunk: (chunk: string) => void, signal?: AbortSignal) {
    const set = await this.set(name);
    const pod = set && await this.pod(set);
    if (!pod || !matches(pod, set)) throw new Error('Managed server Pod unavailable');
    await this.client.logs(pod.metadata.name, { ...query, container: 'minecraft' }, onChunk, signal);
  }

  async getLogsAsync(name: Name, lines = 50) {
    let data = '';
    await this.logs(name, { tailLines: String(lines) }, chunk => { data += chunk; });
    return data.trimEnd();
  }

  async readLogs(name: Name, options: { since: string; tail: number }) {
    let data = '';
    // PlayerSessionCollector starts with a 24h lookback, then sends absolute cursors.
    const duration = /^(\d+)([hms])$/.exec(options.since);
    const query: Record<string, string> = { tailLines: String(options.tail), timestamps: 'true' };
    if (duration) {
      const multiplier = duration[2] === 'h' ? 3600 : duration[2] === 'm' ? 60 : 1;
      query.sinceSeconds = String(Number(duration[1]) * multiplier);
    } else {
      query.sinceTime = options.since;
    }
    await this.logs(name, query,
      chunk => { data += chunk; });
    return data.trimEnd().split(/\r?\n/).filter(Boolean);
  }

  async followLogs(name: Name, onChunk: (chunk: string) => void, signal: AbortSignal,
    options?: Parameters<IContainerRuntimePort['followLogs']>[3]) {
    let error: Error | undefined;
    try {
      if (!signal.aborted) await this.logs(name, {
        tailLines: String(options?.tail ?? 0), follow: String(options?.follow ?? true),
      }, onChunk, signal);
    } catch (err) {
      if (!signal.aborted) error = err instanceof Error ? err : new Error('Kubernetes log stream failed');
    }
    options?.onExit?.(signal.aborted ? null : error ? 1 : 0, error);
  }

  private noSync(): never { throw new RuntimeUnavailableError('Use the asynchronous Kubernetes runtime'); }
  getStatus(): never { return this.noSync(); }
  getHealth(): never { return this.noSync(); }
  exists(): never { return this.noSync(); }
  list(): never { return this.noSync(); }
  getLogs(): never { return this.noSync(); }
  getStats() { return null; }
  getUptime() { return null; }
  async getStatsAsync() { return null; }
  async getUptimeAsync() { return null; }
}

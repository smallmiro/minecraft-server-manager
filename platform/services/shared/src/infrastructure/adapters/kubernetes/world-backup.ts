import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { BackupRetentionPolicy } from '../../../domain/value-objects/BackupRetentionPolicy.js';
import { ServerSpecError } from '../../../domain/server-spec/ServerSpecDocument.js';
import { WorldAssignmentError } from '../../../domain/services/worldAssignment.js';
import { RuntimeUnavailableError } from '../../../application/ports/outbound/IContainerRuntimePort.js';
import type {
  IWorldBackupPort, LockOptions, WorldBackupCommit, WorldBackupError, WorldBackupPruneOutcome,
  WorldBackupPushOptions, WorldBackupPushOutcome, WorldBackupRestoreOutcome, WorldBackupResult, WorldBackupStatus,
} from '../../../application/ports/outbound/IWorldBackupPort.js';
import { summary } from './world-journal.js';
import type { KubernetesWorldJobs } from './world-jobs.js';
import type { KubernetesWorldJobInput, KubernetesWorldJobResult } from './world-worker.js';

type Jobs = Pick<KubernetesWorldJobs, 'archiveClaim' | 'listOperations' | 'listWorlds' | 'run'>;
const active = new WeakSet<Jobs>();

function failure(code: WorldBackupError['code'], message: string) {
  return { ok: false as const, error: { code, message } };
}

function errorResult(error: unknown) {
  if (error instanceof RuntimeUnavailableError) return failure('runtime_unavailable', 'Kubernetes API unavailable');
  if (error instanceof WorldAssignmentError && error.code === 'server_running') {
    return failure('servers_running', 'Stop the server before restoring this world');
  }
  if (error instanceof ServerSpecError) {
    if (error.code === 'not_found') return failure('missing_worlds', 'The world claim no longer exists');
    if (error.code === 'conflict') return failure('locked', error.message);
  }
  return failure('io_failed', 'Kubernetes archive operation failed');
}

/** One verified world archive per commit. The API scheduler shares the same port as manual pushes. */
export class KubernetesWorldBackupAdapter implements IWorldBackupPort {
  constructor(private readonly jobs: Jobs, private readonly options: { pollMs?: number; timeoutMs?: number } = {}) {}

  private async commits(): Promise<WorldBackupCommit[]> {
    return (await this.jobs.listOperations())
      .filter(op => op.action === 'backup' && op.status === 'succeeded' &&
        op.result?.verified === true && op.result.skipped !== true)
      .map(op => ({
        hash: op.id, world: op.world, date: new Date(op.createdAt), author: 'mcctl',
        message: op.world + ' — ' + (op.message ?? 'World backup'),
      }));
  }

  async status(): Promise<WorldBackupResult<WorldBackupStatus>> {
    try {
      const name = this.jobs.archiveClaim;
      const latest = name ? (await this.commits())[0] : undefined;
      return { ok: true, value: {
        configured: !!name, repository: name && 'pvc://' + name, branch: 'archives', autoOnStop: false,
        ...(latest && { lastBackup: { commit: latest.hash, date: latest.date } }),
      } };
    } catch (error) {
      return errorResult(error);
    }
  }

  async history(limit = 20): Promise<WorldBackupResult<WorldBackupCommit[]>> {
    try {
      return { ok: true, value: (await this.commits()).slice(0, Math.max(0, limit)) };
    } catch (error) {
      return errorResult(error);
    }
  }

  private async exclusive<T>(work: () => Promise<WorldBackupResult<T>>): Promise<WorldBackupResult<T>> {
    if (!this.jobs.archiveClaim) return failure('not_configured', 'An archive PVC is required');
    if (active.has(this.jobs)) return failure('locked', 'An archive operation is already in progress');
    active.add(this.jobs);
    try {
      return await work();
    } catch (error) {
      return errorResult(error);
    } finally {
      active.delete(this.jobs);
    }
  }

  private async execute(input: KubernetesWorldJobInput, signal?: AbortSignal): Promise<WorldBackupResult<KubernetesWorldJobResult>> {
    const end = Date.now() + (this.options.timeoutMs ?? 7_500_000);
    const label = input.world + ' (Job ' + input.id + ')';
    const aborted = () => failure('aborted', 'Stopped waiting for ' + label + '. Check the operation journal.');
    while (Date.now() < end) {
      if (signal?.aborted) return aborted();
      try {
        const job = await this.jobs.run(input);
        if (job.status === 'succeeded') return { ok: true, value: job };
        if (job.status === 'failed') {
          const recovery = input.action === 'restore' && job.result?.unchanged !== true;
          return failure(recovery ? 'recovery_required' : 'io_failed', label + ': ' + (job.message ?? 'Worker failed'));
        }
        await sleep(Math.min(this.options.pollMs ?? 2000, Math.max(0, end - Date.now())), undefined, { signal });
      } catch (error) {
        if (signal?.aborted) return aborted();
        const result = errorResult(error);
        return failure(result.error.code, label + ': ' + result.error.message);
      }
    }
    return failure('timeout', 'Timed out waiting for ' + label + '. Check the operation journal.');
  }

  push(options: WorldBackupPushOptions = {}): Promise<WorldBackupResult<WorldBackupPushOutcome>> {
    return this.exclusive<WorldBackupPushOutcome>(async () => {
      if (options.signal?.aborted) return failure('aborted', 'Backup cancelled');
      const pending = (await this.jobs.listOperations()).find(op =>
        op.status === 'running' && (op.action === 'backup' || op.action === 'restore'));
      if (pending) return failure('locked', 'Resume pending archive Job ' + pending.id + ' before starting another backup');
      const worlds = await this.jobs.listWorlds();
      const completed: string[] = [];
      const skipped: string[] = [];
      const failures: WorldBackupError[] = [];
      for (const { world } of worlds) {
        const id = randomBytes(16).toString('hex');
        const entry = await this.execute({
          id, action: 'backup', world, stop: true, message: summary(options.message),
        }, options.signal);
        if (!entry.ok) {
          if (['aborted', 'timeout', 'runtime_unavailable'].includes(entry.error.code)) return entry;
          failures.push(entry.error);
        } else if (entry.value.result?.skipped === true) {
          skipped.push(world);
        } else {
          completed.push(id);
        }
      }
      if (failures.length) return failure(failures[0]!.code, failures.map(f => f.message).join('; '));
      if (!completed.length) return failure('empty_source', 'No initialized worlds were available for backup');
      return { ok: true, value: {
        changed: true, commit: completed.at(-1), jobIds: completed, flushed: [], skipped, warnings: [],
      } };
    });
  }

  restore(commit: string, _options?: LockOptions): Promise<WorldBackupResult<WorldBackupRestoreOutcome>> {
    return this.exclusive<WorldBackupRestoreOutcome>(async () => {
      const entries = await this.commits();
      const exact = entries.find(c => c.hash === commit);
      const matches = exact ? [exact] : entries.filter(c => commit.length >= 7 && c.hash.startsWith(commit));
      const target = matches[0];
      if (matches.length !== 1 || !target?.world) return failure('commit_not_found', 'Backup ID is missing or ambiguous');
      const id = randomBytes(16).toString('hex');
      const result = await this.execute({
        id, action: 'restore', backupId: target.hash, world: target.world, stop: false,
      });
      if (!result.ok) return result;
      const recovery = result.value.result?.recovery;
      return { ok: true, value: { commit: target.hash, previousDir: typeof recovery === 'string' ? recovery : id, skipped: [] } };
    });
  }

  async prune(_policy: BackupRetentionPolicy, _options?: LockOptions): Promise<WorldBackupResult<WorldBackupPruneOutcome>> {
    return failure('unsupported_layout', 'Automatic pruning is unsupported for archive PVCs');
  }

  async testConnection(_credentials: { token: string; repository: string }): Promise<WorldBackupResult<void>> {
    return failure('unsupported_layout', 'Archive PVCs do not support Git credentials');
  }
}

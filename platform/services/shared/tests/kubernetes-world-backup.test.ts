import { describe, expect, it, vi } from 'vitest';
import {
  BackupRetentionPolicy, KubernetesApiError, KubernetesWorldBackupAdapter,
  type KubernetesWorldJobInput, type KubernetesWorldJobResult, type KubernetesWorldOperation, WorldAssignmentError,
} from '../src/index.js';

function setup() {
  const operations: KubernetesWorldOperation[] = [];
  const run = vi.fn(async (input: KubernetesWorldJobInput): Promise<KubernetesWorldJobResult> => {
    const result = { id: input.id, status: 'succeeded' as const,
      result: { verified: true, skipped: input.world === 'empty', recovery: input.id } };
    operations.unshift({ ...input, ...result, createdAt: new Date().toISOString(), message: input.message as string });
    return result;
  });
  const jobs = {
    archiveClaim: 'vault', run,
    listWorlds: vi.fn(async () => ['alpha', 'beta', 'empty'].map(world => ({ world, claim: 'pvc-' + world, locked: false, server: world }))),
    listOperations: vi.fn(async () => operations),
  };
  const adapter = new KubernetesWorldBackupAdapter(jobs, { pollMs: 1, timeoutMs: 100 });
  return { jobs, operations, adapter };
}

describe('Kubernetes archive backup port', () => {
  it('backs up each world once, includes schedule identity, and exposes only verified nonempty backups', async () => {
    const { adapter, jobs, operations } = setup();
    const message = 'Scheduled backup: daily [2026-01-01T00:00:00Z]';
    expect(await adapter.push({ message })).toMatchObject({ ok: true, value: { changed: true, skipped: ['empty'] } });
    const inputs = jobs.run.mock.calls.map(([arg]) => arg);
    expect(inputs.map(x => x.world)).toEqual(['alpha', 'beta', 'empty']);
    expect(inputs.every(x => x.stop && x.message === message && x.action === 'backup')).toBe(true);
    expect(new Set(inputs.map(x => x.id.slice(0, 7))).size).toBe(3);
    const hash = inputs[1].id;
    expect(await adapter.status()).toMatchObject({ ok: true, value: { configured: true, lastBackup: { commit: hash } } });
    expect(await adapter.history(1)).toMatchObject({ ok: true, value: [{ hash, world: 'beta', message: expect.stringContaining('daily') }] });
    expect(await adapter.restore(hash.slice(0, 7))).toMatchObject({ ok: true, value: { commit: hash, previousDir: operations[0].id } });
    expect(jobs.run.mock.calls.at(-1)?.[0]).toMatchObject({ world: 'beta', backupId: hash, stop: false, action: 'restore' });
    expect((await adapter.history())).toMatchObject({ ok: true, value: [{ hash }, { hash: inputs[0].id }] });
    operations.push({ ...operations[2], id: hash.slice(0, 7) + 'other' });
    expect(await adapter.restore(hash.slice(0, 7))).toMatchObject({ ok: false, error: { code: 'commit_not_found' } });
    expect(await adapter.restore('bad')).toMatchObject({ ok: false, error: { code: 'commit_not_found' } });
  });

  it('never calls an empty or partial batch successful and does not use Git or prune artifacts', async () => {
    const { adapter, jobs } = setup();
    jobs.listWorlds.mockResolvedValueOnce([]);
    expect(await adapter.push()).toMatchObject({ ok: false, error: { code: 'empty_source' } });
    jobs.run.mockResolvedValueOnce({ id: 'x', status: 'failed', message: 'Bad archive' });
    expect(await adapter.push()).toMatchObject({ ok: false });
    expect(jobs.run).toHaveBeenCalledTimes(3);
    jobs.run.mockResolvedValue({ id: 'x', status: 'succeeded', result: { skipped: true } });
    expect(await adapter.push()).toMatchObject({ ok: false, error: { code: 'empty_source' } });
    expect(await adapter.testConnection({ token: 'ignored', repository: 'repo' })).toMatchObject({ ok: false });
    expect(await adapter.prune(BackupRetentionPolicy.default())).toMatchObject({ ok: false });
  });

  it('bounds polling, rejects overlap and supports cancellation without resubmitting another ID', async () => {
    const { jobs } = setup();
    jobs.run.mockImplementation(async ({ id }) => ({ id, status: 'running' }));
    const port = new KubernetesWorldBackupAdapter(jobs, { timeoutMs: 20, pollMs: 2 });
    const pending = port.push();
    expect(await port.push()).toMatchObject({ ok: false, error: { code: 'locked' } });
    expect(await pending).toMatchObject({ ok: false, error: { code: 'timeout' } });
    expect(new Set(jobs.run.mock.calls.map(([input]) => input.id)).size).toBe(1);
    expect(await port.push({ signal: AbortSignal.abort() })).toMatchObject({ ok: false, error: { code: 'aborted' } });
  });

  it('refuses an already running batch after an API restart and identifies it', async () => {
    const { jobs, operations, adapter } = setup();
    operations.push({ id: 'running-1', action: 'backup', world: 'alpha', status: 'running', createdAt: new Date().toISOString() });
    expect(await adapter.push()).toMatchObject({ ok: false, error: { code: 'locked', message: expect.stringContaining('running-1') } });
    expect(jobs.run).not.toHaveBeenCalled();
  });

  it('maps Kubernetes permission errors and stopped-server checks without rejecting the backup port', async () => {
    const { adapter, jobs, operations } = setup();
    jobs.listOperations.mockRejectedValueOnce(new KubernetesApiError(403));
    expect(await adapter.history()).toMatchObject({ ok: false, error: { code: 'runtime_unavailable' } });
    await adapter.push();
    jobs.run.mockRejectedValueOnce(new WorldAssignmentError('server_running', 'Stop it', ['alpha']));
    expect(await adapter.restore(operations[2].id)).toMatchObject({ ok: false, error: { code: 'servers_running' } });
  });
});

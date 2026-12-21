import { describe, it, expect } from 'vitest';
import {
  KubernetesWorldJobs, KubernetesRuntimeAdapter, kubernetesWorldClaim, KubernetesApiError,
} from '../src/index.js';
import { cluster, doc } from './kubernetes-fixture.js';

const sourceClaim = 'compose';
const migration = { action: 'migrate', id: 'op-1', world: 'Old_Map', sourceClaim, sourceServer: 'alpha' } as const;
const role = 'io.mcctl.role';
const owner = 'io.mcctl.server';
const lock = 'io.mcctl.lock';
const key = (world: string) => 'persistentvolumeclaims/' + kubernetesWorldClaim(world);

function setup() {
  const c = cluster();
  const options = { image: 'api:v1', storageClass: 'my-longhorn', worldSize: '4Gi', archiveClaim: 'vault' };
  const jobs = () => new KubernetesWorldJobs(c.client, c.repo, options);
  for (const [name, label] of [[sourceClaim, 'migration-source'], ['vault', 'archives']]) {
    c.store.set('persistentvolumeclaims/' + name, {
      metadata: { name, namespace: 'games', uid: name, labels: { [role]: label } },
      spec: { accessModes: ['ReadWriteMany'] },
    });
  }
  function allJobs() {
    return [...c.store].filter(([name]) => name.startsWith('jobs/')).map(([, job]) => job);
  }
  function finish(success: boolean, message?: string) {
    const job = allJobs().at(-1);
    const input = JSON.parse(job.spec.template.spec.containers[0].env[0].value);
    job.status = { conditions: [{ type: success ? 'Complete' : 'Failed', status: 'True' }] };
    const terminated = { exitCode: success ? 0 : 1, message: message ?? JSON.stringify({ ...input, verified: success, ok: success }) };
    const name = job.metadata.name + '-pod';
    c.store.set('pods/' + name, {
      metadata: { namespace: 'games', name, ownerReferences: [{ uid: job.metadata.uid, controller: true, kind: 'Job' }] },
      spec: job.spec.template.spec,
      status: { phase: success ? 'Succeeded' : 'Failed', containerStatuses: [{ name: 'worker', state: { terminated } }] },
    });
  }
  async function releaseServer(server: string) {
    c.store.delete('statefulsets/mc-' + server);
    await c.repo.delete(server);
  }
  return { ...c, jobs, finish, allJobs, releaseServer };
}

describe('Kubernetes world jobs', () => {
  it('keeps inspect read-only, refuses untrusted input and binds a result to a specific Job UID', async () => {
    const { jobs, allJobs, store, finish } = setup();
    const input = { ...migration, action: 'inspect' as const };
    const source = store.get('persistentvolumeclaims/compose');
    source.metadata.namespace = 'other';
    await expect(jobs().run(input)).rejects.toMatchObject({ code: 'conflict' });
    source.metadata.namespace = 'games';
    source.metadata.labels[role] = 'world';
    await expect(jobs().run(input)).rejects.toMatchObject({ code: 'conflict' });
    source.metadata.labels[role] = 'migration-source';
    expect(await jobs().run(input)).toMatchObject({ status: 'running' });
    const pod = allJobs()[0].spec.template.spec;
    expect(pod.automountServiceAccountToken).toBe(false);
    expect(pod.securityContext).toMatchObject({ runAsUser: 1000, fsGroup: 1000 });
    expect(pod.containers[0].volumeMounts).toEqual([{ name: 'input', mountPath: '/input', readOnly: true }]);
    expect(pod.volumes[0].persistentVolumeClaim).toEqual({ claimName: 'compose', readOnly: true });
    expect(await jobs().listWorlds()).toEqual([]);
    finish(true);
    expect(await jobs().run(input)).toMatchObject({ status: 'succeeded', result: { world: 'Old_Map' } });
    await expect(jobs().run(migration)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('resumes after API failures and never exposes unverified data to server creation', async () => {
    const { repo, jobs, store, allJobs, finish, failNext } = setup();
    failNext('POST jobs');
    await expect(jobs().run(migration)).rejects.toBeInstanceOf(KubernetesApiError);
    const pvc = store.get(key(migration.world));
    expect(pvc.metadata.ownerReferences).toBeUndefined();
    expect(pvc.metadata.labels[owner]).toBeUndefined();
    expect(pvc.metadata.annotations[lock]).toBeTruthy();
    expect(await jobs().listWorlds()).toMatchObject([{ world: migration.world, locked: true }]);
    await expect(repo.write(doc('alpha', migration.world), { create: true })).rejects.toMatchObject({ code: 'conflict' });
    await Promise.all([jobs().run(migration), jobs().run(migration)]);
    expect(allJobs()).toHaveLength(1);
    const worker = allJobs()[0].spec.template.spec.containers[0];
    expect(worker.command).toEqual(['node', 'dist/worker/world.js']);
    expect(worker.volumeMounts[1].mountPath).toBe('/data');
    await expect(jobs().run({ ...migration, id: 'other' })).rejects.toMatchObject({ code: 'conflict' });
    finish(false);
    expect(await jobs().run(migration)).toMatchObject({ status: 'failed' });
    expect(await jobs().run(migration)).toMatchObject({ status: 'failed' });
    expect(allJobs()).toHaveLength(0);
    await jobs().run({ ...migration, retry: true });
    expect(allJobs()).toHaveLength(1);
    finish(true);
    expect(await jobs().run(migration)).toMatchObject({ status: 'succeeded' });
    expect(pvc.metadata.annotations[lock]).toBeUndefined();
    await repo.write(doc('alpha', migration.world), { create: true });
    expect(await jobs().run(migration)).toMatchObject({ status: 'succeeded' });
    expect(allJobs()).toHaveLength(0);
    expect(pvc.metadata.labels[owner]).toBe('alpha');
  });

  it('refuses existing data and keeps truncated or unverifiable copies locked', async () => {
    const { repo, jobs, store, finish, releaseServer } = setup();
    await repo.write(doc(), { create: true });
    await releaseServer('alpha');
    await expect(jobs().run({ ...migration, world: 'alpha' })).rejects.toMatchObject({ code: 'conflict' });
    await jobs().run(migration);
    finish(true, '{"ok":true}');
    expect(await jobs().run(migration)).toMatchObject({ status: 'failed' });
    expect(store.get(key(migration.world)).metadata.annotations[lock]).toBeTruthy();
  });

  it('does not publish data from a different source or operation', async () => {
    const { jobs, finish, store } = setup();
    await jobs().run(migration);
    finish(true, JSON.stringify({ ...migration, sourceClaim: 'other', ok: true, verified: true }));
    expect(await jobs().run(migration)).toMatchObject({ status: 'failed' });
    expect(store.get(key(migration.world)).metadata.annotations[lock]).toBeTruthy();
    store.get('persistentvolumeclaims/compose').metadata.uid = 'replacement';
    await expect(jobs().run({ ...migration, retry: true })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('keeps failed restores fenced until an explicit retry, including a dropped recovery response', async () => {
    const { jobs, repo, finish, store, failNext, allJobs } = setup();
    const input = { id: 'load', world: 'alpha', action: 'restore' as const, backupId: 'slot-123' };
    await repo.write(doc(), { create: true });
    await jobs().run(input);
    finish(false);
    expect(await jobs().run(input)).toMatchObject({ status: 'failed' });
    expect(store.has('statefulsets/mc-alpha')).toBe(false);
    expect(store.get(key('alpha')).metadata.annotations[lock]).toBeTruthy();
    await jobs().run({ ...input, retry: true });
    finish(true);
    failNext('PATCH persistentvolumeclaims');
    await expect(jobs().run(input)).rejects.toMatchObject({ status: 503 });
    expect(await jobs().run(input)).toMatchObject({ status: 'succeeded' });
    expect(allJobs()).toHaveLength(0);
    expect(store.get('statefulsets/mc-alpha').spec.replicas).toBe(0);
    expect(store.get(key('alpha')).metadata.annotations[lock]).toBeUndefined();
  });

  it('does not stop a newly started router replica unless explicit stop was requested', async () => {
    const { jobs, repo, store, failNext, allJobs } = setup();
    const input = { id: 'render', action: 'map' as const, world: 'alpha' };
    await repo.write(doc(), { create: true });
    failNext('DELETE statefulsets');
    await expect(jobs().run(input)).rejects.toMatchObject({ status: 503 });
    store.get('statefulsets/mc-alpha').spec.replicas = 1;
    await expect(jobs().run(input)).rejects.toMatchObject({ code: 'server_running' });
    expect(allJobs()).toHaveLength(0);
    await jobs().run({ ...input, stop: true });
    expect(allJobs()).toHaveLength(1);
  });

  it('fences starts, config and deletion until all volume users stop and restores zero replicas', async () => {
    const { repo, jobs, store, allJobs, finish, client } = setup();
    await repo.write(doc(), { create: true });
    const input = { id: 'backup', action: 'backup' as const, world: 'alpha' };
    const set = store.get('statefulsets/mc-alpha');
    set.spec.replicas = 1;
    await expect(jobs().run(input)).rejects.toMatchObject({ code: 'server_running' });
    const stop = { ...input, stop: true };
    store.set('pods/other', { metadata: { name: 'other', namespace: 'games' }, spec: set.spec.template.spec });
    expect(await jobs().run(stop)).toMatchObject({ status: 'running' });
    expect(store.has('statefulsets/mc-alpha')).toBe(false);
    expect(allJobs()).toHaveLength(0);
    expect((await new KubernetesRuntimeAdapter(client).start('mc-alpha')).success).toBe(false);
    await expect(repo.write((await repo.load('alpha'))!.document)).rejects.toMatchObject({ code: 'conflict' });
    await expect(repo.delete('alpha', { dryRun: true })).rejects.toMatchObject({ code: 'conflict' });
    store.delete('pods/other');
    await jobs().run(stop);
    expect(allJobs()[0].spec.template.spec.volumes).toContainEqual({ name: 'archives', persistentVolumeClaim: { claimName: 'vault' } });
    finish(true);
    expect(await jobs().run(stop)).toMatchObject({ status: 'succeeded' });
    expect(store.get('statefulsets/mc-alpha').spec.replicas).toBe(0);
    expect(store.get(key('alpha')).metadata.annotations[lock]).toBeUndefined();
  });
});

describe('Kubernetes world assignment port', () => {
  it('keeps both worlds reserved across an interrupted swap and resumes only the same target', async () => {
    const { jobs, repo, releaseServer, store, failNext } = setup();
    await repo.write(doc(), { create: true });
    await repo.write(doc('beta'), { create: true });
    await releaseServer('beta');
    failNext('POST statefulsets');
    await expect(jobs().assignments.assign('beta', 'alpha')).rejects.toMatchObject({ status: 503 });
    await expect(repo.write(doc('gamma', 'alpha'), { create: true })).rejects.toMatchObject({ code: 'conflict' });
    await expect(repo.delete('alpha', { dryRun: true })).rejects.toMatchObject({ code: 'conflict' });
    await jobs().assignments.assign('beta', 'alpha');
    expect(store.get(key('beta')).metadata.labels[owner]).toBe('alpha');
    expect((await repo.load('alpha'))!.document.world.level).toBe('beta');
  });

  it('requires an existing world and a stopped target, swaps claims once and permits release', async () => {
    const { jobs, store, repo, releaseServer } = setup();
    const port = jobs().assignments;
    for (const name of ['alpha', 'beta', 'gamma']) await repo.write(doc(name), { create: true });
    await releaseServer('gamma');
    await expect(port.assign('missing', 'alpha')).rejects.toThrow();
    const set = store.get('statefulsets/mc-alpha');
    set.spec.replicas = 1;
    await expect(port.assign('gamma', 'alpha')).rejects.toMatchObject({ code: 'server_running' });
    set.spec.replicas = 0;
    const results = await Promise.allSettled(['alpha', 'beta'].map(server => port.assign('gamma', server)));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const server = store.get(key('gamma')).metadata.labels[owner];
    expect((await repo.load(server))?.document.world.level).toBe('gamma');
    expect(store.get(key(server)).metadata.labels[owner]).toBeUndefined();
    expect(store.get('statefulsets/mc-' + server).spec.template.spec.volumes[0].persistentVolumeClaim.claimName)
      .toBe(kubernetesWorldClaim('gamma'));
    expect(await port.release('gamma')).toEqual({ server, fallback: server });
    expect(await port.listAssignments()).toEqual([{ server: 'alpha', world: 'alpha' }, { server: 'beta', world: 'beta' }]);
  });
});

it('creates a missing default on release from an initially custom world', async () => {
  const { repo, jobs, store } = setup();
  await repo.write(doc('alpha', 'custom'), { create: true });
  await jobs().assignments.release('custom');
  expect(store.get(key('alpha')).metadata.labels[owner]).toBe('alpha');
  expect(store.get(key('custom')).metadata.labels[owner]).toBeUndefined();
});

it('omits terminating claims without blocking other worlds', async () => {
  const { repo, jobs, store } = setup();
  for (const name of ['alpha', 'beta']) await repo.write(doc(name), { create: true });
  store.get(key('beta')).metadata.deletionTimestamp = '2026-01-01';
  expect(await jobs().listWorlds()).toMatchObject([{ world: 'alpha' }]);
});

it('rejects a restaged source during inspect replay and before the first copy', async () => {
  const { jobs, store, finish } = setup();
  const inspect = { ...migration, action: 'inspect' as const, id: migration.id + '-inspect' };
  await jobs().run(inspect);
  finish(true);
  expect((await jobs().run(inspect)).status).toBe('succeeded');
  store.get('persistentvolumeclaims/compose').metadata.uid = 'replacement';
  await expect(jobs().run(inspect)).rejects.toMatchObject({ code: 'conflict' });
  await expect(jobs().run(migration)).rejects.toMatchObject({ code: 'conflict' });
  expect(store.has(key(migration.world))).toBe(false);
});

it('revalidates the same default PVC when binding changes its resourceVersion', async () => {
  const { repo, jobs, store, request } = setup();
  await repo.write(doc('alpha', 'custom'), { create: true });
  const send = request.getMockImplementation()!;
  request.mockImplementation(async (resource, options) => {
    if (resource === 'persistentvolumeclaims' && options?.method === 'POST') {
      const result = await send(resource, options);
      store.get(key('alpha')).metadata.resourceVersion = 'bound';
      return result;
    }
    return send(resource, options);
  });
  await jobs().assignments.release('custom');
  expect(store.get(key('alpha')).metadata.labels[owner]).toBe('alpha');
});

describe('Kubernetes archive jobs', () => {
  const backup = { id: 'archive-1', world: 'alpha', action: 'backup' as const };
  const restore = { ...backup, id: 'restore-1', backupId: backup.id, action: 'restore' as const };

  it('requires RWX archives, an existing world and a valid restore reference', async () => {
    const { repo, jobs, client, store, allJobs } = setup();
    await expect(jobs().run(backup)).rejects.toMatchObject({ code: 'not_found' });
    await repo.write(doc(), { create: true });
    for (const backupId of [undefined, '..', '/slot', 'A']) {
      await expect(jobs().run({ ...restore, backupId })).rejects.toMatchObject({ code: 'invalid_spec' });
    }
    const unavailable = new KubernetesWorldJobs(client, repo, { image: 'api:v1', storageClass: 'my-longhorn' });
    await expect(unavailable.run(backup)).rejects.toMatchObject({ code: 'invalid_spec' });
    store.get('persistentvolumeclaims/vault').spec.accessModes = ['ReadWriteOnce'];
    await expect(jobs().run(backup)).rejects.toMatchObject({ code: 'conflict' });
    expect(allJobs()).toHaveLength(0);
    expect(store.has('statefulsets/mc-alpha')).toBe(true);
  });

  it.each(['backup', 'map', 'restore'] as const)('uses read-only source for %s and deletes the owned Job after recording its result', async action => {
    const { jobs, store, allJobs, finish, repo, request } = setup();
    await repo.write(doc(), { create: true });
    const input = action === 'restore' ? restore : { ...backup, action };
    await jobs().run(input);
    const pod = allJobs()[0].spec.template.spec;
    const mount = action === 'restore' ? 'archives' : 'data';
    expect(pod.volumes.find((v: any) => v.name === mount).persistentVolumeClaim.readOnly).toBe(true);
    expect(pod.containers[0].volumeMounts).toContainEqual({ name: mount, mountPath: '/' + mount, readOnly: true });
    expect(await jobs().listOperations()).toMatchObject([{ id: input.id, status: 'running', action, world: 'alpha' }]);
    finish(true, JSON.stringify({ ...input, ok: true, verified: true, bytes: 321, token: 'hidden', nested: { file: 'private' } }));
    const record = [...store.values()].find(x => x.metadata.labels?.[role] === 'world-operation');
    const send = request.getMockImplementation()!;
    request.mockImplementation(async (resource, options) => {
      if (resource === 'jobs' && options?.method === 'DELETE') expect(record.data.outcome).toBeTruthy();
      return send(resource, options);
    });
    expect(await jobs().run(input)).toMatchObject({ status: 'succeeded' });
    expect(allJobs()).toHaveLength(0);
    const history = await jobs().listOperations();
    expect(history).toMatchObject([{ id: input.id, status: 'succeeded', action, result: { bytes: 321 } }]);
    expect(JSON.stringify(history)).not.toMatch(/hidden|private/);
    expect(JSON.stringify(await jobs().run(input))).not.toContain('hidden');
    expect(allJobs()).toHaveLength(0);
  });

  it('filters malformed, foreign and unrelated records and reads older completed CMs newest first', async () => {
    const { jobs, store, repo, finish } = setup();
    await repo.write(doc(), { create: true });
    for (const id of ['first', 'last']) {
      const input = { ...backup, id };
      await jobs().run(input);
      finish(true);
      await jobs().run(input);
    }
    const records = [...store.values()].filter(x => x.metadata.labels?.[role] === 'world-operation');
    records[0].metadata.creationTimestamp = '2025-01-01T00:00:00Z';
    for (const k of ['id', 'action', 'world', 'createdAt']) delete records[0].data[k];
    const foreign = structuredClone(records[0]);
    foreign.metadata.namespace = 'other';
    store.set('configmaps/other', foreign);
    const broken = structuredClone(records[0]);
    broken.data.outcome = '{';
    store.set('configmaps/broken', broken);
    const history = await jobs().listOperations();
    expect(history.map(x => x.id)).toEqual(['last', 'first']);
    expect(history[1].createdAt).toBe('2025-01-01T00:00:00.000Z');
  });

  it('only releases the lock on a positively verified unchanged restore failure', async () => {
    const { repo, jobs, store, finish } = setup();
    await repo.write(doc(), { create: true });
    await jobs().run(restore);
    finish(false, JSON.stringify({ ...restore, ok: false, unchanged: true, error: 'Invalid archive' }));
    expect(await jobs().run(restore)).toMatchObject({ status: 'failed', result: { unchanged: true } });
    expect(store.has('statefulsets/mc-alpha')).toBe(true);
    expect(store.get(key('alpha')).metadata.annotations[lock]).toBeUndefined();
    expect(await jobs().listOperations()).toMatchObject([{ backupId: backup.id, status: 'failed' }]);
  });

  it('retries a transient precondition failure, keeps 403 distinct, and never deletes a replacement Job', async () => {
    const { jobs, request, repo, allJobs, finish, failNext } = setup();
    await repo.write(doc(), { create: true });
    const send = request.getMockImplementation()!;
    let attempts = 0;
    request.mockImplementation(async (resource, options) => {
      if (resource === 'persistentvolumeclaims' && options?.method === 'PATCH' && attempts++ === 0) {
        throw new KubernetesApiError(409);
      }
      return send(resource, options);
    });
    await jobs().run(backup);
    expect(attempts).toBe(2);
    finish(true);
    failNext('DELETE jobs');
    await expect(jobs().run(backup)).rejects.toMatchObject({ status: 503 });
    allJobs()[0].metadata.uid = 'replacement';
    await jobs().run(backup);
    expect(allJobs()).toHaveLength(1);
    request.mockRejectedValueOnce(new KubernetesApiError(403));
    await expect(jobs().run(backup)).rejects.toMatchObject({ status: 403 });
  });
});

it('reports a worker deadline and keeps restore data inaccessible on unverifiable termination', async () => {
  const { jobs, repo, allJobs, store } = setup();
  await repo.write(doc(), { create: true });
  const input = { id: 'recovery', action: 'restore' as const, world: 'alpha', backupId: 'slot' };
  await jobs().run(input);
  allJobs()[0].status = { conditions: [{ type: 'Failed', status: 'True', reason: 'DeadlineExceeded' }] };
  expect(await jobs().run(input)).toMatchObject({ status: 'failed', message: expect.stringMatching(/deadline/i) });
  expect(store.get(key('alpha')).metadata.annotations[lock]).toBeTruthy();
  expect(store.has('statefulsets/mc-alpha')).toBe(false);
});

it('does not use a single failed Pod to unlock a restore with multiple writers', async () => {
  const { jobs, repo, finish, store } = setup();
  await repo.write(doc(), { create: true });
  const input = { id: 'recovery', action: 'restore' as const, world: 'alpha', backupId: 'slot' };
  await jobs().run(input);
  finish(false, JSON.stringify({ ...input, ok: false, unchanged: true }));
  const other = structuredClone([...store.values()].find(x => x.status?.phase === 'Failed'));
  other.metadata.name = 'other';
  other.status.containerStatuses = [];
  store.set('pods/other', other);
  expect(await jobs().run(input)).toMatchObject({ status: 'failed' });
  expect(store.get(key('alpha')).metadata.annotations[lock]).toBeTruthy();
});

it('replays a completed restore from the journal even after the server starts again', async () => {
  const { jobs, repo, finish, store, allJobs } = setup();
  const input = { id: 'restoreonce', world: 'alpha', action: 'restore' as const, backupId: 'original' };
  await repo.write(doc(), { create: true });
  await jobs().run(input);
  finish(true);
  const result = await jobs().run(input);
  expect(result.status).toBe('succeeded');
  store.get('statefulsets/mc-alpha').spec.replicas = 1;
  expect(await jobs().run({ ...input, retry: true, stop: true })).toEqual(result);
  expect(allJobs()).toHaveLength(0);
  expect(store.get('statefulsets/mc-alpha').spec.replicas).toBe(1);
  expect(store.get(key('alpha')).metadata.annotations[lock]).toBeUndefined();
});

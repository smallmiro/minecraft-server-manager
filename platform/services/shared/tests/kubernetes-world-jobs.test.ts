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
    expect(allJobs()).toHaveLength(1);
    await jobs().run({ ...migration, retry: true });
    expect(allJobs()).toHaveLength(2);
    finish(true);
    expect(await jobs().run(migration)).toMatchObject({ status: 'succeeded' });
    expect(pvc.metadata.annotations[lock]).toBeUndefined();
    await repo.write(doc('alpha', migration.world), { create: true });
    expect(await jobs().run(migration)).toMatchObject({ status: 'succeeded' });
    expect(allJobs()).toHaveLength(2);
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
    const input = { id: 'load', world: 'alpha', action: 'restore' as const };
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
    expect(allJobs()).toHaveLength(2);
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

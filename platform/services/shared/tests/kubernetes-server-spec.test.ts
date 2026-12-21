import { describe, expect, it, vi } from 'vitest';
import {
  createSpecDocument, parseCreateServerConfig, KubernetesServerSpecRepository,
  KubernetesApiError, kubernetesWorldClaim, type KubernetesClient, type KubernetesRequest,
} from '../src/index.js';

const hostKey = 'mc-router.itzg.me/externalServerName';
const owner = 'io.mcctl.server';

function doc(name = 'alpha', worldName = name) {
  const parsed = parseCreateServerConfig({ name, worldName, version: '1.21.4', type: 'VANILLA', memory: '2G' });
  return createSpecDocument(parsed.name, parsed.createOptions, parsed.versionToWrite);
}

function merge(object: any, patch: any) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete object[key];
    else if (typeof value !== 'object' || Array.isArray(value)) object[key] = value;
    else merge(object[key] ??= {}, value);
  }
}

function cluster(onPodRead?: () => void) {
  const store = new Map<string, any>();
  let revision = 0;
  let fail: string | undefined;
  const request = vi.fn(async (resource: string, options: KubernetesRequest = {}) => {
    const { name, method = 'GET' } = options;
    if (resource === 'pods' && method === 'GET') onPodRead?.();
    const body = options.body as any;
    const key = resource + '/' + (name ?? body?.metadata.name);
    if (fail === method + ' ' + resource) {
      fail = undefined;
      throw new KubernetesApiError(503);
    }
    if (!name && method === 'GET') {
      return { items: structuredClone([...store].filter(([k]) => k.startsWith(resource + '/')).map(([, v]) => v)) };
    }
    const existing = store.get(key);
    if (method === 'POST') {
      if (existing) throw new KubernetesApiError(409);
      expect(body.metadata.namespace).toBe('games');
      store.set(key, structuredClone(body));
      store.get(key).metadata.uid = 'uid-' + ++revision;
    } else {
      if (!existing) throw new KubernetesApiError(404);
      if (method === 'GET') return structuredClone(existing);
      if (method === 'DELETE') {
        expect(body.preconditions).toEqual({ uid: existing.metadata.uid, resourceVersion: existing.metadata.resourceVersion });
        store.delete(key);
        return {};
      }
      if (body.metadata.resourceVersion !== existing.metadata.resourceVersion) throw new KubernetesApiError(409);
      merge(existing, body);
    }
    store.get(key).metadata.resourceVersion = String(++revision);
    return structuredClone(store.get(key));
  });
  const client: KubernetesClient = { namespace: 'games', logs: vi.fn(), request: request as KubernetesClient['request'] };
  return {
    repo: new KubernetesServerSpecRepository(client, { domain: 'play.test', storageClass: 'my-longhorn', worldSize: '4Gi' }),
    store, failNext: (op: string) => { fail = op; }, request,
  };
}

describe('Kubernetes ServerSpec', () => {
  it.each([false, true])('rechecks a detached PVC by identity after Pod termination (replaced=%s)', async replaced => {
    const key = 'persistentvolumeclaims/' + kubernetesWorldClaim('alpha');
    const { repo, store } = cluster(() => {
      const meta = store.get(key).metadata;
      meta.resourceVersion = 'detached';
      if (replaced) meta.uid = 'different';
    });
    await repo.write(doc(), { create: true });
    store.delete('statefulsets/mc-alpha');
    if (replaced) {
      await expect(repo.delete('alpha')).rejects.toMatchObject({ code: 'conflict' });
      expect(store.has('secrets/mc-alpha')).toBe(true);
    } else {
      await expect(repo.delete('alpha')).resolves.toMatchObject({ keptWorld: 'alpha' });
      expect(store.get(key).metadata.labels[owner]).toBeUndefined();
    }
  });

  it('creates independent routed workloads at zero with RWO data, secret references and no tokens', async () => {
    const { repo, store } = cluster();
    const alpha = doc();
    alpha.routing.customHostnames = ['other.example'];
    await repo.write(alpha, { create: true });
    await repo.write(doc('beta'), { create: true });
    expect(await repo.list()).toEqual([{ name: 'alpha' }, { name: 'beta' }]);
    const claim = kubernetesWorldClaim('alpha');
    const pvc = store.get('persistentvolumeclaims/' + claim);
    expect(pvc.spec).toMatchObject({ storageClassName: 'my-longhorn', resources: { requests: { storage: '4Gi' } }, accessModes: ['ReadWriteOnce'] });
    expect(pvc.metadata.ownerReferences).toBeUndefined();
    const sts = store.get('statefulsets/mc-alpha');
    expect(sts.spec).toMatchObject({ replicas: 0, serviceName: 'mc-alpha', updateStrategy: { type: 'OnDelete' } });
    const pod = sts.spec.template.spec;
    expect(pod.automountServiceAccountToken).toBe(false);
    expect(pod.volumes[0].persistentVolumeClaim.claimName).toBe(claim);
    const container = pod.containers[0];
    expect(container.image).toBe('itzg/minecraft-server:java21');
    expect(container.readinessProbe.exec.command).toEqual(['mc-health']);
    expect(container.env).toContainEqual({ name: 'RCON_PASSWORD', valueFrom: { secretKeyRef: { name: 'mc-alpha', key: 'RCON_PASSWORD' } } });
    const secret = store.get('secrets/mc-alpha').data.RCON_PASSWORD;
    expect(secret.length).toBeGreaterThan(30);
    expect(JSON.stringify([sts, store.get('configmaps/mc-alpha')])).not.toContain(secret);
    expect(store.get('services/mc-alpha').metadata.annotations[hostKey]).toBe('alpha.play.test,other.example');
    expect(store.get('services/mc-beta').metadata.annotations[hostKey]).toBe('beta.play.test');
    expect((await repo.load('alpha'))?.document.world.storage).toBe('data');
    await expect(repo.write(alpha, { create: true })).rejects.toMatchObject({ code: 'already_exists' });
  });

  it('retries interrupted reconciliation without replacing credentials, claim or running replica', async () => {
    const { repo, failNext, store } = cluster();
    failNext('POST services');
    await expect(repo.write(doc(), { create: true })).rejects.toMatchObject({ status: 503 });
    const password = store.get('secrets/mc-alpha').data.RCON_PASSWORD;
    await repo.write(doc(), { create: true });
    const live = store.get('statefulsets/mc-alpha');
    live.spec.replicas = 1;
    const current = (await repo.load('alpha'))!;
    current.document.routing.customHostnames = ['now.test'];
    await repo.write(current.document, { expectedRevision: current.revision });
    expect(live.spec.replicas).toBe(1);
    expect(store.get('secrets/mc-alpha').data.RCON_PASSWORD).toBe(password);
    expect(live.metadata.annotations[hostKey]).toBe('alpha.play.test,now.test');
    await expect(repo.write(current.document, { expectedRevision: current.revision })).rejects.toMatchObject({ code: 'conflict' });
    const after = (await repo.load('alpha'))!;
    const updates = await Promise.allSettled([1, 2].map(i =>
      repo.write({ ...after.document, env: { MOTD: String(i) } }, { expectedRevision: after.revision })));
    expect(updates.filter(x => x.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects aliases, secret values, duplicate assignment and changed claim ownership', async () => {
    const { repo, store } = cluster();
    await repo.write(doc(), { create: true });
    const beta = doc('beta');
    beta.routing.customHostnames = ['ALPHA.play.test'];
    await expect(repo.write(beta, { create: true })).rejects.toMatchObject({ code: 'conflict' });
    await expect(repo.write({ ...doc('beta'), env: { RCON_PASSWORD: 'hidden' } }, { create: true })).rejects.toMatchObject({ code: 'invalid_spec' });
    await expect(repo.write(doc('beta', 'alpha'), { create: true })).rejects.toMatchObject({ code: 'conflict' });
    expect(store.has('configmaps/mc-beta')).toBe(false);
    store.get('persistentvolumeclaims/' + kubernetesWorldClaim('alpha')).metadata.uid = 'foreign';
    await expect(repo.delete('alpha', { dryRun: true })).rejects.toMatchObject({ code: 'conflict' });
    expect(store.has('services/mc-alpha')).toBe(true);
  });

  it('refuses collisions in a different namespace and missing storage', async () => {
    const { repo, store } = cluster();
    await repo.write(doc(), { create: true });
    const service = store.get('services/mc-alpha');
    service.metadata.namespace = 'foreign';
    await expect(repo.delete('alpha', { dryRun: true })).rejects.toMatchObject({ code: 'conflict' });
    service.metadata.namespace = 'games';
    store.delete('persistentvolumeclaims/' + kubernetesWorldClaim('alpha'));
    await expect(repo.write((await repo.load('alpha'))!.document)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('preserves the claim on deletion and retry, then reassigns it without changing identity', async () => {
    const { repo, store, failNext } = cluster();
    await repo.write(doc(), { create: true });
    const claim = store.get('persistentvolumeclaims/' + kubernetesWorldClaim('alpha'));
    const uid = claim.metadata.uid;
    await expect(repo.delete('alpha', { deleteWorld: true })).rejects.toMatchObject({ code: 'invalid_spec' });
    await repo.delete('alpha', { dryRun: true });
    expect(claim.metadata.labels[owner]).toBe('alpha');
    store.delete('statefulsets/mc-alpha');
    failNext('DELETE configmaps');
    await expect(repo.delete('alpha')).rejects.toMatchObject({ status: 503 });
    await repo.delete('alpha', { dryRun: true });
    expect(await repo.delete('alpha')).toMatchObject({ keptWorld: 'alpha' });
    expect(store.size).toBe(1);
    expect(claim.metadata.labels[owner]).toBeUndefined();
    await repo.write(doc('beta', 'alpha'), { create: true });
    expect(claim.metadata.uid).toBe(uid);
    expect(claim.metadata.labels[owner]).toBe('beta');
  });
});

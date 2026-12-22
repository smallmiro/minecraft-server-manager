import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import { WorldNameParamsSchema, type WorldNameParams } from '../schemas/world.js';

export function clusterMaps(app: FastifyInstance) {
  const { operationHistory, mapOrigin } = app.container;
  if (!operationHistory || !mapOrigin) return;
  const latest = async (world: string) => (await operationHistory()).find(job =>
    job.world === world && job.action === 'map' && job.status === 'succeeded');
  const schema = { tags: ['worlds'], params: WorldNameParamsSchema };
  app.get<{ Params: WorldNameParams }>('/api/worlds/:name/map/status', { schema }, async ({ params }) => {
    const job = await latest(params.name);
    return { rendered: !!job, maps: job?.result?.maps ?? [], lastModified: job?.createdAt };
  });
  app.get<{ Params: WorldNameParams & { '*': string } }>('/api/worlds/:name/map/web/*', {
    schema: { tags: ['worlds'] },
  }, async ({ params }, reply) => {
    const { name } = params;
    const parts = (params['*'] || 'index.html').split('/');
    if (!/^[a-zA-Z0-9_-]+$/.test(name) || parts.some(part => !part || part.startsWith('.') || part.includes('\\'))) {
      return reply.code(404).send();
    }
    const job = await latest(name);
    if (!job || !/^[a-z0-9-]+$/.test(job.id)) return reply.code(404).send();
    const path = [name, job.id, ...parts].map(encodeURIComponent).join('/');
    const file = await fetch(mapOrigin + '/' + path, { redirect: 'error', signal: AbortSignal.timeout(60000) })
      .catch(() => undefined);
    if (!file?.ok || !file.body) {
      await file?.body?.cancel();
      return reply.code(file?.status === 404 ? 404 : 503).send();
    }
    return reply.type(file.headers.get('content-type') ?? 'application/octet-stream')
      .send(Readable.fromWeb(file.body as import('node:stream/web').ReadableStream));
  });
}

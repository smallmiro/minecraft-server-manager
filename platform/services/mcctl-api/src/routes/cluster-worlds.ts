import { clusterMaps } from './cluster-maps.js';
import { archiveRunner } from './archive-jobs.js';
import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AuditActionEnum, SERVER_NAME_PATTERN, WORLD_NAME_PATTERN, ServerSpecError, WorldAssignmentError,
  RuntimeUnavailableError, type KubernetesWorldJobInput, type KubernetesWorldJobResult,
} from '@minecraft-docker/shared';
import { managementActor } from '../lib/management-client.js';
import { writeAuditLog } from '../services/audit-log-service.js';
import {
  AssignWorldRequestSchema, AssignWorldResponseSchema, ReleaseWorldResponseSchema,
  WorldDetailResponseSchema, WorldListResponseSchema, WorldNameParamsSchema,
  type AssignWorldRequest, type WorldNameParams,
} from '../schemas/world.js';

const dnsLabel = Type.String({ pattern: '^[a-z0-9]([-a-z0-9]*[a-z0-9])?$', maxLength: 63 });
const JobSchema = Type.Object({
  id: Type.String({ pattern: '^[a-z0-9]([-a-z0-9]*[a-z0-9])?$', maxLength: 40 }),
  action: Type.Union([Type.Literal('inspect'), Type.Literal('migrate'), Type.Literal('backup'), Type.Literal('restore'), Type.Literal('map')]),
  world: Type.String({ pattern: WORLD_NAME_PATTERN.source, maxLength: 128 }),
  sourceServer: Type.Optional(Type.String({ pattern: SERVER_NAME_PATTERN.source })),
  sourceClaim: Type.Optional(dnsLabel),
  stop: Type.Optional(Type.Boolean()),
  backupId: Type.Optional(dnsLabel),
  confirm: Type.Optional(Type.Boolean()),
  retry: Type.Optional(Type.Boolean()),
});

async function handle(reply: FastifyReply, task: () => Promise<unknown>) {
  try {
    return await task();
  } catch (error) {
    if (error instanceof RuntimeUnavailableError) {
      return reply.code(503).header('Retry-After', '5').send({ error: 'ServiceUnavailable', message: 'Cannot access cluster resources' });
    }
    if (error instanceof ServerSpecError || error instanceof WorldAssignmentError) {
      const status = ['not_found', 'server_not_found'].includes(error.code) ? 404
        : ['invalid_spec', 'invalid_world'].includes(error.code) ? 400 : 409;
      return reply.code(status).send({ error: error.code, message: error.message });
    }
    throw error;
  }
}

function audit(request: FastifyRequest, action: AuditActionEnum, name: string, details: Record<string, string>) {
  return writeAuditLog({ action, actor: managementActor(request), targetType: 'world',
    targetName: name, details, status: 'success', errorMessage: null });
}

export function clusterWorldRoutes(app: FastifyInstance) {
  const jobs = app.container.worldJobs;
  if (!jobs) return;
  const tags = ['worlds'];
  const submit = archiveRunner(app);
  clusterMaps(app);
  if (app.container.operationHistory) {
    app.get('/api/worlds/jobs/history', { schema: { tags } }, async (_, reply) =>
      handle(reply, async () => ({ jobs: await app.container.operationHistory!() })));
  }
  const list = async () => (await jobs.listWorlds()).map(item => ({
    name: item.world, path: 'pvc://' + item.claim, isLocked: item.locked,
    lockedBy: item.locked ? item.server ?? 'Job' : undefined,
    size: 'unknown', servers: item.server ? [item.server] : [],
  }));

  app.get('/api/worlds', { schema: { tags, response: { 200: WorldListResponseSchema } } }, async (_, reply) =>
    handle(reply, async () => {
      const worlds = await list();
      return { worlds, total: worlds.length };
    }));

  app.get<{ Params: WorldNameParams }>('/api/worlds/:name', {
    schema: { tags, params: WorldNameParamsSchema, response: { 200: WorldDetailResponseSchema } },
  }, async ({ params }, reply) => handle(reply, async () => {
    const world = (await list()).find(item => item.name === params.name);
    if (!world) throw new ServerSpecError('not_found', 'World not found');
    return { world };
  }));

  app.post<{ Params: WorldNameParams; Body: AssignWorldRequest }>('/api/worlds/:name/assign', {
    schema: { tags, params: WorldNameParamsSchema, body: AssignWorldRequestSchema, response: { 200: AssignWorldResponseSchema } },
  }, async (request, reply) => handle(reply, async () => {
    const worldName = request.params.name;
    const { serverName } = request.body;
    await app.container.worldAssignmentPort().assign(worldName, serverName);
    await audit(request, AuditActionEnum.WORLD_ASSIGN, worldName, { serverName });
    return { success: true, worldName, serverName };
  }));

  app.post<{ Params: WorldNameParams }>('/api/worlds/:name/release', {
    schema: { tags, params: WorldNameParamsSchema, response: { 200: ReleaseWorldResponseSchema } },
  }, async (request, reply) => handle(reply, async () => {
    const worldName = request.params.name;
    const { server, fallback } = await app.container.worldAssignmentPort().release(worldName);
    await audit(request, AuditActionEnum.WORLD_RELEASE, worldName, { server });
    return { success: true, worldName, previousServer: server, fallbackWorld: fallback };
  }));

  app.post<{ Body: Static<typeof JobSchema> }>('/api/worlds/jobs', {
    schema: { tags, summary: 'Run an offline world operation. Repeat the same ID to poll.', body: JobSchema },
  }, async (request, reply) => handle(reply, async () => {
    const { id, action, world, sourceServer, sourceClaim, confirm, retry } = request.body;
    if (action === 'backup' || action === 'restore' || action === 'map') {
      if (!app.container.archivesEnabled || (action === 'map' && !app.container.mapOrigin)) {
        return reply.code(501).send({ error: 'UnsupportedCapability', message: 'Archive service is not configured' });
      }
      const { stop, backupId } = request.body;
      if (action === 'restore' && (!confirm || !backupId)) {
        throw new ServerSpecError('invalid_spec', 'Specify the backup ID and confirm restoration');
      }
      const result = await submit({ id, action, world, ...(stop && { stop }), ...(retry && { retry }),
        ...(action === 'restore' && { backupId }) });
      if (result.status === 'running') reply.code(202);
      return result;
    }
    if (!sourceClaim || !sourceServer) throw new ServerSpecError('invalid_spec', 'Specify the staged source');
    if (action === 'migrate' && !confirm) throw new ServerSpecError('invalid_spec', 'Review the source and confirm migration');
    const input: KubernetesWorldJobInput = { action, world, sourceServer, sourceClaim,
      id: action === 'inspect' ? id + '-inspect' : id, ...(retry && { retry }) };
    if (action === 'migrate') {
      const check = await jobs.run({ ...input, action: 'inspect', id: id + '-inspect' });
      if (check.status !== 'succeeded') {
        if (check.status === 'running') reply.code(202);
        return check;
      }
      const conflicts = check.result?.conflicts;
      if (!Array.isArray(conflicts) || conflicts.length) {
        throw new ServerSpecError('conflict', 'Resolve source conflicts before migrating');
      }
    }
    const result: KubernetesWorldJobResult = await jobs.run(input);
    if (result.status === 'running') reply.code(202);
    return result;
  }));
}

import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { Type } from '@sinclair/typebox';
import {
  ConfigSnapshotSchema,
  ListSnapshotsQuerySchema,
  ListSnapshotsResponseSchema,
  type ListSnapshotsQuery,
  SnapshotDiffParamsSchema,
  SnapshotDiffResponseSchema,
  ErrorResponseSchema,
  type SnapshotDiffParams,
} from '../schemas/config-snapshot.js';
import {
  diffSnapshots,
  getSnapshotById,
} from '../services/config-snapshot-service.js';

// Route generic interface
interface DiffRoute {
  Params: SnapshotDiffParams;
}

/**
 * Config snapshot diff route plugin
 * Separate from server-scoped routes because diff compares across snapshots
 */
const configSnapshotDiffPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // The external CLI knows a snapshot ID but has no local server index.
  fastify.get<{ Querystring: ListSnapshotsQuery }>('/api/config-snapshots', {
    schema: {
      tags: ['config-snapshots'],
      description: 'List snapshots across all servers',
      querystring: ListSnapshotsQuerySchema,
      response: { 200: ListSnapshotsResponseSchema, 500: ErrorResponseSchema },
    },
  }, async (request, reply) => {
    const { limit, offset } = request.query;
    const useCase = fastify.container.configSnapshotUseCase();
    try {
      const entries = await useCase.list(undefined, limit, offset);
      return reply.send({ snapshots: entries.map(entry => entry.toJSON()), total: await useCase.count() });
    } catch {
      return reply.code(500).send({ error: 'InternalServerError', message: 'Failed to list config snapshots' });
    }
  });

  fastify.get<{ Params: { id: string } }>('/api/config-snapshots/:id', {
    schema: {
      tags: ['config-snapshots'],
      description: 'Resolve a snapshot ID and its owning server',
      params: Type.Object({ id: Type.String() }),
      response: { 200: ConfigSnapshotSchema, 404: ErrorResponseSchema, 500: ErrorResponseSchema },
    },
  }, async (request, reply) => {
    try {
      const entry = await fastify.container.configSnapshotUseCase().findById(request.params.id);
      if (!entry) return reply.code(404).send({ error: 'NotFound', message: 'Snapshot not found' });
      return reply.send(entry.toJSON());
    } catch {
      return reply.code(500).send({ error: 'InternalServerError', message: 'Failed to resolve snapshot' });
    }
  });

  /**
   * GET /api/config-snapshots/:id1/diff/:id2
   * Compare two config snapshots
   */
  fastify.get<DiffRoute>('/api/config-snapshots/:id1/diff/:id2', {
    schema: {
      description: 'Compare two config snapshots and show differences',
      tags: ['config-snapshots'],
      params: SnapshotDiffParamsSchema,
      response: {
        200: SnapshotDiffResponseSchema,
        404: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<DiffRoute>, reply: FastifyReply) => {
    const { id1, id2 } = request.params;

    try {
      // Verify both snapshots exist
      const snap1 = await getSnapshotById(id1);
      if (!snap1) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Config snapshot '${id1}' not found`,
        });
      }

      const snap2 = await getSnapshotById(id2);
      if (!snap2) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Config snapshot '${id2}' not found`,
        });
      }

      const diff = await diffSnapshots(id1, id2);
      return reply.send(diff.toJSON());
    } catch (error) {
      fastify.log.error(error, 'Failed to diff config snapshots');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to compare config snapshots',
      });
    }
  });
};

export default fp(configSnapshotDiffPlugin, {
  name: 'config-snapshot-diff-routes',
  fastify: '5.x',
});

export { configSnapshotDiffPlugin };

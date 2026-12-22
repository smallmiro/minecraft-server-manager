import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { hasManagementKey, managementActor } from '../lib/management-client.js';
import {
  CliAuditRequestSchema,
  type CliAuditRequest,
  AuditLogListQuerySchema,
  AuditLogIdParamsSchema,
  AuditLogPurgeRequestSchema,
  AuditLogListResponseSchema,
  AuditLogStatsResponseSchema,
  AuditLogDetailResponseSchema,
  AuditLogPurgeResponseSchema,
  ErrorResponseSchema,
  type AuditLogListQuery,
  type AuditLogIdParams,
  type AuditLogPurgeRequest,
} from '../schemas/audit-log.js';
import {
  getAuditLogs,
  getAuditLogStats,
  getAuditLogById,
  purgeAuditLogs,
  persistAuditLog,
  writeAuditLog,
  subscribeAuditLogs,
  getAuditLogRepository,
} from '../services/audit-log-service.js';
import { AuditActionEnum } from '@minecraft-docker/shared';
import { openSse } from '../lib/sse.js';

// Route generic interfaces
interface ListRoute {
  Querystring: AuditLogListQuery;
}

interface DetailRoute {
  Params: AuditLogIdParams;
}

interface PurgeRoute {
  Body: AuditLogPurgeRequest;
}

/**
 * Audit log routes plugin
 * Provides REST API for audit log management
 */
const auditLogsPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.post<{ Body: CliAuditRequest }>('/api/audit-logs', {
    schema: {
      description: 'Record an authenticated CLI action',
      tags: ['audit-logs'],
      body: CliAuditRequestSchema,
      response: {
        204: { type: 'null' },
        400: ErrorResponseSchema,
        401: ErrorResponseSchema,
        403: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    if (!hasManagementKey(request)) {
      return reply.code(403).send({ error: 'Forbidden', message: 'CLI audit recording requires API key authentication' });
    }
    const { action, targetType, targetName, details, status, errorMessage } = request.body;
    try {
      await persistAuditLog(fastify.container.auditLogRepository(), {
        actor: 'cli:remote', action, targetType, targetName, details, status, errorMessage,
      });
      return reply.code(204).send();
    } catch {
      return reply.code(500).send({ error: 'InternalServerError', message: 'Failed to record CLI audit entry' });
    }
  });

  /**
   * GET /api/audit-logs
   * List audit logs with filtering and pagination
   */
  fastify.get<ListRoute>('/api/audit-logs', {
    schema: {
      description: 'List audit logs with filtering and pagination',
      tags: ['audit-logs'],
      querystring: AuditLogListQuerySchema,
      response: {
        200: AuditLogListResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<ListRoute>, reply: FastifyReply) => {
    try {
      const data = await getAuditLogs(request.query);
      return reply.send(data);
    } catch (error) {
      fastify.log.error(error, 'Failed to list audit logs');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to list audit logs',
      });
    }
  });

  /**
   * GET /api/audit-logs/stats
   * Get audit log statistics
   */
  fastify.get('/api/audit-logs/stats', {
    schema: {
      description: 'Get audit log statistics',
      tags: ['audit-logs'],
      response: {
        200: AuditLogStatsResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const data = await getAuditLogStats();
      return reply.send(data);
    } catch (error) {
      fastify.log.error(error, 'Failed to get audit log stats');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to get audit log statistics',
      });
    }
  });

  /**
   * GET /api/audit-logs/stream
   * Server-Sent Events stream for real-time audit log updates
   */
  fastify.get('/api/audit-logs/stream', {
    schema: {
      description: 'Real-time audit log stream (SSE)',
      tags: ['audit-logs'],
      response: {
        200: { type: 'string', description: 'SSE event stream' },
      },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const stream = openSse(request, reply, { 'Access-Control-Allow-Origin': '*' });
    if (!stream) return reply;

    stream.send('connected', { timestamp: new Date().toISOString() });

    // Subscribe to new audit log events
    stream.onClose(subscribeAuditLogs((log) => stream.send('audit-log', log)));

    // Clients listen for this heartbeat event (openSse's comment heartbeat is not an event)
    const heartbeat = setInterval(() => {
      stream.send('heartbeat', { timestamp: new Date().toISOString() });
    }, 30000);
    stream.onClose(() => clearInterval(heartbeat));

    // Don't return - keep connection open for SSE
    return;
  });

  /**
   * GET /api/audit-logs/:id
   * Get single audit log entry with related logs
   */
  fastify.get<DetailRoute>('/api/audit-logs/:id', {
    schema: {
      description: 'Get single audit log entry with related logs',
      tags: ['audit-logs'],
      params: AuditLogIdParamsSchema,
      response: {
        200: AuditLogDetailResponseSchema,
        404: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<DetailRoute>, reply: FastifyReply) => {
    const { id } = request.params;

    try {
      const data = await getAuditLogById(id);

      if (!data) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Audit log entry '${id}' not found`,
        });
      }

      return reply.send(data);
    } catch (error) {
      fastify.log.error(error, 'Failed to get audit log detail');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to get audit log detail',
      });
    }
  });

  /**
   * DELETE /api/audit-logs
   * Purge old audit log entries (admin only)
   */
  fastify.delete<PurgeRoute>('/api/audit-logs', {
    schema: {
      description: 'Purge old audit log entries (admin only)',
      tags: ['audit-logs'],
      body: AuditLogPurgeRequestSchema,
      response: {
        200: AuditLogPurgeResponseSchema,
        400: ErrorResponseSchema,
        403: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<PurgeRoute>, reply: FastifyReply) => {
    try {
      // Kubernetes exposes the management endpoint externally. Neither client labels
      // nor a caller-provided role authorize deletion across that boundary.
      const allowed = process.env.MCCTL_RUNTIME === 'kubernetes'
        ? hasManagementKey(request) && process.env.AUTH_CLI_AUDIT_PURGE === 'true'
        : request.headers['x-role'] === 'admin';
      if (!allowed) {
        return reply.code(403).send({
          error: 'Forbidden',
          message: 'Admin access required for audit log purge',
        });
      }

      const { before, dryRun = false } = request.body;

      // Validate date
      const beforeDate = new Date(before);
      if (isNaN(beforeDate.getTime())) {
        return reply.code(400).send({
          error: 'BadRequest',
          message: 'Invalid date format for "before" parameter',
        });
      }

      const data = await purgeAuditLogs(before, dryRun);

      if (!dryRun && data.deleted > 0) {
        await writeAuditLog({
          action: AuditActionEnum.AUDIT_PURGE,
          actor: managementActor(request),
          targetType: 'system',
          targetName: 'audit-logs',
          details: { before, deleted: data.deleted },
          status: 'success',
        });
      }

      return reply.send(data);
    } catch (error) {
      await writeAuditLog({
        action: AuditActionEnum.AUDIT_PURGE,
        actor: managementActor(request),
        targetType: 'system',
        targetName: 'audit-logs',
        details: { before: request.body?.before, dryRun: request.body?.dryRun },
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
      fastify.log.error(error, 'Failed to purge audit logs');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to purge audit logs',
      });
    }
  });
};

export default fp(auditLogsPlugin, {
  name: 'audit-logs-routes',
  fastify: '5.x',
});

export { auditLogsPlugin };

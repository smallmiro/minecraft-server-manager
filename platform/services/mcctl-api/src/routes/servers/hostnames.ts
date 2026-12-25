import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { managementActor } from '../../lib/management-client.js';
import { join } from 'path';
import {
  serverExistsAsync,
  invalidateContainerStates,
  AuditActionEnum,
  getServerPlayitDomain,
  resolvePlayitDomain,
  ServerName,
  ServerSpecError,
} from '@minecraft-docker/shared';
import { writeAuditLog } from '../../services/audit-log-service.js';
import {
  ApplyHostnamesResponseSchema,
  HostnameResponseSchema,
  UpdateCustomHostnamesRequestSchema,
  UpdateHostnamesResponseSchema,
  type UpdateCustomHostnamesRequest,
} from '../../schemas/hostname.js';
import { ErrorResponseSchema, ServerNameParamsSchema, type ServerNameParams } from '../../schemas/server.js';
import { config } from '../../config/index.js';
import { createHostnameService } from '../../services/HostnameService.js';
import { serverSpecFailure } from '../../lib/server-spec.js';
import { clusterSettings } from './cluster-settings.js';

// ============================================================
// Types
// ============================================================

interface GetHostnamesRoute {
  Params: ServerNameParams;
}

interface UpdateHostnamesRoute {
  Params: ServerNameParams;
  Body: UpdateCustomHostnamesRequest;
}

// ============================================================
// Plugin Definition
// ============================================================

/**
 * Server hostname routes plugin
 * Provides REST API for hostname/domain management
 */
const hostnamesPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const hostnameService = createHostnameService(config.mcctlRoot);

  /**
   * GET /api/servers/:name/hostnames
   * Get server hostnames with system/custom classification
   */
  fastify.get<GetHostnamesRoute>('/api/servers/:name/hostnames', {
    schema: {
      description: 'Get server hostnames with system/custom classification',
      tags: ['servers', 'hostnames'],
      params: ServerNameParamsSchema,
      response: {
        200: HostnameResponseSchema,
        404: ErrorResponseSchema,
        409: ErrorResponseSchema,
        503: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<GetHostnamesRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return clusterSettings(request, reply, name, { kind: 'hostnames' });
    }

    try {
      if (!(await serverExistsAsync(name))) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Server '${name}' not found`,
        });
      }

      if (!hostnameService.composeExists(name)) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Docker compose file for server '${name}' not found`,
        });
      }

      const data = hostnameService.getHostnames(name);

      return reply.send({
        serverName: data.serverName,
        hostnames: data.hostnames,
        systemHostnames: data.systemHostnames,
        customHostnames: data.customHostnames,
      });
    } catch (error) {
      fastify.log.error(error, 'Failed to get server hostnames');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to get server hostnames',
      });
    }
  });

  /**
   * PUT /api/servers/:name/hostnames
   * Update custom hostnames (replaces all custom hostnames)
   */
  fastify.put<UpdateHostnamesRoute>('/api/servers/:name/hostnames', {
    schema: {
      description: 'Update custom hostnames for a server (replaces all custom hostnames)',
      tags: ['servers', 'hostnames'],
      params: ServerNameParamsSchema,
      body: UpdateCustomHostnamesRequestSchema,
      response: {
        200: UpdateHostnamesResponseSchema,
        503: ErrorResponseSchema,
        400: ErrorResponseSchema,
        404: ErrorResponseSchema,
        409: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<UpdateHostnamesRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    const { customHostnames } = request.body;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return clusterSettings(request, reply, name, { kind: 'hostnames', hosts: customHostnames });
    }

    try {
      if (!(await serverExistsAsync(name))) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Server '${name}' not found`,
        });
      }

      if (!hostnameService.composeExists(name)) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Docker compose file for server '${name}' not found`,
        });
      }

      // Read previous hostnames for audit trail
      const previousData = hostnameService.getHostnames(name);
      const previousCustom = previousData.customHostnames;

      // PLAYIT_DOMAIN follows the edit of the listed hosts; both change in server.yaml (#675)
      const serversDir = join(config.mcctlRoot, 'servers');
      const currentPlayit = getServerPlayitDomain(name, serversDir);
      const nextCustom = customHostnames.map((h) => h.trim().toLowerCase());
      const playitDomain = resolvePlayitDomain(currentPlayit, previousCustom, nextCustom);
      const data = await hostnameService.updateCustomHostnames(name, customHostnames, playitDomain);

      await writeAuditLog({
        action: AuditActionEnum.SERVER_HOSTNAME_UPDATE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: {
          previous: previousCustom,
          updated: data.customHostnames,
        },
        status: 'success',
      });

      fastify.log.info({
        server: name,
        customHostnames: data.customHostnames,
      }, 'Server hostnames updated');

      return reply.send({
        success: true,
        serverName: data.serverName,
        hostnames: data.hostnames,
        systemHostnames: data.systemHostnames,
        customHostnames: data.customHostnames,
        recreateRequired: true,
        playitDomain,
      });
    } catch (error) {
      await writeAuditLog({
        action: AuditActionEnum.SERVER_HOSTNAME_UPDATE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: { customHostnames },
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
      if (error instanceof ServerSpecError) {
        const failure = serverSpecFailure(error);
        return reply.code(failure.status).send(failure.body);
      }
      if (error instanceof Error && (
        error.message.includes('Duplicate') ||
        error.message.includes('Invalid') ||
        error.message.includes('Cannot use') ||
        error.message.includes('must be between')
      )) {
        return reply.code(400).send({
          error: 'BadRequest',
          message: error.message,
        });
      }

      fastify.log.error(error, 'Failed to update server hostnames');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to update server hostnames',
      });
    }
  });

  /**
   * POST /api/servers/:name/hostnames/apply (#671)
   * mc-router reads hosts from container labels, fixed at creation: recreate
   * the container from the saved compose. A running server restarts (players
   * are disconnected); a stopped one stays stopped.
   */
  fastify.post<GetHostnamesRoute>('/api/servers/:name/hostnames/apply', {
    schema: {
      description: 'Reconcile routing in Kubernetes or recreate the server container in Docker Compose',
      tags: ['servers', 'hostnames'],
      params: ServerNameParamsSchema,
      response: {
        200: ApplyHostnamesResponseSchema,
        400: ErrorResponseSchema,
        409: ErrorResponseSchema,
        503: ErrorResponseSchema,
        404: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<GetHostnamesRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return clusterSettings(request, reply, name, { kind: 'apply' });
    }
    if (!(await serverExistsAsync(name))) {
      return reply.code(404).send({ error: 'NotFound', message: `Server '${name}' not found` });
    }

    const result = await fastify.container.containerRuntime().recreate(ServerName.fromExisting(name));
    invalidateContainerStates();
    const errorMessage = result.success ? null : [result.error, result.stderr].filter(Boolean).join(': ') || 'Unknown error';
    await writeAuditLog({
      action: AuditActionEnum.SERVER_HOSTNAME_UPDATE,
      actor: managementActor(request),
      targetType: 'server',
      targetName: name,
      details: { applied: true },
      status: result.success ? 'success' : 'failure',
      ...(errorMessage && { errorMessage }),
    });
    if (errorMessage) {
      fastify.log.error({ server: name, error: errorMessage }, 'Failed to apply server hostnames');
      return reply.code(500).send({ error: 'InternalServerError', message: `Failed to recreate the container: ${errorMessage}` });
    }
    return reply.send({ success: true, serverName: name });
  });
};

// ============================================================
// Export
// ============================================================

export default fp(hostnamesPlugin, {
  name: 'server-hostname-routes',
  fastify: '5.x',
});

export { hostnamesPlugin };

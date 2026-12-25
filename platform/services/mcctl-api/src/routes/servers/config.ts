import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { managementActor } from '../../lib/management-client.js';
import { join, relative } from 'path';
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync } from 'fs';
import {
  serverExistsAsync,
  getContainerStatusAsync,
  invalidateContainerStates,
  AuditActionEnum,
  WORLD_NAME_PATTERN,
  WorldAssignmentError,
  ServerSpecError,
  ProxyProtocolError,
  setServerProxyProtocol,
  supportsProxyProtocol,
  proxyProtocolTypeMessage,
} from '@minecraft-docker/shared';
import { EnvValueError } from '@minecraft-docker/shared/utils';
import { writeAuditLog } from '../../services/audit-log-service.js';
import {
  ServerConfigResponseSchema,
  UpdateServerConfigRequestSchema,
  UpdateServerConfigResponseSchema,
  WorldResetResponseSchema,
  type UpdateServerConfigRequest,
} from '../../schemas/config.js';
import { ErrorResponseSchema, ServerNameParamsSchema, type ServerNameParams } from '../../schemas/server.js';
import { config } from '../../config/index.js';
import { resolveInside } from '../../lib/safe-path.js';
import { createConfigService } from '../../services/ConfigService.js';
import { worldFailure } from '../../lib/world-use-case.js';
import { serverSpecFailure, serverSpecRepositories } from '../../lib/server-spec.js';
import { sendRuntimeUnavailable } from '../../lib/runtime-unavailable.js';
import { clusterSettings } from './cluster-settings.js';

// ============================================================
// Types
// ============================================================

interface GetConfigRoute {
  Params: ServerNameParams;
}

interface UpdateConfigRoute {
  Params: ServerNameParams;
  Body: UpdateServerConfigRequest;
}

interface WorldResetRoute {
  Params: ServerNameParams;
}

// ============================================================
// Plugin Definition
// ============================================================

/**
 * Server configuration routes plugin
 * Provides REST API for server configuration management
 */
const configPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const configService = createConfigService(config.mcctlRoot);

  /**
   * GET /api/servers/:name/config
   * Get server configuration
   */
  fastify.get<GetConfigRoute>('/api/servers/:name/config', {
    schema: {
      description: 'Get server configuration from the selected runtime',
      tags: ['servers', 'config'],
      params: ServerNameParamsSchema,
      response: {
        200: ServerConfigResponseSchema,
        404: ErrorResponseSchema,
        409: ErrorResponseSchema,
        503: ErrorResponseSchema,
        500: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<GetConfigRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return clusterSettings(request, reply, name, { kind: 'config' });
    }

    try {
      // Check if server exists
      if (!(await serverExistsAsync(name))) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Server '${name}' not found`,
        });
      }

      // Check if config exists
      if (!configService.configExists(name)) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Configuration for server '${name}' not found`,
        });
      }

      const serverConfig = configService.getConfig(name);

      // PROXY protocol lives in server.yaml; a spec that cannot be read must not fail the GET
      let proxy: { proxyProtocol: boolean; proxyProtocolSupported: boolean } | undefined;
      try {
        const loaded = await serverSpecRepositories.create(config.mcctlRoot).load(name);
        if (loaded) {
          proxy = {
            proxyProtocol: loaded.document.routing.proxyProtocol === true,
            proxyProtocolSupported: supportsProxyProtocol(loaded.document.type),
          };
        }
      } catch (error) {
        fastify.log.warn(error, 'Could not read server spec for proxyProtocol');
      }

      return reply.send({
        config: serverConfig,
        ...proxy,
      });
    } catch (error) {
      fastify.log.error(error, 'Failed to get server configuration');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to get server configuration',
      });
    }
  });

  /**
   * PATCH /api/servers/:name/config
   * Update server configuration
   */
  fastify.patch<UpdateConfigRoute>('/api/servers/:name/config', {
    schema: {
      description: 'Update server configuration in config.env. `proxyProtocol` (PROXY protocol, real player IPs) is stored in server.yaml and applied after the pure checks (400 bad level or unsupported type, 409 router too old) and before config.env, so those refusals leave nothing half-applied. A world assignment (`level`) refused after a PROXY change (409) is audited and its message reports the PROXY result. It takes effect only when the container is recreated (a restart does not apply it). A stopped container is recreated automatically (`recreated: true`; failure gives `recreateWarning`). A running one is left alone: the response has `recreateRequired: true` and the user must run `mcctl stop <server> && mcctl start <server>`.',
      tags: ['servers', 'config'],
      params: ServerNameParamsSchema,
      body: UpdateServerConfigRequestSchema,
      response: {
        200: UpdateServerConfigResponseSchema,
        400: ErrorResponseSchema,
        404: ErrorResponseSchema,
        409: ErrorResponseSchema,
        500: ErrorResponseSchema,
        503: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<UpdateConfigRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    const updates = request.body;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return clusterSettings(request, reply, name, { kind: 'config', updates });
    }

    try {
      // Check if server exists
      if (!(await serverExistsAsync(name))) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Server '${name}' not found`,
        });
      }

      // Check if config exists
      if (!configService.configExists(name)) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Configuration for server '${name}' not found`,
        });
      }

      // Read previous config for audit trail (before/after)
      const previousConfig = configService.getConfig(name);

      // Every refusal without side effects comes before the first write (PROXY protocol, then LEVEL)
      const { proxyProtocol, ...configUpdates } = updates;

      // A new LEVEL must be a valid world name; an existing (legacy) value
      // sent back unchanged is kept (#649)
      const { level } = configUpdates;
      if (level !== undefined && level !== previousConfig.level && !WORLD_NAME_PATTERN.test(level)) {
        return reply.code(400).send({
          error: 'BadRequest',
          message: `Invalid level '${level}': world names can only contain letters, numbers, hyphens, and underscores`,
        });
      }

      const proxyDeps = fastify.container.serverProxyProtocolDeps();
      let before: boolean | undefined;
      if (proxyProtocol !== undefined) {
        const current = await proxyDeps.specRepo.load(name);
        if (!current) {
          return reply.code(404).send({ error: 'NotFound', message: `Server '${name}' not found` });
        }
        const { type } = current.document;
        if (proxyProtocol && !supportsProxyProtocol(type)) {
          const message = proxyProtocolTypeMessage(type);
          throw new ServerSpecError('invalid_spec', `Cannot enable PROXY protocol for '${name}': ${message}`, name, [
            { path: 'routing.proxyProtocol', message },
          ]);
        }
        before = current.document.routing.proxyProtocol === true;
      }

      // PROXY protocol (server.yaml + paper-global.yml): its own refusals (router too old) come before its first write
      let proxyChange: { before: boolean; after: boolean } | undefined;
      let recreate = { recreated: false, recreateRequired: false, recreateWarning: undefined as string | undefined };
      if (proxyProtocol !== undefined) {
        const done = await setServerProxyProtocol(proxyDeps, name, proxyProtocol);
        recreate = { recreated: done.recreated, recreateRequired: done.recreateRequired, recreateWarning: done.recreateWarning };
        if (done.changed) {
          proxyChange = { before: before === true, after: proxyProtocol };
        }
      }

      // A changed LEVEL is a world assignment (#670): checked and written by
      // the assignment port (R1, R7, server must be stopped) before anything else
      const levelChanged = level !== undefined && level !== previousConfig.level;
      if (levelChanged) {
        const assigned = await fastify.container.worldManagementUseCase().assignWorldByName(level, name, { requireExisting: false });
        if (!assigned.success) {
          const failure = worldFailure(assigned, 'Failed to change level');
          if (proxyProtocol !== undefined) {
            // PROXY is already written and cannot be rolled back: audit it and say so in the error
            await writeAuditLog({
              action: AuditActionEnum.SERVER_CONFIG_UPDATE,
              actor: managementActor(request),
              targetType: 'server',
              targetName: name,
              details: {
                changes: proxyChange ? { proxyProtocol: proxyChange } : {},
                recreateRequired: recreate.recreateRequired,
                recreated: recreate.recreated,
                refused: failure.body.message,
              },
              status: 'failure',
              errorMessage: failure.body.message,
            });
            const applied = recreate.recreated
              ? 'the stopped container was recreated'
              : recreate.recreateRequired
                ? `the container must be recreated (mcctl stop ${name} && mcctl start ${name})`
                : 'no recreate was needed';
            failure.body.message += ` (PROXY protocol was already changed to ${proxyProtocol}: ${applied}; the other settings were not applied)`;
          }
          return reply.code(failure.status).send(failure.body);
        }
      }

      const { level: _level, ...otherUpdates } = configUpdates;
      const result = await configService.updateConfig(name, otherUpdates);
      if (levelChanged) {
        result.changedFields.unshift('level');
        result.restartRequired = true;
      }

      // Build before/after diff for changed fields
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      if (proxyChange) {
        result.changedFields.push('proxyProtocol');
        changes['proxyProtocol'] = proxyChange;
      }
      const { recreated, recreateRequired, recreateWarning } = recreate;
      for (const field of result.changedFields.filter((f) => f !== 'proxyProtocol')) {
        changes[field] = {
          before: previousConfig[field as keyof typeof previousConfig],
          after: result.config[field as keyof typeof result.config],
        };
      }

      await writeAuditLog({
        action: AuditActionEnum.SERVER_CONFIG_UPDATE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: { changedFields: result.changedFields, changes, restartRequired: result.restartRequired, recreateRequired, recreated },
        status: 'success',
      });

      fastify.log.info({
        server: name,
        changedFields: result.changedFields,
        restartRequired: result.restartRequired,
      }, 'Server configuration updated');

      return reply.send({
        success: true,
        config: result.config,
        restartRequired: result.restartRequired,
        changedFields: result.changedFields,
        recreateRequired,
        recreated,
        ...(recreateWarning && { recreateWarning }),
        ...(proxyProtocol !== undefined && { proxyProtocol }),
        ...(recreateRequired && {
          message: recreateWarning ?? `PROXY protocol applies after the container is recreated: run 'mcctl stop ${name} && mcctl start ${name}' (a restart does not apply it).`,
        }),
        ...(recreated && {
          message: 'The stopped container was recreated with the new PROXY protocol setting; it applies on its next start.',
        }),
      });
    } catch (error) {
      await writeAuditLog({
        action: AuditActionEnum.SERVER_CONFIG_UPDATE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: { updates },
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
      if (error instanceof EnvValueError) {
        return reply.code(400).send({ error: 'BadRequest', message: error.message });
      }
      if (error instanceof ProxyProtocolError) {
        const refused = error.code !== 'paper_global_failed';
        return reply.code(refused ? 409 : 500).send({
          error: refused ? 'Conflict' : 'InternalServerError',
          message: error.message,
        });
      }
      if (error instanceof ServerSpecError) {
        if (error.code === 'not_found') {
          return reply.code(404).send({ error: 'NotFound', message: error.message });
        }
        const failure = serverSpecFailure(error);
        return reply.code(failure.status).send(failure.body);
      }
      const unavailable = sendRuntimeUnavailable(reply, error);
      if (unavailable) return unavailable;
      fastify.log.error(error, 'Failed to update server configuration');
      return reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to update server configuration',
      });
    }
  });

  /**
   * POST /api/servers/:name/world/reset
   * Reset server world data
   * Precondition: Server must be stopped
   */
  fastify.post<WorldResetRoute>('/api/servers/:name/world/reset', {
    schema: {
      description: 'Reset server world data (server must be stopped)',
      tags: ['servers', 'world'],
      params: ServerNameParamsSchema,
      response: {
        200: WorldResetResponseSchema,
        404: ErrorResponseSchema,
        409: ErrorResponseSchema,
        500: ErrorResponseSchema,
        503: ErrorResponseSchema,
      },
    },
  }, async (request: FastifyRequest<WorldResetRoute>, reply: FastifyReply) => {
    const { name } = request.params;
    if (fastify.container.runtimeKind === 'kubernetes') {
      return reply.code(409).send({ error: 'Conflict', message: 'Kubernetes world reset is disabled to preserve server data' });
    }
    const containerName = `mc-${name}`;

    try {
      // Check if server exists
      if (!(await serverExistsAsync(name))) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `Server '${name}' not found`,
        });
      }

      // Check if server is stopped - must be fully stopped to reset world
      const refuseUnlessStopped = async () => {
        invalidateContainerStates(); // a cached answer can predate a start by two seconds
        const status = await getContainerStatusAsync(containerName);
        if (status !== 'running' && status !== 'paused' && status !== 'restarting' && status !== 'created') return false;
        await reply.code(409).send({
          error: 'Conflict',
          message: `Server must be stopped before resetting world (current status: ${status}). Please stop the server first.`,
        });
        return true;
      };
      if (await refuseUnlessStopped()) return reply;

      // Only the sole, non-internal user of worlds/<LEVEL> may wipe it, and the
      // world name comes from the same parser as every assignment check (#670)
      const plan = await fastify.container.worldManagementUseCase().planWorldReset(name);
      if (plan instanceof WorldAssignmentError) {
        const failure = worldFailure({ error: plan.message, errorCode: plan.code }, 'World cannot be reset');
        return reply.code(failure.status).send(failure.body);
      }
      const worldName = plan.world;

      // Validate world path to prevent path traversal
      const worldPath = resolveInside(join(config.mcctlRoot, 'worlds'), worldName);
      if (!worldPath) {
        return reply.code(400).send({
          error: 'BadRequest',
          message: 'Invalid world name in server configuration',
        });
      }

      if (!existsSync(worldPath)) {
        return reply.code(404).send({
          error: 'NotFound',
          message: `World '${worldName}' not found`,
        });
      }

      // Again, right before deleting: the checks above took time.
      if (await refuseUnlessStopped()) return reply;

      // worlds/ may be a link to another disk, but a world in it must not lead elsewhere or to another
      // server's world (#1126). Nothing is awaited between this check and the deletion.
      const worldsDir = join(config.mcctlRoot, 'worlds');
      if (realpathSync.native(worldPath) !== join(realpathSync.native(worldsDir), relative(worldsDir, worldPath))) {
        return reply.code(409).send({
          error: 'Conflict',
          message: `World '${worldName}' is a link to another folder. Reset it by hand.`,
        });
      }

      // Delete world directory contents, preserving .meta file
      const entries = readdirSync(worldPath, { withFileTypes: true });

      for (const entry of entries) {
        if (entry.name === '.meta') {
          continue;
        }

        const entryPath = join(worldPath, entry.name);
        rmSync(entryPath, { recursive: true, force: true });
      }

      await writeAuditLog({
        action: AuditActionEnum.WORLD_DELETE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: { worldName, type: 'reset' },
        status: 'success',
      });

      fastify.log.info({
        server: name,
        worldName,
        worldPath,
      }, 'World reset completed');

      return reply.send({
        success: true,
        message: 'World data has been reset. Start the server to generate a new world.',
        worldName,
      });
    } catch (error) {
      await writeAuditLog({
        action: AuditActionEnum.WORLD_DELETE,
        actor: managementActor(request),
        targetType: 'server',
        targetName: name,
        details: { type: 'reset' },
        status: 'failure',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
      fastify.log.error(error, 'Failed to reset world');
      return sendRuntimeUnavailable(reply, error) ?? reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to reset world',
      });
    }
  });
};

// ============================================================
// Export
// ============================================================

export default fp(configPlugin, {
  name: 'server-config-routes',
  fastify: '5.x',
});

export { configPlugin };

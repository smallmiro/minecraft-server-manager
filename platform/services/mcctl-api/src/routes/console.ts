import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { redactCommand } from '@minecraft-docker/shared/utils';
import { auditRcon, execRcon } from '../lib/rcon.js';

// ============================================================
// Types
// ============================================================

interface ExecCommandBody {
  command: string;
}

interface ExecCommandParams {
  id: string;
}

interface ExecCommandResponse {
  output: string;
  exitCode: number;
}

interface ErrorResponse {
  error: string;
  message: string;
}

// ============================================================
// JSON Schema for validation
// ============================================================

const execCommandSchema = {
  body: {
    type: 'object',
    required: ['command'],
    properties: {
      command: {
        type: 'string',
        minLength: 1,
        // No NUL: a process argument cannot hold one
        pattern: '^[^\\u0000]*$',
        description: 'RCON command to execute',
      },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: {
        type: 'string',
        description: 'Server ID (name)',
      },
    },
  },
  response: {
    200: {
      type: 'object',
      properties: {
        output: { type: 'string' },
        exitCode: { type: 'number' },
      },
    },
    400: {
      type: 'object',
      properties: {
        error: { type: 'string' },
        message: { type: 'string' },
      },
    },
  },
};

// ============================================================
// Plugin Implementation
// ============================================================

const consoleRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  /**
   * POST /servers/:id/console/exec
   * Execute an RCON command on the specified server
   */
  fastify.post<{
    Body: ExecCommandBody;
    Params: ExecCommandParams;
    Reply: ExecCommandResponse | ErrorResponse;
  }>(
    '/servers/:id/console/exec',
    {
      schema: execCommandSchema,
    },
    async (request, reply) => {
      const { id: serverId } = request.params;
      const { command } = request.body;

      // Validation is handled by schema, but double-check for safety
      if (!command || command.trim().length === 0) {
        return reply.code(400).send({
          error: 'ValidationError',
          message: 'Command is required and cannot be empty',
        });
      }

      const server = serverId.replace(/^mc-/, '');
      fastify.log.info({ serverId, command: redactCommand(command) }, 'Executing RCON command');

      try {
        const result = await execRcon(fastify.container.serverConsole(), serverId, command);
        await auditRcon(request, server, command, result.exitCode === 0 ? undefined : `exit code ${result.exitCode}`);

        return reply.send({
          output: result.output.trim(),
          exitCode: result.exitCode,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        await auditRcon(request, server, command, message);
        fastify.log.error({ serverId, command: redactCommand(command) }, 'RCON execution failed');

        return reply.code(500).send({
          error: 'RconExecutionError',
          message,
        });
      }
    }
  );
};

// ============================================================
// Export
// ============================================================

export default fp(consoleRoutes, {
  name: 'console-routes',
  fastify: '5.x',
});

export { consoleRoutes };

import { randomUUID } from 'node:crypto';
import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { AuditActionEnum, RuntimeUnavailableError, TailscaleError, tailscaleProxyState, type TailscaleErrorCode, type TailscaleSetupResult } from '@minecraft-docker/shared';
import { writeAuditLog } from '../services/audit-log-service.js';
import { sendRuntimeUnavailable } from '../lib/runtime-unavailable.js';
import {
  ErrorResponseSchema,
  TailscaleSetupRequestSchema,
  TailscaleRegistrationAcceptedSchema,
  TailscaleOAuthRegistrationRequestSchema,
  type TailscaleOAuthRegistrationRequest,
  type TailscaleRegistration,
  TailscaleSetupResponseSchema,
  TailscaleStartRequestSchema,
  TailscaleStartResponseSchema,
  TailscaleStatusResponseSchema,
  TailscaleStopResponseSchema,
  type TailscaleSetupRequest,
  type TailscaleStartRequest,
} from '../schemas/tailscale.js';

const STATUS_BY_CODE: Record<TailscaleErrorCode, number> = {
  invalid_input: 400,
  auth_key_invalid: 400,
  auth_key_required: 400,
  not_initialized: 409,
  not_set_up: 409,
  compose_refused: 409,
  login_timeout: 504,
  login_cancelled: 409,
  busy: 409,
  start_failed: 502,
};

const ERROR_NAME: Record<number, string> = {
  400: 'BadRequest',
  409: 'Conflict',
  502: 'BadGateway',
  504: 'GatewayTimeout',
};

const errorResponses = {
  400: ErrorResponseSchema,
  403: ErrorResponseSchema,
  409: ErrorResponseSchema,
  500: ErrorResponseSchema,
  502: ErrorResponseSchema,
  503: ErrorResponseSchema,
  504: ErrorResponseSchema,
};

/** STRICT admin check, as in platform-settings: a missing X-Role is rejected. Runs before body validation. */
async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (request.headers['x-role'] === 'admin') return;
  await reply.code(403).send({ error: 'Forbidden', message: 'Administrator role required' });
}

function actorOf(request: FastifyRequest): string {
  const user = request.headers['x-user'];
  return `api:${typeof user === 'string' && user ? user : 'console'}`;
}

const tailscalePlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // ponytail: in-process only (one API instance); a second API process would need a lock file
  let busy = false;
  let registration: { actor: string; view: TailscaleRegistration; controller?: AbortController } | undefined;
  fastify.addHook('onClose', async () => { registration?.controller?.abort(); });
  /** Setup, start and stop edit the same files and compose service: one at a time. */
  async function exclusive(reply: FastifyReply, run: () => Promise<FastifyReply>): Promise<FastifyReply> {
    if (busy || registration?.controller) {
      return reply.code(409).send({ error: 'busy', message: 'Another Tailscale operation is running; try again when it finishes' });
    }
    busy = true;
    try {
      return await run();
    } finally {
      busy = false;
    }
  }

  /** Audit details never carry the auth key. */
  const audit = (
    request: FastifyRequest,
    action: AuditActionEnum,
    details: Record<string, unknown> | null,
    error?: string
  ) =>
    writeAuditLog({
      action,
      actor: actorOf(request),
      targetType: 'service',
      targetName: 'tailscale',
      status: error === undefined ? 'success' : 'failure',
      details,
      errorMessage: error ?? null,
    });

  /** Audit the failure, then map it to a status the console can show. */
  async function fail(request: FastifyRequest, reply: FastifyReply, action: AuditActionEnum, details: Record<string, unknown>, error: unknown) {
    // Only a TailscaleError message is ours to record; other errors may carry runtime output
    const message =
      error instanceof TailscaleError
        ? error.message
        : error instanceof RuntimeUnavailableError
          ? 'The container runtime is not answering'
          : 'Tailscale request failed';
    await audit(request, action, details, message);
    // Log the class and code only: nothing derived from the request body reaches the log.
    fastify.log.error({ errName: (error as Error)?.name, code: (error as TailscaleError)?.code }, `tailscale ${action} failed`);
    const unavailable = sendRuntimeUnavailable(reply, error);
    if (unavailable) return unavailable;
    if (error instanceof TailscaleError) {
      const code = STATUS_BY_CODE[error.code] ?? 500;
      return reply.code(code).send({ error: error.code === 'busy' ? 'busy' : ERROR_NAME[code] ?? 'InternalServerError', message });
    }
    return reply.code(500).send({ error: 'InternalServerError', message: 'Tailscale request failed' });
  }

  function setupDetails(result: TailscaleSetupResult) {
    const { consoleUrl, recreateNeeded, recreated, routerRecreateNeeded, routerRecreated, proxyProtocol, proxyProtocolPending } = result;
    return { consoleUrl, recreateNeeded, recreated, routerRecreateNeeded, routerRecreated, proxyProtocol, proxyProtocolPending };
  }

  function beginRegistration(
    request: FastifyRequest,
    input: TailscaleSetupRequest,
    details: Record<string, unknown>,
    provisioningToken?: string,
  ): string {
    const id = randomUUID();
    const controller = new AbortController();
    const job: NonNullable<typeof registration> = { actor: actorOf(request), view: { id, phase: 'starting' }, controller };
    registration = job;
    void (async () => {
      try {
        const result = await fastify.container.setupTailscaleUseCase().execute(input, {
          signal: controller.signal,
          ...(provisioningToken ? { provisioningToken } : {}),
          onStatus(status) {
            if (status.backendState === 'NeedsMachineAuth') {
              job.view = { id, phase: 'waiting_for_approval' };
            } else if (!provisioningToken && status.authUrl) {
              job.view = { id, phase: 'waiting_for_login', authUrl: status.authUrl };
            }
          },
        });
        job.view = { id, phase: 'complete', result };
        await audit(request, AuditActionEnum.TAILSCALE_SETUP, { ...details, ...setupDetails(result) });
      } catch (error) {
        const code = error instanceof TailscaleError ? error.code : undefined;
        const phase = code === 'login_cancelled' ? 'cancelled' : code === 'login_timeout' ? 'expired' : 'failed';
        const message =
          error instanceof TailscaleError ? error.message
          : error instanceof RuntimeUnavailableError ? 'The container runtime is not answering'
          : 'Tailscale registration failed';
        job.view = { id, phase, message };
        await audit(request, AuditActionEnum.TAILSCALE_SETUP, details, message);
      } finally {
        job.controller = undefined;
      }
    })().catch(() => fastify.log.error('Could not record the Tailscale registration result'));
    return id;
  }

  fastify.get('/api/tailscale/status', {
    schema: {
      description: 'Tailscale sidecar status plus .env state (never the auth key)',
      tags: ['tailscale'],
      response: { 200: TailscaleStatusResponseSchema, 500: ErrorResponseSchema, 503: ErrorResponseSchema },
    },
  }, async (request, reply) => {
    try {
      const files = fastify.container.tailscaleFiles();
      const sidecar = fastify.container.tailscaleAgent();
      const status = await sidecar.status();
      const { authUrl, ...rest } = status;
      // The login URL lets whoever holds it register the node: admins only
      const isAdmin = request.headers['x-role'] === 'admin';
      const agent = isAdmin && authUrl ? { ...rest, authUrl } : rest;
      const env = files.readEnv();
      const configured = files.loadConfig()?.tailscaleEnabled === true;
      const proxy = configured
        ? await tailscaleProxyState({ agent: sidecar, files }, status)
        : { proxyProtocol: false, proxyProtocolPending: false };
      return reply.header('Cache-Control', 'no-store').send({
        configured,
        ...(isAdmin && registration?.actor === actorOf(request) ? { registration: registration.view } : {}),
        ...proxy,
        ...(isAdmin ? {
          routing: {
            dockerIPv4: env.get('TAILSCALE_IPV4') || null,
            trustedProxies: env.get('ROUTER_TRUSTED_PROXIES') || null,
          },
        } : {}),
        hostname: env.get('TAILSCALE_HOSTNAME') || null,
        consoleUrl: env.get('TAILSCALE_CONSOLE_URL') || null,
        agent,
      });
    } catch (error) {
      fastify.log.error(error, 'Failed to get tailscale status');
      return sendRuntimeUnavailable(reply, error) ?? reply.code(500).send({
        error: 'InternalServerError',
        message: 'Failed to get tailscale status',
      });
    }
  });

  fastify.post<{ Body: TailscaleSetupRequest }>('/api/tailscale/setup', {
    preValidation: requireAdmin,
    schema: {
      description: 'Set up the Tailscale sidecar: write files, start it, wait for login, sync hosts (admin only)',
      tags: ['tailscale'],
      body: TailscaleSetupRequestSchema,
      response: { 200: TailscaleSetupResponseSchema, 202: TailscaleRegistrationAcceptedSchema, ...errorResponses },
    },
  }, (request, reply) => exclusive(reply, async () => {
    const { authKey, hostname, proxyProtocol = true, recreateRouter = false } = request.body;
    const details = { authKeyProvided: Boolean(authKey), hostname: hostname ?? null, proxyProtocol, recreateRouter };
    if (request.body.login === 'browser') {
      if (authKey) {
        return reply.code(400).send({ error: 'BadRequest', message: 'Choose browser login or an auth key' });
      }
      const id = beginRegistration(request, { login: 'browser', hostname, proxyProtocol, recreateRouter }, { ...details, login: 'browser' });
      return reply.header('Cache-Control', 'no-store').code(202).send({ id });
    }
    try {
      const result = await fastify.container.setupTailscaleUseCase().execute({ authKey, hostname, proxyProtocol, recreateRouter });
      await audit(request, AuditActionEnum.TAILSCALE_SETUP, { ...details, ...setupDetails(result) });
      return reply.send(result);
    } catch (error) {
      return fail(request, reply, AuditActionEnum.TAILSCALE_SETUP, details, error);
    }
  }));

  fastify.post<{ Body: TailscaleOAuthRegistrationRequest }>('/api/tailscale/setup/oauth', {
    preValidation: requireAdmin,
    schema: {
      description: 'Register a sidecar using a one-time token supplied by the Console backend after OAuth consent',
      tags: ['tailscale'],
      body: TailscaleOAuthRegistrationRequestSchema,
      response: { 202: TailscaleRegistrationAcceptedSchema, ...errorResponses },
    },
  }, (request, reply) => exclusive(reply, async () => {
    const { provisioningToken, hostname, proxyProtocol, recreateRouter } = request.body;
    const details = { login: 'oauth', hostname: hostname ?? null, proxyProtocol, recreateRouter };
    const id = beginRegistration(request, { hostname, proxyProtocol, recreateRouter }, details, provisioningToken);
    return reply.header('Cache-Control', 'no-store').code(202).send({ id });
  }));

  fastify.post<{ Params: { id: string } }>('/api/tailscale/setup/:id/cancel', {
    preValidation: requireAdmin,
  }, async (request, reply) => {
    if (!registration?.controller || registration.view.id !== request.params.id || registration.actor !== actorOf(request)) {
      return reply.code(404).send({ error: 'NotFound', message: 'No active Tailscale registration' });
    }
    registration.controller.abort();
    return reply.send({ cancelled: true });
  });

  fastify.post<{ Querystring: TailscaleStartRequest }>('/api/tailscale/start', {
    preValidation: requireAdmin,
    schema: {
      description: 'Start the Tailscale sidecar and sync hosts; optionally recreate mc-router (admin only)',
      tags: ['tailscale'],
      // a query option, so a client that posts no body keeps working
      querystring: TailscaleStartRequestSchema,
      response: { 200: TailscaleStartResponseSchema, ...errorResponses },
    },
  }, (request, reply) => exclusive(reply, async () => {
    const recreateRouter = request.query.recreateRouter ?? false;
    try {
      const result = await fastify.container.startTailscaleUseCase().execute({ recreateRouter });
      await audit(request, AuditActionEnum.TAILSCALE_START, {
        recreateRouter,
        consoleUrl: result.consoleUrl,
        recreateNeeded: result.recreateNeeded,
        routerRecreateNeeded: result.routerRecreateNeeded,
        routerRecreated: result.routerRecreated,
        proxyProtocol: result.proxyProtocol,
        proxyProtocolPending: result.proxyProtocolPending,
      });
      return reply.send(result);
    } catch (error) {
      return fail(request, reply, AuditActionEnum.TAILSCALE_START, { recreateRouter }, error);
    }
  }));

  fastify.post('/api/tailscale/stop', {
    preValidation: requireAdmin,
    schema: {
      description: 'Stop the Tailscale sidecar (admin only)',
      tags: ['tailscale'],
      response: { 200: TailscaleStopResponseSchema, ...errorResponses },
    },
  }, (request, reply) => exclusive(reply, async () => {
    try {
      if (fastify.container.tailscaleFiles().loadConfig()?.tailscaleEnabled !== true) {
        throw new TailscaleError('not_set_up', 'Tailscale is not set up: run tailscale setup first');
      }
      await fastify.container.stopTailscaleUseCase().execute();
      await audit(request, AuditActionEnum.TAILSCALE_STOP, null);
      return reply.send({ success: true, message: 'tailscale sidecar stopped' });
    } catch (error) {
      return fail(request, reply, AuditActionEnum.TAILSCALE_STOP, {}, error);
    }
  }));
};

export default fp(tailscalePlugin, { name: 'tailscale-routes', fastify: '5.x' });

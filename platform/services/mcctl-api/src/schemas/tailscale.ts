import { Type, Static } from '@sinclair/typebox';
import { ErrorResponseSchema } from './server.js';

const Nullable = <T extends ReturnType<typeof Type.String>>(schema: T) => Type.Union([schema, Type.Null()]);

/** What the sidecar reports; fields it cannot answer are null. */
export const TailscaleAgentStatusSchema = Type.Object({
  // A plain string: Docker reports states (removing, ...) outside ContainerStatusSchema
  containerStatus: Type.String(),
  backendState: Nullable(Type.String()),
  hostname: Nullable(Type.String()),
  dnsName: Nullable(Type.String()),
  tailnetIPv4: Nullable(Type.String()),
  certDomain: Nullable(Type.String()),
  serveConfigured: Type.Boolean(),
  online: Type.Boolean(),
  authUrl: Type.Optional(Type.String()),
});

export const TailscaleSetupRequestSchema = Type.Object({
  login: Type.Optional(Type.Literal('browser')),
  authKey: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 512,
      writeOnly: true,
      description: 'Tailscale auth key (tskey-...). Optional once the node state exists. Never returned or logged.',
    })
  ),
  hostname: Type.Optional(Type.String({ description: 'Tailnet hostname (DNS label). Default: .env TAILSCALE_HOSTNAME, else mcctl' })),
  proxyProtocol: Type.Optional(
    Type.Boolean({
      default: true,
      description: 'Send PROXY protocol v2 so mc-router sees real client addresses. Needs the sidecar fixed address.',
    })
  ),
  recreateRouter: Type.Optional(
    Type.Boolean({
      default: false,
      description: 'Recreate mc-router when its env changed (drops connected players for a few seconds).',
    })
  ),
});

export const TailscaleOAuthRegistrationRequestSchema = Type.Object({
  provisioningToken: Type.String({ minLength: 1, maxLength: 16384, pattern: '^[!-~]+$', writeOnly: true }),
  hostname: Type.Optional(Type.String()),
  proxyProtocol: Type.Optional(Type.Boolean({ default: true })),
  recreateRouter: Type.Optional(Type.Boolean({ default: false })),
});
export type TailscaleOAuthRegistrationRequest = Static<typeof TailscaleOAuthRegistrationRequestSchema>;

const SyncFields = {
  status: TailscaleAgentStatusSchema,
  consoleUrl: Type.String(),
  hostIps: Type.Array(Type.String()),
  rerendered: Type.Array(Type.String()),
  failed: Type.Array(Type.Object({ server: Type.String(), reason: Type.String() })),
  /** Running servers that must be recreated to pick up the new router hosts. */
  recreateNeeded: Type.Array(Type.String()),
  /** Servers that were not running and were recreated (without starting). */
  recreated: Type.Array(Type.String()),
  /** The live router's PROXY env differs from .env: mc-router must be recreated to apply it. */
  routerRecreateNeeded: Type.Boolean(),
  /** mc-router was recreated by this request. */
  routerRecreated: Type.Boolean(),
  /** serve.json sends PROXY: wanted and the live router accepts the sidecar. */
  proxyProtocol: Type.Boolean(),
  /** PROXY is wanted but waits for the router (recreate it, or run mcctl upgrade first). */
  proxyProtocolPending: Type.Boolean(),
  warnings: Type.Array(Type.String()),
};

export const TailscaleStartRequestSchema = Type.Object({
  recreateRouter: Type.Optional(
    Type.Boolean({
      default: false,
      description: 'Query option: recreate mc-router when its live PROXY env differs from .env (drops connected players for a few seconds).',
    })
  ),
});

export const TailscaleStartResponseSchema = Type.Object(SyncFields);

export const TailscaleSetupResponseSchema = Type.Object({
  ...SyncFields,
  composeService: Type.Union([Type.Literal('added'), Type.Literal('present')]),
  fixedIPv4: Nullable(Type.String()),
});

export const TailscaleStopResponseSchema = Type.Object({
  success: Type.Boolean(),
  message: Type.String(),
});

/** Summary on /api/router/status. */
export const TailscaleSummarySchema = Type.Object({
  running: Type.Boolean(),
  dnsName: Nullable(Type.String()),
  tailnetIPv4: Nullable(Type.String()),
  consoleUrl: Nullable(Type.String()),
  proxyProtocol: Type.Boolean(),
  proxyProtocolPending: Type.Boolean(),
});

export { ErrorResponseSchema };
export type TailscaleSummary = Static<typeof TailscaleSummarySchema>;
export type TailscaleStartRequest = Static<typeof TailscaleStartRequestSchema>;
export const TailscaleRegistrationSchema = Type.Object({
  id: Type.String(),
  phase: Type.Union([
    Type.Literal('starting'),
    Type.Literal('waiting_for_login'),
    Type.Literal('waiting_for_approval'),
    Type.Literal('complete'),
    Type.Literal('failed'),
    Type.Literal('cancelled'),
    Type.Literal('expired'),
  ]),
  authUrl: Type.Optional(Type.String()),
  result: Type.Optional(TailscaleSetupResponseSchema),
  message: Type.Optional(Type.String()),
});
export type TailscaleRegistration = Static<typeof TailscaleRegistrationSchema>;

export const TailscaleRegistrationAcceptedSchema = Type.Object({ id: Type.String() });

export const TailscaleStatusResponseSchema = Type.Object({
  /** Setup has run (.mcctl.json tailscaleEnabled). The auth key is never returned. */
  configured: Type.Boolean(),
  /** .env TAILSCALE_HOSTNAME */
  hostname: Nullable(Type.String()),
  /** .env TAILSCALE_CONSOLE_URL */
  consoleUrl: Nullable(Type.String()),
  agent: TailscaleAgentStatusSchema,
  registration: Type.Optional(TailscaleRegistrationSchema),
  proxyProtocol: Type.Boolean(),
  proxyProtocolPending: Type.Boolean(),
  routing: Type.Optional(Type.Object({
    dockerIPv4: Nullable(Type.String()),
    trustedProxies: Nullable(Type.String()),
  })),
});

export type TailscaleSetupRequest = Static<typeof TailscaleSetupRequestSchema>;

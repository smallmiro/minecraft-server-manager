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

export const TailscaleStatusResponseSchema = Type.Object({
  /** Setup has run (.mcctl.json tailscaleEnabled). The auth key is never returned. */
  configured: Type.Boolean(),
  /** .env TAILSCALE_HOSTNAME */
  hostname: Nullable(Type.String()),
  /** .env TAILSCALE_CONSOLE_URL */
  consoleUrl: Nullable(Type.String()),
  agent: TailscaleAgentStatusSchema,
});

export const TailscaleSetupRequestSchema = Type.Object({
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
  /** The router env changed: mc-router must be recreated to apply it. */
  routerRecreateNeeded: Type.Boolean(),
  warnings: Type.Array(Type.String()),
};

export const TailscaleStartResponseSchema = Type.Object(SyncFields);

export const TailscaleSetupResponseSchema = Type.Object({
  ...SyncFields,
  composeService: Type.Union([Type.Literal('added'), Type.Literal('present')]),
  fixedIPv4: Nullable(Type.String()),
  proxyProtocol: Type.Boolean(),
  routerRecreated: Type.Boolean(),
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
});

export { ErrorResponseSchema };
export type TailscaleSummary = Static<typeof TailscaleSummarySchema>;
export type TailscaleSetupRequest = Static<typeof TailscaleSetupRequestSchema>;

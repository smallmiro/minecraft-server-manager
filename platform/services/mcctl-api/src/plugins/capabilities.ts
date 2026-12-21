import type { FastifyInstance } from 'fastify';
import { Type } from '@sinclair/typebox';
import { runtimeCapabilities, type RuntimeFeature } from '@minecraft-docker/shared';

const nullableAddress = Type.Union([Type.String(), Type.Null()]);
const featureSchema = Object.fromEntries(
  Object.keys(runtimeCapabilities('docker-compose').features).map(key => [key, Type.Boolean()]),
);
const response = Type.Object({
  runtime: Type.Union([Type.Literal('docker-compose'), Type.Literal('kubernetes')]),
  features: Type.Object(featureSchema),
  connections: Type.Object({
    routerAddress: nullableAddress,
    gameDomain: nullableAddress,
    tailscale: Type.Object({ configured: Type.Boolean(), hostname: nullableAddress }),
    playit: Type.Object({ configured: Type.Boolean() }),
  }, { description: 'Deployment settings only. No live tunnel or network checks.' }),
});

/** Match registered Fastify route templates, never user-controlled URL segments or queries. */
function featureForRoute(path: string): RuntimeFeature {
  if (path.startsWith('/api/audit-logs')) return 'audit';
  if (path.startsWith('/api/backup')) return 'backups';
  if (path.startsWith('/api/worlds')) return path.includes('/map/') ? 'blueMap' : 'worlds';
  if (path.startsWith('/api/router')) return 'router';
  if (path.startsWith('/api/platform-settings')) return 'platformSettings';
  if (path.startsWith('/api/auth/')) return 'consoleUsers';
  if (path.includes('/config-snapshots')) return 'configSnapshots';
  if (path.includes('/files')) return 'files';
  if (path.includes('/mods')) return 'mods';
  if (/\/(players|ops|bans|whitelist|kick|ban|unban)(\/|$)/.test(path)) return 'players';
  if (path === '/api/servers/:name/config') return 'config';
  if (path.startsWith('/api/servers/:name/hostnames')) return 'hostnames';
  if (path === '/api/servers/:name/logs') return 'logs';
  if (path === '/api/servers/:name/exec' || path === '/servers/:id/console/exec') return 'rcon';
  if (['/api/servers', '/api/servers-status', '/api/servers/:name', '/api/servers/:name/status',
    '/api/servers/:name/start', '/api/servers/:name/stop', '/api/servers/:name/restart',
    // Existing guard returns a 409 for destructive reset even on a managed server.
    '/api/servers/:name/world/reset'].includes(path)) return 'servers';
  return 'hostServices';
}

export function registerCapabilities(app: FastifyInstance) {
  const { runtimeKind, gameDomain } = app.container;
  const capabilities = runtimeCapabilities(runtimeKind, runtimeKind === 'kubernetes' ? {
    gameDomain, worldJobs: !!app.container.worldJobs,
    archives: !!app.container.archivesEnabled, mapService: !!app.container.mapOrigin,
    routerAddress: process.env.MCCTL_ROUTER_ADDRESS,
    tailscaleEnabled: process.env.MCCTL_TAILSCALE_ENABLED === 'true',
    tailscaleHostname: process.env.MCCTL_TAILSCALE_HOSTNAME,
    playitEnabled: process.env.MCCTL_PLAYIT_ENABLED === 'true',
  } : {});

  app.get('/api/capabilities', {
    schema: {
      tags: ['runtime'], description: 'Runtime support and configured game access paths',
      response: { 200: response },
    },
  }, async () => capabilities);

  if (runtimeKind !== 'kubernetes') return;
  // Authentication runs first. Guard the actual handlers as well as UI/CLI controls.
  app.addHook('preHandler', async (request, reply) => {
    const path = request.routeOptions.url;
    // Cluster mode registers a narrow set of world handlers. Keep legacy
    // host-only endpoints explicitly unsupported, even when no route matches.
    if (!path && request.url.split('?')[0]?.startsWith('/api/worlds/')) {
      return reply.code(501).send({ error: 'UnsupportedCapability', capability: 'worlds',
        message: 'Unsupported Kubernetes world operation' });
    }
    if (!path || path === '/api/capabilities' || !(path.startsWith('/api/') || path.startsWith('/servers/'))) return;
    // API-owned schedule metadata remains available. Host jobs never run in a cluster.
    if (path.startsWith('/api/backup/schedules') || path.startsWith('/api/config-snapshot-schedules')) return;
    const capability = featureForRoute(path);
    if (capabilities.features[capability]) return;
    return reply.code(501).send({
      error: 'UnsupportedCapability', capability,
      message: 'The Kubernetes runtime does not support ' + capability + '. Check /api/capabilities.',
    });
  });
}

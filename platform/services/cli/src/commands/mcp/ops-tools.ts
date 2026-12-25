import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { redact } from '@minecraft-docker/shared/utils';
import { z } from 'zod';
import { apiSegment, ManagementApiError, type ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';

/** Method, API path and JSON body. */
type Write = [method: string, path: string, body?: unknown];

/** Creating, stopping and backing up are slow. fetch itself gives up after 300 seconds. */
const TIMEOUT_MS = 290_000;

// A line break would end the console command built from the value.
const line = z.string().regex(/^[^\r\n]+$/, 'must be one non-empty line');
const resource = z.string().min(1);

/** The server settings an AI may change: the API's fields without its passwords. */
const shape = {
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']),
  gameMode: z.enum(['survival', 'creative', 'adventure', 'spectator']),
  levelType: z.enum(['default', 'flat', 'largeBiomes', 'amplified', 'buffet']),
  ...fields(z.boolean(), ['pvp', 'forceGamemode', 'hardcore', 'allowFlight', 'allowNether', 'enableCommandBlock',
    'spawnAnimals', 'spawnMonsters', 'spawnNpcs', 'generateStructures', 'onlineMode', 'enableWhitelist',
    'enforceWhitelist', 'enforceSecureProfile', 'useAikarFlags', 'enableAutopause', 'enableAutostop', 'enableRcon',
    'resourcePackEnforce', 'websocketConsole', 'websocketDisableAuthentication', 'enableSsh', 'proxyProtocol']),
  ...fields(z.number(), ['maxPlayers', 'spawnProtection', 'maxWorldSize', 'viewDistance', 'simulationDistance',
    'maxTickTime', 'autopauseTimeoutEst', 'autopauseTimeoutInit', 'autopausePeriod', 'autostopTimeoutEst',
    'pauseWhenEmptySeconds', 'rconPort', 'stopDuration', 'uid', 'gid', 'websocketLogBufferSize']),
  ...fields(z.string(), ['motd', 'level', 'seed', 'icon', 'memory', 'initMemory', 'maxMemory', 'jvmXxOpts', 'tz',
    'resourcePack', 'resourcePackSha1', 'resourcePackPrompt', 'websocketAddress', 'websocketAllowedOrigins',
    'paperConfigRepo', 'pufferfishConfigRepo', 'purpurConfigRepo', 'serverPropertiesRepoUrl']),
};
const settings = z.strictObject(shape).partial();

/** The fields mcctl-api can change on Kubernetes. Any other one fails the whole change. */
const clusterSettings = settings.pick({
  difficulty: true, gameMode: true, maxPlayers: true, pvp: true, motd: true, memory: true, viewDistance: true,
  simulationDistance: true, allowFlight: true, allowNether: true, spawnProtection: true, enableWhitelist: true,
  enforceWhitelist: true,
});

function fields<T extends z.ZodType, Name extends string>(type: T, names: Name[]) {
  return Object.fromEntries(names.map((name) => [name, type])) as Record<Name, T>;
}

function need<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`This action needs "${name}".`);
  return value;
}

/** Refuse arguments the action does not use: dropping them would do something else than asked. */
function only(action: string, given: Record<string, unknown>, ...used: string[]) {
  const extra = Object.keys(given).filter((key) => given[key] !== undefined && !used.includes(key));
  if (extra.length) throw new Error(`"${action}" does not use: ${extra.join(', ')}.`);
}

/** Tier 2: everyday changes that can be undone. The API records each one in the audit log. */
export function registerOpsTools(server: McpServer, api: ManagementApi, { runtime, features }: RuntimeCapabilities) {
  const cluster = runtime === 'kubernetes';

  const tool = <Shape extends z.ZodRawShape>(
    enabled: boolean, name: string, destructiveHint: boolean, description: string, shape: Shape,
    writes: (args: z.infer<z.ZodObject<Shape>>) => Write[],
  ) => {
    if (!enabled) return;
    server.registerTool(
      name,
      // Strict: a misspelled or unsupported argument must not be dropped silently on a write.
      { description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint: false, destructiveHint } },
      async (args: unknown) => {
        const results: unknown[] = [];
        // In order, stopping at the first failure.
        for (const [method, path, body] of writes(args as z.infer<z.ZodObject<Shape>>)) {
          results.push(await api.request(path, method, body, TIMEOUT_MS).catch((error: Error) => {
            // The answer's text is not safe to pass on, but most writes record why they failed.
            if (error instanceof ManagementApiError) {
              throw new Error(error.message + ' get_audit_logs with status failure may show the reason.');
            }
            throw new Error(error.message + ' The change may still have happened: check the current state before retrying.');
          }));
        }
        return { content: [{ type: 'text' as const, text: JSON.stringify(redact(results.length === 1 ? results[0] : results)) }] };
      },
    );
  };

  const serverPath = (name: string) => '/servers/' + apiSegment(name);

  tool(features.servers, 'server_power', true,
    'Start, stop or restart one server. Stop and restart disconnect its players.' +
    (cluster ? '' : ' A restart does not apply configuration changes: stop, then start.'),
    { name: resource, action: z.enum(['start', 'stop', 'restart']) },
    ({ name, action }) => [['POST', serverPath(name) + '/' + action]]);

  tool(features.servers, 'create_server', false,
    'Create a server. It starts right away unless autoStart is false; the first start can take minutes. ' +
    'Give at most one of seed, worldUrl and worldName. MODRINTH and AUTO_CURSEFORGE need modpack.', {
      name: resource.describe('lowercase letters, digits and hyphens'),
      type: z.enum(['PAPER', 'VANILLA', 'FORGE', 'FABRIC', 'SPIGOT', 'NEOFORGE', 'MODRINTH', 'AUTO_CURSEFORGE']).optional(),
      version: z.string().optional().describe('Minecraft version, e.g. 1.21.1'),
      memory: z.string().optional().describe('e.g. 4G'),
      seed: z.string().optional(),
      worldUrl: z.string().optional().describe('ZIP to download'),
      worldName: z.string().optional().describe('existing world to use'),
      autoStart: z.boolean().optional(),
      modpack: z.string().optional().describe('slug, ID or URL'),
      modpackVersion: z.string().optional(),
      modLoader: z.enum(['forge', 'fabric', 'neoforge', 'quilt']).optional(),
    }, (body) => [['POST', '/servers', body]]);

  tool(features.rcon, 'run_rcon', true,
    'Run one console command on a running server, without a leading slash. Empty output can mean that the command ' +
    'printed nothing or that the console did not answer. The audit log keeps the command with passwords masked.',
    { name: resource, command: line.max(1024) },
    ({ name, command }) => [['POST', serverPath(name) + '/exec', { command }]]);

  tool(features.players, 'moderate_player', true,
    'Kick, ban, whitelist or op a player, or turn the whitelist on or off. ' +
    'All actions except whitelist_on and whitelist_off need player. Kick needs a running server. ' +
    'op and deop only write the file read at startup: on a running server use run_rcon with "op <player>" or ' +
    '"deop <player>" instead, or the change waits for a restart.', {
      name: resource.describe('server'),
      action: z.enum(['kick', 'ban', 'unban', 'whitelist_add', 'whitelist_remove', 'whitelist_on', 'whitelist_off', 'op', 'deop']),
      player: z.string().regex(/^\S{1,16}$/).optional(),
      reason: line.optional().describe('kick and ban only'),
      level: z.number().int().min(1).max(4).optional().describe('op only; default 4, full control'),
    }, ({ name, action, player, reason, level }) => {
      const base = serverPath(name);
      const who = () => need(player, 'player');
      only(action, { player, reason, level },
        ...(action === 'whitelist_on' || action === 'whitelist_off' ? [] : ['player']),
        ...(action === 'kick' || action === 'ban' ? ['reason'] : []), ...(action === 'op' ? ['level'] : []));
      switch (action) {
        case 'kick': return [['POST', base + '/kick', { player: who(), reason }]];
        case 'ban': return [['POST', base + '/bans', { player: who(), reason }]];
        case 'unban': return [['DELETE', base + '/bans/' + apiSegment(who())]];
        case 'whitelist_add': return [['POST', base + '/whitelist', { player: who() }]];
        case 'whitelist_remove': return [['DELETE', base + '/whitelist/' + apiSegment(who())]];
        case 'op': return [['POST', base + '/ops', { player: who(), level }]];
        case 'deop': return [['DELETE', base + '/ops/' + apiSegment(who())]];
        default: return [['PUT', base + '/whitelist/status', { enabled: action === 'whitelist_on' }]];
      }
    });

  tool(features.mods, 'manage_mods', true,
    'Add mods (slugs) or remove one (a single slug) in the server settings, or exclude/include an installed jar ' +
    '(filename, from get_mods). Create a config snapshot first; changes apply after stop and start.', {
      name: resource,
      action: z.enum(['add', 'remove', 'exclude', 'include']),
      slugs: z.array(resource).min(1).optional(),
      source: z.string().optional().describe('add only; default modrinth'),
      filename: resource.optional(),
    }, ({ name, action, slugs, source, filename }) => {
      const base = serverPath(name) + '/mods';
      only(action, { slugs, source, filename },
        ...(action === 'add' ? ['slugs', 'source'] : action === 'remove' ? ['slugs'] : ['filename']));
      if (action === 'add') return [['POST', base, { slugs: need(slugs, 'slugs'), source }]];
      if (action === 'remove') {
        const [slug, ...more] = need(slugs, 'slugs');
        if (more.length) throw new Error('Remove one mod at a time.');
        return [['DELETE', base + '/' + apiSegment(slug!)]];
      }
      return [['PATCH', base + '/installed/' + apiSegment(need(filename, 'filename')) + '/exclude', { excluded: action === 'exclude' }]];
    });

  tool(features.config, 'update_server_config', true,
    'Change settings of one server; get_server shows the current ones. Passwords cannot be changed here. ' +
    'Create a config snapshot first. Changes apply after ' + (cluster ? 'a restart.' : 'stop, then start.'),
    { name: resource, changes: (cluster ? clusterSettings : settings).refine((c) => Object.keys(c).length > 0, 'Give at least one setting.') },
    ({ name, changes }) => [['PATCH', serverPath(name) + '/config', changes]]);

  tool(features.configSnapshots, 'create_config_snapshot', false,
    'Save the current configuration files of one server, to return to after a bad change.',
    { name: resource, description: z.string().max(500).optional() },
    ({ name, description }) => [['POST', serverPath(name) + '/config-snapshots', { description }]]);

  const message = z.string().optional();
  if (cluster) {
    tool(features.backups, 'push_backup', true, 'Archive all worlds. This stops every server first: stop must be true.',
      { message, stop: z.literal(true) }, (body) => [['POST', '/backup/push', body]]);
  } else {
    tool(features.backups, 'push_backup', false, 'Back up all worlds to the configured GitHub repository.',
      { message }, (body) => [['POST', '/backup/push', body]]);
  }

  tool(features.worlds, 'manage_world', false,
    'Assign a world to a server, release it (its server returns to its default world), or render its web map. ' +
    'The server must be stopped to assign or release. Rendering can take longer than this call waits.', {
      world: resource,
      action: features.blueMap ? z.enum(['assign', 'release', 'render_map']) : z.enum(['assign', 'release']),
      server: resource.optional().describe('assign only'),
    }, ({ world, action, server: serverName }) => {
      const base = '/worlds/' + apiSegment(world);
      only(action, { server: serverName }, ...(action === 'assign' ? ['server'] : []));
      if (action === 'assign') return [['POST', base + '/assign', { serverName: need(serverName, 'server') }]];
      return action === 'release' ? [['POST', base + '/release']] : [['POST', base + '/map/render', {}]];
    });

  tool(features.hostnames, 'set_hostnames', true,
    'Replace all custom hostnames of one server (an empty list removes them) and/or apply the saved ones. ' +
    (cluster ? '' : 'Applying recreates the container, so a running server restarts.'),
    { name: resource, hostnames: z.array(z.string()).optional(), apply: z.boolean().default(false) },
    ({ name, hostnames, apply }) => {
      const base = serverPath(name) + '/hostnames';
      if (!hostnames && !apply) throw new Error('Give hostnames, apply, or both.');
      return [
        ...(hostnames ? [['PUT', base, { customHostnames: hostnames }] as Write] : []),
        ...(apply ? [['POST', base + '/apply'] as Write] : []),
      ];
    });

  tool(features.router, 'restart_router', true,
    'Restart mc-router. New connections to every server fail until it is back.', {},
    () => [['POST', '/router/restart']]);
}

import { runClusterJob } from './cluster-job.js';
import { createInterface } from 'node:readline';
import { runtimeCapabilities, type RuntimeCapabilities, type RuntimeFeature } from '@minecraft-docker/shared';
import { ManagementApi, apiSegment } from '../infrastructure/adapters/ManagementApi.js';
import { intFlag, stringFlag, type parseArgs } from '../lib/parse-args.js';

type Args = ReturnType<typeof parseArgs>;

function displayCapabilities(caps: RuntimeCapabilities, json: boolean) {
  if (json) return console.log(JSON.stringify(caps, null, 2));
  console.log('Runtime: ' + caps.runtime);
  for (const [name, enabled] of Object.entries(caps.features)) {
    console.log(name + ': ' + (enabled ? 'supported' : 'unsupported'));
  }
  const { gameDomain, routerAddress, tailscale, playit } = caps.connections;
  if (gameDomain) console.log('Game domain: ' + gameDomain);
  if (routerAddress) console.log('Router: ' + routerAddress);
  if (caps.runtime === 'kubernetes') {
    console.log('Deployment settings (connectivity not tested)');
    console.log('Tailscale: ' + (tailscale.configured ? tailscale.hostname ?? 'configured' : 'not configured'));
    console.log('playit: ' + (playit.configured ? 'configured' : 'not configured'));
  }
}

function unsupported(): never {
  throw new Error('Unsupported Kubernetes operation. Run mcctl capabilities to check availability.');
}

const configKeys: Record<string, string> = {
  MODE: 'gameMode', DIFFICULTY: 'difficulty', MAX_PLAYERS: 'maxPlayers', PVP: 'pvp',
  MOTD: 'motd', MEMORY: 'memory', VIEW_DISTANCE: 'viewDistance', SIMULATION_DISTANCE: 'simulationDistance',
  ALLOW_FLIGHT: 'allowFlight', ALLOW_NETHER: 'allowNether', SPAWN_PROTECTION: 'spawnProtection',
  ENABLE_WHITELIST: 'enableWhitelist', ENFORCE_WHITELIST: 'enforceWhitelist', LEVEL: 'level',
};

function setting(key: string, value: string): string | boolean | number {
  if (['pvp', 'allowFlight', 'allowNether', 'enableWhitelist', 'enforceWhitelist'].includes(key)) {
    if (!/^(true|false|on|off)$/i.test(value)) throw new Error('Expected true or false.');
    return /^(true|on)$/i.test(value);
  }
  if (['maxPlayers', 'viewDistance', 'simulationDistance', 'spawnProtection'].includes(key)) {
    return intFlag(key, value)!;
  }
  return value;
}

async function consoleSession(api: ManagementApi, path: string) {
  const reader = createInterface({ input: process.stdin, output: process.stdout, prompt: 'rcon> ' });
  try {
    if (process.stdin.isTTY) reader.prompt();
    for await (const line of reader) {
      if (line === 'exit' || line === 'quit') break;
      if (line.trim()) console.log((await api.request<{ output: string }>(path, 'POST', { command: line })).output);
      if (process.stdin.isTTY) reader.prompt();
    }
  } finally {
    reader.close();
  }
}

/** Only these paths already have API-backed adapters in the CLI composition root. */
export function delegatedManagementCommand({ command, subCommand }: Args): boolean {
  return command === 'audit' || command === 'config-snapshot' ||
    (command === 'backup' && subCommand === 'schedule');
}

/** Enter before update checks, platform paths, sudo, Docker or PM2. No host fallback. */
export async function clusterCommand({ command, subCommand, positional, flags }: Args): Promise<void> {
  const json = flags.json === true;
  if (command === 'console' && (subCommand === 'init' || subCommand === 'user')) {
    throw new Error('Kubernetes uses a separate console database. Use the admin Secret and console initContainer or manage users in the web console.');
  }
  const api = ManagementApi.fromEnv();
  if (!api) {
    if (command === 'capabilities') return displayCapabilities(runtimeCapabilities('docker-compose'), json);
    return unsupported();
  }
  const caps = await api.request<RuntimeCapabilities>('/capabilities');
  if (caps.runtime !== 'kubernetes') throw new Error('The management API is not configured for Kubernetes.');
  if (command === 'capabilities') return displayCapabilities(caps, json);
  const feature = (key: RuntimeFeature, ...allowed: string[]) => {
    if (caps.features?.[key] !== true || Object.keys(flags).some(f => !['json', 'root', ...allowed].includes(f))) {
      unsupported();
    }
  };
  const serverName = positional[0];
  const server = () => {
    if (!serverName) throw new Error('Server name is required.');
    return '/servers/' + apiSegment(serverName);
  };
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  const request = async (path: string, method = 'GET', data?: unknown) => print(await api.request(path, method, data));

  switch (command) {
    case 'backup': {
      if (subCommand === 'history' || subCommand === 'status') {
        feature('backups');
        if (positional.length) return unsupported();
        return request('/backup/' + subCommand);
      }
      const restore = subCommand === 'restore';
      feature('backups', 'id', 'world', 'stop', 'retry', ...(restore ? ['yes'] : []));
      const world = stringFlag('world', flags.world);
      const id = stringFlag('id', flags.id);
      if ((!restore && subCommand !== 'push') || !world || !id || positional.length !== Number(restore)) {
        throw new Error('Use backup push or backup restore <backup-id> with --world <world> --id <job-id>.');
      }
      if (restore && flags.yes !== true) throw new Error('Confirm restoration with --yes.');
      return runClusterJob(api, { action: restore ? 'restore' : 'backup', world, id,
        ...(restore && { backupId: serverName, confirm: true }),
        ...(flags.stop === true && { stop: true }), ...(flags.retry === true && { retry: true }) });
    }
    case 'world': {
      if (subCommand === 'jobs' && !positional.length) {
        feature('worlds');
        return request('/worlds/jobs/history');
      }
      if (subCommand === 'map') {
        feature('blueMap', 'id', 'stop', 'retry');
        const id = stringFlag('id', flags.id);
        if (!id || positional.length !== 1) throw new Error('Usage: mcctl world map <world> --id <job-id> [--stop]');
        return runClusterJob(api, { id, action: 'map', world: serverName,
          ...(flags.stop === true && { stop: true }), ...(flags.retry === true && { retry: true }) });
      }
      feature('worlds');
      if (subCommand === 'list' && positional.length === 0) return request('/worlds');
      if (!serverName) return unsupported();
      const path = '/worlds/' + apiSegment(serverName);
      if (subCommand === 'assign' && positional.length === 2) return request(path + '/assign', 'POST', { serverName: positional[1] });
      if (subCommand === 'release' && positional.length === 1) return request(path + '/release', 'POST');
      if (subCommand === 'info' && positional.length === 1) return request(path);
      return unsupported();
    }
    case 'migrate': {
      feature('worlds', 'source-server', 'source-claim', 'id', 'apply', 'yes', 'retry');
      const sourceServer = stringFlag('source-server', flags['source-server']);
      const sourceClaim = stringFlag('source-claim', flags['source-claim']);
      const id = stringFlag('id', flags.id);
      if (subCommand !== 'cluster' || !id || !sourceServer || !sourceClaim || !serverName || positional.length !== 1) {
        throw new Error('Usage: mcctl migrate cluster <world> --source-server <name> --source-claim <pvc> --id <id> [--apply --yes]');
      }
      if (flags.apply && flags.yes !== true) throw new Error('Review the inspection report and confirm with --apply --yes.');
      return runClusterJob(api, {
        id, sourceServer, sourceClaim, world: serverName, action: flags.apply === true ? 'migrate' : 'inspect',
        ...(flags.apply === true && { confirm: true }), ...(flags.retry === true && { retry: true }),
      });
    }
    case 'create': {
      feature('servers', 'type', 'version', 'memory', 'seed', 'world', 'no-start', 'modpack', 'modpack-version', 'mod-loader');
      if (!serverName || positional.length !== 1) throw new Error('Usage: mcctl create <server> [options]');
      const option = (key: string) => stringFlag(key, flags[key]);
      return request('/servers', 'POST', {
        name: serverName, type: option('type')?.toUpperCase(), version: option('version'),
        memory: option('memory'), seed: option('seed'), worldName: option('world'),
        autoStart: flags['no-start'] !== true, modpack: option('modpack'),
        modpackVersion: option('modpack-version'), modLoader: option('mod-loader'),
      });
    }
    case 'list':
    case 'status': {
      feature('servers', 'detail');
      if (serverName === 'router') unsupported();
      if (!serverName) return request('/servers' + (flags.detail ? '?include=summary' : ''));
      return request(server() + (flags.detail ? '' : '/status'));
    }
    case 'delete':
      feature('servers', 'yes', 'force');
      if (positional.length !== 1 || (flags.yes !== true && flags.force !== true)) {
        throw new Error('Confirm server deletion with mcctl delete <server> --yes. The world PVC is retained.');
      }
      return request(server(), 'DELETE');
    case 'start':
    case 'stop':
    case 'restart':
      feature('servers');
      if (positional.length !== 1) throw new Error('Provide exactly one server.');
      return request(server() + '/' + command, 'POST');
    case 'logs': {
      feature('logs', 'lines', 'follow');
      if (serverName === 'router') unsupported();
      const path = server() + '/logs?lines=' + (intFlag('lines', flags.lines) ?? 100);
      if (flags.follow) return api.followLogs(path + '&follow=true', log => console.log(json ? JSON.stringify({ log }) : log));
      const logs = await api.request<{ logs: string }>(path);
      return json ? print(logs) : console.log(logs.logs);
    }
    case 'rcon':
    case 'exec': {
      feature('rcon');
      const path = server() + '/exec';
      const cmd = positional.slice(1).join(' ');
      if (!cmd && command !== 'exec') return consoleSession(api, path);
      if (!cmd) throw new Error('An RCON command is required.');
      const result = await api.request<{ output: string }>(path, 'POST', { command: cmd });
      return json ? print(result) : console.log(result.output);
    }
    case 'config': {
      feature('config', 'pvp', 'no-pvp');
      const path = server() + '/config';
      if (flags.pvp || flags['no-pvp']) {
        if (positional.length !== 1 || (flags.pvp && flags['no-pvp'])) unsupported();
        return request(path, 'PATCH', { pvp: !!flags.pvp });
      }
      const [, key, value] = positional;
      if (!key) return request(path);
      const field = configKeys[key.toUpperCase()] ?? (Object.values(configKeys).includes(key) ? key : undefined);
      if (!field || positional.length > 3) unsupported();
      if (value === undefined) {
        const { config } = await api.request<{ config: Record<string, unknown> }>(path);
        return print({ [field]: config[field] ?? null });
      }
      return request(path, 'PATCH', { [field]: setting(field, value) });
    }
    case 'hostnames': {
      feature('hostnames');
      const path = server() + '/hostnames';
      const [, action, ...hosts] = positional;
      if (!action) return request(path);
      if ((action === 'set' && hosts.length) || (action === 'clear' && !hosts.length)) {
        return request(path, 'PUT', { customHostnames: hosts });
      }
      throw new Error('Usage: mcctl hostnames <server> [set <domain> ... | clear]');
    }
    default:
      return unsupported();
  }
}

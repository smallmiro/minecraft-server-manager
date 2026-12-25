import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { z } from 'zod';
import { apiSegment, type ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';
import { redact } from '@minecraft-docker/shared/utils';

/** Label to API path; a falsy path is a part this runtime or call does not need. */
type Requests = Record<string, string | false | undefined>;

export function registerReadTools(server: McpServer, api: ManagementApi, { runtime, features }: RuntimeCapabilities) {
  const tool = <Shape extends z.ZodRawShape>(
    enabled: boolean, name: string, description: string, shape: Shape,
    requests: (args: z.infer<z.ZodObject<Shape>>) => Requests,
  ) => {
    if (!enabled) return;
    server.registerTool(
      name,
      { description, inputSchema: shape as z.ZodRawShape, annotations: { readOnlyHint: true } },
      async (args) => {
        const wanted = Object.entries(requests(args as z.infer<z.ZodObject<Shape>>))
          .filter((entry): entry is [string, string] => !!entry[1]);
        if (!wanted.length) throw new Error('Missing arguments. See the tool description.');
        const errors: Error[] = [];
        // ManagementApi errors carry no response body or key, so they are safe to return.
        const results = await Promise.all(wanted.map(async ([label, path]) =>
          [label, await api.request(path).catch((error: Error) => {
            errors.push(error);
            return { error: error.message };
          })] as const));
        if (errors.length === wanted.length) throw errors[0];
        return { content: [{ type: 'text' as const, text: JSON.stringify(redact(Object.fromEntries(results))) }] };
      },
    );
  };

  const resource = z.string().min(1);
  const serverPath = (name: string) => '/servers/' + apiSegment(name);
  const query = (params: Record<string, string | number | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, String(value));
    // Not search.size: Node 18 before 18.16 lacks it, and filters would be dropped silently.
    const text = search.toString();
    return text ? '?' + text : '';
  };

  tool(true, 'get_overview', 'Runtime capabilities, status of all servers and mc-router routes.', {}, () => ({
    capabilities: '/capabilities',
    servers: features.servers && '/servers-status',
    router: features.router && '/router/status',
  }));

  tool(features.servers || features.config, 'get_server', 'Details and configuration of one server (secrets masked).',
    { name: resource }, ({ name }) => ({
      server: features.servers && serverPath(name),
      config: features.config && serverPath(name) + '/config',
    }));

  tool(features.logs, 'get_server_logs', 'Recent log lines of one server.',
    { name: resource, lines: z.number().int().min(1).max(500).default(100) },
    ({ name, lines }) => ({ logs: serverPath(name) + '/logs' + query({ lines }) }));

  tool(features.players, 'list_players',
    'Players of a server (name) and/or Mojang profile of a player (username). Give at least one.',
    { name: resource.optional(), username: resource.optional() },
    ({ name, username }) => ({
      players: name !== undefined && serverPath(name) + '/players',
      profile: username !== undefined && '/players/' + apiSegment(username),
    }));

  tool(features.players, 'get_access_lists', 'Whitelist, operators and bans of one server.',
    { name: resource }, ({ name }) => ({
      whitelist: serverPath(name) + '/whitelist',
      whitelistStatus: serverPath(name) + '/whitelist/status',
      ops: serverPath(name) + '/ops',
      bans: serverPath(name) + '/bans',
    }));

  tool(features.worlds, 'get_worlds', 'List worlds, or details of one world (name).',
    { name: resource.optional() }, ({ name }) => {
      if (name === undefined) return { worlds: '/worlds' };
      const path = '/worlds/' + apiSegment(name);
      // A cluster serves neither level.dat info nor player statistics.
      const host = runtime === 'docker-compose';
      return { world: path, info: host && path + '/info', stats: host && path + '/stats' };
    });

  tool(features.backups, 'get_backups', 'Backup configuration, history and schedules.', {}, () => ({
    status: '/backup/status',
    history: '/backup/history',
    schedules: '/backup/schedules',
  }));

  const filter = z.string().optional();
  tool(features.audit, 'get_audit_logs', 'Audit log entries (newest first) and statistics.', {
    action: filter.describe('comma-separated for multiple'),
    actor: filter,
    targetType: filter.describe('server or player'),
    targetName: filter.describe('partial match'),
    status: z.enum(['success', 'failure']).optional(),
    from: filter.describe('ISO 8601 date-time'),
    to: filter.describe('ISO 8601 date-time'),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
  }, (filters) => ({ entries: '/audit-logs' + query(filters), stats: '/audit-logs/stats' }));

  tool(features.configSnapshots, 'get_config_snapshots',
    'Config snapshots of a server (name), or the diff between two snapshot IDs (from and to).',
    { name: resource.optional(), from: resource.optional(), to: resource.optional() },
    ({ name, from, to }) => ({
      snapshots: name !== undefined && serverPath(name) + '/config-snapshots',
      diff: from !== undefined && to !== undefined &&
        '/config-snapshots/' + apiSegment(from) + '/diff/' + apiSegment(to),
    }));

  tool(features.mods, 'get_mods', 'Installed mods of a server (name) and/or a Modrinth search (query). Give at least one.',
    { name: resource.optional(), query: resource.optional() },
    ({ name, query: q }) => ({
      installed: name !== undefined && serverPath(name) + '/mods/installed',
      search: q !== undefined && '/mods/search' + query({ q }),
    }));

  tool(features.files, 'browse_files',
    'List a directory in the server data folder, or read a file with read=true (secrets masked).',
    { name: resource, path: resource.default('/'), read: z.boolean().default(false) },
    ({ name, path, read }) => ({
      [read ? 'file' : 'directory']: serverPath(name) + '/files' + (read ? '/read' : '') + query({ path }),
    }));
}

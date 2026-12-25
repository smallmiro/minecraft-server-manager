import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { runtimeCapabilities, type RuntimeCapabilities } from '@minecraft-docker/shared';
import { createMcpServer } from '../../../../src/commands/mcp/server.js';
import { ManagementApi } from '../../../../src/infrastructure/adapters/ManagementApi.js';

const ALL = ['browse_files', 'get_access_lists', 'get_audit_logs', 'get_backups', 'get_config_snapshots',
  'get_mods', 'get_overview', 'get_server', 'get_server_logs', 'get_worlds', 'list_players'];

const OPS = ['create_config_snapshot', 'create_server', 'manage_mods', 'manage_world', 'moderate_player', 'push_backup',
  'restart_router', 'run_rcon', 'server_power', 'set_hostnames', 'update_server_config'];

const DESTRUCTIVE = ['delete_file', 'delete_server', 'delete_world', 'rename_file', 'reset_world', 'restore_backup',
  'restore_config_snapshot', 'write_file'];

describe('mcctl mcp tools', () => {
  let http: Server, client: Client, capabilities: RuntimeCapabilities;
  let requests: Array<{ method?: string; url: string; headers: IncomingHttpHeaders; body: string }>;
  let replies: Record<string, [number, unknown]>;

  beforeEach(async () => {
    capabilities = runtimeCapabilities('docker-compose');
    requests = [];
    replies = {};
    http = createServer(async (req, res) => {
      const url = req.url!;
      const request = { method: req.method, url, headers: req.headers, body: '' };
      requests.push(request);
      for await (const chunk of req) request.body += chunk;
      const [status, body] = url === '/api/capabilities' ? [200, capabilities] : replies[url.split('?')[0]!] ?? [200, {}];
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    }).listen(0, '127.0.0.1');
    await once(http, 'listening');
  });

  afterEach(async () => {
    await client?.close();
    http.close();
  });

  async function connect(allowDestructive?: boolean) {
    const { port } = http.address() as { port: number };
    const server = await createMcpServer(ManagementApi.fromUrl('http://127.0.0.1:' + port, 'fixture-key', 'mcp'), allowDestructive);
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);
  }

  const names = async () => (await client.listTools()).tools.map(t => t.name).sort();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    requests.length = 0;
    const result = await client.callTool({ name, arguments: args });
    return { isError: result.isError === true, text: (result.content as Array<{ text: string }>)[0]!.text };
  };
  const urls = () => requests.map(r => r.url).sort();

  it('marks which tools read, change and disrupt', async () => {
    await connect();
    expect(await names()).toEqual([...ALL, ...OPS].sort());
    const additive = ['create_config_snapshot', 'create_server', 'manage_world', 'push_backup'];
    for (const { name, annotations } of (await client.listTools()).tools) {
      expect([name, annotations?.readOnlyHint]).toEqual([name, ALL.includes(name)]);
      if (OPS.includes(name)) expect([name, annotations?.destructiveHint]).toEqual([name, !additive.includes(name)]);
    }
  });

  it('hides tools for features the runtime does not support', async () => {
    capabilities = runtimeCapabilities('kubernetes');
    await connect();
    expect(await names()).toEqual(['create_server', 'get_audit_logs', 'get_overview', 'get_server', 'get_server_logs',
      'run_rcon', 'server_power', 'set_hostnames', 'update_server_config']);
    await call('get_overview');
    expect(urls()).toEqual(['/api/capabilities', '/api/servers-status']);
  });

  it('calls only the world endpoints the cluster serves', async () => {
    capabilities = runtimeCapabilities('kubernetes', { worldJobs: true });
    await connect();
    await call('get_worlds', { name: 'w' });
    expect(urls()).toEqual(['/api/worlds/w']);
  });

  it.each<[string, Record<string, unknown>, string[]]>([
    ['get_overview', {}, ['/api/capabilities', '/api/router/status', '/api/servers-status']],
    ['get_server', { name: 'a b' }, ['/api/servers/a%20b', '/api/servers/a%20b/config']],
    ['get_server_logs', { name: 's' }, ['/api/servers/s/logs?lines=100']],
    ['get_server_logs', { name: 's', lines: 500 }, ['/api/servers/s/logs?lines=500']],
    ['list_players', { name: 's', username: 'Notch' }, ['/api/players/Notch', '/api/servers/s/players']],
    ['get_access_lists', { name: 's' }, ['/api/servers/s/bans', '/api/servers/s/ops', '/api/servers/s/whitelist', '/api/servers/s/whitelist/status']],
    ['get_worlds', {}, ['/api/worlds']],
    ['get_worlds', { name: 'w' }, ['/api/worlds/w', '/api/worlds/w/info', '/api/worlds/w/stats']],
    ['get_backups', {}, ['/api/backup/history', '/api/backup/schedules', '/api/backup/status']],
    ['get_audit_logs', { targetName: 'a&b', limit: 5 }, ['/api/audit-logs/stats', '/api/audit-logs?targetName=a%26b&limit=5']],
    ['get_config_snapshots', { name: 's' }, ['/api/servers/s/config-snapshots']],
    ['get_config_snapshots', { from: 'one', to: 'two' }, ['/api/config-snapshots/one/diff/two']],
    ['get_mods', { name: 's', query: 'fabric api' }, ['/api/mods/search?q=fabric+api', '/api/servers/s/mods/installed']],
    ['browse_files', { name: 's' }, ['/api/servers/s/files?path=%2F']],
    ['browse_files', { name: 's', path: 'a&b', read: true }, ['/api/servers/s/files/read?path=a%26b']],
  ])('%s %j calls the API with GET and X-Mcctl-Client: mcp', async (tool, args, expected) => {
    await connect();
    expect((await call(tool, args)).isError).toBe(false);
    expect(urls()).toEqual(expected);
    for (const request of requests) {
      expect(request.method).toBe('GET');
      expect(request.headers['x-mcctl-client']).toBe('mcp');
      expect(request.headers['x-api-key']).toBe('fixture-key');
      expect(request.headers['x-user'] ?? request.headers['x-role']).toBeUndefined();
    }
  });

  it('rejects unsafe arguments without calling the API', async () => {
    await connect();
    for (const [tool, args] of [
      ['get_server', { name: '..' }], ['get_server_logs', { name: 's', lines: 501 }],
      ['list_players', {}], ['get_mods', {}], ['get_config_snapshots', { from: 'one' }],
    ] as const) {
      expect((await call(tool, args)).isError).toBe(true);
      expect(requests).toEqual([]);
    }
  });

  it('masks secrets in config, file, log and diff output', async () => {
    replies = {
      '/api/servers/s/config': [200, { config: { rconPassword: 'hunter2', websocketPassword: 'hunter2' } }],
      '/api/servers/s/files/read': [200, { path: 'server.properties', content: 'rcon.password=hunter2\nmotd=hi' }],
      '/api/servers/s/logs': [200, { logs: 'RCON_PASSWORD=hunter2\n', lines: 1 }],
      '/api/config-snapshots/a/diff/b': [200, { changes: [{ path: 'config.env', oldContent: 'RCON_PASSWORD=hunter2', newContent: 'RCON_PASSWORD=hunter2' }] }],
    };
    await connect();
    for (const [tool, args] of [
      ['get_server', { name: 's' }], ['browse_files', { name: 's', path: 'server.properties', read: true }],
      ['get_server_logs', { name: 's' }], ['get_config_snapshots', { from: 'a', to: 'b' }],
    ] as const) {
      const { text } = await call(tool, args);
      expect(text).toContain('***');
      expect(text).not.toContain('hunter2');
    }
  });

  it('reports failures by status only and keeps the sections that worked', async () => {
    replies = { '/api/backup/history': [400, { message: 'fixture-key' }] };
    await connect();
    const partial = await call('get_backups');
    expect(partial.isError).toBe(false);
    expect(partial.text).toContain('request rejected (HTTP 400)');
    expect(partial.text).not.toContain('fixture-key');

    replies = { '/api/servers/s/logs': [500, { message: 'fixture-key' }] };
    const failed = await call('get_server_logs', { name: 's' });
    expect(failed).toEqual({ isError: true, text: 'Management API unavailable (HTTP 500).' });
  });

  const server = '/api/servers/s';
  it.each<[string, Record<string, unknown>, Array<[string, string, unknown?]>]>([
    ['server_power', { name: 'a b', action: 'start' }, [['POST', '/api/servers/a%20b/start']]],
    ['server_power', { name: 's', action: 'stop' }, [['POST', server + '/stop']]],
    ['server_power', { name: 's', action: 'restart' }, [['POST', server + '/restart']]],
    ['create_server', { name: 's', type: 'PAPER', version: '1.21.1', memory: '4G', autoStart: false },
      [['POST', '/api/servers', { name: 's', type: 'PAPER', version: '1.21.1', memory: '4G', autoStart: false }]]],
    ['run_rcon', { name: 's', command: 'say hi' }, [['POST', server + '/exec', { command: 'say hi' }]]],
    ['moderate_player', { name: 's', action: 'kick', player: 'Steve', reason: 'afk' }, [['POST', server + '/kick', { player: 'Steve', reason: 'afk' }]]],
    ['moderate_player', { name: 's', action: 'ban', player: 'Steve' }, [['POST', server + '/bans', { player: 'Steve' }]]],
    ['moderate_player', { name: 's', action: 'unban', player: 'Steve' }, [['DELETE', server + '/bans/Steve']]],
    ['moderate_player', { name: 's', action: 'whitelist_add', player: 'Steve' }, [['POST', server + '/whitelist', { player: 'Steve' }]]],
    ['moderate_player', { name: 's', action: 'whitelist_remove', player: 'Steve' }, [['DELETE', server + '/whitelist/Steve']]],
    ['moderate_player', { name: 's', action: 'whitelist_on' }, [['PUT', server + '/whitelist/status', { enabled: true }]]],
    ['moderate_player', { name: 's', action: 'whitelist_off' }, [['PUT', server + '/whitelist/status', { enabled: false }]]],
    ['moderate_player', { name: 's', action: 'op', player: 'Steve', level: 2 }, [['POST', server + '/ops', { player: 'Steve', level: 2 }]]],
    ['moderate_player', { name: 's', action: 'deop', player: 'Steve' }, [['DELETE', server + '/ops/Steve']]],
    ['manage_mods', { name: 's', action: 'add', slugs: ['sodium', 'lithium'] }, [['POST', server + '/mods', { slugs: ['sodium', 'lithium'] }]]],
    ['manage_mods', { name: 's', action: 'remove', slugs: ['a/b'] }, [['DELETE', server + '/mods/a%2Fb']]],
    ['manage_mods', { name: 's', action: 'exclude', filename: 'a+b.jar' }, [['PATCH', server + '/mods/installed/a%2Bb.jar/exclude', { excluded: true }]]],
    ['manage_mods', { name: 's', action: 'include', filename: 'a.jar' }, [['PATCH', server + '/mods/installed/a.jar/exclude', { excluded: false }]]],
    ['update_server_config', { name: 's', changes: { maxPlayers: 10, pvp: false, motd: 'hi' } }, [['PATCH', server + '/config', { maxPlayers: 10, pvp: false, motd: 'hi' }]]],
    ['create_config_snapshot', { name: 's', description: 'before' }, [['POST', server + '/config-snapshots', { description: 'before' }]]],
    ['create_config_snapshot', { name: 's' }, [['POST', server + '/config-snapshots', {}]]],
    ['push_backup', { message: 'nightly' }, [['POST', '/api/backup/push', { message: 'nightly' }]]],
    ['manage_world', { world: 'w', action: 'assign', server: 's' }, [['POST', '/api/worlds/w/assign', { serverName: 's' }]]],
    ['manage_world', { world: 'w', action: 'release' }, [['POST', '/api/worlds/w/release']]],
    ['manage_world', { world: 'w', action: 'render_map' }, [['POST', '/api/worlds/w/map/render', {}]]],
    ['set_hostnames', { name: 's', hostnames: ['mc.example.com'] }, [['PUT', server + '/hostnames', { customHostnames: ['mc.example.com'] }]]],
    ['set_hostnames', { name: 's', hostnames: [], apply: true }, [['PUT', server + '/hostnames', { customHostnames: [] }], ['POST', server + '/hostnames/apply']]],
    ['set_hostnames', { name: 's', apply: true }, [['POST', server + '/hostnames/apply']]],
    ['restart_router', {}, [['POST', '/api/router/restart']]],
  ])('%s %j writes through the API', async (tool, args, expected) => {
    await connect();
    expect((await call(tool, args)).isError).toBe(false);
    expect(requests.map((r) => [r.method, r.url, ...(r.body ? [JSON.parse(r.body)] : [])])).toEqual(expected);
    for (const request of requests) expect(request.headers['x-mcctl-client']).toBe('mcp');
  });

  it.each<[string, Record<string, unknown>]>([
    ['server_power', { name: '..', action: 'stop' }],
    ['server_power', { name: 's', action: 'delete' }],
    ['run_rcon', { name: '..', command: 'list' }],
    ['run_rcon', { name: 's', command: '' }],
    ['run_rcon', { name: 's', command: 'list\nstop' }],
    ['moderate_player', { name: 's', action: 'ban' }],
    ['moderate_player', { name: 's', action: 'unban', player: '..' }],
    ['moderate_player', { name: 's', action: 'whitelist_add', player: 'Steve reason' }],
    ['moderate_player', { name: 's', action: 'kick', player: 'Steve', reason: 'a\nb' }],
    ['manage_mods', { name: 's', action: 'add' }],
    ['manage_mods', { name: 's', action: 'remove', slugs: ['a', 'b'] }],
    ['manage_mods', { name: 's', action: 'remove', slugs: ['..'] }],
    ['manage_mods', { name: 's', action: 'exclude' }],
    ['update_server_config', { name: 's', changes: {} }],
    ['update_server_config', { name: 's', changes: { rconPassword: 'x' } }],
    ['update_server_config', { name: 's', changes: { unknown: 1 } }],
    ['manage_world', { world: 'w', action: 'assign' }],
    ['manage_world', { world: '..', action: 'release' }],
    ['set_hostnames', { name: 's' }],
    // An argument the action does not use must not be dropped silently.
    ['manage_world', { world: 'w', action: 'release', server: 'a' }],
    ['moderate_player', { name: 's', action: 'whitelist_on', player: 'Steve' }],
    ['moderate_player', { name: 's', action: 'deop', player: 'Steve', level: 1 }],
    ['moderate_player', { name: 's', action: 'unban', player: 'Steve', reason: 'x' }],
    ['manage_mods', { name: 's', action: 'remove', slugs: ['a'], source: 'modrinth' }],
    ['manage_mods', { name: 's', action: 'add', slugs: ['a'], filename: 'a.jar' }],
    ['manage_mods', { name: 's', action: 'exclude', filename: 'a.jar', slugs: ['a'] }],
    ['create_server', { name: 's', sudoPassword: 'x' }],
  ])('%s refuses %j without calling the API', async (tool, args) => {
    await connect();
    expect((await call(tool, args)).isError).toBe(true);
    expect(requests).toEqual([]);
  });

  it('does not apply hostnames when saving them failed', async () => {
    replies = { [server + '/hostnames']: [409, {}] };
    await connect();
    const { isError, text } = await call('set_hostnames', { name: 's', hostnames: ['a.example'], apply: true });
    expect(isError).toBe(true);
    expect(text).toMatch(/HTTP 409.*get_audit_logs/);
    expect(requests).toHaveLength(1);
  });

  it('masks secrets in command output', async () => {
    replies = { [server + '/exec']: [200, { success: true, output: 'rcon.password=hunter2' }] };
    await connect();
    const { text } = await call('run_rcon', { name: 's', command: 'x' });
    expect(text).toContain('***');
    expect(text).not.toContain('hunter2');
  });

  it('says that a write without an answer may still have happened', async () => {
    await connect();
    http.closeAllConnections();
    http.close();
    const { isError, text } = await call('server_power', { name: 's', action: 'stop' });
    expect(isError).toBe(true);
    expect(text).toMatch(/may still .*check/i);
  });

  it('asks for consent to stop every server before a cluster backup', async () => {
    capabilities = runtimeCapabilities('kubernetes', { archives: true });
    await connect();
    const push = (await client.listTools()).tools.find((t) => t.name === 'push_backup');
    expect(push?.annotations?.destructiveHint).toBe(true);
    expect((await call('push_backup', {})).isError).toBe(true);
    expect(requests).toEqual([]);
    expect((await call('push_backup', { stop: true })).isError).toBe(false);
    expect(JSON.parse(requests[0]!.body)).toEqual({ stop: true });
  });

  it('offers only the settings a cluster accepts', async () => {
    capabilities = runtimeCapabilities('kubernetes');
    await connect();
    expect((await call('update_server_config', { name: 's', changes: { hardcore: true } })).isError).toBe(true);
    expect(requests).toEqual([]);
    expect((await call('update_server_config', { name: 's', changes: { motd: 'hi' } })).isError).toBe(false);
  });

  describe('with --allow-destructive (#1117)', () => {
    const HASH = 'abc1234';
    /** Tool, arguments, name of the argument that confirm repeats, and the expected request. */
    const CALLS: Array<[string, Record<string, unknown>, string, [string, string, unknown?]]> = [
      ['delete_server', { name: 's' }, 'name', ['DELETE', server]],
      ['reset_world', { name: 's' }, 'name', ['POST', server + '/world/reset']],
      ['delete_world', { world: 'w' }, 'world', ['DELETE', '/api/worlds/w']],
      ['write_file', { name: 's', path: 'plugins/a b.yml', content: 'x: 1' }, 'path',
        ['PUT', server + '/files/write?path=plugins%2Fa+b.yml&overwrite=false', { content: 'x: 1' }]],
      ['write_file', { name: 's', path: 'a.yml', content: '', overwrite: true }, 'path',
        ['PUT', server + '/files/write?path=a.yml&overwrite=true', { content: '' }]],
      ['delete_file', { name: 's', path: 'a.yml' }, 'path', ['DELETE', server + '/files?path=a.yml&recursive=false']],
      ['rename_file', { name: 's', path: 'a.yml', newPath: 'b/c.yml' }, 'path',
        ['POST', server + '/files/rename?recursive=false', { oldPath: 'a.yml', newPath: 'b/c.yml' }]],
      ['restore_backup', { backup: HASH }, 'backup', ['POST', '/api/backup/restore', { commitHash: HASH }]],
      ['restore_config_snapshot', { name: 's', snapshotId: 'id-1' }, 'snapshotId',
        ['POST', server + '/config-snapshots/id-1/restore', { createSnapshotBeforeRestore: true }]],
    ];

    /** Every single call must stay without a request: call() forgets the requests of the one before. */
    const refused = async (tool: string, args: Record<string, unknown>) => {
      const { isError, text } = await call(tool, args);
      expect([tool, args, isError, requests]).toEqual([tool, args, true, []]);
      return text;
    };

    it('adds the destructive tools, all marked as such', async () => {
      await connect(true);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...ALL, ...OPS, ...DESTRUCTIVE].sort());
      for (const { name, annotations, description } of tools.filter((t) => DESTRUCTIVE.includes(t.name))) {
        expect([name, annotations]).toMatchObject([name, { readOnlyHint: false, destructiveHint: true }]);
        expect([name, description]).toEqual([name, expect.stringMatching(/user has approved/)]);
      }
    });

    it.each(CALLS)('%s %j sends one request', async (tool, args, target, [method, url, body]) => {
      await connect(true);
      expect((await call(tool, { ...args, confirm: args[target] })).isError).toBe(false);
      expect(requests).toHaveLength(1);
      expect([requests[0]!.method, requests[0]!.url]).toEqual([method, url]);
      expect(requests[0]!.body ? JSON.parse(requests[0]!.body) : undefined).toEqual(body);
    });

    it.each(CALLS)('%s %j does nothing without the exact confirmation', async (tool, args, target) => {
      await connect(true);
      const value = String(args[target]);
      for (const confirm of [undefined, '', true, value + ' ', ' ' + value, value.toUpperCase(), 'yes']) {
        await refused(tool, { ...args, confirm });
      }
    });

    it.each([
      ['delete_server', { name: 's', force: true }, 's'],
      ['delete_server', { name: 's', deleteWorld: true }, 's'],
      ['restore_config_snapshot', { name: 's', snapshotId: 'id', force: true }, 'id'],
      ['restore_config_snapshot', { name: 's', snapshotId: 'id', createSnapshotBeforeRestore: false }, 'id'],
      ['restore_backup', { backup: 'HEAD~10' }, 'HEAD~10'],
      ['restore_backup', { backup: 'abc123' }, 'abc123'],
      ['delete_server', { name: '..' }, '..'],
      ['delete_world', { world: '..' }, '..'],
    ])('%s refuses %j', async (tool, args, confirm) => {
      await connect(true);
      await refused(tool, { ...args, confirm });
    });

    it.each(['', '/', '.', '..', './a', 'a/..', 'a/../b', '/a', 'a/', 'a//b', 'a\\b', 'a\0b', 'a\nb'])(
      'file tools refuse the path %j', async (path) => {
        await connect(true);
        const args = { name: 's', path, confirm: path };
        await refused('delete_file', args);
        await refused('write_file', { ...args, content: 'x' });
        await refused('rename_file', { ...args, newPath: 'ok' });
        await refused('rename_file', { ...args, path: 'ok', newPath: path, confirm: 'ok' });
      });

    it('write_file refuses the mask that browse_files shows instead of a secret', async () => {
      await connect(true);
      expect(await refused('write_file',
        { name: 's', path: 'a.yml', content: 'password: ***\n', overwrite: true, confirm: 'a.yml' })).toMatch(/masked/);
    });

    it('offers only what a cluster supports', async () => {
      capabilities = runtimeCapabilities('kubernetes', { archives: true, worldJobs: true });
      await connect(true);
      expect((await names()).filter((n) => DESTRUCTIVE.includes(n))).toEqual(['delete_server', 'restore_backup']);
      replies['/api/backup/history'] = [200, { commits: [{ hash: 'archive-w-1' }], total: 1 }];
      await call('restore_backup', { backup: 'archive-w-1', confirm: 'archive-w-1' });
      expect(requests.map((r) => [r.method, r.url])).toEqual([['GET', '/api/backup/history'], ['POST', '/api/backup/restore']]);
      expect(JSON.parse(requests[1]!.body)).toEqual({ commitHash: 'archive-w-1', confirm: true });
      // The cluster would take this for the start of archive-w-1.
      expect((await call('restore_backup', { backup: 'archive-w', confirm: 'archive-w' })).isError).toBe(true);
      expect(requests.map((r) => r.method)).toEqual(['GET']);
      await refused('restore_backup', { backup: 'save1', confirm: 'save1' }); // shorter than the API takes
    });

    it('leaves out the tools whose safeguards an older API does not have', async () => {
      delete (capabilities.features as Partial<RuntimeCapabilities['features']>).guardedChanges;
      await connect(true);
      expect((await names()).filter((n) => DESTRUCTIVE.includes(n))).toEqual(['delete_server', 'delete_world']);
    });
  });
});

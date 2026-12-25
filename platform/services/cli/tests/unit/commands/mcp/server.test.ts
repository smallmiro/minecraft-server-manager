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

describe('mcctl mcp read tools', () => {
  let http: Server, client: Client, capabilities: RuntimeCapabilities;
  let requests: Array<{ method?: string; url: string; headers: IncomingHttpHeaders }>;
  let replies: Record<string, [number, unknown]>;

  beforeEach(async () => {
    capabilities = runtimeCapabilities('docker-compose');
    requests = [];
    replies = {};
    http = createServer((req, res) => {
      const url = req.url!;
      requests.push({ method: req.method, url, headers: req.headers });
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

  async function connect() {
    const { port } = http.address() as { port: number };
    const server = await createMcpServer(ManagementApi.fromUrl('http://127.0.0.1:' + port, 'fixture-key', 'mcp'));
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

  it('lists only read-only Tier 1 tools', async () => {
    await connect();
    expect(await names()).toEqual(ALL);
    for (const tool of (await client.listTools()).tools) expect(tool.annotations?.readOnlyHint).toBe(true);
  });

  it('hides tools for features the runtime does not support', async () => {
    capabilities = runtimeCapabilities('kubernetes');
    await connect();
    expect(await names()).toEqual(['get_audit_logs', 'get_overview', 'get_server', 'get_server_logs']);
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
});

import { readFileSync } from 'node:fs';
import { Paths } from '@minecraft-docker/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';
import { apiSettings } from '../../lib/local-api.js';
import { registerDestructiveTools } from './destructive-tools.js';
import { registerOpsTools } from './ops-tools.js';
import { registerReadTools } from './read-tools.js';

export async function createMcpServer(api: ManagementApi, allowDestructive = false): Promise<McpServer> {
  const capabilities = await api.request<RuntimeCapabilities>('/capabilities');
  if (!capabilities?.features) throw new Error('Invalid management API response.');
  const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf-8'));
  const server = new McpServer({ name: 'mcctl', version });
  registerReadTools(server, api, capabilities);
  registerOpsTools(server, api, capabilities);
  if (allowDestructive) registerDestructiveTools(server, api, capabilities);
  return server;
}

/** Extra arguments are refused: `--allow-destructive false` would otherwise turn the option on. */
export function allowsDestructive(flag: string | boolean | undefined, extra: string[]): boolean {
  if (extra.length || typeof flag === 'string') throw new Error('mcctl mcp takes no arguments, and --allow-destructive takes no value');
  return flag === true;
}

/** stdout belongs to JSON-RPC: anything for the user goes to stderr. */
export async function mcpCommand(flag?: string | boolean, extra: string[] = [], env = process.env, root?: string): Promise<number> {
  try {
    const allowDestructive = allowsDestructive(flag, extra);
    const { url, key } = apiSettings(env, new Paths(root ?? env.MCCTL_ROOT).root);
    if (!url && !key) throw new Error('mcctl mcp needs MCCTL_API_URL and MCCTL_API_KEY, or a local installation set up with: mcctl console init');
    const api = ManagementApi.fromUrl(url, key, 'mcp', 'mcctl mcp');
    await (await createMcpServer(api, allowDestructive)).connect(new StdioServerTransport());
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'MCP server failed to start');
    return 1;
  }
}

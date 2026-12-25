import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';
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

/** stdout belongs to JSON-RPC: anything for the user goes to stderr. */
export async function mcpCommand(allowDestructive: string | boolean = false, env = process.env): Promise<number> {
  try {
    if (typeof allowDestructive !== 'boolean') throw new Error('--allow-destructive takes no value');
    const api = ManagementApi.fromUrl(env.MCCTL_API_URL, env.MCCTL_API_KEY, 'mcp', 'mcctl mcp');
    await (await createMcpServer(api, allowDestructive)).connect(new StdioServerTransport());
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'MCP server failed to start');
    return 1;
  }
}

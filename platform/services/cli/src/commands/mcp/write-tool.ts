import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { redact } from '@minecraft-docker/shared/utils';
import { z } from 'zod';
import { apiSegment, ManagementApiError, type ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';

/** Method, API path and JSON body. */
export type Write = [method: string, path: string, body?: unknown];

/** Creating, stopping and backing up are slow. fetch itself gives up after 300 seconds. */
const TIMEOUT_MS = 290_000;

export const resource = z.string().min(1);

export const serverPath = (name: string) => '/servers/' + apiSegment(name);

/** Registers tools that change something, on one MCP server. */
export function writeTools(server: McpServer, api: ManagementApi) {
  return <Shape extends z.ZodRawShape>(
    enabled: boolean, name: string, destructiveHint: boolean, description: string, shape: Shape,
    writes: (args: z.infer<z.ZodObject<Shape>>) => Write[] | Promise<Write[]>,
  ) => {
    if (!enabled) return;
    server.registerTool(
      name,
      // Strict: a misspelled or unsupported argument must not be dropped silently on a write.
      { description, inputSchema: z.strictObject(shape), annotations: { readOnlyHint: false, destructiveHint } },
      async (args: unknown) => {
        const results: unknown[] = [];
        // In order, stopping at the first failure.
        for (const [method, path, body] of await writes(args as z.infer<z.ZodObject<Shape>>)) {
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
}

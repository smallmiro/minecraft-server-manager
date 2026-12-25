import type { FastifyRequest } from 'fastify';

/** Auth plugin validates keys and, for combined mode, source addresses. */
export function hasManagementKey(request: FastifyRequest): boolean {
  const { mode, apiKey } = request.server.authConfig;
  return (mode === 'api-key' || mode === 'combined') && !!apiKey && request.headers['x-api-key'] === apiKey;
}

/** This marker identifies a client, never a user or role. */
export function managementActor(request: FastifyRequest): string {
  const client = request.headers['x-mcctl-client'];
  return (client === 'cli' || client === 'mcp') && hasManagementKey(request)
    ? `${client}:remote` : 'api:console';
}

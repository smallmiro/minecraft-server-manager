import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { InClusterKubernetesClient } from '../src/infrastructure/adapters/kubernetes/client.js';

it('sends DELETE preconditions as a complete JSON body on a persistent connection', async () => {
  let received = '';
  const server = createServer((req, res) => {
    req.on('data', chunk => { received += chunk; });
    req.on('end', () => res.end('{}'));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Expected TCP server');
  try {
    const client = new InClusterKubernetesClient('games', 3000, async () =>
      ({ ca: Buffer.from('fixture'), token: 'fixture' }), options =>
      httpRequest({ ...options, hostname: '127.0.0.1', port: address.port }));
    const body = { propagationPolicy: 'Foreground', preconditions: { uid: 'resource', resourceVersion: '2' } };
    await client.request('statefulsets', { name: 'mc-alpha', method: 'DELETE', body });
    expect(received).toBe(JSON.stringify(body));
    await client.request('configmaps', { name: 'mc-alpha' });
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

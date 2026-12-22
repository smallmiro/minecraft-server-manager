import { Rcon } from 'rcon-client';
import type { ServerName } from '../../../domain/value-objects/ServerName.js';
import type { ConsoleEndpoint, IServerConsolePort } from '../../../application/ports/outbound/IServerConsolePort.js';
import { parseRconPlayerList } from '../DockerComposeRuntimeAdapter.js';
import { ROLE_LABEL, SERVER_LABEL, workloadNameOf } from '../workloadNames.js';
import type { KubernetesClient } from './client.js';
import { absent, owned, type Metadata } from './runtime.js';

interface Service {
  metadata: Metadata;
  spec: { type: string; selector?: Record<string, string>; ports: { name: string; port: number }[] };
}

interface Secret {
  metadata: Metadata;
  data?: Record<string, string>;
}

async function send(endpoint: ConsoleEndpoint, command: string, signal?: AbortSignal) {
  const rcon = new Rcon({ ...endpoint, timeout: 5000 });
  const stop = () => rcon.socket?.destroy(new Error('RCON disconnected'));
  rcon.on('error', () => rcon.socket?.destroy());
  const timer = setTimeout(stop, 5000);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    await rcon.connect();
    signal?.throwIfAborted();
    return await rcon.send(command);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    rcon.socket?.destroy();
  }
}

/** Resolve the password only after checking that the Service selects this server. */
export class KubernetesServerConsoleAdapter implements IServerConsolePort {
  constructor(private readonly client: KubernetesClient, private readonly execute = send) {}

  async getEndpoint(name: ServerName | string) {
    const workload = workloadNameOf(name);
    const ns = this.client.namespace;
    const service = await this.client.request<Service>('services', { name: workload }).catch(absent);
    if (!service || !owned(service.metadata, ns, workload) || service.spec.type !== 'ClusterIP' ||
        service.spec.selector?.[ROLE_LABEL] !== 'server' || service.spec.selector[SERVER_LABEL] !== workload.slice(3)) {
      return null;
    }
    const port = service.spec.ports.find(p => p.name === 'rcon')?.port;
    if (!port) return null;
    const secret = await this.client.request<Secret>('secrets', { name: workload }).catch(absent);
    if (!secret || !owned(secret.metadata, ns, workload) || !secret.data?.RCON_PASSWORD) return null;
    return { host: workload + '.' + ns + '.svc', port, password: Buffer.from(secret.data.RCON_PASSWORD, 'base64').toString() };
  }

  async command(name: ServerName | string, args: string[], options?: { signal?: AbortSignal }) {
    try {
      options?.signal?.throwIfAborted();
      const endpoint = await this.getEndpoint(name);
      if (endpoint) {
        const stdout = await this.execute(endpoint, args.join(' '), options?.signal);
        return { exitCode: 0, stdout, stderr: '' };
      }
    } catch {
      // Never expose transport diagnostics or credentials in command results.
    }
    return { exitCode: 1, stdout: '', stderr: 'Internal RCON unavailable' };
  }

  async listPlayers(name: ServerName | string) {
    const result = await this.command(name, ['list']);
    return result.exitCode === 0 ? parseRconPlayerList(result.stdout) : null;
  }
}

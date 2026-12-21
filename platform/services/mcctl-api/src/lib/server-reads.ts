import {
  containerExistsAsync, getAllServersAsync, getContainerHealthAsync, getContainerLogsAsync,
  getContainerStatusAsync, getServerDetailedInfo, getServerInfoFromConfigAsync,
  getServerPlayitDomain, serverExistsAsync, type ServerInfo,
} from '@minecraft-docker/shared';
import type { ApiContainer } from '../plugins/container.js';
import type { ServerDetail } from '../schemas/server.js';

/** A Compose server may have only a config.env. Cluster reads never consult the host. */
export function serverReads(container: ApiContainer) {
  const cluster = container.runtimeKind === 'kubernetes';
  const runtime = container.containerRuntime;
  const workloadExists = (name: string) => cluster
    ? runtime().getStatusAsync(name).then(status => status !== 'not_found')
    : containerExistsAsync(name);

  async function list(): Promise<ServerInfo[]> {
    if (!cluster) {
      const names = await getAllServersAsync();
      return Promise.all(names.map(name => getServerInfoFromConfigAsync(name)));
    }
    const states = await runtime().listStates();
    return [...states].map(([id, state]) => ({ name: id.replace(/^mc-/, ''), container: id, ...state }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async function detail(name: string): Promise<ServerDetail | undefined> {
    if (!cluster) {
      if (!(await serverExistsAsync(name))) return;
      return { ...await getServerDetailedInfo(name), playitDomain: getServerPlayitDomain(name) };
    }
    const id = `mc-${name}`;
    const state = (await runtime().listStates()).get(id);
    if (!state) return;
    const players = state.status === 'running' ? await container.serverConsole().listPlayers(id) : null;
    const doc = (await container.serverSpecs?.load(name))?.document;
    return { name, container: id, ...state, players: players ?? undefined,
      type: doc?.type, version: doc?.version, memory: doc?.memory,
      worldName: doc?.world.level, playitDomain: doc?.routing.playitDomain };
  }

  async function status(id: string) {
    if (cluster) return (await runtime().listStates()).get(id);
    return { status: await getContainerStatusAsync(id), health: await getContainerHealthAsync(id) };
  }

  async function statuses() {
    if (cluster) return list();
    return Promise.all((await getAllServersAsync()).map(async name => ({
      name, status: await getContainerStatusAsync(`mc-${name}`), health: await getContainerHealthAsync(`mc-${name}`),
    })));
  }

  return {
    list, detail, status, statuses, workloadExists,
    exists: (name: string) => cluster ? workloadExists(`mc-${name}`) : serverExistsAsync(name),
    logs: (id: string, lines: number) => cluster
      ? runtime().getLogsAsync(id, lines) : getContainerLogsAsync(id, lines),
  };
}

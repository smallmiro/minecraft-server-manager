import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  AuditActionEnum, Memory, ServerSpecError, resolvePlayitDomain, setEnvKeys, validateHostname,
  type IServerSpecRepository, type ServerSpecDocument,
} from '@minecraft-docker/shared';
import { managementActor } from '../../lib/management-client.js';
import { writeAuditLog } from '../../services/audit-log-service.js';
import type { ServerConfig, UpdateServerConfigRequest } from '../../schemas/config.js';

// Positive list for both reading and writing. Never serialize the full env or
// allow a config patch to change command arguments, credentials or listeners.
const fields = {
  difficulty: 'DIFFICULTY', gameMode: 'MODE', maxPlayers: 'MAX_PLAYERS', pvp: 'PVP',
  motd: 'MOTD', memory: 'MEMORY', viewDistance: 'VIEW_DISTANCE', simulationDistance: 'SIMULATION_DISTANCE',
  allowFlight: 'ALLOW_FLIGHT', allowNether: 'ALLOW_NETHER', spawnProtection: 'SPAWN_PROTECTION',
  enableWhitelist: 'ENABLE_WHITELIST', enforceWhitelist: 'ENFORCE_WHITELIST',
} satisfies Partial<Record<keyof ServerConfig, string>>;

function readConfig(doc: ServerSpecDocument): ServerConfig {
  const config: ServerConfig = { level: doc.world.level };
  for (const [field, key] of Object.entries(fields)) {
    const value = key === 'MEMORY' ? doc.memory : doc.env[key];
    if (value === undefined) continue;
    switch (field) {
      case 'difficulty':
      case 'gameMode':
        Object.assign(config, { [field]: value.toLowerCase() });
        break;
      case 'memory':
      case 'motd':
        config[field] = value;
        break;
      case 'maxPlayers':
      case 'viewDistance':
      case 'simulationDistance':
      case 'spawnProtection':
        if (Number.isInteger(Number(value))) config[field] = Number(value);
        break;
      default:
        Object.assign(config, { [field]: value.toLowerCase() === 'true' });
    }
  }
  return config;
}

function patchConfig(doc: ServerSpecDocument, updates: UpdateServerConfigRequest) {
  const current = readConfig(doc);
  const set: Record<string, string> = {};
  const changedFields: string[] = [];
  for (const [field, value] of Object.entries(updates)) {
    if (field === 'level') {
      if (value !== doc.world.level) throw new ServerSpecError('conflict', 'World reassignment requires a world operation.');
      continue;
    }
    if (!Object.hasOwn(fields, field) || (typeof value === 'number' && !Number.isInteger(value))) {
      throw new ServerSpecError('invalid_spec', 'Unsupported Kubernetes setting or invalid value.');
    }
    if (field === 'memory') {
      try { Memory.create(String(value)); } catch { throw new ServerSpecError('invalid_spec', 'Invalid memory.'); }
    }
    const key = field as keyof typeof fields;
    if (value === current[key]) continue;
    set[fields[key]] = String(value);
    changedFields.push(field);
  }
  return { next: setEnvKeys(doc, { set }), changedFields };
}

function hostnames(doc: ServerSpecDocument, domain: string) {
  const hostname = (doc.name + '.' + domain).toLowerCase();
  if (validateHostname(hostname)) throw new ServerSpecError('undetermined', 'Invalid server domain.');
  const { customHostnames, playitDomain } = doc.routing;
  const names = new Set([hostname, ...customHostnames]);
  if (playitDomain) names.add(playitDomain.toLowerCase());
  return {
    serverName: doc.name, hostnames: [...names],
    systemHostnames: [{ hostname, type: 'system' }], customHostnames, playitDomain: playitDomain || null,
  };
}

function replaceHosts(doc: ServerSpecDocument, domain: string, hosts: string[]): ServerSpecDocument {
  const customHostnames = hosts.map(h => h.toLowerCase());
  const system = (doc.name + '.' + domain).toLowerCase();
  if (new Set(customHostnames).size !== hosts.length ||
      customHostnames.some(h => h === system || validateHostname(h))) {
    throw new ServerSpecError('invalid_spec', 'Invalid or duplicate hostname.');
  }
  const routing = { ...doc.routing, customHostnames };
  const playit = resolvePlayitDomain(doc.routing.playitDomain ?? null, doc.routing.customHostnames, customHostnames);
  if (playit) routing.playitDomain = playit;
  else delete routing.playitDomain;
  return { ...doc, routing };
}

type Operation =
  | { kind: 'config'; updates?: UpdateServerConfigRequest }
  | { kind: 'hostnames'; hosts?: string[] }
  | { kind: 'apply' };

interface SettingsProvider {
  runtimeKind: string;
  serverSpecs?: IServerSpecRepository;
  gameDomain?: string;
}

/** The repository reconciles Services immediately and uses OnDelete for Pod changes. */
export async function clusterSettings(
  request: FastifyRequest, reply: FastifyReply, name: string, operation: Operation
) {
  const { serverSpecs, gameDomain = 'mc.local' }: SettingsProvider = request.server.container;
  const action = operation.kind === 'config' ? AuditActionEnum.SERVER_CONFIG_UPDATE : AuditActionEnum.SERVER_HOSTNAME_UPDATE;
  const audit = (status: 'success' | 'failure', changedFields: string[] = []) => writeAuditLog({
    action, status, targetType: 'server', targetName: name, actor: managementActor(request), details: { changedFields },
  });
  try {
    if (!serverSpecs) throw new Error('ServerSpec repository unavailable');
    const loaded = await serverSpecs.load(name);
    if (!loaded) throw new ServerSpecError('not_found', 'Missing server.');
    const { document: doc, revision } = loaded;
    if (doc.name !== name || doc.world.storage !== 'data' || !revision) {
      throw new ServerSpecError('undetermined', 'Server ownership or revision is unavailable.');
    }
    const options = { expectedRevision: revision };
    if (operation.kind === 'config') {
      if (!operation.updates) return reply.send({ config: readConfig(doc), proxyProtocolSupported: false });
      const { next, changedFields } = patchConfig(doc, operation.updates);
      // A retry can have zero changed fields after a partially applied write.
      await serverSpecs.write(next, options);
      await audit('success', changedFields);
      return reply.send({
        success: true, config: readConfig(next), changedFields, restartRequired: changedFields.length > 0,
        recreateRequired: false, recreated: false,
      });
    }
    if (operation.kind === 'hostnames' && !operation.hosts) return reply.send(hostnames(doc, gameDomain));
    const next = operation.kind === 'apply' ? doc : replaceHosts(doc, gameDomain, operation.hosts!);
    const data = hostnames(next, gameDomain);
    await serverSpecs.write(next, options);
    await audit('success', ['customHostnames']);
    return reply.send({ ...data, success: true, recreateRequired: false });
  } catch (error) {
    if (request.method !== 'GET') await audit('failure');
    if (error instanceof ServerSpecError) {
      if (error.code === 'not_found') return reply.code(404).send({ error: 'NotFound', message: 'Server not found' });
      if (error.code === 'invalid_spec') {
        return reply.code(400).send({ error: 'BadRequest', message: 'Invalid or unsupported Kubernetes server settings' });
      }
      return reply.code(409).send({ error: 'Conflict', message: 'Check server revision, routing and world ownership before retrying' });
    }
    return reply.code(503).header('Retry-After', '5').send({
      error: 'ServiceUnavailable', message: 'Kubernetes server settings are unavailable',
    });
  }
}

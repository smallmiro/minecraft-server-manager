import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import jsYaml from 'js-yaml';
import { isMap, parseDocument } from 'yaml';
import type { Paths } from '../../utils/index.js';
import { atomicWriteFile } from '../../utils/atomic-write.js';
import type { IServerSpecRepository } from '../../application/ports/outbound/IServerSpecRepository.js';
import type { ServerProxyProtocolDeps } from '../../application/use-cases/setServerProxyProtocol.js';

/** Files PROXY protocol touches outside the server spec (#901). */

async function readOptional(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}

/** `servers/<name>/data/config/paper-global.yml` (Paper, Purpur and Folia read it on start). */
export function paperGlobalPath(paths: Paths, server: string): string {
  return join(paths.servers, server, 'data', 'config', 'paper-global.yml');
}

const KEY = ['proxies', 'proxy-protocol'];

/**
 * The paper-global.yml content with `proxies.proxy-protocol` set to
 * `enabled`, keeping every other line and comment; undefined when nothing
 * changes. Reads the file, writes nothing. A missing file gets a minimal one
 * for true (Paper fills in the rest on start) and stays missing for false. A
 * null or scalar `proxies` becomes a map. Refuses a file that does not parse
 * or is not a mapping.
 */
export async function preparePaperGlobalProxyProtocol(file: string, enabled: boolean): Promise<string | undefined> {
  const text = await readOptional(file);
  if (text === undefined) return enabled ? 'proxies:\n  proxy-protocol: true\n' : undefined;
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    throw new Error(`${file} does not parse (${doc.errors[0]!.message.split('\n')[0]}); fix or remove it`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) {
    throw new Error(`${file} is not a YAML mapping; fix or remove it`);
  }
  if (doc.getIn(KEY) === enabled) return undefined;
  // `proxies:` with nothing under it (null) or a scalar: setIn needs a map there.
  if (doc.has('proxies') && !isMap(doc.get('proxies'))) doc.set('proxies', doc.createNode({}));
  doc.setIn(KEY, enabled);
  return doc.toString();
}

/** Write paper-global.yml content (from preparePaperGlobalProxyProtocol), creating its directory. */
export async function writePaperGlobal(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await atomicWriteFile(file, content);
}

/** preparePaperGlobalProxyProtocol, then writePaperGlobal when it changed. Returns whether the file changed. */
export async function setPaperGlobalProxyProtocol(file: string, enabled: boolean): Promise<boolean> {
  const content = await preparePaperGlobalProxyProtocol(file, enabled);
  if (content === undefined) return false;
  await writePaperGlobal(file, content);
  return true;
}

type ComposeServices = { services?: Record<string, { image?: unknown; container_name?: unknown } | null> } | null;

/**
 * The mc-router image the platform docker-compose.yml configures (the
 * service with `container_name: mc-router`, else `router`), e.g.
 * `itzg/mc-router:1.57.2`; undefined when the file is missing, does not
 * parse or has no router image.
 */
export async function readComposeRouterImage(composeFile: string): Promise<string | undefined> {
  const text = await readOptional(composeFile);
  if (text === undefined) return undefined;
  try {
    const services = (jsYaml.load(text) as ComposeServices)?.services ?? {};
    const router = Object.values(services).find((s) => s?.container_name === 'mc-router') ?? services['router'];
    const image = router?.image;
    return typeof image === 'string' && image.trim() !== '' ? image.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The deps of setServerProxyProtocol for an mcctl root: the files above plus
 * the caller's spec repository, router status (e.g. DockerRouterStatusAdapter)
 * and container runtime (e.g. DockerComposeRuntimeAdapter).
 */
export function serverProxyProtocolDeps(
  paths: Paths,
  specRepo: IServerSpecRepository,
  router: ServerProxyProtocolDeps['router'],
  runtime: ServerProxyProtocolDeps['runtime']
): ServerProxyProtocolDeps {
  return {
    specRepo,
    router,
    runtime,
    readConfiguredRouterImage: () => readComposeRouterImage(paths.composeFile),
    paperGlobalPath: (server) => paperGlobalPath(paths, server),
    preparePaperGlobalProxyProtocol,
    writePaperGlobal,
  };
}

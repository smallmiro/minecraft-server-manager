import { lstat, readFile, readdir, readlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export interface MigrationJob {
  id: string;
  action: 'inspect' | 'migrate';
  world: string;
  sourceServer: string;
  sourceClaim: string;
}

export class MigrationError extends Error {}

const safeName = /^[A-Za-z0-9_-]{1,128}$/;
const dns = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type MapDimension = 'overworld' | 'nether' | 'end';
export type ArchiveJob = {
  id: string; world: string;
} & ({ action: 'backup' } | { action: 'map'; dimensions?: MapDimension[] }
  | { action: 'restore'; backupId: string });

export function parseJob(raw: string): MigrationJob | ArchiveJob {
  let job: MigrationJob | ArchiveJob;
  try { job = JSON.parse(raw); } catch { throw new MigrationError('Invalid job'); }
  const name = (s: string) => typeof s === 'string' && safeName.test(s);
  if (!job || !name(job.id) || !dns.test(job.id) ||
      !name(job.world) || /_(nether|the_end)$/.test(job.world) ||
      /^(plugins|mods|libraries|versions|config|logs|scripts|cache)$/i.test(job.world)) throw new MigrationError('Invalid job');
  if (job.action === 'map') {
    const { id, world, action, dimensions } = job;
    if (dimensions !== undefined && (!Array.isArray(dimensions) ||
        dimensions.some(d => !['overworld', 'nether', 'end'].includes(d)))) {
      throw new MigrationError('Invalid map dimensions');
    }
    return { id, world, action, dimensions: dimensions && [...new Set(dimensions)] };
  }
  if (job.action === 'backup') {
    return { id: job.id, world: job.world, action: job.action };
  }
  if (job.action === 'restore') {
    if (typeof job.backupId !== 'string' || !dns.test(job.backupId)) throw new MigrationError('Invalid backup ID');
    return { id: job.id, world: job.world, action: job.action, backupId: job.backupId };
  }
  if (!('sourceServer' in job) || !name(job.sourceServer) ||
      typeof job.sourceClaim !== 'string' || !dns.test(job.sourceClaim) ||
      !['inspect', 'migrate'].includes(job.action)) throw new MigrationError('Invalid job');
  // Drop every unrecognized field, including any operator-supplied credentials.
  const { id, action, world, sourceServer, sourceClaim } = job;
  return { id, action, world, sourceServer, sourceClaim };
}

export async function stat(path: string) {
  try { return await lstat(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function directory(path: string) {
  const info = await stat(path);
  if (info && !info.isDirectory()) throw new MigrationError('Expected a directory without symbolic links');
  return !!info;
}

export async function textFile(path: string) {
  const info = await stat(path);
  if (!info) return undefined;
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) throw new MigrationError('Unsafe configuration file');
  return readFile(path, 'utf8');
}

// Never evaluate shell syntax or interpolate the platform's .env on a worker.
function field(content: string, key: string, inherited = false) {
  let result: string | undefined;
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (match?.[1] === key) {
      result = match[2]!.replace(/\s+#.*$/, '').replace(/^(["'])(.*)\1$/, '$2');
      if (result.includes('$')) throw new MigrationError('Unresolved assignment variable');
    } else if (!inherited && line.trim() === key) throw new MigrationError('Missing inherited assignment variable');
  }
  return result;
}

export async function serverSettings(path: string) {
  const text = await textFile(path);
  if (!text) return undefined;
  const allowed = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const fields = /^([a-z-]+)=(.+)$/.exec(line.trim());
    if (!fields) continue;
    const key = fields[1]!, value = fields[2]!;
    if ((key === 'difficulty' && /^(peaceful|easy|normal|hard|[0-3])$/.test(value)) ||
        (key === 'gamemode' && /^(survival|creative|adventure|spectator|[0-3])$/.test(value)) ||
        (/^(pvp|allow-flight|allow-nether|hardcore|spawn-monsters)$/.test(key) && /^(true|false)$/.test(value)) ||
        (/^(max-players|view-distance|simulation-distance|spawn-protection)$/.test(key) && /^\d{1,5}$/.test(value))) {
      allowed.set(key, value);
    }
  }
  return allowed.size ? [...allowed].map(([key, value]) => key + '=' + value + '\n').join('') : undefined;
}

// Only the exact world root may be a legacy link. Remap container paths to the
// read-only copy and require the endpoint to be one of the two checked roots.
async function worldRoot(path: string, roots: string[]) {
  const info = await stat(path);
  if (!info) return;
  if (info.isDirectory()) return { path, link: false };
  if (!info.isSymbolicLink()) throw new MigrationError('Invalid world root');
  const target = await readlink(path);
  const mapped = isAbsolute(target)
    ? target === '/worlds/' + basename(roots[0]!) ? roots[0]
      : target === '/data/' + basename(roots[1]!) ? roots[1] : undefined
    : resolve(dirname(path), target);
  if (!mapped || !roots.includes(mapped) || !(await directory(mapped))) {
    throw new MigrationError('Unsafe or broken legacy world link');
  }
  return { path: mapped, link: true };
}

export async function inspectSource(input: string, job: MigrationJob) {
  const { world, sourceServer } = job;
  const servers = join(input, 'servers'), worlds = join(input, 'worlds');
  const internal = join(servers, sourceServer, 'data');
  if (!(await directory(input)) || !(await directory(servers))) throw new MigrationError('Missing platform copy');
  await directory(worlds);
  const assignments: string[] = [], conflicts: string[] = [];
  const global = await textFile(join(servers, 'global.env')) ?? '';
  let location: string | undefined;
  let alias: string | undefined;
  for (const server of (await readdir(servers)).sort()) {
    if (server.startsWith('_') || server.startsWith('.')) continue;
    const root = join(servers, server);
    const info = await lstat(root);
    if (info.isSymbolicLink()) throw new MigrationError('Unsafe server directory');
    if (!info.isDirectory()) continue;
    const env = await textFile(join(root, 'config.env'));
    if (env === undefined) continue;
    if (!safeName.test(server)) throw new MigrationError('Invalid server directory name');
    const level = field(env, 'LEVEL') || field(env, 'WORLD_NAME') || 'world';
    if (!safeName.test(level)) throw new MigrationError('Undetermined assignment');
    await directory(join(root, 'data'));
    let assigned = level === world;
    const aliasPath = join(root, 'data', level);
    if (!assigned && (await stat(aliasPath))?.isSymbolicLink() && basename(await readlink(aliasPath)) === world) {
      const resolved = await worldRoot(aliasPath, [join(worlds, world), join(root, 'data', world)]);
      assigned = !!resolved;
      if (assigned && server === sourceServer) alias = level;
    }
    if (assigned) assignments.push(server);
    if (server === sourceServer) {
      // The default global.env forwards a bare EXTRA_ARGS. An offline input
      // excludes the host .env, so only explicit values can override the layout.
      const args = field(env, 'EXTRA_ARGS') ?? field(global, 'EXTRA_ARGS', true) ?? '';
      const universe = /(?:^|\s)--universe(?:=|\s+)(\S+)/.exec(args);
      location = universe?.[1]?.replace(/\/+$/, '');
      if (args.includes('--universe') && !['/worlds', '/data', '.'].includes(location ?? '')) {
        conflicts.push('Unknown universe location');
      }
    }
  }
  if (!assignments.includes(sourceServer)) conflicts.push('Source server is not assigned to this world');
  if (assignments.length > 1) conflicts.push('Multiple source server assignments');
  if (!(await directory(join(servers, sourceServer)))) throw new MigrationError('Missing source server');
  await directory(internal);
  const groups = new Map<string, string>();
  let storage: 'shared' | 'internal' | 'legacy-link' = 'internal';
  for (const suffix of ['', '_nether', '_the_end']) {
    const name = world + suffix;
    const roots = [join(worlds, name), join(internal, name)];
    const candidates = new Set<string>();
    for (const path of alias ? [...roots, join(internal, alias + suffix)] : roots) {
      const result = await worldRoot(path, roots);
      if (result?.link) storage = 'legacy-link';
      if (result) candidates.add(result.path);
    }
    if (candidates.size > 1) conflicts.push('Ambiguous ' + name + ' directories');
    const [selected] = candidates;
    if (!selected) {
      if (!suffix) conflicts.push('World directory is missing');
      continue;
    }
    if (!suffix) {
      if (storage !== 'legacy-link' && selected === roots[0]) storage = 'shared';
      if (location === '/worlds' && selected !== roots[0] && storage !== 'legacy-link') {
        conflicts.push('Configured shared world is missing');
      }
      if (!(await stat(join(selected, 'level.dat')))?.isFile()) conflicts.push('Missing world level.dat');
    }
    groups.set(name, selected);
  }
  const properties = await serverSettings(join(internal, 'server.properties'));
  const paths = [...groups.values()].map(path => relative(input, path));
  if (properties) paths.push(relative(input, join(internal, 'server.properties')));
  return { groups, properties, paths, storage, assignments, conflicts };
}

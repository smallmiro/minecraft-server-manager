import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { copyDirectory, inventory, verify, type CopyHooks, type Tree } from './copy.js';
import { directory, MigrationError, serverSettings, stat, textFile, type ArchiveJob } from './source.js';

export const settings = 'server.properties';
export const dimensions = (world: string) => [world, world + '_nether', world + '_the_end'];
export const checksum = (trees: Map<string, Tree>) =>
  createHash('sha256').update(JSON.stringify([...trees])).digest('hex');

// The archive mount is shared across workers. Create and check each component
// separately, including parents another world Job may just have created.
export async function archiveArea(archives: string, kind: 'backups' | 'maps', world: string, create: boolean) {
  if (!archives || !(await directory(archives))) throw new MigrationError('Missing archive volume');
  let folder = archives;
  for (const component of [kind, world]) {
    folder = join(folder, component);
    if (create) {
      try { await mkdir(folder); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    if (!(await directory(folder))) throw new MigrationError('Archive not found');
  }
  if (create) await reclaimArchiveStages(folder);
  return folder;
}

// The controller holds this world's exclusive Job lock. An archive publication
// renames an unpublished stage to a DNS label, so only hidden, marked stages in
// this one kind/world can be abandoned. Restore uses its own per-ID cleanup.
async function reclaimArchiveStages(folder: string) {
  for (const name of await readdir(folder)) {
    const id = /^\.mcctl-stage-([a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?)\.[a-zA-Z0-9]{6}$/.exec(name)?.[1];
    if (!id) continue;
    const path = join(folder, name);
    if (!(await stat(path))?.isDirectory() || await stat(join(path, 'previous'))) continue;
    const marker = join(path, '.operation');
    const info = await stat(marker);
    if (!info?.isFile() || info.nlink !== 1 || info.size !== id.length || await textFile(marker) !== id) continue;
    // fs.rm unlinks a nested symlink without traversing its target.
    await rm(path, { recursive: true });
  }
}

// Retries are serialized by the PVC lock. Never remove another operation's
// staging, completed artifacts, or a recovery point containing live originals.
export async function createStage(parent: string, id: string) {
  const prefix = '.mcctl-stage-' + id + '.';
  for (const name of await readdir(parent)) {
    if (!name.startsWith(prefix) || !/^[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length))) continue;
    const old = join(parent, name);
    if (!(await directory(old)) || (await textFile(join(old, '.operation'))) !== id) continue;
    if (await directory(join(old, 'previous')) && (await readdir(join(old, 'previous'))).length) {
      throw new MigrationError('Unexpected recovery data in staging');
    }
    await rm(old, { recursive: true });
  }
  const stage = await mkdtemp(join(parent, prefix));
  await writeFile(join(stage, '.operation'), id, { flag: 'wx' });
  return stage;
}

// A publication is a single rename on the archive filesystem. Readers see
// either an entire immutable operation directory or no directory at all.
export async function publishArchive(parent: string, id: string, build: (stage: string) => Promise<void>) {
  const target = join(parent, id);
  if (await directory(target)) return;
  const stage = await createStage(parent, id);
  try {
    await build(stage);
    if (!(await directory(target))) {
      try { await rename(stage, target); } catch (error) {
        if (!(await directory(target))) throw error;
      }
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function manifest(path: string) {
  const raw = await textFile(path);
  if (!raw) throw new MigrationError('Missing archive manifest');
  return JSON.parse(raw) as Record<string, unknown>;
}

export async function snapshot(root: string, world: string) {
  if (!(await directory(root))) throw new MigrationError('Missing data volume');
  const groups = new Map<string, string>();
  for (const name of dimensions(world)) {
    const path = join(root, name);
    if (await directory(path)) groups.set(name, path);
  }
  const primary = groups.get(world);
  if (!primary || !(await stat(join(primary, 'level.dat')))?.isFile()) {
    if (groups.size === 0 || (primary && groups.size === 1 && !(await readdir(primary)).length)) return;
    throw new MigrationError('Incomplete world');
  }
  const properties = await serverSettings(join(root, settings));
  const source = { groups, properties };
  return { ...source, ...await inventory(source) };
}

type Snapshot = NonNullable<Awaited<ReturnType<typeof snapshot>>>;

export async function stageCopy(source: Snapshot, target: string, hooks: CopyHooks) {
  await mkdir(target);
  for (const [name, path] of source.groups) await copyDirectory(path, join(target, name));
  if (source.properties) await writeFile(join(target, settings), source.properties, { flag: 'wx' });
  await hooks.afterCopy?.(target);
  for (const [name, expected] of source.trees) await verify(join(target, name), expected);
}

export async function readBackup(parent: string, world: string, id: string) {
  const folder = join(parent, id);
  if (!(await directory(folder))) throw new MigrationError('Backup not found');
  const record = await manifest(join(folder, 'manifest.json'));
  const root = join(folder, 'snapshot');
  const source = await snapshot(root, world);
  if (!source || record.world !== world || record.id !== id || record.version !== 1 ||
      record.checksum !== checksum(source.trees) || (await readdir(root)).length !== source.trees.size ||
      await textFile(join(root, settings)) !== source.properties) {
    throw new MigrationError('Backup checksum or identity mismatch');
  }
  return source;
}

export async function backup(
  { id, world }: ArchiveJob, data: string, archives: string, hooks: CopyHooks,
) {
  const parent = await archiveArea(archives, 'backups', world, true);
  if (!(await directory(join(parent, id)))) {
    const source = await snapshot(data, world);
    if (!source) return { skipped: true, verified: false };
    await publishArchive(parent, id, async stage => {
      await stageCopy(source, join(stage, 'snapshot'), hooks);
      await writeFile(join(stage, 'manifest.json'), JSON.stringify({
        version: 1, id, world, checksum: checksum(source.trees),
      }), { flag: 'wx' });
    });
  }
  const { bytes, files } = await readBackup(parent, world, id);
  return { verified: true, backupId: id, bytes, files };
}

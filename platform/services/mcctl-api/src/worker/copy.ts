import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directory, MigrationError, stat, type inspectSource, type MigrationJob } from './source.js';

type Source = Awaited<ReturnType<typeof inspectSource>>;
export type Tree = { digest: string; files: number; bytes: number };

export interface CopyHooks {
  afterCopy?(stage: string): Promise<void>;
  afterPublish?(): void | Promise<void>;
  afterRetire?(): void | Promise<void>;
  java?(cwd: string, args: string[]): Promise<void>;
}

const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');

// Hash paths, entry kinds, empty directories and file content. Memory usage is
// independent of region file size. No nested links, devices or external hardlinks.
export async function tree(root: string): Promise<Tree> {
  const digest = createHash('sha256');
  let files = 0, bytes = 0;
  async function visit(path: string, name: string): Promise<void> {
    const info = await lstat(path);
    if (info.isDirectory()) {
      digest.update(JSON.stringify(['directory', name]));
      for (const entry of (await readdir(path)).sort()) {
        if (/^(?:.*\.env|server\.properties|.*\.(?:key|pem|p12))$/i.test(entry)) {
          throw new MigrationError('Unexpected configuration inside the world');
        }
        await visit(join(path, entry), name + '/' + entry);
      }
    } else if (info.isFile() && info.nlink === 1) {
      const fileHash = createHash('sha256');
      for await (const chunk of createReadStream(path)) fileHash.update(chunk);
      digest.update(JSON.stringify(['file', name, info.size, fileHash.digest('hex')]));
      bytes += info.size;
      files++;
    } else throw new MigrationError('Unsafe file in world data');
  }
  await visit(root, '');
  return { digest: digest.digest('hex'), files, bytes };
}

export async function inventory(source: Pick<Source, 'groups' | 'properties'>) {
  const trees = new Map<string, Tree>();
  for (const [name, path] of source.groups) trees.set(name, await tree(path));
  if (source.properties) {
    const bytes = Buffer.byteLength(source.properties);
    trees.set('server.properties', {
      digest: hash(JSON.stringify(['file', '', bytes, hash(source.properties)])), files: 1, bytes,
    });
  }
  let bytes = 0, files = 0;
  for (const entry of trees.values()) {
    bytes += entry.bytes;
    files += entry.files;
  }
  return { trees, bytes, files };
}

export async function copyDirectory(source: string, target: string): Promise<void> {
  await mkdir(target);
  for (const name of await readdir(source)) {
    const from = join(source, name), to = join(target, name);
    const info = await lstat(from);
    if (info.isDirectory()) await copyDirectory(from, to);
    else if (info.isFile() && info.nlink === 1) {
      await copyFile(from, to, constants.COPYFILE_EXCL);
      // Offline archives can be read-only. The Job and game run as the same UID.
      await chmod(to, 0o640);
    } else throw new MigrationError('Unsafe file in world data');
  }
}

export async function verify(path: string, expected: Tree) {
  if ((await tree(path)).digest !== expected.digest) throw new MigrationError('World verification failed');
}

/**
 * The controller reserves one offline PVC for this Job. The digest binds the
 * transaction to the immutable source, including settings, across new Job IDs.
 * Only verified top-level entries may be renamed into place on the same volume.
 */
export async function publish(
  data: string, job: MigrationJob, source: Source, trees: Map<string, Tree>, hooks: CopyHooks,
): Promise<boolean> {
  if (!(await directory(data))) throw new MigrationError('Missing data volume');
  const key = hash(JSON.stringify([job.sourceClaim, job.sourceServer, job.world, [...trees]]));
  const journal = '.mcctl-import-' + key;
  const root = join(data, journal), staging = join(root, 'copy');
  const prepared = join(root, 'verified'), complete = join(root, 'complete');
  const existing = await directory(root);
  const ready = existing && await directory(prepared);
  const done = existing && await directory(complete);
  const entries = await readdir(data);
  for (const entry of entries) {
    if (entry === journal || (entry === 'lost+found' && await directory(join(data, entry)))) continue;
    if (!ready || !trees.has(entry)) throw new MigrationError('Destination volume is not empty');
  }

  if (done) {
    for (const [name, expected] of trees) await verify(join(data, name), expected);
    return true;
  }

  if (!ready) {
    if (!existing) await mkdir(root);
    // The only disposable data is the unpublished copy under this content key.
    // A pod killed while staging leaves no visible target to replace.
    if (await directory(staging)) await rm(staging, { recursive: true });
    await mkdir(staging);
    try {
      for (const [name, path] of source.groups) await copyDirectory(path, join(staging, name));
      if (source.properties) await writeFile(join(staging, 'server.properties'), source.properties, { flag: 'wx' });
      await hooks.afterCopy?.(staging);
      for (const [name, expected] of trees) await verify(join(staging, name), expected);
      await mkdir(prepared);
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  if (!(await directory(staging))) throw new MigrationError('Invalid migration journal');
  const moved: string[] = [];
  try {
    for (const [name, expected] of trees) {
      const target = join(data, name), pending = join(staging, name);
      // Resume after a killed pod. Each atomic rename leaves exactly one copy.
      if (await stat(target)) {
        if (await stat(pending)) throw new MigrationError('Destination changed');
        await verify(target, expected);
        continue;
      }
      if (ready) await verify(pending, expected);
      await rename(pending, target);
      moved.push(name);
      await hooks.afterPublish?.();
    }
    await mkdir(complete);
    return false;
  } catch (error) {
    // Never clean a pre-existing world or an entry published by a prior attempt.
    for (const name of moved.reverse()) {
      const pending = join(staging, name);
      if (!(await stat(pending))) await rename(join(data, name), pending);
    }
    throw error;
  }
}

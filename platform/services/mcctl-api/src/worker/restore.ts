import { mkdir, mkdtemp, readdir, rename, rm, rmdir, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { archiveArea, createStage, dimensions, manifest, readBackup, settings, stageCopy } from './archive.js';
import { tree, type CopyHooks } from './copy.js';
import { directory, MigrationError, stat, textFile, type ArchiveJob } from './source.js';

type Restore = Extract<ArchiveJob, { action: 'restore' }>;
type Digests = Array<string | null>;
interface Plan {
  before: Digests;
  after: Digests;
  world: string;
  backupId: string;
}

function check(value: unknown): asserts value {
  if (!value) throw new MigrationError('Restore state requires recovery');
}

async function digest(path: string) {
  return (await stat(path)) ? (await tree(path)).digest : null;
}

async function hashes(root: string, names: string[]): Promise<Digests> {
  const result = [];
  for (const name of names) result.push(await digest(join(root, name)));
  return result;
}

async function verify(root: string, names: string[], expected: Digests) {
  const found = await hashes(root, names);
  check(found.every((value, i) => value === expected[i]));
}

// Paths always come from the validated Job. Never interpret journal data as a path.
async function loadPlan(root: string, job: Restore): Promise<Plan> {
  const plan = await manifest(join(root, 'plan.json'));
  check(plan.world === job.world && plan.backupId === job.backupId);
  const valid = (a: unknown): a is Digests => Array.isArray(a) && [3, 4].includes(a.length) &&
    a.every(d => d === null || (typeof d === 'string' && /^[a-f0-9]{64}$/.test(d)));
  check(valid(plan.before) && valid(plan.after) && plan.before.length === plan.after.length && plan.after[0]);
  return { world: job.world, backupId: job.backupId, before: plan.before, after: plan.after };
}

function entries(plan: Plan) {
  const groups = dimensions(plan.world);
  return plan.after.length === 4 ? [...groups, settings] : groups;
}

async function prepare(data: string, job: Restore, stage: string, archives: string, hooks: CopyHooks) {
  const parent = await archiveArea(archives, 'backups', job.world, false);
  const source = await readBackup(parent, job.world, job.backupId);
  const next = join(stage, 'next');
  await stageCopy(source, next, hooks);
  const names = dimensions(job.world);
  if (source.properties) {
    // Only replace the backed-up gameplay keys. Credentials stay on this PVC.
    const current = await textFile(join(data, settings));
    if (current) {
      const keys = new Set(source.properties.trim().split('\n').map(line => line.split('=')[0]));
      const retained = current.split(/\r?\n/).filter(line => !keys.has(line.trim().split(/[=: \t]/)[0]));
      await writeFile(join(next, settings), retained.join('\n') + '\n' + source.properties);
    }
    names.push(settings);
  }
  const before = await hashes(data, names);
  const after = await hashes(next, names);
  const plan: Plan = { before, after, world: job.world, backupId: job.backupId };
  await writeFile(join(stage, 'plan.json'), JSON.stringify(plan), { flag: 'wx' });
  await mkdir(join(stage, 'previous'));
  return { plan, bytes: source.bytes, files: source.files };
}

async function swap(root: string, data: string, plan: Plan, hooks: CopyHooks) {
  const names = entries(plan);
  const previous = join(root, 'previous');
  await verify(data, names, plan.before);
  for (const [i, name] of names.entries()) {
    if (plan.before[i]) await rename(join(data, name), join(previous, name));
  }
  await verify(previous, names, plan.before);
  await hooks.afterRetire?.();
  await mkdir(join(root, 'publishing'));
  for (const [i, name] of names.entries()) {
    if (!plan.after[i]) continue;
    check(!(await stat(join(data, name))));
    await rename(join(root, 'next', name), join(data, name));
    await hooks.afterPublish?.();
  }
  await verify(data, names, plan.after);
  await mkdir(join(root, 'complete'));
}

// Each move leaves exactly one checksum-matching tree. Rolling back is itself
// replayable if the worker dies while recovering from a previous interrupted job.
async function undo(from: string, to: string, names: string[], expected: Digests) {
  for (const [i, name] of names.entries()) {
    const current = join(from, name), prior = join(to, name);
    if (await stat(current)) {
      check(!(await stat(prior)) && await digest(current) === expected[i]);
      await rename(current, prior);
    } else check(await digest(prior) === expected[i]);
  }
}

async function rollback(root: string, data: string, plan: Plan) {
  const names = entries(plan);
  const next = join(root, 'next'), previous = join(root, 'previous');
  check(await directory(next) && await directory(previous) && !(await directory(join(root, 'complete'))));
  const publishing = join(root, 'publishing');
  if (await directory(publishing)) {
    await undo(data, next, names, plan.after);
    await rmdir(publishing);
  }
  await undo(previous, data, names, plan.before);
  await verify(data, names, plan.before);
  check((await readdir(previous)).length === 0);
  // Retire the journal atomically before discarding the failed staging tree.
  const discarded = await mkdtemp(join(data, '.mcctl-discard-'));
  await rename(root, join(discarded, 'old'));
  await rm(discarded, { recursive: true });
}

type Capacity = (path: string) => Promise<{ blocks: bigint; bsize: bigint; bavail: bigint }>;

// Keep 10% of the filesystem free for the game, at least 128 MiB. Bound
// the floor at 25% on small PVCs. Recovery points require operator cleanup.
async function reserveRuntimeSpace(data: string, capacity: Capacity = path => statfs(path, { bigint: true })) {
  const { blocks, bsize, bavail } = await capacity(data);
  if (blocks <= 0n || bsize <= 0n || bavail < 0n || bavail > blocks) {
    throw new MigrationError('Cannot determine data volume capacity');
  }
  const total = blocks * bsize, free = bavail * bsize;
  if (free * 10n < total || (free < 128n * 1024n * 1024n && free * 4n < total)) {
    throw new MigrationError('Insufficient free space after staging. Expand the volume or review retained recovery points.');
  }
}

export async function restore(
  job: Restore, data: string, archives: string, hooks: CopyHooks & { capacity?: Capacity }, state: { unchanged?: boolean },
) {
  const journal = '.mcctl-restore-' + job.id, root = join(data, journal);
  check(await directory(data));
  for (const entry of await readdir(data)) {
    if (!entry.startsWith('.mcctl-restore-') || entry === journal) continue;
    check(await directory(join(data, entry)) && await directory(join(data, entry, 'complete')));
  }
  if (await directory(root)) {
    const plan = await loadPlan(root, job);
    if (await directory(join(root, 'complete'))) {
      await verify(data, entries(plan), plan.after);
      return { verified: true, recovery: job.id };
    }
    await rollback(root, data, plan);
  }
  const stage = await createStage(data, job.id);
  // An ambiguous recovery point found during stage setup must keep the lock.
  state.unchanged = true;
  try {
    const { plan, bytes, files } = await prepare(data, job, stage, archives, hooks);
    await reserveRuntimeSpace(data, hooks.capacity);
    delete state.unchanged;
    await rename(stage, root);
    try {
      await swap(root, data, plan, hooks);
      return { verified: true, recovery: job.id, bytes, files };
    } catch (error) {
      await rollback(root, data, plan);
      state.unchanged = true;
      throw error;
    }
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile, symlink, rename, chmod, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runJob, terminationMessage } from '../src/worker/world.js';

describe('offline Compose world copy worker', () => {
  const job = { id: 'copy-1', action: 'migrate', sourceClaim: 'offline', sourceServer: 'paper', world: 'My_World' };
  let dir: string, input: string, data: string, server: string, internal: string, shared: string;
  const run = (values = {}, hooks = {}) => runJob(JSON.stringify({ ...job, ...values }), { input, data }, hooks);
  const inspect = () => run({ action: 'inspect' });
  async function fixture(root: string) {
    await mkdir(join(root, 'region'), { recursive: true });
    await writeFile(join(root, 'level.dat'), 'metadata');
    await writeFile(join(root, 'region', 'r.0.0.mca'), 'blocks');
  }
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mcctl-worker-'));
    input = join(dir, 'input');
    data = join(dir, 'data');
    server = join(input, 'servers/paper');
    internal = join(server, 'data', job.world);
    shared = join(input, 'worlds', job.world);
    await mkdir(join(server, 'data'), { recursive: true });
    await mkdir(data);
    await writeFile(join(server, 'config.env'), 'LEVEL=My_World\nRCON_PASSWORD=secret\n');
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('preflights shared storage without mounting data and preserves split and nested dimensions', async () => {
    await writeFile(join(input, 'servers/global.env'), 'EXTRA_ARGS=--universe /worlds/\n');
    await fixture(shared);
    await fixture(shared + '_nether');
    await fixture(shared + '_the_end');
    await fixture(join(shared, 'dimensions/minecraft/the_nether'));
    await writeFile(join(server, 'data/server.properties'),
      'difficulty=hard\nmax-players=8\nrcon.password=secret\nmotd=secret\nserver-port=8080\n');
    await rm(data, { recursive: true });
    const report = await inspect();
    expect(report).toMatchObject({ ok: true, storage: 'shared', assignments: ['paper'], conflicts: [], verified: false });
    expect(report.bytes).toBeGreaterThanOrEqual(56);
    expect(report.paths).toContain('worlds/My_World_nether');
    expect(JSON.stringify(report)).not.toContain('secret');
    await mkdir(data);
    expect(await run()).toMatchObject({ ok: true, verified: true, alreadyMigrated: false });
    for (const path of ['My_World', 'My_World_nether', 'My_World_the_end', 'My_World/dimensions/minecraft/the_nether']) {
      expect(await readFile(join(data, path, 'region/r.0.0.mca'), 'utf8')).toBe('blocks');
    }
    const properties = await readFile(join(data, 'server.properties'), 'utf8');
    expect(properties).toContain('difficulty=hard');
    expect(properties).toContain('max-players=8');
    expect(properties).not.toMatch(/secret|rcon|server-port/);
    expect(await readFile(join(shared, 'level.dat'), 'utf8')).toBe('metadata');
  });

  it('keeps internal DIM-1 and DIM1 and retries without overwriting changed data', async () => {
    await fixture(internal);
    await fixture(join(internal, 'DIM-1'));
    await fixture(join(internal, 'DIM1'));
    expect(await run()).toMatchObject({ ok: true, storage: 'internal', verified: true });
    expect(await run({ id: 'retry' })).toMatchObject({ ok: true, verified: true, alreadyMigrated: true });
    const file = join(data, job.world, 'DIM1/level.dat');
    await writeFile(file, 'modified');
    expect(await run()).toMatchObject({ ok: false });
    expect(await readFile(file, 'utf8')).toBe('modified');
    expect(await readFile(join(data, job.world, 'DIM-1/level.dat'), 'utf8')).toBe('metadata');
  });

  it.each(['/worlds/My_World', '../../../worlds/My_World'])('resolves legacy links to %s only within the input', async target => {
    await fixture(shared);
    await symlink(target, internal);
    expect(await run()).toMatchObject({ ok: true, verified: true, storage: 'legacy-link' });
    expect(await readFile(join(data, job.world, 'level.dat'), 'utf8')).toBe('metadata');
    expect(await readdir(shared)).toContain('level.dat');
  });

  it('reports duplicate assignments and ambiguous roots without writing anything', async () => {
    await fixture(shared);
    await fixture(internal);
    await mkdir(join(input, 'servers/other'));
    await writeFile(join(input, 'servers/other/config.env'), 'LEVEL=My_World\nEXTRA_ARGS=--universe=/worlds');
    const report = await inspect();
    expect(report.assignments).toEqual(['other', 'paper']);
    expect(report.conflicts.length).toBeGreaterThanOrEqual(2);
    expect(await run()).toMatchObject({ ok: false, verified: false });
    expect(await readdir(data)).toEqual([]);
  });

  it.each(['nested', 'root', 'parent', 'properties', 'config', 'dimension'])('refuses unsafe %s links', async kind => {
    await fixture(internal);
    const path = { nested: join(internal, 'link'), root: internal, parent: join(server, 'data'),
      properties: join(server, 'data/server.properties'), config: join(server, 'config.env'),
      dimension: internal + '_nether' }[kind]!;
    await rm(path, { force: true, recursive: true });
    await symlink('/outside-secret', path);
    const result = await run();
    expect(result.ok).toBe(false);
    expect(terminationMessage(result)).not.toContain('secret');
    expect(await readdir(data)).toEqual([]);
  });

  it('refuses existing directories even if empty and rejects unrelated data and dangling links', async () => {
    await fixture(internal);
    const target = join(data, job.world);
    await mkdir(target);
    expect((await run()).ok).toBe(false);
    await rm(target, { recursive: true });
    await writeFile(join(data, 'other'), 'original');
    expect((await run()).ok).toBe(false);
    expect(await readFile(join(data, 'other'), 'utf8')).toBe('original');
    await rm(join(data, 'other'));
    await symlink('/outside-secret', target);
    expect((await run()).ok).toBe(false);
  });

  it('detects same-sized corruption in staging and rolls back a partial publish before retry', async () => {
    await fixture(internal);
    await fixture(internal + '_nether');
    const corrupt = await run({}, { afterCopy: (staging: string) =>
      writeFile(join(staging, job.world, 'level.dat'), 'xxxxxxxx') });
    expect(corrupt).toMatchObject({ ok: false, verified: false });
    expect(await readdir(data)).not.toContain(job.world);
    const interrupted = await run({}, { afterPublish: () => { throw Error('private diagnostic'); } });
    expect(interrupted.ok).toBe(false);
    expect(terminationMessage(interrupted)).not.toContain('private');
    expect(await readdir(data)).not.toContain(job.world);
    expect(await run({ id: 'retry' })).toMatchObject({ ok: true, verified: true });
  });

  it('refuses changed source data on retry and preserves the first publication', async () => {
    await fixture(internal);
    expect((await run()).ok).toBe(true);
    await writeFile(join(internal, 'level.dat'), 'changed');
    expect((await run()).ok).toBe(false);
    expect(await readFile(join(data, job.world, 'level.dat'), 'utf8')).toBe('metadata');
  });

  it('recovers after an abrupt stop between atomic renames and never overwrites a changed partial import', async () => {
    await fixture(internal);
    await fixture(internal + '_nether');
    expect((await run()).verified).toBe(true);
    const journal = join(data, (await readdir(data)).find(name => name.startsWith('.mcctl-import-'))!);
    // Equivalent on-disk state to a killed Job between publishing two directories.
    await rm(join(journal, 'complete'), { recursive: true });
    await rename(join(data, 'My_World_nether'), join(journal, 'copy/My_World_nether'));
    const published = join(data, job.world, 'level.dat');
    await writeFile(published, 'other');
    expect((await run()).ok).toBe(false);
    expect(await readFile(published, 'utf8')).toBe('other');
    await writeFile(published, 'metadata');
    expect((await run({ id: 'retry' })).verified).toBe(true);
    expect(await readFile(join(data, 'My_World_nether/level.dat'), 'utf8')).toBe('metadata');
  });

  it('supports a legacy LEVEL alias alongside another server with a different shared link', async () => {
    await fixture(shared);
    await writeFile(join(server, 'config.env'), 'LEVEL=world\n');
    await symlink('/worlds/My_World', join(server, 'data/world'));
    await mkdir(join(input, 'servers/other/data'), { recursive: true });
    await writeFile(join(input, 'servers/other/config.env'), 'LEVEL=other\n');
    await symlink('/worlds/other', join(input, 'servers/other/data/other'));
    await fixture(join(input, 'worlds/other'));
    expect(await run()).toMatchObject({ ok: true, assignments: ['paper'], storage: 'legacy-link' });
    expect(await readFile(join(data, job.world, 'level.dat'), 'utf8')).toBe('metadata');
  });

  it('accepts a bare global EXTRA_ARGS on offline copies without a platform dotenv', async () => {
    await fixture(internal);
    await writeFile(join(input, 'servers/global.env'), 'EXTRA_ARGS\nRCON_PASSWORD\n');
    expect(await inspect()).toMatchObject({ ok: true, storage: 'internal', conflicts: [] });
  });

  it('rejects split dimensions as the primary world and refuses sensitive files inside a save', async () => {
    await fixture(internal);
    expect((await run({ world: 'My_World_nether', action: 'inspect' })).ok).toBe(false);
    await writeFile(join(internal, 'sensitive.env'), 'secret');
    expect((await run()).ok).toBe(false);
    expect(await readdir(data)).toEqual([]);
  });

  it('creates writable game data even from a read-only offline copy', async () => {
    await fixture(internal);
    await chmod(join(internal, 'level.dat'), 0o444);
    expect((await run()).verified).toBe(true);
    expect((await stat(join(data, job.world, 'level.dat'))).mode & 0o200).toBe(0o200);
    expect((await stat(join(internal, 'level.dat'))).mode & 0o200).toBe(0);
  });

  it('rejects path traversal and truncates reports to a parseable termination message', async () => {
    expect((await run({ world: '../outside-secret' })).ok).toBe(false);
    expect((await run({ sourceServer: '..' })).ok).toBe(false);
    expect((await run({ id: '../id' })).ok).toBe(false);
    expect((await run({ action: 'delete' })).ok).toBe(false);
    await fixture(internal);
    const report = await inspect();
    const message = terminationMessage({ ...report, assignments: Array(500).fill('a'.repeat(63)) });
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(3500);
    expect(JSON.parse(message)).toMatchObject({ id: job.id, ok: true });
  });
});

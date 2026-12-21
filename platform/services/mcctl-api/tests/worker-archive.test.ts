import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runJob, terminationMessage } from '../src/worker/world.js';

const launch = vi.hoisted(() => vi.fn());
vi.mock('@minecraft-docker/shared/docker', () => ({ execCommandAsync: launch }));

describe('offline archive worker', () => {
  let root: string, data: string, archives: string, backup: string;
  const world = 'My_World';
  const run = (action: string, options = {}, hooks = {}) => runJob(
    JSON.stringify({ action, world, id: 'daily', ...options }), { input: '', data, archives }, hooks,
  );
  const restore = (hooks = {}) => run('restore', { id: 'repair', backupId: 'daily' }, hooks);
  const read = (base: string, path: string) => readFile(join(base, path), 'utf8');
  async function save(dir: string, contents: string) {
    await mkdir(join(data, dir, 'region'), { recursive: true });
    await writeFile(join(data, dir, 'level.dat'), contents);
    await writeFile(join(data, dir, 'region/r.0.0.mca'), 'region');
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'worker-'));
    data = join(root, 'data');
    archives = join(root, 'archives');
    backup = join(archives, 'backups', world, 'daily', 'snapshot');
    await mkdir(archives);
    await mkdir(data);
    await save(world, 'before');
    await save(world + '_nether', 'nether');
    await writeFile(join(data, 'server.properties'), 'rcon.password=secret\ndifficulty=hard\n');
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('verifies an immutable backup and never archives live credentials', async () => {
    const result = await run('backup');
    expect(result).toMatchObject({ ok: true, verified: true, backupId: 'daily', files: 5 });
    expect(await read(backup, world + '/level.dat')).toBe('before');
    expect(await read(backup, 'server.properties')).toBe('difficulty=hard\n');
    expect(await read(backup, world + '_nether/level.dat')).toBe('nether');
    expect(terminationMessage(result)).not.toMatch(/secret|\/tmp\//);
    await save(world, 'changed');
    expect((await run('backup')).ok).toBe(true);
    expect(await read(backup, world + '/level.dat')).toBe('before');
    await writeFile(join(backup, world, 'level.dat'), 'broken');
    expect((await run('backup')).ok).toBe(false);
  });

  it('reclaims validated unfinished archives only in this world and operation kind', async () => {
    await run('backup');
    const local = join(archives, 'backups', world);
    async function stale(parent: string, id: string, marker = id) {
      const path = join(parent, '.mcctl-stage-' + id + '.abcdef');
      await mkdir(path, { recursive: true });
      await writeFile(join(path, '.operation'), marker);
      await writeFile(join(path, 'payload'), 'keep');
      return path;
    }
    const old = await stale(local, 'expired');
    const otherWorld = await stale(join(archives, 'backups', 'another'), 'expired');
    const otherKind = await stale(join(archives, 'maps', world), 'expired');
    const wrongMarker = await stale(local, 'mismatch', 'someone-else');
    const recovery = await stale(local, 'recovery');
    await mkdir(join(recovery, 'previous'));
    await writeFile(join(recovery, 'previous/level.dat'), 'original');
    await symlink(otherWorld, join(local, '.mcctl-stage-expired.xyz123'));
    const linked = await stale(local, 'linked');
    await rm(join(linked, '.operation'));
    await writeFile(join(root, 'outside'), 'linked');
    await symlink(join(root, 'outside'), join(linked, '.operation'));
    await symlink(otherWorld, join(old, 'nested'));
    expect((await run('backup', { id: 'next' })).ok).toBe(true);
    expect(await readdir(local)).not.toContain('.mcctl-stage-expired.abcdef');
    expect(await read(backup, world + '/level.dat')).toBe('before');
    for (const path of [otherWorld, otherKind, wrongMarker, recovery, linked]) {
      expect(await read(path, 'payload')).toBe('keep');
    }
    expect(await read(recovery, 'previous/level.dat')).toBe('original');
  });

  it('skips a never-started world but refuses missing primary data with surviving dimensions', async () => {
    await rm(join(data, world), { recursive: true });
    expect((await run('backup')).ok).toBe(false);
    await rm(join(data, world + '_nether'), { recursive: true });
    expect(await run('backup')).toMatchObject({ ok: true, verified: false, skipped: true });
  });

  it('does not publish when staging verification fails', async () => {
    const result = await run('backup', {}, { afterCopy: (stage: string) =>
      writeFile(join(stage, world, 'level.dat'), 'broken') });
    expect(result).toMatchObject({ ok: false, verified: false });
    expect(await readdir(join(archives, 'backups', world))).toEqual([]);
    expect((await run('backup')).verified).toBe(true);
  });

  it('restores all dimensions and safe settings, keeps a recovery point and replays safely', async () => {
    await run('backup');
    await save(world, 'newer');
    await save(world + '_the_end', 'later');
    await writeFile(join(data, 'server.properties'), 'rcon.password=rotated\ndifficulty=easy\n');
    const result = await restore();
    expect(result).toMatchObject({ ok: true, verified: true, backupId: 'daily', recovery: 'repair' });
    expect(await read(data, world + '/level.dat')).toBe('before');
    expect(await readdir(data)).not.toContain(world + '_the_end');
    expect(await read(data, 'server.properties')).toContain('difficulty=hard');
    expect(await read(data, 'server.properties')).toContain('rcon.password=rotated');
    expect(await read(data, '.mcctl-restore-repair/previous/' + world + '/level.dat')).toBe('newer');
    expect((await restore()).ok).toBe(true);
    expect(await read(data, '.mcctl-restore-repair/previous/' + world + '_the_end/level.dat')).toBe('later');
  });

  it.each([
    [4096, 409, false], [4096, 410, true],
    [1024, 127, false], [1024, 128, true],
    [128, 31, false], [128, 32, true], [0, 0, false],
  ])('checks post-staging runtime headroom on %i MiB with %i MiB free', async (size, free, expected) => {
    await run('backup');
    await save(world, 'original');
    const events: string[] = [];
    const result = await restore({
      afterCopy() { events.push('copied'); },
      async capacity(path: string) {
        events.push(path);
        return { bsize: 1048576n, blocks: BigInt(size), bavail: BigInt(free) };
      },
      afterRetire() { events.push('retired'); },
    });
    expect(result.ok).toBe(expected);
    expect(events).toEqual(expected ? ['copied', data, 'retired'] : ['copied', data]);
    if (!expected) {
      expect(result.unchanged).toBe(true);
      expect(await read(data, world + '/level.dat')).toBe('original');
      expect(await readdir(data)).not.toContain('.mcctl-restore-repair');
    }
  });

  it('refuses unknown capacity and retains older recovery points', async () => {
    await run('backup');
    await save(world, 'older');
    await restore();
    await save(world, 'current');
    const result = await run('restore', { id: 'another', backupId: 'daily' }, {
      async capacity() { throw Error('/private/volume'); },
    });
    expect(result).toMatchObject({ ok: false, unchanged: true });
    expect(await read(data, world + '/level.dat')).toBe('current');
    expect(await read(data, '.mcctl-restore-repair/previous/' + world + '/level.dat')).toBe('older');
  });

  it('rejects a corrupt archive or staged copy with a safe release indicator', async () => {
    await run('backup');
    await save(world, 'original');
    const corrupted = await restore({ afterCopy: (stage: string) => writeFile(join(stage, world, 'level.dat'), 'broken') });
    expect(corrupted).toMatchObject({ ok: false, unchanged: true, verified: false });
    await writeFile(join(backup, world, 'level.dat'), 'broken');
    expect(await restore()).toMatchObject({ ok: false, unchanged: true });
    expect(await read(data, world + '/level.dat')).toBe('original');
  });

  it('reverses an interrupted swap and verifies the complete original before allowing unlock', async () => {
    await run('backup');
    await save(world, 'original');
    const result = await restore({ afterPublish() { throw new Error('private diagnostic'); } });
    expect(result).toMatchObject({ ok: false, unchanged: true, recovery: expect.any(String) });
    expect(terminationMessage(result)).not.toContain('private');
    expect(await read(data, world + '/level.dat')).toBe('original');
    expect(await read(data, world + '_nether/level.dat')).toBe('nether');
    expect((await restore()).verified).toBe(true);
  });

  it('keeps the lock if the recovery journal cannot prove rollback', async () => {
    await run('backup');
    await save(world, 'original');
    const result = await restore({ async afterPublish() {
      await writeFile(join(data, world, 'level.dat'), 'external write');
      throw new Error('interrupted');
    } });
    expect(result.ok).toBe(false);
    expect(result.unchanged).not.toBe(true);
    expect(await read(data, '.mcctl-restore-repair/previous/' + world + '/level.dat')).toBe('original');
    expect((await restore()).unchanged).not.toBe(true);
  });

  it.each(['backup-root', 'nested', 'restore', 'journal', 'map'])('rejects malicious %s links', async kind => {
    if (kind === 'backup-root') await symlink('/outside-secret', join(archives, 'backups'));
    if (kind === 'map') await symlink('/outside-secret', join(archives, 'maps'));
    if (kind === 'nested') await symlink('/outside-secret', join(data, world, 'link'));
    if (kind === 'journal') await symlink('/outside-secret', join(data, '.mcctl-restore-repair'));
    if (kind === 'restore') {
      await run('backup');
      await symlink('/outside-secret', join(backup, world, 'link'));
    }
    const result = ['journal', 'restore'].includes(kind) ? await restore() : await run(kind === 'map' ? 'map' : 'backup');
    expect(result.ok).toBe(false);
    expect(terminationMessage(result)).not.toContain('secret');
    if (kind === 'journal') expect(result.unchanged).not.toBe(true);
  });

  it('rejects archive names containing paths and missing IDs', async () => {
    for (const invalid of [{ backupId: '../private' }, { backupId: '' }, { id: '..' }, { world: '../save' }]) {
      expect((await run('restore', invalid)).ok).toBe(false);
    }
  });

  it('accepts BlueMap 5.22 scaffold exit 1 with valid config, but rejects render exit 1', async () => {
    launch.mockImplementationOnce(async (_cmd: string, args: string[]) => {
      await writeFile(join(args.at(-1)!, 'core.conf'), 'accept-download: false\nmetrics: true\n');
      return { code: 1 };
    }).mockResolvedValueOnce({ code: 1 });
    expect((await run('map')).ok).toBe(false);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(launch.mock.calls[1]![1]).toContain('-r');
  });

  it('uses an isolated BlueMap CLI config and publishes only a verified web tree', async () => {
    const calls: string[][] = [];
    const java = async (cwd: string, args: string[]) => {
      calls.push(args);
      const config = join(cwd, 'config');
      if (calls.length === 1) {
        await mkdir(config, { recursive: true });
        await writeFile(join(config, 'core.conf'), 'accept-download: false\nmetrics: true\n');
        return;
      }
      expect(await read(config, 'core.conf')).toBe('accept-download: true\nmetrics: false\n');
      expect(await read(config, 'maps/overworld.conf')).toContain(join(data, world));
      expect(await read(config, 'maps/nether.conf')).toContain('minecraft:the_nether');
      await mkdir(join(cwd, 'web/assets'), { recursive: true });
      for (const id of ['overworld', 'nether']) {
        await mkdir(join(cwd, 'web/maps', id), { recursive: true });
        await writeFile(join(cwd, 'web/maps', id, 'settings.json'), '{}');
      }
      await writeFile(join(cwd, 'web/index.html'), '<html>map</html>');
      await writeFile(join(cwd, 'web/assets/app.js'), 'example');
      await writeFile(join(cwd, 'web/settings.json'), '{"maps":["nether","overworld"]}');
    };
    await save(world + '_nether/DIM-1', 'region');
    const result = await run('map', {}, { java });
    expect(result).toMatchObject({ ok: true, verified: true, maps: ['overworld', 'nether'] });
    expect(calls[1]).toEqual(expect.arrayContaining(['-r', '-g', '-m', 'overworld,nether']));
    const target = join(archives, 'maps', world, 'daily');
    expect(await read(target, 'web/index.html')).toContain('map');
    expect(await read(target, 'web/assets/app.js')).toBe('example');
    expect(JSON.parse(await read(target, 'web/settings.json')).maps).toEqual(['overworld', 'nether']);
    expect(await readdir(target)).not.toContain('config');
    expect((await run('map', {}, { java })).ok).toBe(true);
    expect(calls.length).toBe(2);
    const subset = await run('map', { id: 'filtered', dimensions: ['nether'] }, { java: async (cwd: string, args: string[]) => {
      if (!args.includes('-r')) {
        await writeFile(join(cwd, 'config/core.conf'), 'accept-download: false\nmetrics: true\n');
        return;
      }
      expect(args.at(-1)).toBe('nether');
      expect(await readdir(join(cwd, 'config/maps'))).toEqual(['nether.conf']);
      await mkdir(join(cwd, 'web/maps/nether'), { recursive: true });
      await writeFile(join(cwd, 'web/index.html'), 'map');
      await writeFile(join(cwd, 'web/settings.json'), '{"maps":["nether"]}');
      await writeFile(join(cwd, 'web/maps/nether/settings.json'), '{}');
    } });
    expect(subset).toMatchObject({ ok: true, maps: ['nether'] });
    expect((await run('map', { id: 'none', dimensions: ['end'] }, { java })).ok).toBe(false);
    expect((await run('map', { id: 'bad', dimensions: ['../bad'] }, { java })).ok).toBe(false);
  });

  it('reclaims only interrupted staging for this operation, before retrying', async () => {
    await run('backup');
    for (const id of ['repair', 'another']) {
      const stage = join(data, '.mcctl-stage-' + id + '.abcdef');
      await mkdir(stage);
      await writeFile(join(stage, '.operation'), id);
      await writeFile(join(stage, 'partial'), 'stale');
    }
    expect((await restore()).ok).toBe(true);
    const names = await readdir(data);
    expect(names).toContain('.mcctl-stage-another.abcdef');
    expect(names).not.toContain('.mcctl-stage-repair.abcdef');
  });

  it('keeps a failed restore locked when interrupted staging contains unexpected originals', async () => {
    await run('backup');
    const stale = join(data, '.mcctl-stage-repair.abcdef');
    await mkdir(join(stale, 'previous'), { recursive: true });
    await writeFile(join(stale, '.operation'), 'repair');
    await writeFile(join(stale, 'previous/level.dat'), 'original');
    const result = await restore();
    expect(result.ok).toBe(false);
    expect(result.unchanged).not.toBe(true);
    expect(await read(stale, 'previous/level.dat')).toBe('original');
  });

  it('never publishes a failed render and does not leak Java errors in the termination message', async () => {
    const result = await run('map', {}, { java: async () => { throw Error('/private/diagnostic'); } });
    expect(result).toMatchObject({ ok: false, verified: false, error: expect.any(String), recovery: expect.any(String) });
    expect(terminationMessage(result)).not.toContain('private');
    expect(await readdir(join(archives, 'maps', world))).toEqual([]);
  });
});

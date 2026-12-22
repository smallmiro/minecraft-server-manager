import { execCommandAsync } from '@minecraft-docker/shared/docker';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveRegionDirs } from '@minecraft-docker/shared';
import { archiveArea, manifest, publishArchive, snapshot } from './archive.js';
import { copyDirectory, tree, verify, type CopyHooks } from './copy.js';
import { directory, MigrationError, stat, textFile, type ArchiveJob } from './source.js';

const maps = {
  overworld: ['minecraft:overworld', 'Overworld'],
  nether: ['minecraft:the_nether', 'Nether'],
  end: ['minecraft:the_end', 'End'],
};

async function java(cwd: string, args: string[]): Promise<void> {
  const timeout = args.includes('-r') ? 105 * 60_000 : 90_000;
  const started = Date.now();
  const { code } = await execCommandAsync('java', [
    '-Xmx1536m', '-XX:ActiveProcessorCount=2', '-Duser.home=' + cwd, '-Djava.io.tmpdir=' + cwd,
    '-jar', '/opt/bluemap/bluemap-cli.jar', ...args,
  ], { cwd, timeout, env: { HOME: cwd, PATH: process.env.PATH, LANG: 'C.UTF-8' } });
  // BlueMap 5.22 prints usage and exits 1 after generating its defaults.
  // render() verifies the generated core.conf before starting a real render.
  if (code === 1 && !args.includes('-r')) return;
  if (code !== 0) throw new MigrationError(Date.now() - started >= timeout ? 'BlueMap timed out' : 'BlueMap failed');
}

type MapJob = Extract<ArchiveJob, { action: 'map' }>;

async function render(cwd: string, data: string, { world, dimensions }: MapJob, run = java) {
  // Check links before the shared layout resolver or Java can descend into any save.
  if (!(await snapshot(data, world))) throw new MigrationError('World is not initialized');
  const available = resolveRegionDirs(join(data, world));
  const regions = dimensions?.length
    ? dimensions.flatMap(id => available.filter(region => region.dimension === id))
    : available;
  if (!regions.length) throw new MigrationError('No renderable dimensions');
  const config = join(cwd, 'config');
  await mkdir(config);
  await run(cwd, ['-c', config]);
  const core = join(config, 'core.conf');
  const original = await textFile(core);
  if (!original) throw new MigrationError('No BlueMap configuration');
  const patched = original.replace(/^accept-download: false/gm, 'accept-download: true')
    .replace(/^metrics: true/gm, 'metrics: false')
    .replace(/^render-thread-count: .*/gm, 'render-thread-count: 2')
    .replace(/^scan-for-mod-resources: true/gm, 'scan-for-mod-resources: false');
  if (!/^accept-download: true/m.test(patched) || !/^metrics: false/m.test(patched)) {
    throw new MigrationError('Unexpected BlueMap configuration');
  }
  await writeFile(core, patched);
  const files = join(config, 'maps');
  await rm(files, { recursive: true, force: true });
  await mkdir(files);
  const ids = regions.map(region => region.dimension);
  for (const [sorting, region] of regions.entries()) {
    const [dimension, title] = maps[region.dimension];
    await writeFile(join(files, region.dimension + '.conf'), [
      'world: ' + JSON.stringify(region.root), 'dimension: "' + dimension + '"',
      'name: "' + title + '"', 'storage: "file"', 'sorting: ' + sorting, '',
    ].join('\n'));
  }
  await run(cwd, ['-c', config, '-r', '-g', '-m', ids.join(',')]);
  const web = join(cwd, 'web');
  if (!(await directory(web))) throw new MigrationError('Missing rendered web map');
  await tree(web);
  const settings = join(web, 'settings.json');
  const viewer = await manifest(settings);
  if (!(await stat(join(web, 'index.html')))?.isFile() || !Array.isArray(viewer.maps)) {
    throw new MigrationError('Incomplete web map');
  }
  for (const id of ids) {
    if (!viewer.maps.includes(id) || !(await stat(join(web, 'maps', id, 'settings.json')))?.isFile()) {
      throw new MigrationError('Missing rendered dimension');
    }
  }
  await writeFile(settings, JSON.stringify({ ...viewer, maps: ids }));
  return { web, ids };
}

export async function renderMap(job: MapJob, data: string, archives: string, hooks: CopyHooks) {
  const { id, world } = job;
  const parent = await archiveArea(archives, 'maps', world, true);
  await publishArchive(parent, id, async stage => {
    const cwd = await mkdtemp(join(tmpdir(), 'bluemap-'));
    try {
      const { web, ids } = await render(cwd, data, job, hooks.java);
      const expected = await tree(web);
      await copyDirectory(web, join(stage, 'web'));
      await verify(join(stage, 'web'), expected);
      await writeFile(join(stage, 'manifest.json'), JSON.stringify({
        id, world, maps: ids, requested: job.dimensions ?? [], checksum: expected.digest,
      }), { flag: 'wx' });
    } finally {
      await rm(cwd, { force: true, recursive: true });
    }
  });
  const target = join(parent, id);
  const record = await manifest(join(target, 'manifest.json'));
  const web = join(target, 'web');
  const { bytes, files, digest } = await tree(web);
  if (record.id !== id || record.world !== world || record.checksum !== digest ||
      JSON.stringify(record.requested) !== JSON.stringify(job.dimensions ?? []) ||
      !Array.isArray(record.maps) || !record.maps.length || record.maps.length > 3 ||
      !record.maps.every(key => typeof key === 'string' && Object.hasOwn(maps, key)) ||
      !(await stat(join(web, 'index.html')))?.isFile()) throw new MigrationError('Invalid rendered map');
  return { bytes, files, maps: record.maps as string[], verified: true };
}

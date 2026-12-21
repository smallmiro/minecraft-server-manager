import { expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { once } from 'node:events';
import { mapViewer } from '../src/map-viewer.js';

it('serves a published web tree, transparently decompresses tiles and refuses escapes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'map-test-'));
  const web = join(root, 'alpine', 'm1', 'web');
  await mkdir(web, { recursive: true });
  await writeFile(join(web, 'index.html'), 'map');
  await writeFile(join(web, 'tile.prbm.gz'), gzipSync('tile'));
  await writeFile(join(root, 'hidden'), 'private');
  await symlink(join(root, 'hidden'), join(web, 'leak'));
  const server = mapViewer(root).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('No port');
    const base = 'http://127.0.0.1:' + address.port + '/alpine/m1/';
    expect(await (await fetch(base + 'index.html')).text()).toBe('map');
    expect(await (await fetch(base + 'tile.prbm')).text()).toBe('tile');
    for (const path of ['leak', '%2e%2e%2fhidden', 'missing']) expect((await fetch(base + path)).status).toBe(404);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});

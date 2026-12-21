import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { MAP_CONTENT_TYPES } from './lib/map-content.js';

/** Internal read-only service. The Pod can only see the maps subdirectory. */
export function mapViewer(root: string) {
  return createServer(async (request, response) => {
    const missing = () => { response.writeHead(404).end(); };
    try {
      const [, world, id, ...parts] = decodeURIComponent(request.url ?? '').split('/');
      if (request.method !== 'GET' || !world || !id || !/^[a-zA-Z0-9_-]+$/.test(world) ||
          !/^[a-z0-9-]+$/.test(id) || !parts.length || parts.some(p => !p || p.startsWith('.') || p.includes('\\'))) {
        return missing();
      }
      const base = await realpath(root);
      const file = join(base, world, id, 'web', ...parts);
      const regular = async (path: string) => (await realpath(path).catch(() => '')) === path && (await stat(path)).isFile();
      const gzip = !await regular(file);
      const source = gzip ? file + '.gz' : file;
      if (gzip && !await regular(source)) return missing();
      response.setHeader('Content-Type', MAP_CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
      if (gzip) await pipeline(createReadStream(source), createGunzip(), response);
      else await pipeline(createReadStream(source), response);
    } catch {
      if (!response.headersSent) missing();
      else response.destroy();
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  mapViewer('/maps').listen(8080, '0.0.0.0');
}

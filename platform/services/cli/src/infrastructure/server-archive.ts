import type { ReadEntry } from 'tar';
import type { ReadEntry as LegacyEntry } from 'tar-legacy';

// tar 8 requires Node 22. Package managers can omit optional dependencies.
async function loadTar() {
  if (Number(process.versions.node.split('.')[0]) >= 22) {
    try {
      return await import('tar');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_MODULE_NOT_FOUND') throw error;
    }
  }
  return import('tar-legacy');
}

export const tar = await loadTar();

export async function readArchiveIndex(file: string) {
  let manifest: Promise<string> | undefined;
  let fileCount = 0;
  await tar.list({
    file,
    onReadEntry(entry: ReadEntry | LegacyEntry) {
      if (entry.path !== 'manifest.json') {
        fileCount++;
        return;
      }
      // tar 8 awaits this callback. tar 7 resumes the entry immediately.
      manifest = 'text' in entry
        ? entry.text()
        : entry.concat().then(data => data.toString('utf8'));
      return manifest;
    },
  });
  return { manifest: await manifest, fileCount };
}

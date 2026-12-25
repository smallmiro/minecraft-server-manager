import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { z } from 'zod';
import { apiSegment, type ManagementApi } from '../../infrastructure/adapters/ManagementApi.js';
import { resource, serverPath, writeTools, type Write } from './write-tool.js';

// One spelling per file, so that confirm names exactly what changes.
const filePath = z.string().refine(
  // eslint-disable-next-line no-control-regex
  (path) => !/[\\\x00-\x1f\x7f]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
  'must be a plain path relative to the server data folder, such as plugins/config.yml',
);

const query = (values: Record<string, string>) => '?' + new URLSearchParams(values);

/** Tools that lose data. Registered only with --allow-destructive (#1117). */
export function registerDestructiveTools(server: McpServer, api: ManagementApi, capabilities: RuntimeCapabilities): void {
  const { runtime, features } = capabilities;
  const register = writeTools(server, api);
  const cluster = runtime === 'kubernetes';
  // An API without the safeguards of #1126 can lose more than the caller named.
  const guarded = features.guardedChanges === true;

  /** `target` is the argument that confirm must repeat. */
  const tool = <Shape extends z.ZodRawShape>(
    enabled: boolean, name: string, target: keyof Shape & string, description: string, shape: Shape,
    write: (args: z.infer<z.ZodObject<Shape>>) => Write | Promise<Write>,
  ) => register(
    enabled, name, true,
    `${description} Call this only after the user has approved this exact change. confirm must repeat ${target} exactly.`,
    { ...shape, confirm: z.string().describe(`The value of ${target}, repeated exactly`) },
    async (input) => {
      const args = input as z.infer<z.ZodObject<Shape>> & { confirm: string };
      if (args.confirm !== (args as Record<string, unknown>)[target]) {
        throw new Error(`Nothing was changed: confirm must be exactly the value of ${target}.`);
      }
      return [await write(args)];
    },
  );

  tool(features.servers, 'delete_server', 'name',
    'Delete a server, stopping it first when it runs, also with players online. ' + (cluster
      ? 'Its volume with the world, plugins and mods is kept.'
      : 'Its settings, plugins and mods are lost; its world in worlds/ is kept.'),
    { name: resource }, ({ name }) => ['DELETE', serverPath(name)]);

  tool(guarded && features.worlds, 'reset_world', 'name',
    'Erase the contents of the current world folder of a stopped server (except .meta), so that the next start generates a new world. '
      + 'Separate _nether and _the_end folders are not erased. Use push_backup first.',
    { name: resource }, ({ name }) => ['POST', serverPath(name) + '/world/reset']);

  tool(!cluster && features.worlds, 'delete_world', 'world',
    'Delete a world, including its _nether and _the_end folders. Use push_backup first.',
    { world: resource }, ({ world }) => ['DELETE', '/worlds/' + apiSegment(world)]);

  const files = guarded && features.files;
  const running = ' A running server can overwrite the change or read it only at the next start.';

  tool(files, 'write_file', 'path',
    'Create a text file in the server data folder. overwrite=true replaces an existing file completely, and '
      + 'config snapshots do not cover this folder: first save the old content under another name. Content with *** is refused, because browse_files shows secrets that way.' + running,
    { name: resource, path: filePath, content: z.string(), overwrite: z.boolean().default(false) },
    ({ name, path, content, overwrite }) => {
      if (content.includes('***')) {
        throw new Error('Nothing was changed: the content contains ***, which stands for a masked secret and would replace it.');
      }
      return ['PUT', serverPath(name) + '/files/write' + query({ path, overwrite: String(overwrite) }), { content }];
    });

  tool(files, 'delete_file', 'path', 'Delete one file in the server data folder. Folders are refused.' + running,
    { name: resource, path: filePath },
    ({ name, path }) => ['DELETE', serverPath(name) + '/files' + query({ path, recursive: 'false' })]);

  tool(files, 'rename_file', 'path',
    'Rename or move one file in the server data folder. Folders and an existing newPath are refused.' + running,
    { name: resource, path: filePath, newPath: filePath },
    ({ name, path, newPath }) => ['POST', serverPath(name) + '/files/rename?recursive=false', { oldPath: path, newPath }]);

  tool(features.backups && (cluster || guarded), 'restore_backup', 'backup',
    (cluster
      ? 'Replace one world with a backup of it from get_backups. The server that uses the world must be stopped. '
      : 'Replace the current worlds with a backup from get_backups. All servers must be stopped. ')
      + 'Changes since that backup are lost, so use push_backup first. Tell the user what the answer lists in skipped: it was not restored.',
    // git has commit hashes. A cluster has names, of which the API takes seven characters or more.
    { backup: cluster ? z.string().min(7) : z.string().regex(/^[0-9a-f]{7,40}$/i, 'must be a commit hash') },
    async ({ backup }) => {
      if (cluster) {
        // The cluster also accepts the start of a name, which can belong to the backup of another world.
        const { commits } = await api.request<{ commits: Array<{ hash: string }> }>('/backup/history');
        if (!commits.some(({ hash }) => hash === backup)) {
          throw new Error('Nothing was changed: get_backups lists no backup with exactly this name.');
        }
      }
      return ['POST', '/backup/restore', { commitHash: backup, ...(cluster && { confirm: true }) }];
    });

  tool(guarded && features.configSnapshots, 'restore_config_snapshot', 'snapshotId',
    'Replace the settings of a stopped server with a snapshot from get_config_snapshots. '
      + 'The current settings are saved as a new snapshot first.',
    { name: resource, snapshotId: resource },
    ({ name, snapshotId }) => ['POST', serverPath(name) + '/config-snapshots/' + apiSegment(snapshotId) + '/restore',
      { createSnapshotBeforeRestore: true }]);
}

import { Paths, colors } from '@minecraft-docker/shared';
import { runInstalledCli } from '../infrastructure/installed-cli.js';
import { syncAgentWorkspace } from './agent-workspace.js';

/** Create or refresh the AI agent files of an installation, and say what happened. Never fails the caller. */
export function writeAgentFiles(paths: Paths, dryRun = false): void {
  try {
    const results = syncAgentWorkspace(paths.root, paths.templates, { dryRun });
    const written = results.filter((r) => r.action !== 'skipped');
    if (written.length > 0) {
      console.log(`  ${dryRun ? 'Would write' : 'Wrote'} AI agent files (Claude Code, Codex, Antigravity, pi):`);
      for (const r of written) console.log(`    ${r.action === 'created' ? '+' : '~'} ${r.path}`);
    }
    for (const r of results.filter((r) => r.action === 'skipped')) {
      console.log(colors.yellow(`  Left as it is: ${r.path} (${r.reason})`));
    }
  } catch (error) {
    console.log(colors.yellow(`  Could not write AI agent files: ${error instanceof Error ? error.message : String(error)}`));
  }
}

/**
 * `mcctl update` still runs the code of the version it just replaced, so the
 * files are written by a new process of the installed CLI.
 */
export function syncAgentFilesWithInstalledCli(root?: string): void {
  const paths = new Paths(root);
  if (!paths.isInitialized()) return;
  if (!runInstalledCli(['upgrade', '--agent-files-only', '--root', paths.root])) {
    console.log(colors.yellow('  Could not write AI agent files. Run: mcctl upgrade'));
  }
}

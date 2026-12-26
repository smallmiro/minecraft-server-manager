import { spawnSync } from 'node:child_process';

/** Run the CLI installed at this process's entry point, which after an update is the new version. */
export function runInstalledCli(args: string[]): boolean {
  const entry = process.argv[1];
  return !!entry && spawnSync(process.execPath, [entry, ...args], { stdio: 'inherit' }).status === 0;
}

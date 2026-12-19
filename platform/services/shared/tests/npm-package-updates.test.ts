import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readInstalledMcctlCliVersion } from '../src/infrastructure/npm-package-updates.js';

describe('installed mcctl CLI version', () => {
  let root: string;
  let bin: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-cli-version-'));
    bin = join(root, 'bin');
    mkdirSync(bin);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function install(directory: string): string {
    const manifest = join(root, directory, 'package.json');
    const entry = join(dirname(manifest), 'dist', 'index.js');
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(manifest, JSON.stringify({ name: '@minecraft-docker/mcctl', version: '3.4.1' }));
    writeFileSync(entry, '#!/usr/bin/env node\n', { mode: 0o755 });
    return entry;
  }

  it('reads an npm global bin symlink', () => {
    symlinkSync(install('lib/node_modules/@minecraft-docker/mcctl'), join(bin, 'mcctl'));
    expect(readInstalledMcctlCliVersion(bin)).toBe('3.4.1');
  });

  it('reads the package behind a pnpm shell shim without invoking it', () => {
    const dir = 'global/5/node_modules/@minecraft-docker/mcctl';
    install(dir);
    const shim = join(bin, 'mcctl');
    writeFileSync(shim, [
      '#!/bin/sh', 'exit 1', 'exec node "$basedir/../' + dir + '/dist/index.js" "$@"',
    ].join('\n'));
    chmodSync(shim, 0o755);
    expect(readInstalledMcctlCliVersion(bin)).toBe('3.4.1');
  });

  it('reads the target metadata from a current pnpm global shim', () => {
    const target = install('global/v11/install-a/node_modules/@minecraft-docker/mcctl');
    writeFileSync(join(bin, 'mcctl'), '#!/bin/sh\nexit 1\n# cmd-shim-target=' + target + '\n', { mode: 0o755 });
    expect(readInstalledMcctlCliVersion(bin)).toBe('3.4.1');
  });
});

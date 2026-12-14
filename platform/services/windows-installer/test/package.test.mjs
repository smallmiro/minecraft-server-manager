import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { copyInstaller, installerFiles } from '../tools/stage-installer.mjs';

test('the npm payload includes only runtime files and a failed rebuild preserves the prior payload', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'mcctl-wsl-package-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const source = join(directory, 'source');
  const output = join(directory, 'installer');
  const license = join(directory, 'LICENSE');
  writeFileSync(license, 'Apache-2.0');
  for (const name of [...installerFiles, 'tests/test.ps1', 'private.env', 'lib/Unknown.ps1']) {
    const file = join(source, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'source:' + name + (name === 'wsl/provision.sh' ? '\r\n' : ''));
  }
  copyInstaller(source, output, license, '3.3.0');
  for (const name of installerFiles) {
    assert.equal(readFileSync(join(output, name), 'utf8'), 'source:' + name + (name === 'wsl/provision.sh' ? '\n' : ''));
  }
  assert.equal(readFileSync(join(output, 'mcctl-LICENSE.txt'), 'utf8'), 'Apache-2.0');
  assert.equal(readFileSync(join(output, 'version.txt'), 'utf8'), '3.3.0');
  assert(existsSync(join(output, 'tailscale.ps1')));
  assert(existsSync(join(output, 'startup.ps1')));
  assert(existsSync(join(output, 'lib/BootToken.cs')));
  for (const name of ['tests/test.ps1', 'private.env', 'lib/Unknown.ps1']) assert(!existsSync(join(output, name)));
  rmSync(join(source, 'install.ps1'));
  assert.throws(() => copyInstaller(source, output, license, '3.3.1'), /Missing or unexpected installer asset/);
  assert.equal(readFileSync(join(output, 'install.ps1'), 'utf8'), 'source:install.ps1');
  assert.equal(readFileSync(join(output, 'version.txt'), 'utf8'), '3.3.0');
});

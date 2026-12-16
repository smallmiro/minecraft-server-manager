import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createBackend } from '../src/powershell.mjs';

test('Windows PowerShell 5.1 receives Unicode secrets as one stdin line and reports safe status', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mcctl installer backend '));
  t.after(() => rmSync(root, { recursive: true }));
  writeFileSync(join(root, 'inspect.ps1'), '\uFEFF' + [
    'param([string]$Locale, [string]$McctlSpec)',
    '[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)',
    'if (!$PSBoundParameters.ContainsKey("Locale")) { $Locale = "en" }',
    '[pscustomobject]@{name = "テスト 배포판"; locale = $Locale; version = $McctlSpec} | ConvertTo-Json',
  ].join('\r\n'));
  writeFileSync(join(root, 'install.ps1'), '\uFEFF' + [
    'param([string]$Locale, [switch]$TerminalInput, [string]$McctlSpec, [string]$LinuxUser)',
    '[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)',
    '[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)',
    '$json = [Console]::ReadLine() | ConvertFrom-Json',
    'if (!$TerminalInput -or $LinuxUser -ne "mcctl" -or $json.LinuxPassword -cne "비밀번호-é" -or $json.Password -cne "パスワード-秘密") { exit 5 }',
    'if ($null -ne [Console]::ReadLine()) { exit 6 }',
    'Write-Host "MCCTL_STATUS\tdocker-engine\tactive"',
    'Write-Host $json.Password',
    '[Console]::Error.WriteLine($json.LinuxPassword)',
    'Write-Host "MCCTL_FAILURE\tdocker-engine\tapt-dns"',
    'exit 3',
  ].join('\r\n'));
  const backend = createBackend({ root });
  const locale = await backend.locale();
  assert.match(locale, /^[a-z]{2,3}(?:-[A-Z]{2,4})*$/i);
  const inspected = await backend.run('inspect', { version: '3.2.1', locale: 'ja' });
  assert.deepEqual(inspected, { code: 0, data: { name: 'テスト 배포판', locale: 'ja', version: '3.2.1' } });
  const saved = await backend.run('inspect', { version: '3.2.1' });
  assert.deepEqual(saved, { code: 0, data: { name: 'テスト 배포판', locale: 'en', version: '3.2.1' } });
  const status = [];
  const result = await backend.run('install', {
    version: '3.2.1', locale: 'ko', settings: { linuxUser: 'mcctl' },
    credentials: { LinuxPassword: '비밀번호-é', Password: 'パスワード-秘密' },
    onStatus: (event) => status.push(event),
  });
  assert.deepEqual(result, { code: 3, failure: { component: 'docker-engine', code: 'apt-dns' } });
  assert.deepEqual(status, [{ component: 'docker-engine', state: 'active' }]);
});

test('Windows PowerShell passes a reboot checkpoint between separate installer processes', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mcctl restart backend '));
  t.after(() => rmSync(root, { recursive: true }));
  const restartId = 'a'.repeat(32);
  writeFileSync(join(root, 'install.ps1'), '\uFEFF' + [
    'param([switch]$TerminalInput, [string]$RestartPending, [string]$McctlSpec)',
    'if ($RestartPending) {',
    "  if ($TerminalInput -or $McctlSpec -ne '3.3.1' -or $RestartPending -ne '" + restartId + "') { exit 5 }",
    '  exit 0',
    '}',
    'if (!$TerminalInput) { exit 6 }',
    '$null = [Console]::ReadLine()',
    '[Console]::WriteLine("MCCTL_RESTART\t' + restartId + '")',
    'exit 3010',
  ].join('\r\n'));

  const backend = createBackend({ root });
  const install = await backend.run('install', { version: '3.3.1' });
  assert.equal(install.code, 3010);
  assert.equal(install.restartId, restartId);
  assert.deepEqual(await backend.run('restart', { version: '3.3.1', restartId: install.restartId }), { code: 0 });
});

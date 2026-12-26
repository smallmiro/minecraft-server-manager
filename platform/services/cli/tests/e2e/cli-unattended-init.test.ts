import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Config, Paths, isTelemetryEnabled } from '@minecraft-docker/shared';
import { AdminConfigManager } from '../../src/lib/admin-config.js';
import { ConsoleDatabase } from '../../src/lib/console-db.js';

let root: string;
const consoleInit = ['console', 'init'];
const adminArgs = ['--services', 'api,console', '--admin-email', 'admin@example.com', '--admin-name', 'Admin'];
const init = ['init', '--skip-validation', '--skip-docker'];

function run(args: string[], input = '') {
  const result = spawnSync(process.execPath, [join(__dirname, '../../dist/index.js'), ...args], {
    input, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, MCCTL_ROOT: root, PATH: `${join(root, 'bin')}:${process.env.PATH}`, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcctl-unattended-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  // Only the version probes run. Service artifacts below stand in for installed packages.
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\ncase "$1" in version) echo 24.0.0;; compose) echo 2.20.0;; *) exit 1;; esac\n', { mode: 0o755 });
  writeFileSync(join(bin, 'pm2'), '#!/bin/sh\n[ "$1" = --version ] && echo 6.0.0\n', { mode: 0o755 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('unattended platform init', () => {
  it('accepts a Playit key over stdin without echoing it', () => {
    const secret = 'test-key-892';
    const result = run([...init, '--host-ip', '10.0.0.1', '--playit-key-stdin'], secret + '\r\nignored\n');
    expect(result.status, result.output).toBe(0);
    expect(result.output).not.toContain(secret);
    expect(readFileSync(join(root, '.env'), 'utf8')).toMatch(/^PLAYIT_SECRET_KEY=test-key-892$/m);
  });

  it.each([['--no-playit'], ['--playit-key', 'unused'], []])(
    'rejects missing or conflicting Playit stdin input with %s',
    (...extra) => {
      const result = run([...init, '--host-ip', '10.0.0.1', '--playit-key-stdin', ...extra], extra.length ? 'sentinel\n' : '');
      expect(result.status).toBe(1);
      expect(result.output).not.toContain('sentinel');
      expect(existsSync(join(root, 'docker-compose.yml'))).toBe(false);
    }
  );

  it.each(['192.168.0.10', '192.168.0.10,100.64.0.5'])('writes host addresses %s and opts out of analytics', (addresses) => {
    const result = run([...init, '--host-ip', addresses, '--no-playit', '--no-telemetry']);
    expect(result.status, result.output).toBe(0);
    const env = readFileSync(join(root, '.env'), 'utf8');
    expect(env).toMatch(/^HOST_IP=192\.168\.0\.10$/m);
    if (addresses.includes(',')) expect(env).toMatch(/^HOST_IPS=192\.168\.0\.10,100\.64\.0\.5$/m);
    else expect(env).not.toMatch(/^HOST_IPS=/m);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('mcctl-operator');
    expect(existsSync(join(root, '.claude/skills/mcctl-ops/SKILL.md'))).toBe(true);
    const config = new Config(new Paths(root)).load();
    expect(config?.telemetry).toBe(false);
    expect(isTelemetryEnabled(config, {})).toBe(false);
  });

  it.runIf(process.platform === 'linux' && !!process.getuid?.() && !!process.getgid?.())(
    'passes the platform owner to new servers and leaves configured IDs alone on re-init (#956)',
    () => {
      const args = [...init, '--host-ip', '192.168.0.10', '--no-playit'];
      const first = run(args);
      expect(first.status, first.output).toBe(0);
      const envPath = join(root, '.env');
      const env = readFileSync(envPath, 'utf8');
      const bash = spawnSync('bash', ['-ec', 'source "$1"', 'bash', envPath], { encoding: 'utf8' });
      expect(bash.status, bash.stderr).toBe(0);
      expect(env).not.toMatch(/^(UID|GID)=/m);
      const serverEnvPath = join(root, 'servers/global.env');
      const serverEnv = readFileSync(serverEnvPath, 'utf8');
      expect(serverEnv.split(/\r?\n/)).toEqual(expect.arrayContaining([
        `UID=${process.getuid!()}`, `GID=${process.getgid!()}`,
      ]));
      const customized = serverEnv.replace(/^UID=.*/m, 'UID=2345').replace(/^GID=.*/m, 'GID=3456');
      writeFileSync(serverEnvPath, customized);
      expect(run(args).status).toBe(0);
      expect(readFileSync(serverEnvPath, 'utf8')).toBe(customized);
    },
  );

  it.each([
    [['--host-ip', '10.0.0.1,256.0.0.1', '--no-playit'], '--host-ip'],
    [['--no-playit'], '--host-ip'],
    [['--host-ip', '10.0.0.1'], '--no-playit'],
  ] as const)('rejects %j before writing the platform', (args, flag) => {
    const result = run([...init, ...args]);
    expect(result.status).toBe(1);
    expect(result.output).toContain(flag);
    expect(existsSync(join(root, 'docker-compose.yml'))).toBe(false);
  });
});

describe('unattended console init', () => {
  beforeEach(() => {
    writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
    for (const entry of ['mcctl-api/dist/index.js', 'mcctl-console/.next/standalone/platform/services/mcctl-console/server.js']) {
      const path = join(root, '.services/node_modules/@minecraft-docker', entry);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, '');
    }
  });

  it('creates the selected services and admin using the first stdin line', async () => {
    const password = ' Valid Password9 ';
    const result = run([...consoleInit, ...adminArgs, '--password-stdin', '--access-mode', 'internal'], password + '\r\nignore\n');
    expect(result.status, result.output).toBe(0);
    expect(result.output).not.toContain(password);
    expect((await new AdminConfigManager(root).load())?.api.access_mode).toBe('internal');
    const db = new ConsoleDatabase(join(root, 'data/mcctl.db'));
    try {
      const user = db.findUserByEmail('admin@example.com');
      expect(user).toMatchObject({ name: 'Admin', role: 'admin' });
      expect(db.verifyPassword(user!.id, password)).toBe(true);
    } finally {
      db.close();
    }
  });

  it.each([false, true])('prepares a valid private service manifest and preserves an existing one (%s)', (existing) => {
    const services = join(root, '.services');
    const manifest = join(services, 'package.json');
    rmSync(services, { recursive: true });
    const original = JSON.stringify({ name: 'my-services', private: true, description: 'keep me' });
    if (existing) {
      mkdirSync(services);
      writeFileSync(manifest, original);
    }
    // A package manager can reject "npm init -y" in .services. Only simulate npm install.
    writeFileSync(join(root, 'bin/npm'), '#!/bin/sh\n[ "$1" = install ] || exit 1\n[ -f package.json ] || exit 2\necho "$2" >> installs.log\n', { mode: 0o755 });
    const args = [...consoleInit, ...adminArgs, '--password-stdin', '--access-mode', 'internal'];
    const result = run(args, 'ValidPass9\n');
    expect(result.status, result.output).toBe(0);
    const content = readFileSync(manifest, 'utf8');
    expect(JSON.parse(content)).toMatchObject({ name: expect.stringMatching(/^[a-z0-9][a-z0-9-]*$/), private: true });
    if (existing) expect(content).toBe(original);
    expect(readFileSync(join(services, 'installs.log'), 'utf8').trim().split('\n')).toEqual([
      '@minecraft-docker/mcctl-api@latest', '@minecraft-docker/mcctl-console@latest',
    ]);
  });

  it('retries after a failed package install without requiring --force', () => {
    const args = [...consoleInit, ...adminArgs, '--password-stdin', '--access-mode', 'internal'];
    const entry = join(root, '.services/node_modules/@minecraft-docker/mcctl-api/dist/index.js');
    rmSync(entry);
    writeFileSync(join(root, '.services/package.json'), '{}');
    writeFileSync(join(root, 'bin/npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });

    const failed = run(args, 'ValidPass9\n');
    expect(failed.status).toBe(1);
    expect(failed.output).toContain('Failed to install mcctl-api');
    writeFileSync(entry, '');

    const retried = run(args, 'ValidPass9\n');
    expect(retried.status, retried.output).toBe(0);
    expect(existsSync(join(root, '.mcctl-admin.yml'))).toBe(true);
  });

  it('preserves an existing admin with the same email when --force is absent', () => {
    const dbPath = join(root, 'data/mcctl.db');
    const db = new ConsoleDatabase(dbPath);
    db.ensureSchema();
    const existing = db.createUser({ name: 'Existing', email: 'admin@example.com', password: 'Original9', role: 'admin' });
    db.close();

    const result = run([...consoleInit, ...adminArgs, '--password-stdin', '--access-mode', 'internal'], 'Different9\n');
    expect(result.status).toBe(1);
    expect(result.output).toContain('already exists');
    const after = new ConsoleDatabase(dbPath);
    try {
      expect(after.verifyPassword(existing.id, 'Original9')).toBe(true);
    } finally {
      after.close();
    }
  });

  it.each(['ip-whitelist', 'api-key-ip', 'api-key', 'open'])('installs only the API in %s mode', async (mode) => {
    const ips = ['127.0.0.1', '10.0.0.0/8'];
    const flags = mode === 'open' ? ['--yes'] : mode === 'api-key' ? [] : ['--allowed-ips', ips.join(', ')];
    const result = run([...consoleInit, '--services', 'api', '--access-mode', mode, ...flags]);
    expect(result.status).toBe(0);
    const config = await new AdminConfigManager(root).load();
    expect(config?.console.enabled).toBe(false);
    expect(config?.api.access_mode).toBe(mode);
    expect(config?.api.allowed_ips).toEqual(flags.includes('--allowed-ips') ? ips : []);
    expect(Boolean(config?.api.api_key)).toBe(mode.includes('api-key'));
    expect(existsSync(join(root, 'data/mcctl.db'))).toBe(false);
    expect(readFileSync(join(root, 'ecosystem.config.cjs'), 'utf8')).not.toContain("name: 'mcctl-console'");
  });

  it.each([
    [[], '--services'],
    [['--services', 'unknown'], '--services'],
    [['--services', 'api'], '--access-mode'],
    [['--services', 'api', '--access-mode', 'unknown'], '--access-mode'],
    [['--services', 'console'], '--admin-email'],
    [['--services', 'console', '--admin-email', 'invalid'], '--admin-email'],
    [['--services', 'console', '--admin-email', 'admin@example.com'], '--admin-name'],
    [[...adminArgs, '--admin-name='], '--admin-name'],
    [adminArgs, '--password-stdin'],
    [[...adminArgs, '--password-stdin', '--access-mode', 'internal'], '--password-stdin'],
    [['--services', 'api', '--access-mode', 'open'], '--yes'],
    [['--services', 'api', '--access-mode', 'ip-whitelist'], '--allowed-ips'],
    [['--services', 'api', '--access-mode', 'api-key-ip', '--allowed-ips', 'bad'], '--allowed-ips'],
    [[...adminArgs, '--password', 'argv-secret'], '--password-stdin'],
    [[...adminArgs, '--password-stdin=argv-secret'], '--password-stdin'],
    [[...adminArgs, '--password-stdin', 'argv-secret'], '--password-stdin'],
  ] as const)('rejects missing or invalid input %j without creating configuration', (args, flag) => {
    const result = run([...consoleInit, ...args], 'weak\n');
    expect(result.status).toBe(1);
    expect(result.output).toContain(flag);
    expect(result.output).not.toContain('argv-secret');
    expect(existsSync(join(root, '.mcctl-admin.yml'))).toBe(false);
  });

  it.each([['--yes'], ['--force']])('preserves an existing config on incomplete input with %s', (option) => {
    const path = join(root, '.mcctl-admin.yml');
    const original = 'initialized_at: yesterday\n';
    writeFileSync(path, original);
    const result = run([...consoleInit, option]);
    expect(result.status).toBe(1);
    expect(result.output).toContain(option === '--yes' ? '--force' : '--services');
    expect(readFileSync(path, 'utf8')).toBe(original);
  });
});

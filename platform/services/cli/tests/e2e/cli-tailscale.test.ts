import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let root: string;

const STATUS = JSON.stringify({
  BackendState: 'Running',
  Self: { HostName: 'mcctl', DNSName: 'mcctl.tail1.ts.net.', Online: true, TailscaleIPs: ['100.64.0.5'] },
  CertDomains: ['mcctl.tail1.ts.net'],
});

/** A docker that answers only what the Tailscale adapter asks; nothing touches a real daemon. */
const FAKE_DOCKER = `#!/bin/sh
echo "$@" >> "$MCCTL_ROOT/docker.log"
case "$1" in
  ps) case "$*" in *role=router*) ;; *) printf 'mcctl-tailscale\\trunning\\n';; esac;; # no mc-router container
  exec) case "$*" in *serve*) echo '{"TCP":{"443":{}}}';; *) echo '${STATUS}';; esac;;
  network) echo '[{"Subnet":"172.28.0.0/16"}]';;
  compose) exit 0;;
  *) exit 1;;
esac
`;

function run(args: string[], input = '') {
  const result = spawnSync(process.execPath, [join(__dirname, '../../dist/index.js'), ...args], {
    input,
    encoding: 'utf8',
    timeout: 15000,
    env: { ...process.env, MCCTL_ROOT: root, PATH: `${join(root, 'bin')}:${process.env.PATH}`, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mcctl-ts-e2e-'));
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/docker'), FAKE_DOCKER, { mode: 0o755 });
  writeFileSync(join(root, 'docker-compose.yml'), 'services: {}\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('mcctl tailscale', () => {
  it('is listed in the help with its subcommands and flags', () => {
    const { output } = run(['--help']);
    for (const text of ['tailscale setup', 'tailscale start', 'tailscale stop', 'tailscale status', '--auth-key', '--tailscale-key', '--no-tailscale', '--no-proxy-protocol', '--recreate-router', 'playit domain']) {
      expect(output).toContain(text);
    }
  });

  it('status --json reports the sidecar in the documented shape', () => {
    // PROXY wanted, but no router accepts the sidecar: pending, not on (#942)
    writeFileSync(join(root, '.env'), 'ROUTER_RECEIVE_PROXY_PROTOCOL=true\nTAILSCALE_IPV4=172.28.255.254\n');
    const { status, stdout } = run(['tailscale', 'status', '--json']);
    expect(status).toBe(0);
    expect(JSON.parse(stdout)).toEqual({
      setUp: false,
      container: 'running',
      backendState: 'Running',
      node: 'mcctl',
      dnsName: 'mcctl.tail1.ts.net',
      tailnetIPv4: '100.64.0.5',
      consoleUrl: 'https://mcctl.tail1.ts.net',
      httpsCertificates: true,
      serveConfigured: true,
      proxyProtocol: false,
      proxyProtocolPending: true,
      online: true,
    });
  });

  it('setup without a key fails without a terminal and writes nothing', () => {
    const { status, output } = run(['tailscale', 'setup']);
    expect(status).toBe(1);
    expect(output).toContain('auth key is required');
    expect(existsSync(join(root, '.env'))).toBe(false);
    expect(existsSync(join(root, 'tailscale'))).toBe(false);
  });

  it('setup rejects a malformed key before writing anything', () => {
    const { status, output } = run(['tailscale', 'setup', '--auth-key', 'nope']);
    expect(status).toBe(1);
    expect(output).toContain('tskey-');
    expect(existsSync(join(root, 'tailscale'))).toBe(false);
  });

  it('setup rejects an invalid hostname', () => {
    const { status } = run(['tailscale', 'setup', '--auth-key', 'tskey-auth-abc', '--hostname', 'Bad_Name']);
    expect(status).toBe(1);
  });

  it('stop runs docker compose stop tailscale', () => {
    expect(run(['tailscale', 'stop']).status).toBe(0);
    expect(readFileSync(join(root, 'docker.log'), 'utf8')).toContain('compose --profile tailscale stop tailscale');
  });

  it('setup --no-proxy-protocol --recreate-router parse as flags (no value swallowed) and still validate the key', () => {
    const { status, output } = run(['tailscale', 'setup', '--no-proxy-protocol', '--recreate-router', '--auth-key', 'nope']);
    expect(status).toBe(1);
    expect(output).toContain('tskey-');
    expect(existsSync(join(root, 'tailscale'))).toBe(false);
  });

  it('start fails with a hint before setup', () => {
    const { status, output } = run(['tailscale', 'start']);
    expect(status).toBe(1);
    expect(output).toContain('mcctl tailscale setup');
  });

  it('start --recreate-router is a known flag and still fails with the setup hint before setup', () => {
    const { status, output } = run(['tailscale', 'start', '--recreate-router']);
    expect(status).toBe(1);
    expect(output).toContain('mcctl tailscale setup');
    expect(run(['--help']).output).toContain('tailscale start');
    expect(run(['--help']).output).toMatch(/tailscale start.*--recreate-router/);
  });

  it('init rejects a malformed --tailscale-key before creating anything', () => {
    rmSync(join(root, 'docker-compose.yml'));
    const { status, output } = run(['init', '--skip-validation', '--skip-docker', '--host-ip', '192.168.0.10', '--no-playit', '--tailscale-key', 'nope']);
    expect(status).toBe(1);
    expect(output).toContain('--tailscale-key');
    expect(existsSync(join(root, '.mcctl.json'))).toBe(false);
  });
});

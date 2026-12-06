import { describe, it, expect } from 'vitest';
import {
  lastUsableIPv4,
  tailscaleSetupIssues,
  withSidecarHostIp,
} from '../src/domain/services/tailscale.js';

describe('lastUsableIPv4 (#898)', () => {
  it.each([
    ['172.28.0.0/16', '172.28.255.254'],
    ['10.0.0.0/8', '10.255.255.254'],
    ['192.168.5.0/24', '192.168.5.254'],
    ['192.168.5.77/24', '192.168.5.254'],
    ['172.20.0.0/30', '172.20.0.2'],
  ])('%s -> %s', (cidr, ip) => {
    expect(lastUsableIPv4(cidr)).toBe(ip);
  });

  it.each(['', 'fd00::/64', '172.28.0.0', '172.28.0.0/31', '172.28.0.0/33', '300.1.1.1/16', 'abc/16'])(
    'is null for %j (no usable IPv4 subnet)',
    (cidr) => {
      expect(lastUsableIPv4(cidr)).toBeNull();
    }
  );
});

describe('tailscaleSetupIssues (#898)', () => {
  const ok = { authKey: 'tskey-auth-abc123-XYZ', hostname: 'mcctl', hasNodeState: false };

  it('accepts a tskey- key and a DNS label hostname', () => {
    expect(tailscaleSetupIssues(ok)).toEqual([]);
    expect(tailscaleSetupIssues({ ...ok, hostname: 'mc-home-2' })).toEqual([]);
  });

  it('needs a key for the first login, not once the state dir holds a node identity', () => {
    expect(tailscaleSetupIssues({ ...ok, authKey: undefined })).toEqual([
      expect.stringContaining('auth key is required'),
    ]);
    expect(tailscaleSetupIssues({ ...ok, authKey: '', hasNodeState: true })).toEqual([]);
  });

  it('refuses a key without the tskey- prefix or with characters .env cannot hold', () => {
    expect(tailscaleSetupIssues({ ...ok, authKey: 'abc' })).toEqual([expect.stringContaining('tskey-')]);
    expect(tailscaleSetupIssues({ ...ok, authKey: 'tskey-a b' })).toEqual([expect.stringContaining('tskey-')]);
    expect(tailscaleSetupIssues({ ...ok, authKey: 'tskey-a\nX=1' })).toEqual([expect.stringContaining('tskey-')]);
  });

  it.each(['', '-mcctl', 'mcctl-', 'mc_ctl', 'mc.ctl', 'a'.repeat(64), 'MCCTL'])('refuses hostname %j', (hostname) => {
    expect(tailscaleSetupIssues({ ...ok, hostname })).toEqual([expect.stringContaining('hostname')]);
  });
});

describe('withSidecarHostIp (#898)', () => {
  it('adds the sidecar IP, keeping the existing entries', () => {
    expect(withSidecarHostIp(['192.168.1.10'], '100.64.0.5')).toEqual(['192.168.1.10', '100.64.0.5']);
  });

  it('is unchanged when the IP is already there', () => {
    expect(withSidecarHostIp(['192.168.1.10', '100.64.0.5'], '100.64.0.5', '100.64.0.5')).toEqual([
      '192.168.1.10',
      '100.64.0.5',
    ]);
  });

  it('replaces a stale previous sidecar IP in place instead of adding a second one', () => {
    expect(withSidecarHostIp(['192.168.1.10', '100.64.0.5', '10.0.0.2'], '100.64.0.9', '100.64.0.5')).toEqual([
      '192.168.1.10',
      '100.64.0.9',
      '10.0.0.2',
    ]);
  });

  it('keeps a host tailnet IP that is not the previous sidecar IP', () => {
    expect(withSidecarHostIp(['100.100.1.1'], '100.64.0.9', '100.64.0.5')).toEqual(['100.100.1.1', '100.64.0.9']);
  });

  it('drops the previous IP when the new one is already listed', () => {
    expect(withSidecarHostIp(['100.64.0.9', '100.64.0.5'], '100.64.0.9', '100.64.0.5')).toEqual(['100.64.0.9']);
  });
});

describe('root exports (#898)', () => {
  it('exposes the Tailscale port implementations, use cases and helpers', async () => {
    const shared = await import('../src/index.js');
    for (const name of [
      'DockerTailscaleAgentAdapter',
      'TailscaleFilesAdapter',
      'TAILSCALE_IMAGE',
      'ensureTailscaleService',
      'renderTailscaleServeConfig',
      'readConsolePort',
      'SetupTailscaleUseCase',
      'StartTailscaleUseCase',
      'StopTailscaleUseCase',
      'TailscaleError',
      'tailscaleSetupIssues',
      'lastUsableIPv4',
      'withSidecarHostIp',
      'DEFAULT_TAILSCALE_HOSTNAME',
      'addComposeService',
      'rerenderServerSpecs',
    ]) {
      expect(shared, name).toHaveProperty(name);
    }
  });
});

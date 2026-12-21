import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyPlatformAuthEnv, platformEnvValue } from './platform-env';

describe('applyPlatformAuthEnv (#686)', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-console-env-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('ignores host files when the console is deployed in Kubernetes', () => {
    writeFileSync(join(root, '.env'), 'BETTER_AUTH_SECRET=host\nTAILSCALE_CONSOLE_URL=https://host.example.test\n');
    const env = { MCCTL_RUNTIME: 'kubernetes', MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'mounted' };
    applyPlatformAuthEnv(env);
    expect(env.BETTER_AUTH_SECRET).toBe('mounted');
    expect(platformEnvValue('TAILSCALE_CONSOLE_URL', env)).toBeUndefined();
  });

  it('platform .env wins over the PM2 env for auth keys only', () => {
    writeFileSync(join(root, 'ecosystem.config.cjs'), 'module.exports = { apps: [{ env: { PORT: 5000 } }] };\n');
    writeFileSync(join(root, '.env'), "BETTER_AUTH_SECRET='new s3cret'\nBETTER_AUTH_BASE_URL=https://mc.example.com\nTZ=UTC\n");
    const env: Record<string, string | undefined> = { MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'ecosystem', BETTER_AUTH_BASE_URL: 'http://localhost:5000' };

    applyPlatformAuthEnv(env);

    expect(env).toEqual({ MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'new s3cret', BETTER_AUTH_BASE_URL: 'https://mc.example.com' });
  });

  it('keeps the current env when .env has no or an empty value', () => {
    writeFileSync(join(root, '.env'), 'BETTER_AUTH_BASE_URL=\n');
    const env: Record<string, string | undefined> = { MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'ecosystem', BETTER_AUTH_BASE_URL: 'http://localhost:5000' };

    applyPlatformAuthEnv(env);

    expect(env).toEqual({ MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'ecosystem', BETTER_AUTH_BASE_URL: 'http://localhost:5000' });
  });

  it('does nothing without MCCTL_ROOT or .env', () => {
    const env: Record<string, string | undefined> = { BETTER_AUTH_SECRET: 'dev' };
    applyPlatformAuthEnv(env);
    applyPlatformAuthEnv({ MCCTL_ROOT: join(root, 'missing') });
    expect(env).toEqual({ BETTER_AUTH_SECRET: 'dev' });
  });

  describe('ecosystem defines the key (#699)', () => {
    const eco = "module.exports = { apps: [{ env: {\n    BETTER_AUTH_SECRET: 'eco-secret',\n    BETTER_AUTH_BASE_URL: \"http://eco:5000\",\n  } }] };\n";

    it('keeps the env value and warns without leaking values', () => {
      writeFileSync(join(root, 'ecosystem.config.cjs'), eco);
      writeFileSync(join(root, '.env'), "BETTER_AUTH_SECRET=env-secret\nBETTER_AUTH_BASE_URL=https://mc.example.com\n");
      const env: Record<string, string | undefined> = { MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'eco-secret', BETTER_AUTH_BASE_URL: 'http://eco:5000' };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyPlatformAuthEnv(env);

      expect(env.BETTER_AUTH_SECRET).toBe('eco-secret');
      expect(env.BETTER_AUTH_BASE_URL).toBe('http://eco:5000');
      const msgs = warn.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(msgs).toContain('BETTER_AUTH_SECRET');
      expect(msgs).toContain('BETTER_AUTH_BASE_URL');
      expect(msgs).toContain('mcctl upgrade');
      for (const v of ['env-secret', 'eco-secret', 'mc.example.com', 'eco:5000']) expect(msgs).not.toContain(v);
      warn.mockRestore();
    });

    it('does not warn when .env has no differing value', () => {
      writeFileSync(join(root, 'ecosystem.config.cjs'), eco);
      writeFileSync(join(root, '.env'), 'TZ=UTC\n');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      applyPlatformAuthEnv({ MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'eco-secret' });
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('decides per key: only the key absent from the ecosystem is overridden', () => {
      writeFileSync(join(root, 'ecosystem.config.cjs'), "module.exports = { apps: [{ env: {\n    BETTER_AUTH_SECRET: 'eco-secret',\n  } }] };\n");
      writeFileSync(join(root, '.env'), "BETTER_AUTH_SECRET=env-secret\nBETTER_AUTH_BASE_URL=https://mc.example.com\n");
      const env: Record<string, string | undefined> = { MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'eco-secret', BETTER_AUTH_BASE_URL: 'http://localhost:5000' };
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyPlatformAuthEnv(env);

      expect(env.BETTER_AUTH_SECRET).toBe('eco-secret');
      expect(env.BETTER_AUTH_BASE_URL).toBe('https://mc.example.com');
      warn.mockRestore();
    });

    it('missing ecosystem file counts as not defined', () => {
      writeFileSync(join(root, '.env'), 'BETTER_AUTH_SECRET=env-secret\n');
      const env: Record<string, string | undefined> = { MCCTL_ROOT: root, BETTER_AUTH_SECRET: 'x' };
      applyPlatformAuthEnv(env);
      expect(env.BETTER_AUTH_SECRET).toBe('env-secret');
    });
  });
});

// Like mcctl-api, which loads .env without overriding its env (#826)
describe('platformEnvValue', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'mcctl-console-env-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('reads the platform .env', () => {
    writeFileSync(join(root, '.env'), 'WORLD_UPLOAD_MAX_SIZE=2147483648\n');
    expect(platformEnvValue('WORLD_UPLOAD_MAX_SIZE', { MCCTL_ROOT: root })).toBe('2147483648');
  });

  it('keeps a value the process env already has', () => {
    writeFileSync(join(root, '.env'), 'WORLD_UPLOAD_MAX_SIZE=2147483648\n');
    expect(platformEnvValue('WORLD_UPLOAD_MAX_SIZE', { MCCTL_ROOT: root, WORLD_UPLOAD_MAX_SIZE: '1000' })).toBe('1000');
  });

  it('is undefined when neither has it', () => {
    writeFileSync(join(root, '.env'), 'TZ=UTC\n');
    expect(platformEnvValue('WORLD_UPLOAD_MAX_SIZE', { MCCTL_ROOT: root })).toBeUndefined();
    expect(platformEnvValue('WORLD_UPLOAD_MAX_SIZE', {})).toBeUndefined();
  });
});

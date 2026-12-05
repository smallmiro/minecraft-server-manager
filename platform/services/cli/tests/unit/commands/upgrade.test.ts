import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock fs
const mockExistsSync = vi.fn();
const mockReadFileSync = vi.fn();
const mockWriteFileSync = vi.fn();
const mockCopyFileSync = vi.fn();
const mockMkdirSync = vi.fn();
const mockReaddirSync = vi.fn().mockReturnValue([]);
vi.mock('node:fs', () => ({
  existsSync: (...args: any[]) => mockExistsSync(...args),
  readFileSync: (...args: any[]) => mockReadFileSync(...args),
  writeFileSync: (...args: any[]) => mockWriteFileSync(...args),
  copyFileSync: (...args: any[]) => mockCopyFileSync(...args),
  mkdirSync: (...args: any[]) => mockMkdirSync(...args),
  readdirSync: (...args: any[]) => mockReaddirSync(...args),
}));

vi.mock('@minecraft-docker/shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@minecraft-docker/shared/utils')>()),
  atomicWriteFileSync: (...args: any[]) => mockWriteFileSync(...args),
}));

// Mock child_process (docker compose up -d router)
const mockExecSync = vi.fn();
vi.mock('node:child_process', () => ({
  execSync: (...args: any[]) => mockExecSync(...args),
}));

// Mock @clack/prompts
const mockSpinnerStart = vi.fn();
const mockSpinnerStop = vi.fn();
const mockConfirm = vi.fn().mockResolvedValue(true);
const mockText = vi.fn();
vi.mock('@clack/prompts', () => ({
  spinner: () => ({
    start: mockSpinnerStart,
    stop: mockSpinnerStop,
  }),
  confirm: (...args: any[]) => mockConfirm(...args),
  text: (...args: any[]) => mockText(...args),
  note: vi.fn(),
  isCancel: vi.fn().mockReturnValue(false),
  intro: vi.fn(),
  outro: vi.fn(),
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    step: vi.fn(),
    message: vi.fn(),
  },
}));

// Mock @minecraft-docker/shared
let mockIsInitialized = true;
const mockConfigLoad = vi.fn();
const mockConfigSave = vi.fn();
vi.mock('@minecraft-docker/shared', () => ({
  log: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
  },
  colors: {
    bold: (s: string) => s,
    cyan: (s: string) => s,
    yellow: (s: string) => s,
    green: (s: string) => s,
    dim: (s: string) => s,
    red: (s: string) => s,
  },
  Paths: vi.fn(function () {
    return {
      root: '/mock/root',
      templates: '/mock/templates',
      envFile: '/mock/root/.env',
      composeFile: '/mock/root/docker-compose.yml',
      configFile: '/mock/root/.mcctl.json',
      servers: '/mock/root/servers',
      serverTemplate: '/mock/root/servers/_template',
      isInitialized: () => mockIsInitialized,
    };
  }),
  Config: vi.fn(function () {
    return {
      load: () => mockConfigLoad(),
      save: (...args: any[]) => mockConfigSave(...args),
    };
  }),
}));

import * as prompts from '@clack/prompts';
import { upgradeCommand } from '../../../src/commands/upgrade.js';

// Helper to set up filesystem mocks
function setupBaseMocks(overrides: {
  initialized?: boolean;
  config?: Record<string, any> | null;
  templateEnv?: string;
  userEnv?: string;
} = {}) {
  const {
    initialized = true,
    config = {
      version: '2.3.0',
      initialized: '2024-01-01',
      dataDir: '/mock/root',
      defaultType: 'PAPER',
      defaultVersion: '1.21.1',
      autoStart: true,
      avahiEnabled: true,
      templateVersion: '2.3.0',
    },
    templateEnv = `HOST_IP=192.168.1.100\nDEFAULT_MEMORY=4G`,
    userEnv = `HOST_IP=10.0.0.1\nDEFAULT_MEMORY=8G`,
  } = overrides;

  mockIsInitialized = initialized;
  mockConfigLoad.mockReturnValue(config);

  mockExistsSync.mockImplementation((path: string) => {
    const p = String(path);
    if (p.includes('.env.example')) return true;
    if (p.endsWith('.env')) return true;
    if (p.includes('_template')) return true;
    return false;
  });

  mockReadFileSync.mockImplementation((path: string) => {
    const p = String(path);
    if (p.includes('.env.example')) return templateEnv;
    if (p.endsWith('.env')) return userEnv;
    return '';
  });
}

describe('upgradeCommand', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupBaseMocks();
  });

  it('should fail if platform is not initialized', async () => {
    setupBaseMocks({ initialized: false, config: null });

    const result = await upgradeCommand({ root: '/mock/root' });
    expect(result).toBe(1);
  });

  it('should succeed when no new variables are found', async () => {
    setupBaseMocks({
      templateEnv: 'HOST_IP=192.168.1.100\nDEFAULT_MEMORY=4G',
      userEnv: 'HOST_IP=10.0.0.1\nDEFAULT_MEMORY=8G',
    });

    const result = await upgradeCommand({ root: '/mock/root' });
    expect(result).toBe(0);
  });

  it('should detect new variables in template', async () => {
    setupBaseMocks({
      templateEnv: 'HOST_IP=192.168.1.100\nDEFAULT_MEMORY=4G\nNEW_VAR=default',
      userEnv: 'HOST_IP=10.0.0.1\nDEFAULT_MEMORY=8G',
    });

    // In non-interactive mode, should add without prompting
    const result = await upgradeCommand({ root: '/mock/root', nonInteractive: true });
    expect(result).toBe(0);
    // Should have written updated .env
    const envWrites = mockWriteFileSync.mock.calls.filter(
      (call: any[]) => typeof call[0] === 'string' && (call[0] as string).endsWith('.env')
    );
    expect(envWrites.length).toBeGreaterThanOrEqual(1);
  });

  it('should dry-run without writing any files', async () => {
    setupBaseMocks({
      templateEnv: 'HOST_IP=192.168.1.100\nNEW_VAR=default',
      userEnv: 'HOST_IP=10.0.0.1',
    });

    const result = await upgradeCommand({ root: '/mock/root', dryRun: true });
    expect(result).toBe(0);
    // Should NOT write to .env file
    const envWrites = mockWriteFileSync.mock.calls.filter(
      (call: any[]) => typeof call[0] === 'string' && (call[0] as string).endsWith('.env')
    );
    expect(envWrites).toHaveLength(0);
    // Should NOT copy template files
    expect(mockCopyFileSync).not.toHaveBeenCalled();
  });

  it('should update templateVersion in config after upgrade', async () => {
    setupBaseMocks({
      config: {
        version: '2.3.0',
        initialized: '2024-01-01',
        dataDir: '/mock/root',
        defaultType: 'PAPER',
        defaultVersion: '1.21.1',
        autoStart: true,
        avahiEnabled: true,
        templateVersion: '2.3.0',
      },
      templateEnv: 'HOST_IP=192.168.1.100',
      userEnv: 'HOST_IP=10.0.0.1',
    });

    const result = await upgradeCommand({ root: '/mock/root' });
    expect(result).toBe(0);
    expect(mockConfigSave).toHaveBeenCalledWith(
      expect.objectContaining({
        templateVersion: expect.any(String),
      })
    );
    // templateVersion should be set (not 'unknown')
    const savedConfig = mockConfigSave.mock.calls[0]![0];
    expect(savedConfig.templateVersion).toBeDefined();
    expect(savedConfig.templateVersion).not.toBe('unknown');
  });

  it('should handle missing config gracefully (pre-upgrade platforms)', async () => {
    setupBaseMocks({ config: null });

    const result = await upgradeCommand({ root: '/mock/root' });
    expect(result).toBe(0);
    // Should still save a new config
    expect(mockConfigSave).toHaveBeenCalled();
  });

  it('creates servers/global.env and repoints legacy servers (#685)', async () => {
    const baseExists = mockExistsSync.getMockImplementation()!;
    const baseRead = mockReadFileSync.getMockImplementation()!;
    mockExistsSync.mockImplementation((path: string) =>
      String(path) === '/mock/root/servers/global.env' ? false : String(path).includes('/servers') || baseExists(path)
    );
    mockReadFileSync.mockImplementation((path: string) =>
      String(path).endsWith('servers/a/docker-compose.yml') ? 'env_file:\n  - ../../.env\n' : baseRead(path)
    );
    mockReaddirSync.mockReturnValueOnce([{ name: 'a', isDirectory: () => true }]);

    await upgradeCommand({ root: '/mock/root', nonInteractive: true });

    expect(mockCopyFileSync).toHaveBeenCalledWith('/mock/templates/servers/global.env', '/mock/root/servers/global.env');
    expect(mockWriteFileSync).toHaveBeenCalledWith('/mock/root/servers/a/docker-compose.yml', 'env_file:\n  - ../global.env\n');
    expect(prompts.log.warn).toHaveBeenCalledWith(expect.stringContaining('mcctl stop a && mcctl start a'));
  });

  it('adds stop_grace_period and logging to existing servers after a backup, and tells about mem_limit (#661, #662)', async () => {
    const baseExists = mockExistsSync.getMockImplementation()!;
    const baseRead = mockReadFileSync.getMockImplementation()!;
    const compose = '/mock/root/servers/a/docker-compose.yml';
    mockExistsSync.mockImplementation(
      (path: string) => ['/mock/root/servers', compose].includes(String(path)) || baseExists(path)
    );
    mockReadFileSync.mockImplementation((path: string) => {
      const p = String(path);
      if (p === '/mock/templates/servers/_template/docker-compose.yml') {
        return 'services:\n  mc-template:\n    stop_grace_period: 90s\n    logging:\n      driver: json-file\n';
      }
      return p === compose ? 'services:\n  mc-a:\n    image: x\n' : baseRead(path);
    });
    const servers = [{ name: 'a', isDirectory: () => true }];
    mockReaddirSync.mockReturnValueOnce(servers).mockReturnValueOnce(servers); // env_file (#685), then #661

    await upgradeCommand({ root: '/mock/root', nonInteractive: true });

    expect(mockCopyFileSync).toHaveBeenCalledWith(compose, expect.stringMatching(/docker-compose\.yml\.bak-\d{14}$/));
    expect(mockWriteFileSync).toHaveBeenCalledWith(
      compose,
      'services:\n  mc-a:\n    stop_grace_period: "90s"\n    logging:\n      driver: "json-file"\n    image: x\n'
    );
    expect(prompts.log.success).toHaveBeenCalledWith(expect.stringContaining('stop_grace_period, logging or io.mcctl labels'));
    expect(prompts.log.warn).toHaveBeenCalledWith(expect.stringContaining('docker stop -t 90 mc-a && mcctl start a'));
    expect(prompts.log.info).toHaveBeenCalledWith(expect.stringMatching(/No memory limit on: a\b[\s\S]*mcctl migrate spec <name>/));
  });

  it('should copy template files to servers/_template', async () => {
    setupBaseMocks();

    await upgradeCommand({ root: '/mock/root' });
    // Should attempt to copy _template files
    expect(mockCopyFileSync).toHaveBeenCalled();
  });

  it('should prompt for values in interactive mode', async () => {
    setupBaseMocks({
      templateEnv: 'HOST_IP=192.168.1.100\nNEW_REQUIRED=default-value',
      userEnv: 'HOST_IP=10.0.0.1',
    });

    mockText.mockResolvedValue('user-provided-value');
    mockConfirm.mockResolvedValue(true);

    const result = await upgradeCommand({ root: '/mock/root' });
    expect(result).toBe(0);
    // text prompt should have been called for the new variable
    expect(mockText).toHaveBeenCalled();
  });

  it('should not prompt in non-interactive mode', async () => {
    setupBaseMocks({
      templateEnv: 'HOST_IP=192.168.1.100\nNEW_VAR=default',
      userEnv: 'HOST_IP=10.0.0.1',
    });

    const result = await upgradeCommand({ root: '/mock/root', nonInteractive: true });
    expect(result).toBe(0);
    // text prompt should NOT have been called
    expect(mockText).not.toHaveBeenCalled();
  });
});

describe('upgradeCommand - installId', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const baseConfig = {
    version: '2.3.0',
    initialized: '2024-01-01',
    dataDir: '/mock/root',
    defaultType: 'PAPER',
    defaultVersion: '1.21.1',
    autoStart: true,
    avahiEnabled: true,
    templateVersion: '2.3.0',
    playitEnabled: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('adds installId and preserves other fields when missing', async () => {
    setupBaseMocks({ config: { ...baseConfig } });
    await upgradeCommand({ root: '/mock/root' });
    const saved = mockConfigSave.mock.calls[0]![0];
    expect(saved.installId).toMatch(UUID);
    expect(saved.playitEnabled).toBe(true);
    expect(saved.dataDir).toBe('/mock/root');
  });

  it('keeps an existing installId', async () => {
    setupBaseMocks({ config: { ...baseConfig, installId: 'existing-id' } });
    await upgradeCommand({ root: '/mock/root' });
    expect(mockConfigSave.mock.calls[0]![0].installId).toBe('existing-id');
  });

  it('adds installId when creating a default config', async () => {
    setupBaseMocks({ config: null });
    await upgradeCommand({ root: '/mock/root' });
    expect(mockConfigSave.mock.calls[0]![0].installId).toMatch(UUID);
  });

  it('does not write config in dry-run', async () => {
    setupBaseMocks({ config: { ...baseConfig } });
    await upgradeCommand({ root: '/mock/root', dryRun: true });
    expect(mockConfigSave).not.toHaveBeenCalled();
  });
});

describe('upgradeCommand - docker-compose.yml router patch', () => {
  const TEMPLATE = 'services:\n  router:\n    image: itzg/mc-router:1.47.1\n    group_add:\n      - "${DOCKER_GID:-999}"\n    networks:\n      - n\n';
  const OLD = 'services:\n  router:\n    image: itzg/mc-router:1.43.1\n    networks:\n      - n\n';

  function setupCompose(user: string | null) {
    setupBaseMocks();
    const baseExists = mockExistsSync.getMockImplementation()!;
    const baseRead = mockReadFileSync.getMockImplementation()!;
    mockExistsSync.mockImplementation((p: string) => {
      const s = String(p);
      if (s.endsWith('templates/docker-compose.yml')) return true;
      if (s.endsWith('root/docker-compose.yml')) return user !== null;
      return baseExists(p);
    });
    mockReadFileSync.mockImplementation((p: string, ...rest: any[]) => {
      const s = String(p);
      if (s.endsWith('templates/docker-compose.yml')) return TEMPLATE;
      if (s.endsWith('root/docker-compose.yml')) return user;
      return baseRead(p, ...rest);
    });
  }
  const composeWrites = () =>
    mockWriteFileSync.mock.calls.filter((c: any[]) => String(c[0]).endsWith('root/docker-compose.yml'));

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
  });

  afterEach(() => {
    mockWriteFileSync.mockReset();
    mockExecSync.mockReset();
  });

  it('dry-run shows the change but writes, backs up and recreates nothing', async () => {
    setupCompose(OLD);
    expect(await upgradeCommand({ root: '/mock/root', dryRun: true })).toBe(0);
    expect(composeWrites()).toHaveLength(0);
    expect(mockCopyFileSync).not.toHaveBeenCalled();
    expect(mockExecSync).not.toHaveBeenCalled();
  });

  it('non-interactive: backs up, patches and recreates router without prompting', async () => {
    setupCompose(OLD);
    expect(await upgradeCommand({ root: '/mock/root', nonInteractive: true })).toBe(0);
    expect(mockConfirm).not.toHaveBeenCalled();
    const bak = mockCopyFileSync.mock.calls.find((c: any[]) => /docker-compose\.yml\.bak-\d{14}$/.test(String(c[1])));
    expect(bak).toBeDefined();
    const [w] = composeWrites();
    expect(w![1]).toContain('mc-router:1.47.1');
    expect(w![1]).toContain('group_add:');
    expect(mockExecSync).toHaveBeenCalledWith('docker compose up -d router', expect.objectContaining({ cwd: '/mock/root', stdio: 'inherit', timeout: expect.any(Number) }));
  });

  it('interactive: declining the patch leaves the file untouched', async () => {
    setupCompose(OLD);
    mockConfirm.mockResolvedValue(false);
    expect(await upgradeCommand({ root: '/mock/root' })).toBe(0);
    expect(composeWrites()).toHaveLength(0);
    expect(mockExecSync).not.toHaveBeenCalled();
  });

  it('does nothing when compose is already up to date', async () => {
    setupCompose(TEMPLATE);
    expect(await upgradeCommand({ root: '/mock/root', nonInteractive: true })).toBe(0);
    expect(composeWrites()).toHaveLength(0);
    expect(mockExecSync).not.toHaveBeenCalled();
  });

  it('restores from the backup and returns 1 when the write fails', async () => {
    setupCompose(OLD);
    mockWriteFileSync.mockImplementation((p: string) => {
      if (String(p).endsWith('root/docker-compose.yml')) throw new Error('EACCES');
    });
    expect(await upgradeCommand({ root: '/mock/root', nonInteractive: true })).toBe(1);
    const restore = mockCopyFileSync.mock.calls.find((c: any[]) => String(c[1]).endsWith('root/docker-compose.yml'));
    expect(restore).toBeDefined();
    // compose failure must not leave the upgrade half-done: remaining steps still run
    expect(mockConfigSave).toHaveBeenCalled();
  });

  it('a failing router recreate only warns', async () => {
    setupCompose(OLD);
    mockExecSync.mockImplementation(() => { throw new Error('docker not running'); });
    expect(await upgradeCommand({ root: '/mock/root', nonInteractive: true })).toBe(0);
  });
});

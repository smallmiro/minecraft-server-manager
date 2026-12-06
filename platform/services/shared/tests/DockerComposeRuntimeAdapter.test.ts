import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('node:child_process', () => ({
  spawnSync: vi.fn(),
  execFileSync: vi.fn(),
  execSync: vi.fn(),
  spawn: vi.fn(),
  execFile: vi.fn(),
}));

import { spawnSync, execFileSync, execSync, spawn, execFile } from 'node:child_process';
import {
  DockerComposeRuntimeAdapter,
  DockerServerConsoleAdapter,
  DockerRouterStatusAdapter,
  DockerPlayitAgentAdapter,
  DockerRuntimeEnvironmentAdapter,
  RUNTIME_QUERY_TIMEOUT_MS,
  composeProjectName,
} from '../src/infrastructure/adapters/DockerComposeRuntimeAdapter.js';
import {
  RuntimeQueryTimeoutError,
  RuntimeUnavailableError,
} from '../src/application/ports/outbound/IContainerRuntimePort.js';
import { ServerName } from '../src/domain/value-objects/ServerName.js';

const PIPE = { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] };

/** spawnSync result as execCommand sees it */
const exited = (status: number, stdout = '') => ({ status, stdout, stderr: '', error: undefined }) as never;

/** Fake ChildProcess that emits nothing on its own */
function bareChild() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
}

/** Fake ChildProcess that exits on the next tick with the given output */
function fakeChild(code: number | null, stdout = '', stderr = '') {
  const child = bareChild();
  setImmediate(() => {
    if (stdout) child.stdout.emit('data', Buffer.from(stdout));
    if (stderr) child.stderr.emit('data', Buffer.from(stderr));
    child.emit('close', code);
  });
  return child as never;
}

const throws = () => {
  throw new Error('exit 1');
};

/** promisify(execFile) on the mock: the callback is the last argument */
const execFileCalls = (...results: Array<{ stdout?: string; stderr?: string } | Error>) => {
  for (const result of results) {
    vi.mocked(execFile).mockImplementationOnce(((...args: unknown[]) => {
      const callback = args[args.length - 1] as (err: Error | null, value?: unknown) => void;
      if (result instanceof Error) callback(result);
      else callback(null, { stdout: result.stdout ?? '', stderr: result.stderr ?? '' });
    }) as never);
  }
};

beforeEach(() => {
  vi.resetAllMocks();
});

/** Platform root of the discovery tests: its .env names the compose project `minecraft` (#674). */
const ROOT = mkdtempSync(join(tmpdir(), 'mcctl-runtime-'));
writeFileSync(join(ROOT, '.env'), 'COMPOSE_PROJECT_NAME=minecraft\n');
/** Runtime whose compose project is `minecraft`, whatever the test process environment holds. */
const discovery = () => new DockerComposeRuntimeAdapter({ root: ROOT, env: () => ({}) });

/** The `docker ps` columns discovery selects on (#674), then the caller's own columns. */
const SELECT = '{{.Names}}\t{{.Label "io.mcctl.role"}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.service"}}';
const row = (name: string, role = '', project = '', service = '', ...rest: string[]) =>
  [name, role, project, service, ...rest].join('\t');
/** A host with mcctl servers and other containers whose names contain `mc-`. */
const HOST = [
  row('mc-b', 'server', 'minecraft', 'mc-b'),
  row('mc-router', 'router', 'minecraft', 'router'),
  row('mc-a', 'server', 'minecraft', 'mc-a'),
  row('mc-legacy', '', 'minecraft', 'mc-legacy'), // created before the labels: compose project + mc-* service
  row('mc-router', '', 'minecraft', 'router'),
  row('mc-web', '', 'shop', 'mc-web'), // another compose project
  row('postgres-mc-1', '', 'billing', 'db'), // name merely contains mc-
  row('mc-scratch'), // docker run --name mc-scratch: not compose, not labelled
  row('playit-agent', 'playit', 'minecraft', 'playit'),
  '',
].join('\n');

describe('label discovery (#674)', () => {
  it('list selects labelled servers and pre-label mc-* services of the compose project, nothing else', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, HOST));
    expect(discovery().list()).toEqual(['mc-a', 'mc-b', 'mc-legacy']);
    expect(spawnSync).toHaveBeenCalledWith('docker', ['ps', '-a', '--format', SELECT], PIPE);
  });

  it('list({ running: true }) asks docker for running containers only, same selection', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, HOST));
    expect(discovery().list({ running: true })).toEqual(['mc-a', 'mc-b', 'mc-legacy']);
    expect(spawnSync).toHaveBeenCalledWith('docker', ['ps', '--filter', 'status=running', '--format', SELECT], PIPE);
  });

  it('listAsync selects like list', async () => {
    execFileCalls({ stdout: HOST });
    expect(await discovery().listAsync({ running: true })).toEqual(['mc-a', 'mc-b', 'mc-legacy']);
    expect(vi.mocked(execFile).mock.calls[0]?.[1]).toEqual(['ps', '--filter', 'status=running', '--format', SELECT]);
  });

  it('listStates keeps the servers and mc-router only', async () => {
    const state = (r: string) => `${r}\trunning\tUp 1 hour\t`;
    execFileCalls({ stdout: HOST.split('\n').filter(Boolean).map(state).join('\n') });
    const states = await discovery().listStates();
    expect(vi.mocked(execFile).mock.calls[0]?.[1]).toEqual([
      'ps', '-a', '--format', `${SELECT}\t{{.State}}\t{{.Status}}\t{{.Label "mc-router.host"}}`,
    ]);
    expect([...states.keys()].sort()).toEqual(['mc-a', 'mc-b', 'mc-legacy', 'mc-router']);
  });

  it('a container with another io.mcctl role is never a server, whatever its name', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, row('mc-x', 'router', 'minecraft', 'mc-x')));
    expect(discovery().list()).toEqual([]);
  });
});

describe('composeProjectName (#674)', () => {
  it('takes COMPOSE_PROJECT_NAME from the environment, then the root .env, then the directory name, as compose does', () => {
    expect(composeProjectName(ROOT, { COMPOSE_PROJECT_NAME: 'fromenv' })).toBe('fromenv');
    expect(composeProjectName(ROOT, {})).toBe('minecraft');
    const bare = mkdtempSync(join(tmpdir(), 'My.Servers_'));
    expect(composeProjectName(bare, {})).toBe(bare.split('/').pop()!.toLowerCase().replace('.', ''));
    expect(composeProjectName('/nonexistent/-Minecraft Servers', {})).toBe('minecraftservers');
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('DockerComposeRuntimeAdapter (leaf queries)', () => {
  const runtime = new DockerComposeRuntimeAdapter();

  const INSPECT = [
    {
      method: 'getStatus',
      run: (n: string) => runtime.getStatus(n),
      format: '{{.State.Status}}',
      stdout: 'running\n',
      ok: 'running',
      failed: 'not_found',
    },
    {
      method: 'getHealth',
      run: (n: string) => runtime.getHealth(n),
      format: '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
      stdout: 'healthy\n',
      ok: 'healthy',
      failed: 'unknown',
    },
  ];

  for (const c of INSPECT) {
    it(`${c.method} runs docker inspect with the exact argv`, () => {
      vi.mocked(spawnSync).mockReturnValue(exited(0, c.stdout));
      expect(c.run('mc-a')).toBe(c.ok);
      expect(spawnSync).toHaveBeenCalledWith('docker', ['inspect', '--format', c.format, '--', 'mc-a'], PIPE);
    });

    it(`${c.method} returns '${c.failed}' when docker fails`, () => {
      vi.mocked(spawnSync).mockReturnValue(exited(1));
      expect(c.run('mc-a')).toBe(c.failed);
    });
  }

  it('exists maps the docker inspect exit code to a boolean', () => {
    expect(runtime.exists('mc-a')).toBe(true);
    expect(execFileSync).toHaveBeenCalledWith('docker', ['inspect', '--', 'mc-a'], { stdio: 'pipe' });
    vi.mocked(execFileSync).mockImplementation(throws);
    expect(runtime.exists('mc-a')).toBe(false);
  });

  it('list returns [] when docker fails', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(runtime.list()).toEqual([]);
    expect(runtime.list({ running: true })).toEqual([]);
  });

  it('list({ strict: true }) throws when docker fails, so "none running" and "cannot tell" differ (#732)', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(() => runtime.list({ running: true, strict: true })).toThrow(RuntimeUnavailableError);
    vi.mocked(spawnSync).mockReturnValue(exited(0, ''));
    expect(runtime.list({ running: true, strict: true })).toEqual([]);
    vi.mocked(spawnSync).mockReturnValue(exited(0, HOST));
    expect(discovery().list({ strict: true })).toEqual(['mc-a', 'mc-b', 'mc-legacy']);
  });

  it('getLogs tails 50 lines by default and returns "" on failure', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'line1\nline2\n'));
    expect(runtime.getLogs('mc-a')).toBe('line1\nline2');
    expect(spawnSync).toHaveBeenCalledWith('docker', ['logs', '--tail', '50', '--', 'mc-a'], PIPE);
    runtime.getLogs('mc-a', 20);
    expect(spawnSync).toHaveBeenLastCalledWith('docker', ['logs', '--tail', '20', '--', 'mc-a'], PIPE);
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(runtime.getLogs('mc-a')).toBe('');
  });

  it('getStats parses docker stats output', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, '2GiB / 4GiB,15.23%\n'));
    expect(runtime.getStats('mc-a')).toEqual({
      memoryUsage: 2 * 1024 ** 3,
      memoryLimit: 4 * 1024 ** 3,
      memoryPercent: 50,
      cpuPercent: 15.23,
    });
    expect(spawnSync).toHaveBeenCalledWith(
      'docker',
      ['stats', '--no-stream', '--format', '{{.MemUsage}},{{.CPUPerc}}', '--', 'mc-a'],
      PIPE
    );
  });

  it('getStats returns null on failure or unparseable output', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(runtime.getStats('mc-a')).toBeNull();
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'garbage'));
    expect(runtime.getStats('mc-a')).toBeNull();
  });

  it('getStatsAsync runs docker stats without blocking and parses it like getStats (#764)', async () => {
    execFileCalls({ stdout: '2GiB / 4GiB,15.23%\n' });
    expect(await runtime.getStatsAsync(ServerName.create('ab'))).toEqual({
      memoryUsage: 2 * 1024 ** 3,
      memoryLimit: 4 * 1024 ** 3,
      memoryPercent: 50,
      cpuPercent: 15.23,
    });
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['stats', '--no-stream', '--format', '{{.MemUsage}},{{.CPUPerc}}', '--', 'mc-ab'],
      expect.objectContaining({ timeout: 5000 }),
      expect.any(Function)
    );
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('getStatsAsync returns null on failure, timeout or unparseable output (#764)', async () => {
    execFileCalls(new Error('No such container'));
    expect(await runtime.getStatsAsync('mc-a')).toBeNull();
    execFileCalls(Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' }));
    expect(await runtime.getStatsAsync('mc-a')).toBeNull();
    execFileCalls({ stdout: 'garbage' });
    expect(await runtime.getStatsAsync('mc-a')).toBeNull();
  });

  describe('getUptime', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-21T12:30:00Z'));
    });
    afterEach(() => vi.useRealTimers());

    it('formats the time since StartedAt', () => {
      vi.mocked(spawnSync).mockReturnValue(exited(0, '2026-10-20T10:00:00Z\n'));
      expect(runtime.getUptime('mc-a')).toEqual({ uptime: '1d 2h 30m', seconds: 95400 });
      expect(spawnSync).toHaveBeenCalledWith(
        'docker',
        ['inspect', '--format', '{{.State.StartedAt}}', '--', 'mc-a'],
        PIPE
      );
    });

    it('returns null on failure or for a never-started container', () => {
      vi.mocked(spawnSync).mockReturnValue(exited(1));
      expect(runtime.getUptime('mc-a')).toBeNull();
      vi.mocked(spawnSync).mockReturnValue(exited(0, '0001-01-01T00:00:00Z'));
      expect(runtime.getUptime('mc-a')).toBeNull();
    });
  });

  it('deprecated startContainer/stopContainer run docker start/stop', () => {
    expect(runtime.startContainer('mc-a')).toBe(true);
    expect(execFileSync).toHaveBeenCalledWith('docker', ['start', '--', 'mc-a'], { stdio: 'pipe' });
    expect(runtime.stopContainer('mc-a')).toBe(true);
    expect(execFileSync).toHaveBeenCalledWith('docker', ['stop', '--', 'mc-a'], { stdio: 'pipe' });
    vi.mocked(execFileSync).mockImplementation(throws);
    expect(runtime.startContainer('mc-a')).toBe(false);
    expect(runtime.stopContainer('mc-a')).toBe(false);
  });
});

describe('DockerComposeRuntimeAdapter lifecycle', () => {
  const env = () => ({ PATH: '/bin', SECRET: 'x' });
  const runtime = new DockerComposeRuntimeAdapter({ root: '/srv/mc', env });
  const COMPOSE = { cwd: '/srv/mc', timeout: 120000, env: { PATH: '/bin', SECRET: 'x', COMPOSE_FILE: 'docker-compose.yml' } };
  const failure = () => Object.assign(new Error('Command failed'), { stdout: ' o \n', stderr: ' e \n' });

  it('start runs compose up -d in the root with COMPOSE_FILE', async () => {
    execFileCalls({ stdout: 'up\n', stderr: ' Container mc-a Started \n' });
    expect(await runtime.start('mc-a')).toEqual({ success: true, stdout: 'up', stderr: 'Container mc-a Started' });
    expect(execFile).toHaveBeenCalledWith('docker', ['compose', 'up', '-d', 'mc-a'], COMPOSE, expect.any(Function));
  });

  it('start takes a longer timeout when given (first start pulls the image, #675)', async () => {
    execFileCalls({}, {});
    await new DockerComposeRuntimeAdapter({ root: '/srv/mc', env, startTimeoutMs: 1_800_000 }).start('mc-a');
    expect(execFile).toHaveBeenLastCalledWith(
      'docker',
      ['compose', 'up', '-d', 'mc-a'],
      { ...COMPOSE, timeout: 1_800_000 },
      expect.any(Function)
    );
  });

  it('restart runs compose restart in the root with COMPOSE_FILE', async () => {
    execFileCalls({});
    expect(await runtime.restart('mc-a')).toEqual({ success: true, stdout: '', stderr: '' });
    expect(execFile).toHaveBeenCalledWith('docker', ['compose', 'restart', 'mc-a'], COMPOSE, expect.any(Function));
  });

  it('recreate force-recreates a running container and keeps it running (#671)', async () => {
    execFileCalls({ stdout: 'running\n' }, {});
    expect(await runtime.recreate(ServerName.create('alpha'))).toEqual({ success: true, stdout: '', stderr: '' });
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['inspect', '-f', '{{.State.Status}}', '--', 'mc-alpha'],
      expect.anything(),
      expect.any(Function)
    );
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['compose', 'up', '-d', '--force-recreate', '--no-deps', 'mc-alpha'],
      COMPOSE,
      expect.any(Function)
    );
  });

  it.each(['exited', 'created', 'not_found'])(
    'recreate leaves a %s container stopped: created, not started (auto-scale wakes it, #671)',
    async (state) => {
      if (state === 'not_found') execFileCalls(new Error('exit 1'), { stdout: '' }, {});
      else execFileCalls({ stdout: `${state}\n` }, {});
      expect((await runtime.recreate(ServerName.create('alpha'))).success).toBe(true);
      expect(execFile).toHaveBeenCalledWith(
        'docker',
        ['compose', 'up', '--no-start', '--force-recreate', '--no-deps', 'mc-alpha'],
        COMPOSE,
        expect.any(Function)
      );
    }
  );

  it('recreate with ifNotRunning reads the state itself and leaves a running container alone (#900)', async () => {
    execFileCalls({ stdout: 'running\n' });
    const result = await runtime.recreate(ServerName.create('alpha'), { ifNotRunning: true });
    expect(result).toMatchObject({ success: true, skipped: 'running' });
    expect(vi.mocked(execFile).mock.calls.map(([, args]) => (args as string[])[0])).toEqual(['inspect']);
  });

  it('recreate with ifNotRunning still creates a stopped container without starting it (#900)', async () => {
    execFileCalls({ stdout: 'exited\n' }, {});
    expect((await runtime.recreate(ServerName.create('alpha'), { ifNotRunning: true })).success).toBe(true);
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['compose', 'up', '--no-start', '--force-recreate', '--no-deps', 'mc-alpha'],
      COMPOSE,
      expect.any(Function)
    );
  });

  it('recreate fails, without touching the container, when its state cannot be read (#669)', async () => {
    execFileCalls(new Error('exit 1'), new Error('Cannot connect to the Docker daemon'));
    const result = await runtime.recreate(ServerName.create('alpha'));
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Cannot connect/);
    expect(vi.mocked(execFile).mock.calls.map(([, args]) => (args as string[])[0])).toEqual(['inspect', 'ps']);
  });

  it('stop runs docker stop -- <name> with env and no timeout', async () => {
    execFileCalls({});
    expect(await runtime.stop('mc-a')).toEqual({ success: true, stdout: '', stderr: '' });
    expect(execFile).toHaveBeenCalledWith('docker', ['stop', '--', 'mc-a'], { env: env() }, expect.any(Function));
  });

  it('never rejects: failures become success false with trimmed output', async () => {
    execFileCalls(failure(), failure(), failure());
    const failed = { success: false, stdout: 'o', stderr: 'e', error: 'Command failed' };
    expect(await runtime.start('mc-a')).toEqual(failed);
    expect(await runtime.stop('mc-a')).toEqual(failed);
    expect(await runtime.restart('mc-a')).toEqual(failed);
  });

  it('defaults root to MCCTL_ROOT at call time and env to process.env', async () => {
    vi.stubEnv('MCCTL_ROOT', '/opt/mcctl');
    execFileCalls({}, {});
    const defaults = new DockerComposeRuntimeAdapter();
    await defaults.start('mc-a');
    expect(execFile).toHaveBeenLastCalledWith(
      'docker',
      ['compose', 'up', '-d', 'mc-a'],
      { cwd: '/opt/mcctl', timeout: 120000, env: { ...process.env, COMPOSE_FILE: 'docker-compose.yml' } },
      expect.any(Function)
    );
    await defaults.stop('mc-a');
    expect(execFile).toHaveBeenLastCalledWith('docker', ['stop', '--', 'mc-a'], { env: process.env }, expect.any(Function));
  });
});

/** #735: what delete-server.sh did to the container, in the same order; only mc-<name>. */
describe('DockerComposeRuntimeAdapter.remove', () => {
  const env = () => ({ PATH: '/bin' });
  const runtime = new DockerComposeRuntimeAdapter({ root: '/srv/mc', env });
  const COMPOSE = { cwd: '/srv/mc', timeout: 120000, env: { PATH: '/bin', COMPOSE_FILE: 'docker-compose.yml' } };
  const argv = () => vi.mocked(execFile).mock.calls.map((c) => c[1]);
  const alpha = ServerName.create('alpha');

  it('asks docker ps -a first and does nothing when the container is absent', async () => {
    execFileCalls({ stdout: 'mc-router\nmc-beta\n' });
    expect(await runtime.remove(alpha)).toEqual({ success: true, stdout: 'Container mc-alpha not found' });
    expect(argv()).toEqual([['ps', '-a', '--format', '{{.Names}}']]);
    expect(execFile).toHaveBeenCalledWith('docker', ['ps', '-a', '--format', '{{.Names}}'], { env: env() }, expect.any(Function));
  });

  it('matches the container name exactly (mc-alpha2 is not mc-alpha)', async () => {
    execFileCalls({ stdout: 'mc-alpha2\n' });
    expect((await runtime.remove(alpha)).success).toBe(true);
    expect(argv()).toEqual([['ps', '-a', '--format', '{{.Names}}']]);
  });

  it('a failed docker ps is not "no container"', async () => {
    execFileCalls(Object.assign(new Error('Cannot connect to the Docker daemon'), { stderr: 'daemon down' }));
    const result = await runtime.remove(alpha);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Cannot list Docker containers/);
    expect(argv()).toHaveLength(1);
  });

  it('stops and removes a container of the compose project with compose stop and compose rm -f', async () => {
    execFileCalls({ stdout: 'mc-alpha\n' }, { stdout: 'NAME\nmc-alpha  running\n' }, {}, {});
    expect(await runtime.remove(alpha)).toEqual({ success: true, stdout: 'Container mc-alpha stopped and removed' });
    expect(argv()).toEqual([
      ['ps', '-a', '--format', '{{.Names}}'],
      ['compose', 'ps', 'mc-alpha'],
      ['compose', 'stop', 'mc-alpha'],
      ['compose', 'rm', '-f', 'mc-alpha'],
    ]);
    expect(execFile).toHaveBeenCalledWith('docker', ['compose', 'stop', 'mc-alpha'], COMPOSE, expect.any(Function));
  });

  it('stops there when compose stop fails (the server may still be writing)', async () => {
    execFileCalls({ stdout: 'mc-alpha\n' }, { stdout: 'mc-alpha\n' }, Object.assign(new Error('stop failed'), { stderr: 'boom' }));
    const result = await runtime.remove(alpha);
    expect(result).toMatchObject({ success: false, stderr: 'boom' });
    expect(result.error).toMatch(/stop container mc-alpha/);
    expect(argv()).toHaveLength(3);
  });

  it('reports a failed compose rm', async () => {
    execFileCalls({ stdout: 'mc-alpha\n' }, { stdout: 'mc-alpha\n' }, {}, new Error('rm failed'));
    const result = await runtime.remove(alpha);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/remove container mc-alpha/);
  });

  it('removes a container outside the compose project with docker rm -f', async () => {
    execFileCalls({ stdout: 'mc-alpha\n' }, { stdout: 'NAME\n' }, {});
    expect(await runtime.remove(alpha)).toEqual({ success: true, stdout: 'Container mc-alpha removed' });
    expect(argv().at(-1)).toEqual(['rm', '-f', '--', 'mc-alpha']);
    expect(execFile).toHaveBeenLastCalledWith('docker', ['rm', '-f', '--', 'mc-alpha'], { env: env() }, expect.any(Function));
  });

  it('treats a failed compose ps like "not in the project" and reports a failed docker rm', async () => {
    execFileCalls({ stdout: 'mc-alpha\n' }, new Error('no project'), new Error('rm failed'));
    const result = await runtime.remove(alpha);
    expect(result.success).toBe(false);
    expect(argv().at(-1)).toEqual(['rm', '-f', '--', 'mc-alpha']);
  });
});

describe('DockerComposeRuntimeAdapter.readLogs', () => {
  const runtime = new DockerComposeRuntimeAdapter();

  it('returns non-empty timestamped lines', async () => {
    execFileCalls({ stdout: '2026-10-23T00:00:00Z a\n\n2026-10-23T00:00:01Z b\n' });
    expect(await runtime.readLogs('mc-a', { since: '24h', tail: 10000 })).toEqual([
      '2026-10-23T00:00:00Z a',
      '2026-10-23T00:00:01Z b',
    ]);
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['logs', '--timestamps', '--since', '24h', '--tail', '10000', '--', 'mc-a'],
      { timeout: 10000, maxBuffer: 10 * 1024 * 1024 },
      expect.any(Function)
    );
  });

  it('rejects when docker logs fails', async () => {
    execFileCalls(new Error('boom'));
    await expect(runtime.readLogs('mc-a', { since: '24h', tail: 10 })).rejects.toThrow('boom');
  });
});

describe('DockerComposeRuntimeAdapter.followLogs', () => {
  const runtime = new DockerComposeRuntimeAdapter();

  it('forwards stdout and stderr chunks and resolves on close', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const chunks: string[] = [];
    const controller = new AbortController();

    const done = runtime.followLogs('mc-a', (c) => chunks.push(c), controller.signal);
    child.stdout.emit('data', Buffer.from('out\n'));
    child.stderr.emit('data', Buffer.from('err\n'));
    child.emit('close', 0);
    await done;

    expect(chunks).toEqual(['out\n', 'err\n']);
    expect(spawn).toHaveBeenCalledWith('docker', ['logs', '-f', '--tail', '0', '--', 'mc-a'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: controller.signal,
    });
  });

  it('emits the last N lines first when tail is given (one stream, -- before the name)', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const controller = new AbortController();
    const done = runtime.followLogs('mc-a', () => {}, controller.signal, { tail: 25 });
    child.emit('close', 0);
    await done;
    expect(spawn).toHaveBeenCalledWith('docker', ['logs', '-f', '--tail', '25', '--', 'mc-a'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: controller.signal,
    });
  });

  it('follow: false runs docker logs without -f, streams stdout and stderr, resolves on close', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const chunks: string[] = [];
    const controller = new AbortController();
    const done = runtime.followLogs('mc-a', (c) => chunks.push(c), controller.signal, { follow: false, tail: 7 });
    child.stdout.emit('data', Buffer.from('out\n'));
    child.stderr.emit('data', Buffer.from('java.lang.Exception\n'));
    child.emit('close', 0);
    await done;
    expect(chunks).toEqual(['out\n', 'java.lang.Exception\n']);
    expect(spawn).toHaveBeenCalledWith('docker', ['logs', '--tail', '7', '--', 'mc-a'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: controller.signal,
    });
  });

  it('reports the exit code through onExit while still resolving', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const onExit = vi.fn();
    const done = runtime.followLogs('mc-a', () => {}, new AbortController().signal, { onExit });
    child.emit('close', 1);
    await expect(done).resolves.toBeUndefined();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(1, undefined);
  });

  it('reports a spawn error through onExit once (error then close)', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const onExit = vi.fn();
    const done = runtime.followLogs('mc-a', () => {}, new AbortController().signal, { onExit });
    const err = new Error('spawn docker ENOENT');
    child.emit('error', err);
    child.emit('close', null);
    await done;
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(null, err);
  });

  it('resolves on a spawn error', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const done = runtime.followLogs('mc-a', () => {}, new AbortController().signal);
    child.emit('error', new Error('spawn docker ENOENT'));
    await expect(done).resolves.toBeUndefined();
  });

  it('stops forwarding once aborted', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const chunks: string[] = [];
    const controller = new AbortController();
    const done = runtime.followLogs('mc-a', (c) => chunks.push(c), controller.signal);
    controller.abort();
    child.stdout.emit('data', Buffer.from('late\n'));
    child.emit('close', null);
    await done;
    expect(chunks).toEqual([]);
  });

  it('abort kills the child and resolves', async () => {
    const real = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    let pid: number | undefined;
    vi.mocked(spawn).mockImplementation(((_file: string, _args: string[], options: object) => {
      const child = real.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], options);
      pid = child.pid;
      return child;
    }) as never);
    const controller = new AbortController();
    const done = runtime.followLogs('mc-a', () => {}, controller.signal);
    controller.abort();
    await done;
    await new Promise((r) => setTimeout(r, 100));
    expect(pid).toBeDefined();
    expect(() => process.kill(pid!, 0)).toThrow();
  });
});

describe('DockerServerConsoleAdapter.command', () => {
  const rcon = new DockerServerConsoleAdapter();

  it('runs rcon-cli in the container with the args after --', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(0, 'Saved the game\n'));
    expect(await rcon.command('mc-a', ['save-all', 'flush'])).toEqual({
      exitCode: 0,
      stdout: 'Saved the game\n',
      stderr: '',
    });
    expect(spawn).toHaveBeenCalledWith('docker', ['exec', '--', 'mc-a', 'rcon-cli', '--', 'save-all', 'flush'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  });

  // rcon-cli parses flags anywhere in its argv: without its own '--',
  // `tp @s -100 64 200` fails with "unknown shorthand flag: '1'" (#728).
  it('passes args starting with - to the server, not to rcon-cli as flags', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    await rcon.command('mc-a', ['tp', '@s', '-100', '64', '200']);
    expect(vi.mocked(spawn).mock.calls[0]?.[1]).toEqual(['exec', '--', 'mc-a', 'rcon-cli', '--', 'tp', '@s', '-100', '64', '200']);
  });

  it('keeps the exit code and stderr of a failed command', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(2, '', 'bad'));
    expect(await rcon.command('mc-a', ['x'])).toEqual({ exitCode: 2, stdout: '', stderr: 'bad' });
    vi.mocked(spawn).mockImplementation(() => fakeChild(null));
    expect((await rcon.command('mc-a', ['x'])).exitCode).toBe(1);
  });

  it('passes an abort signal to spawn (#732)', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    const signal = new AbortController().signal;
    await rcon.command('mc-a', ['save-off'], { signal });
    expect(spawn).toHaveBeenCalledWith('docker', ['exec', '--', 'mc-a', 'rcon-cli', '--', 'save-off'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      signal,
    });
  });

  it('never rejects: a spawn error becomes exitCode 1 with the message', async () => {
    const child = bareChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const result = rcon.command('mc-a', ['list']);
    child.emit('error', new Error('spawn docker ENOENT'));
    expect(await result).toEqual({ exitCode: 1, stdout: '', stderr: 'spawn docker ENOENT' });
  });
});

describe('DockerServerConsoleAdapter.getEndpoint', () => {
  const rcon = new DockerServerConsoleAdapter();
  const IP = ['inspect', '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}', '--', 'mc-a'];
  const ENV = ['inspect', '--format', '{{range .Config.Env}}{{println .}}{{end}}', '--', 'mc-a'];

  it('reads the container IP and RCON settings', async () => {
    execFileCalls({ stdout: '172.18.0.5\n' }, { stdout: 'PATH=/bin\nRCON_PORT=25576\nRCON_PASSWORD=a=b\n' });
    expect(await rcon.getEndpoint('mc-a')).toEqual({ host: '172.18.0.5', port: 25576, password: 'a=b' });
    expect(execFile).toHaveBeenNthCalledWith(1, 'docker', IP, expect.any(Function));
    expect(execFile).toHaveBeenNthCalledWith(2, 'docker', ENV, expect.any(Function));
  });

  it('defaults the port to 25575 and the password to empty', async () => {
    execFileCalls({ stdout: '172.18.0.5\n' }, { stdout: 'PATH=/bin\n' });
    expect(await rcon.getEndpoint('mc-a')).toEqual({ host: '172.18.0.5', port: 25575, password: '' });
  });

  it('returns null without an IP or when inspect fails', async () => {
    execFileCalls({ stdout: '\n' });
    expect(await rcon.getEndpoint('mc-a')).toBeNull();
    expect(execFile).toHaveBeenCalledTimes(1);
    execFileCalls(new Error('No such object'));
    expect(await rcon.getEndpoint('mc-a')).toBeNull();
    execFileCalls({ stdout: '172.18.0.5\n' }, new Error('No such object'));
    expect(await rcon.getEndpoint('mc-a')).toBeNull();
  });
});

describe('DockerServerConsoleAdapter.listPlayers', () => {
  const console_ = new DockerServerConsoleAdapter();

  it('parses rcon-cli list output without blocking the event loop (#764)', async () => {
    execFileCalls({ stdout: 'There are 1 of a max of 20 players online: Steve\n' });
    expect(await console_.listPlayers('mc-a')).toEqual({ online: 1, max: 20, players: ['Steve'] });
    expect(execFile).toHaveBeenCalledWith(
      'docker',
      ['exec', '--', 'mc-a', 'rcon-cli', 'list'],
      { encoding: 'utf-8', timeout: 5000 },
      expect.any(Function)
    );
    expect(execFileSync).not.toHaveBeenCalled();
  });

  it('maps a ServerName to its container', async () => {
    execFileCalls({ stdout: 'There are 0 of a max of 20 players online:\n' });
    expect(await console_.listPlayers(ServerName.create('ab'))).toEqual({ online: 0, max: 20, players: [] });
    expect(vi.mocked(execFile).mock.calls[0]?.[1]).toEqual(['exec', '--', 'mc-ab', 'rcon-cli', 'list']);
  });

  it('returns null when rcon-cli fails or the output is unparseable', async () => {
    execFileCalls(new Error('exit 1'));
    expect(await console_.listPlayers('mc-a')).toBeNull();
    execFileCalls({ stdout: 'garbage' });
    expect(await console_.listPlayers('mc-a')).toBeNull();
  });
});

describe('DockerRouterStatusAdapter', () => {
  const router = new DockerRouterStatusAdapter();
  const CURL = ['-s', '-o', '/dev/null', '-w', '%{http_code}', 'http://127.0.0.1:25580/routes'];
  const PROBE = { encoding: 'utf-8', timeout: 3000, stdio: ['pipe', 'pipe', 'pipe'] };

  const probes = (status: string, curl: ReturnType<typeof exited>, wget = exited(1)) =>
    vi.mocked(spawnSync).mockImplementation(((cmd: string) =>
      cmd === 'docker' ? exited(0, status) : cmd === 'curl' ? curl : wget) as never);

  it("getHealth is 'unknown' when mc-router is not running", () => {
    probes('exited', exited(0, '200'));
    expect(router.getHealth()).toBe('unknown');
    expect(spawnSync).toHaveBeenCalledWith('docker', ['inspect', '--format', '{{.State.Status}}', '--', 'mc-router'], PIPE);
    expect(spawnSync).not.toHaveBeenCalledWith('curl', expect.anything(), expect.anything());
  });

  it('getHealth probes the management API with curl', () => {
    probes('running', exited(0, '200'));
    expect(router.getHealth()).toBe('healthy');
    expect(spawnSync).toHaveBeenCalledWith('curl', CURL, PROBE);
    probes('running', exited(0, '500'));
    expect(router.getHealth()).toBe('unhealthy');
  });

  it('getHealth falls back to wget when curl fails', () => {
    probes('running', exited(1), exited(0));
    expect(router.getHealth()).toBe('healthy');
    expect(spawnSync).toHaveBeenCalledWith('wget', ['-q', '-O', '/dev/null', 'http://127.0.0.1:25580/routes'], PROBE);
    probes('running', exited(1), exited(1));
    expect(router.getHealth()).toBe('unhealthy');
  });

  it("getHostnames reads the mc-router.host label, '-' when absent", () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'a.local,b.nip.io\n'));
    expect(router.getHostnames('mc-a')).toBe('a.local,b.nip.io');
    expect(spawnSync).toHaveBeenCalledWith(
      'docker',
      ['inspect', '--format', '{{index .Config.Labels "mc-router.host"}}', '--', 'mc-a'],
      PIPE
    );
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(router.getHostnames('mc-a')).toBe('-');
  });

  it('inspectRouter reads the mc-router image and env from one inspect (#768)', () => {
    const config = {
      Image: 'itzg/mc-router:1.47.1',
      Env: ['AUTO_SCALE_UP=true', 'AUTO_SCALE_ASLEEP_MOTD=a=b\\nc', 'EMPTY=', 'NOEQUALS', 'PATH=/usr/bin'],
      Labels: { x: 'y' },
    };
    vi.mocked(spawnSync).mockReturnValue(exited(0, `${JSON.stringify(config)}\n`));
    expect(router.inspectRouter()).toEqual({
      image: 'itzg/mc-router:1.47.1',
      env: { AUTO_SCALE_UP: 'true', AUTO_SCALE_ASLEEP_MOTD: 'a=b\\nc', EMPTY: '', PATH: '/usr/bin' },
    });
    expect(spawnSync).toHaveBeenCalledWith('docker', ['inspect', '--format', '{{json .Config}}', '--', 'mc-router'], PIPE);
  });

  it('inspectRouter tolerates a missing Image/Env', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(0, '{"Env":null}'));
    expect(router.inspectRouter()).toEqual({ image: undefined, env: {} });
  });

  it('inspectRouter is null when the container is missing or the output is not a JSON object', () => {
    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(router.inspectRouter()).toBeNull();
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'not json'));
    expect(router.inspectRouter()).toBeNull();
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'null'));
    expect(router.inspectRouter()).toBeNull();
  });

  it('getLabels reads all labels of a server workload in one inspect (#768)', () => {
    vi.mocked(spawnSync).mockReturnValue(
      exited(0, '{"mc-router.host":"a.local","mc-router.auto-scale-up":"false","n":1}\n')
    );
    expect(router.getLabels('mc-a')).toEqual({ 'mc-router.host': 'a.local', 'mc-router.auto-scale-up': 'false' });
    expect(spawnSync).toHaveBeenCalledWith('docker', ['inspect', '--format', '{{json .Config.Labels}}', '--', 'mc-a'], PIPE);

    vi.mocked(spawnSync).mockReturnValue(exited(0, 'null'));
    expect(router.getLabels(ServerName.fromExisting('a'))).toEqual({});
    expect(spawnSync).toHaveBeenLastCalledWith(
      'docker',
      ['inspect', '--format', '{{json .Config.Labels}}', '--', 'mc-a'],
      PIPE
    );

    vi.mocked(spawnSync).mockReturnValue(exited(1));
    expect(router.getLabels('mc-a')).toEqual({});
    vi.mocked(spawnSync).mockReturnValue(exited(0, '{bad'));
    expect(router.getLabels('mc-a')).toEqual({});
  });
});

describe('DockerPlayitAgentAdapter', () => {
  const playit = new DockerPlayitAgentAdapter({ root: '/srv/mc' });
  // compose up can pull the agent image; a hung compose is killed after 2 minutes (#672)
  const SPAWN = { stdio: ['pipe', 'pipe', 'pipe'], cwd: '/srv/mc', timeout: 120_000 };

  it('start runs compose up with the playit profile in the root', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    expect(await playit.start()).toEqual({ success: true });
    expect(spawn).toHaveBeenCalledWith('docker', ['compose', '--profile', 'playit', 'up', '-d', 'playit'], SPAWN);
  });

  it('start reports stderr (else stdout) on failure', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(1, 'out', 'boom'));
    expect(await playit.start()).toEqual({ success: false, error: 'boom' });
    vi.mocked(spawn).mockImplementation(() => fakeChild(1, 'out'));
    expect(await playit.start()).toEqual({ success: false, error: 'out' });
  });

  it('stop runs compose stop and maps the exit code', async () => {
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    expect(await playit.stop()).toBe(true);
    expect(spawn).toHaveBeenCalledWith('docker', ['compose', '--profile', 'playit', 'stop', 'playit'], SPAWN);
    vi.mocked(spawn).mockImplementation(() => fakeChild(1));
    expect(await playit.stop()).toBe(false);
  });

  it("compose gets the caller's env, not the inherited one (#898)", async () => {
    // mcctl-api passes childProcessEnv(): a key changed in .env must reach compose without an API restart
    const env = { PATH: '/usr/bin', PLAYIT_SECRET_KEY: 'fresh' };
    const withEnv = new DockerPlayitAgentAdapter({ root: '/srv/mc', env: () => env });
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    await withEnv.start();
    expect(spawn).toHaveBeenLastCalledWith('docker', expect.any(Array), { ...SPAWN, env });
    await withEnv.stop();
    expect(spawn).toHaveBeenLastCalledWith('docker', expect.any(Array), { ...SPAWN, env });
  });

  it('defaults root to MCCTL_ROOT at call time', async () => {
    vi.stubEnv('MCCTL_ROOT', '/opt/mcctl');
    vi.mocked(spawn).mockImplementation(() => fakeChild(0));
    await new DockerPlayitAgentAdapter().stop();
    expect(spawn).toHaveBeenCalledWith('docker', expect.any(Array), { ...SPAWN, cwd: '/opt/mcctl' });
  });
});

describe('DockerRuntimeEnvironmentAdapter', () => {
  const environment = new DockerRuntimeEnvironmentAdapter();
  const VERSION = { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] };

  it('isAvailable runs docker info', () => {
    expect(environment.isAvailable()).toBe(true);
    expect(execSync).toHaveBeenCalledWith('docker info', { stdio: 'pipe' });
    vi.mocked(execSync).mockImplementation(throws);
    expect(environment.isAvailable()).toBe(false);
  });

  it('deprecated isComposeAvailable runs docker compose version', () => {
    expect(environment.isComposeAvailable()).toBe(true);
    expect(execSync).toHaveBeenCalledWith('docker compose version', { stdio: 'pipe' });
    vi.mocked(execSync).mockImplementation(throws);
    expect(environment.isComposeAvailable()).toBe(false);
  });

  it('getEngineVersion returns the server version', () => {
    vi.mocked(execSync).mockReturnValue('27.3.1\n');
    expect(environment.getEngineVersion()).toEqual({ installed: true, version: '27.3.1' });
    expect(execSync).toHaveBeenCalledWith('docker version --format {{.Server.Version}}', VERSION);
    vi.mocked(execSync).mockReturnValue('');
    expect(environment.getEngineVersion()).toEqual({ installed: true, version: undefined });
    vi.mocked(execSync).mockImplementation(throws);
    expect(environment.getEngineVersion()).toEqual({ installed: false });
  });

  it("getComposeVersion strips a leading 'v'", () => {
    vi.mocked(execSync).mockReturnValue('v2.29.7\n');
    expect(environment.getComposeVersion()).toEqual({ installed: true, version: '2.29.7' });
    expect(execSync).toHaveBeenCalledWith('docker compose version --short', VERSION);
    vi.mocked(execSync).mockImplementation(throws);
    expect(environment.getComposeVersion()).toEqual({ installed: false });
  });
});

describe('package exports', () => {
  it('exports the adapter classes, not instances, from the package root', async () => {
    const shared = await import('../src/index.js');
    for (const name of [
      'DockerComposeRuntimeAdapter',
      'DockerServerConsoleAdapter',
      'DockerRouterStatusAdapter',
      'DockerPlayitAgentAdapter',
      'DockerRuntimeEnvironmentAdapter',
    ]) {
      expect(typeof (shared as Record<string, unknown>)[name]).toBe('function');
    }
  });
});

describe('ServerName arguments (#665)', () => {
  const server = ServerName.fromExisting('a');

  it('maps a ServerName to the same container argv as the mc-<server> string', async () => {
    const runtime = new DockerComposeRuntimeAdapter({ root: '/srv/mc' });
    vi.mocked(spawnSync).mockReturnValue(exited(0, 'running\n'));
    expect(runtime.getStatus(server)).toBe('running');
    expect(spawnSync).toHaveBeenCalledWith('docker', ['inspect', '--format', '{{.State.Status}}', '--', 'mc-a'], PIPE);

    expect(runtime.exists(server)).toBe(true);
    expect(execFileSync).toHaveBeenCalledWith('docker', ['inspect', '--', 'mc-a'], { stdio: 'pipe' });

    execFileCalls({ stdout: '' });
    await runtime.start(server);
    expect(vi.mocked(execFile).mock.calls[0]?.slice(0, 2)).toEqual(['docker', ['compose', 'up', '-d', 'mc-a']]);
  });

  it('console and router adapters resolve a ServerName the same way', async () => {
    vi.mocked(spawn).mockReturnValue(fakeChild(0, 'ok'));
    await new DockerServerConsoleAdapter().command(server, ['list']);
    expect(spawn).toHaveBeenCalledWith('docker', ['exec', '--', 'mc-a', 'rcon-cli', '--', 'list'], expect.anything());

    vi.mocked(spawnSync).mockReturnValue(exited(0, 'a.local\n'));
    expect(new DockerRouterStatusAdapter().getHostnames(server)).toBe('a.local');
    expect(spawnSync).toHaveBeenCalledWith(
      'docker',
      ['inspect', '--format', '{{index .Config.Labels "mc-router.host"}}', '--', 'mc-a'],
      PIPE
    );
  });
});

describe('async request-path queries (#672)', () => {
  const runtime = new DockerComposeRuntimeAdapter();
  const killed = () => Object.assign(new Error('killed'), { killed: true, signal: 'SIGKILL' });
  const QUERY = expect.objectContaining({ timeout: RUNTIME_QUERY_TIMEOUT_MS, killSignal: 'SIGKILL' });
  const argvOf = (call = 0) => vi.mocked(execFile).mock.calls[call]?.slice(0, 2);

  it('listStates reads every workload from one docker ps, health from its status column', async () => {
    const server = (name: string) => row(name, 'server', 'minecraft', name);
    execFileCalls({
      stdout: [
        `${server('mc-a')}\trunning\tUp 2 hours (healthy)\ta.local,a.nip.io`,
        `${server('mc-b')}\texited\tExited (0) 3 minutes ago\t`,
        `${server('mc-c')}\trunning\tUp 5 seconds (health: starting)\tc.local`,
        `${server('mc-d')}\trunning\tUp 1 hour (unhealthy)\t`,
        `${row('mc-router', 'router', 'minecraft', 'router')}\trunning\tUp 3 days\t`,
        '',
      ].join('\n'),
    });
    const states = await runtime.listStates();
    expect(argvOf()).toEqual([
      'docker',
      ['ps', '-a', '--format', `${SELECT}\t{{.State}}\t{{.Status}}\t{{.Label "mc-router.host"}}`],
    ]);
    expect(vi.mocked(execFile).mock.calls[0]?.[2]).toEqual(QUERY);
    expect(Object.fromEntries(states)).toEqual({
      'mc-a': { status: 'running', health: 'healthy', hostname: 'a.local,a.nip.io' },
      'mc-b': { status: 'exited', health: 'none', hostname: '-' },
      'mc-c': { status: 'running', health: 'starting', hostname: 'c.local' },
      'mc-d': { status: 'running', health: 'unhealthy', hostname: '-' },
      'mc-router': { status: 'running', health: 'none', hostname: '-' },
    });
    expect(spawnSync).not.toHaveBeenCalled();
  });

  it('listStates rejects with RuntimeUnavailableError when docker fails: "no containers" and "cannot tell" differ (#669)', async () => {
    execFileCalls(Object.assign(new Error('Cannot connect to the Docker daemon'), { code: 1, stderr: 'daemon down' }));
    const failure = runtime.listStates();
    await expect(failure).rejects.toBeInstanceOf(RuntimeUnavailableError);
    await expect(failure).rejects.toThrow(/daemon down/);
  });

  it('a timeout is one kind of RuntimeUnavailableError (#669)', () => {
    expect(new RuntimeQueryTimeoutError('x')).toBeInstanceOf(RuntimeUnavailableError);
  });

  it('a hung docker is killed at the timeout and rejects with RuntimeQueryTimeoutError, never a sentinel', async () => {
    execFileCalls(killed(), killed(), killed(), killed(), killed());
    await expect(runtime.listStates()).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
    await expect(runtime.getStatusAsync('mc-a')).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
    await expect(runtime.getLogsAsync('mc-a')).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
    await expect(runtime.getUptimeAsync('mc-a')).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
    await expect(runtime.listAsync()).rejects.toBeInstanceOf(RuntimeQueryTimeoutError);
  });

  it('getStatusAsync maps the state, with a timeout', async () => {
    execFileCalls({ stdout: 'Running\n' });
    expect(await runtime.getStatusAsync('mc-a')).toBe('running');
    expect(argvOf()).toEqual(['docker', ['inspect', '-f', '{{.State.Status}}', '--', 'mc-a']]);
    expect(vi.mocked(execFile).mock.calls[0]?.[2]).toEqual(QUERY);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('getStatusAsync is not_found only when docker ps answers without the container (#669)', async () => {
    execFileCalls(new Error('No such object'), { stdout: 'mc-ab\nmc-a-old\n' });
    expect(await runtime.getStatusAsync('mc-a')).toBe('not_found');
    expect(argvOf(1)).toEqual(['docker', ['ps', '-a', '--filter', 'name=mc-a', '--format', '{{.Names}}']]);
  });

  it('getStatusAsync rejects with RuntimeUnavailableError when docker cannot be asked (#669)', async () => {
    execFileCalls(
      new Error('Cannot connect'),
      Object.assign(new Error('Cannot connect'), { code: 1, stderr: 'daemon down' }),
      new Error('inspect broke'),
      { stdout: 'mc-a\n' }
    );
    await expect(runtime.getStatusAsync('mc-a')).rejects.toBeInstanceOf(RuntimeUnavailableError);
    // ps lists it, so the failed inspect was not "absent"
    await expect(runtime.getStatusAsync('mc-a')).rejects.toBeInstanceOf(RuntimeUnavailableError);
  });

  it('getLogsAsync tails like getLogs and returns "" on failure', async () => {
    execFileCalls({ stdout: 'line1\nline2\n' }, new Error('No such container'));
    expect(await runtime.getLogsAsync('mc-a', 20)).toBe('line1\nline2');
    expect(argvOf()).toEqual(['docker', ['logs', '--tail', '20', '--', 'mc-a']]);
    expect(await runtime.getLogsAsync('mc-a')).toBe('');
    expect(argvOf(1)).toEqual(['docker', ['logs', '--tail', '50', '--', 'mc-a']]);
  });

  it('getUptimeAsync formats StartedAt like getUptime; null on failure or never started', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-21T12:30:00Z'));
    try {
      execFileCalls({ stdout: '2026-10-20T10:00:00Z\n' }, new Error('x'), { stdout: '0001-01-01T00:00:00Z' });
      expect(await runtime.getUptimeAsync('mc-a')).toEqual({ uptime: '1d 2h 30m', seconds: 95400 });
      expect(argvOf()).toEqual(['docker', ['inspect', '--format', '{{.State.StartedAt}}', '--', 'mc-a']]);
      expect(await runtime.getUptimeAsync('mc-a')).toBeNull();
      expect(await runtime.getUptimeAsync('mc-a')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('listAsync mirrors list: sorted without mc-router, [] on failure unless strict', async () => {
    execFileCalls({ stdout: HOST }, new Error('x'), new Error('x'));
    expect(await discovery().listAsync({ running: true })).toEqual(['mc-a', 'mc-b', 'mc-legacy']);
    expect(argvOf()).toEqual(['docker', ['ps', '--filter', 'status=running', '--format', SELECT]]);
    expect(await runtime.listAsync()).toEqual([]);
    await expect(runtime.listAsync({ running: true, strict: true })).rejects.toBeInstanceOf(RuntimeUnavailableError);
  });
});

describe('async router and environment queries (#672)', () => {
  const argvOf = (call = 0) => vi.mocked(execFile).mock.calls[call]?.slice(0, 2);

  it('inspectRouterAsync and getLabelsAsync parse like their sync forms', async () => {
    const router = new DockerRouterStatusAdapter();
    execFileCalls(
      { stdout: JSON.stringify({ Image: 'itzg/mc-router:1', Env: ['A=1', 'B=x=y'] }) },
      { stdout: JSON.stringify({ 'mc-router.host': 'a.local', n: 1 }) },
      new Error('No such object'),
      new Error('No such object')
    );
    expect(await router.inspectRouterAsync()).toEqual({ image: 'itzg/mc-router:1', env: { A: '1', B: 'x=y' } });
    expect(argvOf()).toEqual(['docker', ['inspect', '--format', '{{json .Config}}', '--', 'mc-router']]);
    expect(await router.getLabelsAsync('mc-a')).toEqual({ 'mc-router.host': 'a.local' });
    expect(argvOf(1)).toEqual(['docker', ['inspect', '--format', '{{json .Config.Labels}}', '--', 'mc-a']]);
    expect(await router.inspectRouterAsync()).toBeNull();
    expect(await router.getLabelsAsync('mc-a')).toEqual({});
  });

  it('isAvailableAsync runs docker info with a timeout', async () => {
    const environment = new DockerRuntimeEnvironmentAdapter();
    execFileCalls({ stdout: 'ok' }, new Error('x'));
    expect(await environment.isAvailableAsync()).toBe(true);
    expect(argvOf()).toEqual(['docker', ['info']]);
    expect(vi.mocked(execFile).mock.calls[0]?.[2]).toEqual(expect.objectContaining({ timeout: RUNTIME_QUERY_TIMEOUT_MS }));
    expect(await environment.isAvailableAsync()).toBe(false);
    expect(execSync).not.toHaveBeenCalled();
  });
});

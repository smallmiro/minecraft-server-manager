import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { FakeContainerRuntime } from '@minecraft-docker/shared/testing';
import { auditCommand } from '../../src/commands/audit.js';
import { Container, resetContainer } from '../../src/infrastructure/di/container.js';

describe('mcctl audit player connection sync', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'mcctl-audit-cli-'));
    await writeFile(join(root, 'docker-compose.yml'), 'services: {}\n');
    vi.stubEnv('AUDIT_AUTO_CLEANUP', 'false');
  });

  afterEach(async () => {
    resetContainer();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('reads a join on first list and a final disconnect on stats without an API process', async () => {
    const runtime = new FakeContainerRuntime([{
      name: 'mc-survival',
      role: 'server',
      status: 'running',
      logs: ['2026-12-18T08:00:00.000Z [08:00:00] [Server thread/INFO]: Steve joined the game'],
    }]);
    vi.spyOn(Container.prototype, 'containerRuntime', 'get').mockReturnValue(runtime);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const readOutput = () => stripVTControlCharacters(output.mock.calls.flat().join('\n'));

    expect(await auditCommand({ root, subcommand: 'list', action: 'player.join', actor: 'player:Steve' })).toBe(0);
    expect(readOutput()).toMatch(/player\.join\s+player:Steve\s+server:survival/);

    output.mockClear();
    await runtime.stop('mc-survival');
    runtime.workloads.get('mc-survival')!.logs!.push(
      '2026-12-18T08:10:00.000Z [08:10:00] [Server thread/INFO]: Steve left the game'
    );
    expect(await auditCommand({ root, subcommand: 'stats' })).toBe(0);
    expect(readOutput()).toMatch(/player\.leave\s+1/);

    output.mockClear();
    runtime.failure = 'unavailable';
    expect(await auditCommand({ root, subcommand: 'list', action: 'player.leave' })).toBe(0);
    expect(readOutput()).toMatch(/player\.leave\s+player:Steve\s+server:survival/);
  });
});

/**
 * logs() is bounded by the runtime query timeout like the other queries (#898).
 */
import { describe, it, expect, vi } from 'vitest';

const exec = vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }));
vi.mock('../src/infrastructure/process.js', () => ({ execCommandAsync: exec }));
vi.mock('../src/infrastructure/adapters/DockerComposeRuntimeAdapter.js', () => ({
  RUNTIME_QUERY_TIMEOUT_MS: 10_000,
  query: async () => 'mcctl-tailscale\trunning\n',
}));

const { DockerTailscaleAgentAdapter } = await import('../src/infrastructure/adapters/DockerTailscaleAgentAdapter.js');

describe('DockerTailscaleAgentAdapter.logs timeout (#898)', () => {
  it('defaults to RUNTIME_QUERY_TIMEOUT_MS, or the configured query timeout', async () => {
    await new DockerTailscaleAgentAdapter().logs(10);
    await new DockerTailscaleAgentAdapter({ queryTimeoutMs: 500 }).logs(10);
    expect(exec.mock.calls.map((c) => (c as unknown[])[2])).toEqual([{ timeout: 10_000 }, { timeout: 500 }]);
  });
});

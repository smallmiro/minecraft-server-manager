import { describe, it, expect } from 'vitest';
import { runtimeCapabilities } from '../src/application/RuntimeCapabilities.js';

describe('runtime capability matrix', () => {
  it('keeps host operations in Docker Compose only', () => {
    const compose = runtimeCapabilities('docker-compose');
    expect(Object.values(compose.features).every(Boolean)).toBe(true);
    const cluster = runtimeCapabilities('kubernetes');
    expect(cluster.features).toMatchObject({ servers: true, files: false, hostServices: false, worlds: false });
    expect(cluster.connections.playit.configured).toBe(false);
    expect(cluster.connections.tailscale.hostname).toBeNull();
    expect(cluster.connections.gameDomain).toBe('mc.local');
  });
});

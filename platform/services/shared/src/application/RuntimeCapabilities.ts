/** Public contract shared by the external CLI, management API and console BFF. */
export interface RuntimeCapabilities {
  runtime: 'docker-compose' | 'kubernetes';
  features: {
    servers: boolean;
    logs: boolean;
    rcon: boolean;
    config: boolean;
    hostnames: boolean;
    audit: boolean;
    worlds: boolean;
    backups: boolean;
    blueMap: boolean;
    files: boolean;
    mods: boolean;
    players: boolean;
    router: boolean;
    platformSettings: boolean;
    hostServices: boolean;
    consoleUsers: boolean;
    configSnapshots: boolean;
    /** File changes honour overwrite=false and recursive=false, and restores stop without a safety snapshot (#1126). */
    guardedChanges: boolean;
  };
  /** Deployment inputs only. No health, reachability or third-party credentials. */
  connections: {
    routerAddress: string | null;
    gameDomain: string | null;
    tailscale: { configured: boolean; hostname: string | null };
    playit: { configured: boolean };
  };
}

export type RuntimeFeature = keyof RuntimeCapabilities['features'];

export function runtimeCapabilities(
  runtime: RuntimeCapabilities['runtime'],
  settings: {
    worldJobs?: boolean;
    archives?: boolean;
    mapService?: boolean;
    routerAddress?: string;
    gameDomain?: string;
    tailscaleEnabled?: boolean;
    tailscaleHostname?: string;
    playitEnabled?: boolean;
  } = {},
): RuntimeCapabilities {
  const host = runtime === 'docker-compose';
  return {
    runtime,
    features: {
      servers: true, logs: true, rcon: true, config: true, hostnames: true, audit: true,
      worlds: host || !!settings.worldJobs, backups: host || !!settings.archives,
      blueMap: host || !!(settings.archives && settings.mapService), files: host, mods: host, players: host,
      router: host, platformSettings: host, hostServices: host, consoleUsers: host, configSnapshots: host,
      guardedChanges: host,
    },
    connections: {
      routerAddress: settings.routerAddress || null,
      gameDomain: settings.gameDomain || (host ? null : 'mc.local'),
      tailscale: {
        configured: !!settings.tailscaleEnabled,
        hostname: settings.tailscaleEnabled ? settings.tailscaleHostname || null : null,
      },
      playit: { configured: !!settings.playitEnabled },
    },
  };
}

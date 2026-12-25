import type { RuntimeCapabilities } from '@minecraft-docker/shared';

export const cluster: RuntimeCapabilities = {
  runtime: 'kubernetes',
  features: {
    servers: true, config: true, hostnames: true, logs: true, rcon: true, audit: true,
    worlds: false, files: false, mods: false, backups: false, blueMap: false,
    players: false, hostServices: false, router: false, platformSettings: false,
    consoleUsers: false, configSnapshots: false, guardedChanges: false,
  },
  connections: {
    routerAddress: 'game.example.test', gameDomain: 'example.test',
    tailscale: { configured: true, hostname: 'tail.test' }, playit: { configured: false },
  },
};

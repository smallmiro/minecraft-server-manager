import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { patchRouterCompose } from '../../../src/lib/compose-router-patch.js';

const TEMPLATE = `services:
  router:
    # Pinned to v1.47.1 for production stability.
    image: itzg/mc-router:1.47.1
    container_name: mc-router
    environment:
      IN_DOCKER: "true"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    # v1.46+ runs as non-root: join the docker socket's group (auto-set by mcctl init/upgrade)
    group_add:
      - "\${DOCKER_GID:-999}"
    networks:
      - minecraft-net

  playit:
    image: ghcr.io/playit-cloud/playit-agent:0.16
`;

const OLD = `services:
  router:
    # Pinned to v1.43.1 for production stability.
    image: itzg/mc-router:1.43.1 # my pin
    container_name: mc-router
    environment:
      IN_DOCKER: "true"
      AUTO_SCALE_DOWN_AFTER: "10m"
    ports:
      - "25565:25565"
      - "25566:25566"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - minecraft-net

  # my own service
  grafana:
    image: grafana/grafana:11
    networks:
      - minecraft-net
`;

describe('patchRouterCompose', () => {
  it('bumps image tag and inserts group_add before networks, keeping everything else', () => {
    const r = patchRouterCompose(OLD, TEMPLATE);
    expect(r.skipped).toBeUndefined();
    expect(r.changes).toEqual(['router.image 1.43.1 → 1.47.1', 'router.group_add added']);
    expect(r.content).toContain('image: itzg/mc-router:1.47.1 # my pin');
    expect(r.content).toContain('# Pinned to v1.47.1 for production stability.');
    expect(r.content).toContain(
      '    group_add:\n      - "${DOCKER_GID:-999}"\n    networks:\n      - minecraft-net\n\n  # my own service',
    );
    expect(r.content).toContain('AUTO_SCALE_DOWN_AFTER: "10m"');
    expect(r.content).toContain('- "25566:25566"');
    expect(r.content).toContain('grafana/grafana:11');
  });

  it('updates the Pinned comment even when other comment lines sit between it and image', () => {
    const user = OLD.replace('    image: itzg', '    # Check releases: https://example.invalid\n    image: itzg');
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.content).toContain('# Pinned to v1.47.1 for production stability.');
    expect(r.content).not.toContain('v1.43.1');
  });

  it('is a no-op when already up to date, and idempotent', () => {
    const once = patchRouterCompose(OLD, TEMPLATE);
    const twice = patchRouterCompose(once.content, TEMPLATE);
    expect(twice.changes).toEqual([]);
    expect(twice.content).toBe(once.content);
    expect(patchRouterCompose(TEMPLATE, TEMPLATE).changes).toEqual([]);
  });

  it('skips when there is no router service (router key under another service is ignored)', () => {
    const r = patchRouterCompose('services:\n  web:\n    image: nginx\n    labels:\n      router: x\n', TEMPLATE);
    expect(r.skipped).toBe('no-router');
    expect(r.changes).toEqual([]);
  });

  it('keeps a user group_add and only bumps the image', () => {
    const user = OLD.replace('    networks:\n      - minecraft-net\n\n  # my', '    group_add:\n      - "123"\n    networks:\n      - minecraft-net\n\n  # my');
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.changes).toEqual(['router.image 1.43.1 → 1.47.1']);
    expect(r.content).toContain('- "123"');
    expect(r.content).not.toContain('DOCKER_GID');
  });

  it('does not touch a newer user tag, a fork or a non-numeric tag', () => {
    for (const image of ['itzg/mc-router:1.50.0', 'myfork/mc-router:1.43.1', 'itzg/mc-router:latest']) {
      const user = OLD.replace('itzg/mc-router:1.43.1', image);
      const r = patchRouterCompose(user, TEMPLATE);
      expect(r.content).toContain(`image: ${image}`);
      expect(r.changes).toEqual(['router.group_add added']);
    }
  });

  it('handles 4-space indentation', () => {
    const user = OLD.replace(/^( +)/gm, (m) => m + m);
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.changes).toHaveLength(2);
    expect(r.content).toContain('        group_add:\n            - "${DOCKER_GID:-999}"\n        networks:');
  });

  it('appends group_add at block end when router has no networks', () => {
    const user = 'services:\n  router:\n    image: itzg/mc-router:1.47.1\n\n  other:\n    image: x\n';
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.content).toBe(
      'services:\n  router:\n    image: itzg/mc-router:1.47.1\n' +
      '    # v1.46+ runs as non-root: join the docker socket\'s group (auto-set by mcctl init/upgrade)\n' +
      '    group_add:\n      - "${DOCKER_GID:-999}"\n\n  other:\n    image: x\n',
    );
  });

  it('skips a flow-style router it cannot line-patch', () => {
    // flow-style router can not be line-patched safely: parsed result must still be validated
    const user = 'services:\n  router: {image: "itzg/mc-router:1.43.1"}\n';
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.content).toBe(user);
    expect(r.changes).toEqual([]);
    expect(r.skipped).toBe('no-router');
  });

  it('refuses to write when the user YAML does not parse (duplicate keys)', () => {
    const user = OLD.replace('    container_name: mc-router', '    image: itzg/mc-router:1.43.1\n    container_name: mc-router');
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.skipped).toBe('invalid');
    expect(r.content).toBe(user);
  });

  it('takes the group_add indent from the router block, not the image line (registry-prefixed image)', () => {
    const user = OLD.replace(/^( +)/gm, (m) => m + m).replace('itzg/mc-router:1.43.1', 'ghcr.io/itzg/mc-router:1.43.1');
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.changes).toEqual(['router.group_add added']);
    expect(r.content).toContain('ghcr.io/itzg/mc-router:1.43.1');
    expect(r.content).toContain('        group_add:\n            - "${DOCKER_GID:-999}"\n        networks:');
  });

  it('keeps a comment that sits above networks together with networks', () => {
    const user = OLD.replace('    networks:\n      - minecraft-net\n\n  # my', '    # attach to the shared net\n    networks:\n      - minecraft-net\n\n  # my');
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.content).toContain('      - "${DOCKER_GID:-999}"\n    # attach to the shared net\n    networks:');
  });

  it('keeps CRLF line endings on inserted lines', () => {
    const r = patchRouterCompose(OLD.replace(/\n/g, '\r\n'), TEMPLATE);
    expect(r.changes).toHaveLength(2);
    expect(r.content.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('does not add group_add when it comes from a YAML merge key', () => {
    const user = 'x-base: &base\n  group_add:\n    - "1"\n\nservices:\n  router:\n    <<: *base\n    image: itzg/mc-router:1.43.1\n';
    const r = patchRouterCompose(user, TEMPLATE);
    expect(r.changes).toEqual(['router.image 1.43.1 → 1.47.1']);
  });

  it('skips when the template has no router', () => {
    const r = patchRouterCompose(OLD, 'services:\n  x:\n    image: y\n');
    expect(r.skipped).toBe('no-template');
    expect(r.content).toBe(OLD);
  });

  describe('log rotation (#662)', () => {
    const LOGGING_TEMPLATE = TEMPLATE.replace(
      '    networks:',
      '    # Rotate the container log\n    logging:\n      driver: json-file\n      options:\n        max-size: "50m"\n        max-file: "5"\n    networks:',
    );
    const LOGGING = { driver: 'json-file', options: { 'max-size': '50m', 'max-file': '5' } };
    const WITH_PLAYIT = OLD.replace(
      '  # my own service',
      '  playit:\n    image: ghcr.io/playit-cloud/playit-agent:0.16\n    network_mode: host\n    profiles:\n      - playit\n\n  # my own service',
    );
    const services = (content: string) => (yaml.load(content) as { services: Record<string, Record<string, unknown>> }).services;

    it('adds the template logging to router and playit, keeping everything else', () => {
      const r = patchRouterCompose(WITH_PLAYIT, LOGGING_TEMPLATE);
      expect(r.skipped).toBeUndefined();
      expect(r.changes).toEqual(['router.image 1.43.1 → 1.47.1', 'router.group_add added', 'router.logging added', 'playit.logging added']);
      expect(services(r.content)['router']!['logging']).toEqual(LOGGING);
      expect(services(r.content)['playit']!['logging']).toEqual(LOGGING);
      expect(r.content).toContain('      - playit\n    # Rotate the container log\n    logging:\n      driver: json-file\n');
      expect(services(r.content)['grafana']).toEqual(services(WITH_PLAYIT)['grafana']);
      expect(patchRouterCompose(r.content, LOGGING_TEMPLATE).changes).toEqual([]);
    });

    it('keeps a logging setting of the user', () => {
      const user = WITH_PLAYIT.replace('    network_mode: host', '    network_mode: host\n    logging:\n      driver: local');
      const r = patchRouterCompose(user, LOGGING_TEMPLATE);
      expect(r.changes).not.toContain('playit.logging added');
      expect(services(r.content)['playit']!['logging']).toEqual({ driver: 'local' });
    });

    it('works without a playit service', () => {
      const r = patchRouterCompose(OLD, LOGGING_TEMPLATE);
      expect(r.changes).toContain('router.logging added');
      expect(services(r.content)['playit']).toBeUndefined();
    });

    it('brings a compose written before #662 to the bundled template', () => {
      const bundled = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../templates/docker-compose.yml'), 'utf-8');
      const r = patchRouterCompose(WITH_PLAYIT, bundled);
      expect(r.skipped).toBeUndefined();
      expect(r.changes).toEqual(expect.arrayContaining(['router.logging added', 'playit.logging added']));
      expect(services(r.content)['router']!['logging']).toEqual(LOGGING);
    });

    it('the bundled template labels the router by role (#674)', () => {
      const bundled = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../templates/docker-compose.yml'), 'utf-8');
      expect(services(bundled)['router']!['labels']).toEqual({ 'io.mcctl.role': 'router' });
    });
  });

  // Tailscale finds the router by this label only: without it PROXY stays pending (#941)
  describe('router role label (#674, #941)', () => {
    const LABEL_TEMPLATE = TEMPLATE.replace(
      '    container_name: mc-router\n',
      '    container_name: mc-router\n    # mcctl finds its containers by this label, not by name (#674)\n    labels:\n      io.mcctl.role: "router"\n',
    );
    const router = (content: string) =>
      (yaml.load(content) as { services: Record<string, Record<string, unknown>> }).services['router']!;

    it('adds the template label, with its comment, to a router without labels and keeps everything else', () => {
      const r = patchRouterCompose(OLD, LABEL_TEMPLATE);
      expect(r.skipped).toBeUndefined();
      expect(r.changes).toContain('router.labels added');
      expect(router(r.content)['labels']).toEqual({ 'io.mcctl.role': 'router' });
      expect(r.content).toContain(
        '    # mcctl finds its containers by this label, not by name (#674)\n    labels:\n      io.mcctl.role: "router"\n    networks:\n      - minecraft-net\n\n  # my own service',
      );
      expect(patchRouterCompose(r.content, LABEL_TEMPLATE).changes).not.toContain('router.labels added');
    });

    it('leaves labels the user already has alone', () => {
      const user = OLD.replace('    container_name: mc-router\n', '    container_name: mc-router\n    labels:\n      traefik.enable: "false"\n');
      const r = patchRouterCompose(user, LABEL_TEMPLATE);
      expect(r.changes).not.toContain('router.labels added');
      expect(router(r.content)['labels']).toEqual({ 'traefik.enable': 'false' });
    });

    it('brings a compose written before #674 to the bundled template label', () => {
      const bundled = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../templates/docker-compose.yml'), 'utf-8');
      const r = patchRouterCompose(OLD, bundled);
      expect(r.skipped).toBeUndefined();
      expect(r.changes).toContain('router.labels added');
      expect(router(r.content)['labels']).toEqual({ 'io.mcctl.role': 'router' });
    });
  });

  describe('PROXY protocol router env (#900)', () => {
    const ENV_TEMPLATE = TEMPLATE.replace(
      '      IN_DOCKER: "true"\n',
      '      IN_DOCKER: "true"\n      RECEIVE_PROXY_PROTOCOL: "${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}"\n      TRUSTED_PROXIES: "${ROUTER_TRUSTED_PROXIES:-}"\n',
    );
    const UP_TO_DATE = OLD.replaceAll('1.43.1', '1.47.1').replace('    ports:', '    group_add:\n      - "${DOCKER_GID:-999}"\n    ports:');
    const environment = (content: string) =>
      (yaml.load(content) as { services: { router: { environment: unknown } } }).services.router.environment;
    const ADDED = ['router.environment.RECEIVE_PROXY_PROTOCOL added', 'router.environment.TRUSTED_PROXIES added'];

    it('adds both keys to a map-style environment after its last entry, keeping the rest', () => {
      const user = UP_TO_DATE.replace('      AUTO_SCALE_DOWN_AFTER: "10m"\n', '      AUTO_SCALE_DOWN_AFTER: "10m" # mine\n');
      const r = patchRouterCompose(user, ENV_TEMPLATE);
      expect(r.skipped).toBeUndefined();
      expect(r.changes).toEqual(ADDED);
      expect(environment(r.content)).toEqual({
        IN_DOCKER: 'true',
        AUTO_SCALE_DOWN_AFTER: '10m',
        RECEIVE_PROXY_PROTOCOL: '${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}',
        TRUSTED_PROXIES: '${ROUTER_TRUSTED_PROXIES:-}',
      });
      expect(r.content).toContain('AUTO_SCALE_DOWN_AFTER: "10m" # mine\n      RECEIVE_PROXY_PROTOCOL:');
      expect(r.content).toContain('    ports:\n      - "25565:25565"');
    });

    it('adds list-style entries', () => {
      const user = UP_TO_DATE.replace(
        '      IN_DOCKER: "true"\n      AUTO_SCALE_DOWN_AFTER: "10m"\n',
        '      - IN_DOCKER=true\n      - "AUTO_SCALE_DOWN_AFTER=10m"\n',
      );
      const r = patchRouterCompose(user, ENV_TEMPLATE);
      expect(r.changes).toEqual(ADDED);
      expect(environment(r.content)).toEqual([
        'IN_DOCKER=true',
        'AUTO_SCALE_DOWN_AFTER=10m',
        'RECEIVE_PROXY_PROTOCOL=${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}',
        'TRUSTED_PROXIES=${ROUTER_TRUSTED_PROXIES:-}',
      ]);
    });

    it('never changes an existing value, in either style, and adds only the missing key', () => {
      const map = UP_TO_DATE.replace('      IN_DOCKER: "true"\n', '      IN_DOCKER: "true"\n      TRUSTED_PROXIES: "10.0.0.0/8"\n');
      const r = patchRouterCompose(map, ENV_TEMPLATE);
      expect(r.changes).toEqual([ADDED[0]]);
      expect((environment(r.content) as Record<string, string>)['TRUSTED_PROXIES']).toBe('10.0.0.0/8');

      const list = UP_TO_DATE.replace(
        '      IN_DOCKER: "true"\n      AUTO_SCALE_DOWN_AFTER: "10m"\n',
        '      - RECEIVE_PROXY_PROTOCOL=true\n      - TRUSTED_PROXIES=\n',
      );
      const l = patchRouterCompose(list, ENV_TEMPLATE);
      expect(l.changes).toEqual([]);
      expect(l.content).toBe(list);
    });

    it('keeps CRLF and comments, is idempotent', () => {
      const user = UP_TO_DATE.replace('      IN_DOCKER: "true"', '      # keep me\n      IN_DOCKER: "true"').replace(/\n/g, '\r\n');
      const r = patchRouterCompose(user, ENV_TEMPLATE);
      expect(r.changes).toEqual(ADDED);
      expect(r.content.replace(/\r\n/g, '')).not.toContain('\n');
      expect(r.content).toContain('# keep me');
      expect(patchRouterCompose(r.content, ENV_TEMPLATE).changes).toEqual([]);
    });

    it('a trailing block scalar does not swallow or mis-indent the new entries', () => {
      const user = UP_TO_DATE.replace(
        '      AUTO_SCALE_DOWN_AFTER: "10m"\n',
        '      AUTO_SCALE_DOWN_AFTER: "10m"\n      MOTD: |\n          line one\n          line two\n',
      );
      const r = patchRouterCompose(user, ENV_TEMPLATE);
      expect(r.changes).toEqual(ADDED);
      expect(r.content).toContain('          line two\n      RECEIVE_PROXY_PROTOCOL: ');
      expect(environment(r.content)).toMatchObject({
        MOTD: 'line one\nline two\n',
        RECEIVE_PROXY_PROTOCOL: '${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}',
        TRUSTED_PROXIES: '${ROUTER_TRUSTED_PROXIES:-}',
      });
    });

    it('works with 4-space indentation', () => {
      const user = UP_TO_DATE.replace(/^( +)/gm, (m) => m + m);
      const r = patchRouterCompose(user, ENV_TEMPLATE);
      expect(r.changes).toEqual(ADDED);
      expect(r.content).toContain('            AUTO_SCALE_DOWN_AFTER: "10m"\n            RECEIVE_PROXY_PROTOCOL:');
    });

    it('leaves a router without a block-style environment alone', () => {
      for (const env of ['', '    environment: &e\n      A: b\n', '    environment: {IN_DOCKER: "true"}\n']) {
        const user = UP_TO_DATE.replace(/    environment:\n      IN_DOCKER: "true"\n      AUTO_SCALE_DOWN_AFTER: "10m"\n/, env);
        const r = patchRouterCompose(user, ENV_TEMPLATE);
        expect(r.changes.filter((c) => c.includes('environment'))).toEqual([]);
      }
    });

    it('the bundled template carries both entries, off by default', () => {
      const bundled = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../templates/docker-compose.yml'), 'utf-8');
      const r = patchRouterCompose(UP_TO_DATE, bundled);
      expect(r.changes).toEqual(expect.arrayContaining(ADDED));
      expect(environment(bundled)).toMatchObject({
        RECEIVE_PROXY_PROTOCOL: '${ROUTER_RECEIVE_PROXY_PROTOCOL:-false}',
        TRUSTED_PROXIES: '${ROUTER_TRUSTED_PROXIES:-}',
      });
    });
  });
});

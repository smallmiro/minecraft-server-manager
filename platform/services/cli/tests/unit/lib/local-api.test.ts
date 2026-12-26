import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiSettings } from '../../../src/lib/local-api.js';

const ecosystem = (api: string) => `module.exports = {
  apps: [
    {
      name: 'mcctl-api',
      env: {
${api}
      },
    },
    {
      name: 'mcctl-console',
      env: {
        PORT: 5000,
        MCCTL_API_KEY: 'console-copy',
      },
    },
  ],
};
`;

describe('apiSettings', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'local-api-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const write = (api: string) => writeFileSync(join(root, 'ecosystem.config.cjs'), ecosystem(api));

  it('keeps the environment when it names an API', () => {
    write("        PORT: 5001,\n        AUTH_API_KEY: 'mctk_local',");
    expect(apiSettings({ MCCTL_API_URL: 'https://host.example', MCCTL_API_KEY: 'remote' }, root))
      .toEqual({ url: 'https://host.example', key: 'remote' });
  });

  it.each([
    [{ MCCTL_API_URL: 'https://host.example' }, { url: 'https://host.example', key: undefined }],
    [{ MCCTL_API_KEY: 'remote' }, { url: undefined, key: 'remote' }],
  ])('never completes a half-set environment with the local key: %o', (env, expected) => {
    write("        AUTH_API_KEY: 'mctk_local',");
    expect(apiSettings(env, root)).toEqual(expected);
  });

  it('reads the port and key of the local installation over loopback', () => {
    write("        PORT: 6001,\n        AUTH_MODE: 'api-key',\n        AUTH_API_KEY: 'mctk_local',");
    expect(apiSettings({}, root)).toEqual({ url: 'http://127.0.0.1:6001', key: 'mctk_local' });
  });

  it('reads hand-edited values: double quotes, commented-out lines', () => {
    write('        // PORT: 1,\n        PORT: "6002",\n        // AUTH_API_KEY: \'old\',\n        AUTH_API_KEY: "mctk_new",');
    expect(apiSettings({}, root)).toEqual({ url: 'http://127.0.0.1:6002', key: 'mctk_new' });
  });

  it.each(['ip-whitelist', 'disabled'])('needs no key with AUTH_MODE %s', (mode) => {
    write(`        AUTH_MODE: '${mode}',`);
    expect(apiSettings({}, root)).toEqual({ url: 'http://127.0.0.1:5001', key: 'local' });
  });

  it('gives no key when the mode checks one and none is configured', () => {
    write("        AUTH_MODE: 'api-key',");
    expect(apiSettings({}, root).key).toBeUndefined();
  });

  it('gives nothing without a console installation', () => {
    expect(apiSettings({}, root)).toEqual({ url: undefined, key: undefined });
    writeFileSync(join(root, 'ecosystem.config.cjs'), "module.exports = { apps: [{ name: 'mcctl-console' }] };");
    expect(apiSettings({}, root)).toEqual({ url: undefined, key: undefined });
  });
});

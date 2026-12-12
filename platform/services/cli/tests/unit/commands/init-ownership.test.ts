import { describe, expect, it } from 'vitest';
import { serverOwnerEnv } from '../../../src/commands/init.js';

describe('new server ownership (#956)', () => {
  it.each([[1001, 1002], [1001, 1000], [1000, 1002]])(
    'uses Linux UID %i and GID %i without assuming they match',
    (uid, gid) => {
      expect(serverOwnerEnv('linux', uid, gid)).toEqual({ UID: String(uid), GID: String(gid) });
    },
  );

  it.each([[0, 1002], [1001, 0], [undefined, 1002], [1001, undefined], [undefined, undefined]])(
    'omits both keys for root or unavailable IDs (%s, %s)',
    (uid, gid) => {
      expect(serverOwnerEnv('linux', uid, gid)).toBeUndefined();
    },
  );

  it('does not change Docker Desktop ownership on macOS', () => {
    expect(serverOwnerEnv('darwin', 501, 20)).toBeUndefined();
  });
});

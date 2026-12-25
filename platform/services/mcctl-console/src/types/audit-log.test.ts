import { describe, it, expect } from 'vitest';
import { AUDIT_ACTION_COLORS, AUDIT_ACTION_LABELS, ALL_AUDIT_ACTIONS, PLAYER_ACTIONS, SERVER_ACTIONS } from './audit-log';

describe('audit log labels', () => {
  it.each(['tailscale.setup', 'tailscale.start', 'tailscale.stop', 'playit.start', 'playit.stop', 'router.restart', 'server.rcon', 'backup.push', 'backup.restore'])(
    'has a label, color and filter entry for %s',
    (a) => {
      expect(AUDIT_ACTION_LABELS[a]).toBeTruthy();
      expect(AUDIT_ACTION_COLORS[a]).toBeTruthy();
      expect(ALL_AUDIT_ACTIONS).toContain(a);
    }
  );
});

it.each([
  ['player.join', 'Player Join', 'success'],
  ['player.leave', 'Player Leave', 'secondary'],
] as const)('labels and filters %s for server and player activity', (action, label, color) => {
  expect(AUDIT_ACTION_LABELS[action]).toBe(label);
  expect(AUDIT_ACTION_COLORS[action]).toBe(color);
  expect(ALL_AUDIT_ACTIONS).toContain(action);
  expect(PLAYER_ACTIONS).toContain(action);
  expect(SERVER_ACTIONS).toContain(action);
});

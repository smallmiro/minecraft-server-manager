import { describe, it, expect } from 'vitest';
import { AUDIT_ACTION_COLORS, AUDIT_ACTION_LABELS, ALL_AUDIT_ACTIONS } from './audit-log';

describe('audit log labels', () => {
  it.each(['tailscale.setup', 'tailscale.start', 'tailscale.stop', 'playit.start', 'playit.stop', 'router.restart'])(
    'has a label, color and filter entry for %s',
    (a) => {
      expect(AUDIT_ACTION_LABELS[a]).toBeTruthy();
      expect(AUDIT_ACTION_COLORS[a]).toBeTruthy();
      expect(ALL_AUDIT_ACTIONS).toContain(a);
    }
  );
});

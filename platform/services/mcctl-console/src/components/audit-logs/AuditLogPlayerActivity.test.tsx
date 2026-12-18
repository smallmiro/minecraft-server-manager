import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AuditLogEntry } from '@/types/audit-log';
import { ThemeProvider } from '@/theme';
import { ServerActivityTab } from '@/components/servers/ServerActivityTab';
import { AuditLogDetail } from './AuditLogDetail';

const leave: AuditLogEntry = {
  id: 'leave-1',
  timestamp: '2026-12-18T08:10:00.000Z',
  action: 'player.leave',
  actor: 'player:Steve',
  targetType: 'server',
  targetName: 'survival',
  status: 'success',
  details: { player: 'Steve', cause: 'disconnect', durationSeconds: 600 },
  errorMessage: null,
};

const serverAudit = vi.fn();
vi.mock('@/hooks/useAuditLogs', () => ({
  useServerAuditLogs: (...args: unknown[]) => serverAudit(...args),
  useAuditLogDetail: () => ({ data: { relatedLogs: { sameTarget: [], sameActor: [] } } }),
}));

describe('Player audit activity', () => {
  it('shows a linked player in the server activity table and can filter joins', () => {
    serverAudit.mockReturnValue({ data: { logs: [leave], total: 1 }, isLoading: false, error: null });
    render(<ThemeProvider><ServerActivityTab serverName="survival" /></ThemeProvider>);

    const row = screen.getByRole('button', { name: /player.leave by/ });
    expect(within(row).getByText('Player Leave')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Steve' })).toHaveAttribute('href', '/players');

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Action' }));
    fireEvent.click(screen.getByRole('option', { name: 'Player Join' }));
    expect(serverAudit).toHaveBeenLastCalledWith('survival', expect.objectContaining({
      extraParams: expect.objectContaining({ action: 'player.join' }),
    }));
  });

  it('shows the player actor and action in the detail drawer', () => {
    render(<ThemeProvider><AuditLogDetail log={leave} open onClose={vi.fn()} /></ThemeProvider>);

    expect(screen.getByText('Player Leave')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Steve' })).toHaveAttribute('href', '/players');
  });
});

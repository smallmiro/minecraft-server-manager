import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SoftwareUpdatesSection } from './SoftwareUpdatesSection';

const mockUpdates = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useSoftwareUpdates', () => ({ useSoftwareUpdates: mockUpdates }));

describe('SoftwareUpdatesSection', () => {
  it('shows package-specific installed and published versions and marks a stale check', () => {
    mockUpdates.mockReturnValue({
      data: {
        packages: [
          { name: '@minecraft-docker/mcctl-api', installedVersion: '3.4.0', latestVersion: '3.4.1', status: 'update_available', checkedAt: '2026-01-02T00:00:00Z', stale: false },
          { name: '@minecraft-docker/shared', installedVersion: '3.3.0', latestVersion: '3.4.0', status: 'unavailable', checkedAt: '2026-01-02T00:00:00Z', stale: true },
        ],
      },
    });
    render(<SoftwareUpdatesSection />);
    expect(document.getElementById('software-updates')).toBeInTheDocument();
    const updated = screen.getByRole('row', { name: /mcctl-api/ });
    expect(within(updated).getByText('3.4.0')).toBeInTheDocument();
    expect(within(updated).getByText('3.4.1')).toBeInTheDocument();
    expect(within(updated).getByText('Update available')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: /shared/ })).getByText('Last known version')).toBeInTheDocument();
    expect(screen.getByText('mcctl update --check')).toBeInTheDocument();
  });
});

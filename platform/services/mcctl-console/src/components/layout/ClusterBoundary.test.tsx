import { cluster as capabilities } from '@/test/cluster';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ClusterBoundary } from './ClusterBoundary';

const mocks = vi.hoisted(() => ({ path: '/routing', data: {} as unknown, failed: false }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.path }));
vi.mock('@/hooks/useApi', () => ({
  useApiQuery: () => ({ data: mocks.data, isError: mocks.failed }),
}));
vi.mock('@/hooks/useMcctl', () => ({ useServers: () => ({ data: { servers: [] } }) }));
vi.mock('@/components/dashboard/ServerOverview', () => ({ ServerOverview: () => null }));

describe('Kubernetes feature boundaries', () => {
  it.each(['/worlds', '/players', '/backups', '/settings'])('keeps unsupported %s off the host', path => {
    mocks.path = path;
    mocks.data = capabilities;
    render(<ClusterBoundary>Host controls</ClusterBoundary>);
    expect(screen.queryByText('Host controls')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Kubernetes/);
  });

  it('distinguishes configured game paths from live health', () => {
    mocks.path = '/routing';
    mocks.data = capabilities;
    render(<ClusterBoundary>Host controls</ClusterBoundary>);
    expect(screen.queryByText('Host controls')).not.toBeInTheDocument();
    expect(screen.getByText(/game.example.test/)).toBeInTheDocument();
    expect(screen.getByText(/tail.test/)).toBeInTheDocument();
    expect(screen.getByText(/Disabled/)).toBeInTheDocument();
    expect(screen.getByText(/mc-router/)).toBeInTheDocument();
  });

  it('keeps console-local account administration available', () => {
    mocks.path = '/admin/users';
    mocks.data = capabilities;
    render(<ClusterBoundary>Accounts</ClusterBoundary>);
    expect(screen.getByText('Accounts')).toBeInTheDocument();
  });

  it('does not expose host controls when discovery fails', () => {
    mocks.path = '/servers';
    mocks.failed = true;
    render(<ClusterBoundary>Host controls</ClusterBoundary>);
    expect(screen.queryByText('Host controls')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/capabilities/);
  });
});

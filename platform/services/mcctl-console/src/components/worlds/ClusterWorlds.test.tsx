import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClusterContext } from '@/hooks/useCluster';
import { cluster } from '@/test/cluster';
import { ThemeProvider } from '@/theme';
import WorldsPage from '@/app/(main)/worlds/page';
import { ServerWorldTab } from '../servers/ServerWorldTab';

let role = 'admin';
vi.mock('@/lib/auth-client', () => ({ useSession: () => ({ data: { user: { role } } }) }));
const capabilities = { ...cluster, features: { ...cluster.features, worlds: true } };
const request = vi.fn();
let owner: string | undefined;
let busy: boolean;

function show(view = <WorldsPage />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ThemeProvider>
      <QueryClientProvider client={client}>
        <ClusterContext.Provider value={capabilities}>{view}</ClusterContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>,
  );
}

describe('Kubernetes world claims', () => {
  beforeEach(() => {
    role = 'admin';
    owner = undefined;
    busy = false;
    request.mockReset().mockImplementation(async (path: string) => {
      const world = {
        name: 'spawn', path: 'pvc://world-spawn', size: 'unknown',
        isLocked: !!owner, lockedBy: owner, servers: owner ? [owner] : [],
      };
      switch (path) {
        case '/api/worlds': return Response.json({ worlds: [world], total: 1 });
        case '/api/worlds/spawn': return Response.json({ world });
        case '/api/servers': return Response.json({ servers: [
          { name: 'alpha', status: 'stopped' }, { name: 'beta', status: 'running' },
        ] });
        case '/api/worlds/spawn/assign':
          if (busy) return Response.json({ message: 'Server started elsewhere' }, { status: 409 });
          owner = 'alpha';
          return Response.json({ success: true });
        case '/api/worlds/spawn/release':
          owner = undefined;
          return Response.json({ success: true });
        default: throw new Error(path);
      }
    });
    vi.stubGlobal('fetch', request);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('inspects a claim, assigns only to stopped servers and refreshes after release', async () => {
    show();
    expect(screen.getByLabelText('Loading worlds')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /spawn/i }));
    expect(await screen.findByText('pvc://world-spawn')).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: /beta/ })).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'alpha' } });
    expect(screen.getByText(/previous claim/i)).toBeInTheDocument();
    const assign = screen.getByRole('button', { name: 'Assign world' });
    busy = true;
    fireEvent.click(assign);
    expect(await screen.findByText('Server started elsewhere')).toBeInTheDocument();
    busy = false;
    fireEvent.click(assign);
    const release = await screen.findByRole('button', { name: 'Release world' });
    expect(request).toHaveBeenCalledWith('/api/worlds/spawn/assign',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ serverName: 'alpha' }) }));
    expect(screen.getByText(/returns to its default world/i)).toBeInTheDocument();
    await waitFor(() => expect(release).toBeEnabled());
    fireEvent.click(release);
    expect(await screen.findByRole('combobox')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/api/worlds/spawn/release', expect.objectContaining({ method: 'POST' }));
    expect(screen.queryByText(/upload|delete world|statistics/i)).not.toBeInTheDocument();
    expect(screen.getByText(/mcctl migrate cluster/)).toBeInTheDocument();
  });

  it('offers a retry when the list fails', async () => {
    request.mockResolvedValueOnce(Response.json({ message: 'API unavailable' }, { status: 503 }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('spawn')).toBeInTheDocument();
  });

  it('uses PVC details in the server tab and blocks release while running', async () => {
    owner = 'beta';
    show(<ServerWorldTab serverName="beta" worldName="spawn" />);
    expect(await screen.findByRole('button', { name: 'Release world' })).toBeDisabled();
    expect(screen.getByText('pvc://world-spawn')).toBeInTheDocument();
    expect(request.mock.calls.map(([path]) => path).sort()).toEqual(['/api/servers', '/api/worlds/spawn']);
  });

  it('does not release the default claim', async () => {
    owner = 'spawn';
    show(<ServerWorldTab serverName="spawn" worldName="spawn" />);
    expect(await screen.findByText(/already the default world/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /release/i })).not.toBeInTheDocument();
  });

  it('offers read-only details to a non-admin', async () => {
    role = 'user';
    show(<ServerWorldTab serverName="beta" worldName="spawn" />);
    expect(await screen.findByText('pvc://world-spawn')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /assign|release/i })).not.toBeInTheDocument();
  });
});

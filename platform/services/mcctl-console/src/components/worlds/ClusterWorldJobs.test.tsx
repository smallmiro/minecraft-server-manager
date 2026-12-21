import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClusterContext } from '@/hooks/useCluster';
import { cluster } from '@/test/cluster';
import { ThemeProvider } from '@/theme';
import { ServerBackupTab } from '../servers/ServerBackupTab';
import BackupsPage from '@/app/(main)/backups/page';
import { ClusterWorldDetails } from './ClusterWorlds';

let role = 'admin';
vi.mock('@/lib/auth-client', () => ({ useSession: () => ({ data: { user: { role } } }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));
const request = vi.fn();
const posts: Record<string, unknown>[] = [];
const history = [
  { id: 'old', world: 'alpha', action: 'backup', status: 'succeeded' },
  { id: 'broken', world: 'alpha', action: 'restore', backupId: 'old', status: 'failed',
    result: { error: 'Disk full', recovery: 'Inspect claim' } },
  { id: 'busy', world: 'alpha', action: 'map', status: 'running' },
  { id: 'other', world: 'beta', action: 'backup', status: 'succeeded' },
];

function show(archive: boolean | 'server' = false, backups = true, blueMap = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const features = { ...cluster.features, worlds: true, backups, blueMap };
  render(<ThemeProvider><QueryClientProvider client={client}>
    <ClusterContext.Provider value={{ ...cluster, features }}>
      {archive === 'server' ? <ServerBackupTab serverName="alpha" worldName="alpha" /> : archive ? <BackupsPage /> : <ClusterWorldDetails worldName="alpha" />}
    </ClusterContext.Provider>
  </QueryClientProvider></ThemeProvider>);
}

describe('Kubernetes backups and BlueMap', () => {
  beforeEach(() => {
    role = 'admin';
    posts.length = 0;
    request.mockReset().mockImplementation(async (path: string, options: RequestInit) => {
      if (options?.method === 'POST') {
        const payload = JSON.parse(String(options.body));
        posts.push(payload);
        return Response.json({ id: payload.id, status: posts.length === 1 ? 'running' : 'succeeded', success: true });
      }
      switch (path) {
        case '/api/worlds/alpha': return Response.json({ world: { name: 'alpha', path: 'pvc://alpha' } });
        case '/api/servers': return Response.json({ servers: [] });
        case '/api/worlds/alpha/map/status': return Response.json({ rendered: true, maps: [] });
        case '/api/worlds/jobs/history': return Response.json({ jobs: history.map(job => ({ ...job, createdAt: '2026-12-01T00:00:00Z' })) });
        case '/api/backup': return Response.json({ configured: true });
        case '/api/backup/history?limit=20':
          return Response.json({ commits: [{ hash: 'backup-12345678', message: 'alpha', date: '2026-12-01T00:00:00Z' }], total: 1 });
        case '/api/backup/schedules': return Response.json({ schedules: [], total: 0 });
        default: throw new Error(path);
      }
    });
    vi.stubGlobal('fetch', request);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('requires fresh consent on retry and polls the same ID without retrying twice', async () => {
    show();
    expect(await screen.findByText('Inspect claim')).toBeInTheDocument();
    expect(screen.queryByText(/other/)).toBeNull();
    expect(screen.getByRole('link', { name: /Open map/i })).toHaveAttribute('href', '/api/worlds/alpha/map/web/index.html');
    expect(posts).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Retry job' }));
    const submit = screen.getByRole('button', { name: 'Run job' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/replace alpha/i));
    fireEvent.click(screen.getByLabelText(/stop the server/i));
    fireEvent.click(submit);
    const job = { id: 'broken', action: 'restore', world: 'alpha', backupId: 'old', confirm: true, stop: true };
    await waitFor(() => expect(posts).toEqual([{ ...job, retry: true }, job]), { timeout: 5000 });
  });

  it('resumes a running job only on request and without implicit stop', async () => {
    show(false, false);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume job' }));
    expect(screen.queryByRole('button', { name: 'Back up world' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Run job' }));
    await waitFor(() => expect(posts).toEqual([{ id: 'busy', action: 'map', world: 'alpha' }]));
  });

  it('creates a fresh valid ID and hides maps when unavailable', async () => {
    show(false, true, false);
    fireEvent.click(await screen.findByRole('button', { name: 'Back up world' }));
    expect(screen.queryByText('Render map')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Run job' }));
    await waitFor(() => expect(posts[0]).toEqual({ action: 'backup', world: 'alpha',
      id: expect.stringMatching(/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/) }));
    expect(request.mock.calls.some(([path]) => path.includes('/map/'))).toBe(false);
  });

  it('does not query archives or job history for non-admins', async () => {
    role = 'user';
    show(true);
    expect(await screen.findByText(/administrator/i)).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it('offers world jobs instead of host snapshots in the server backup tab', async () => {
    show('server');
    expect(await screen.findByRole('button', { name: 'Back up world' })).toBeInTheDocument();
    expect(screen.queryByText(/Config Snapshots/i)).toBeNull();
  });

  it('confirms a restore with the complete archive ID', async () => {
    show(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Restore archive' }));
    const confirm = screen.getByRole('button', { name: 'Replace world' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/replace.*backup-12345678/i));
    fireEvent.click(confirm);
    await waitFor(() => expect(posts).toEqual([{ commitHash: 'backup-12345678', confirm: true }]));
  });

  it('shows archive actions and schedule implications without Git or unsupported retention', async () => {
    show(true);
    const button = await screen.findByRole('button', { name: 'Back up all worlds' });
    expect(button).toBeDisabled();
    expect(await screen.findByText(/backup-12345678/)).toBeInTheDocument();
    expect(screen.queryByText(/Git|config snapshots/i)).toBeNull();
    fireEvent.click(screen.getByLabelText(/stop all servers/i));
    fireEvent.click(button);
    await waitFor(() => expect(posts).toEqual([{ stop: true }]));
    fireEvent.click(screen.getByRole('button', { name: 'Add Schedule' }));
    expect(screen.queryByLabelText(/Max Backup Count/)).toBeNull();
    expect(screen.getByRole('dialog')).toHaveTextContent(/stop all servers/i);
  });
});

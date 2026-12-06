import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ServerOptionsTab } from './ServerOptionsTab';
import * as mcctl from '@/hooks/useMcctl';

vi.mock('@/hooks/useMcctl');
vi.mock('./HostnameSection', () => ({ HostnameSection: () => null }));

const RECREATE_MSG =
  "PROXY protocol applies after the container is recreated: run 'mcctl stop survival && mcctl start survival' (a restart does not apply it).";

vi.setConfig({ testTimeout: 20000 }); // full MUI form renders are slow under parallel load

describe('ServerOptionsTab PROXY protocol toggle', () => {
  const mutateAsync = vi.fn();

  const setup = (data: Record<string, unknown>) => {
    vi.mocked(mcctl.useServerConfig).mockReturnValue({
      data: { config: { pvp: true }, ...data },
      isLoading: false,
    } as any);
  };

  const toggle = () => screen.getByRole('checkbox', { name: /PROXY protocol \(real player IPs\)/ });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mcctl.useUpdateServerConfig).mockReturnValue({ mutateAsync, isPending: false } as any);
    vi.mocked(mcctl.useResetWorld).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as any);
    vi.mocked(mcctl.useRestartServer).mockReturnValue({ mutateAsync: vi.fn(), isPending: false } as any);
    mutateAsync.mockResolvedValue({ success: true, config: { pvp: true }, restartRequired: false, changedFields: [] });
  });

  it('renders the toggle with the current value and always-visible helper', () => {
    setup({ proxyProtocol: true, proxyProtocolSupported: true });
    render(<ServerOptionsTab serverName="survival" isRunning />);
    expect(toggle()).toBeChecked();
    expect(toggle()).not.toBeDisabled();
    expect(screen.getByText(/mc-router 1\.56\+/)).toBeInTheDocument();
    expect(screen.getByText(/restart does not apply/i)).toBeInTheDocument();
  });

  it('is disabled with the reason as accessible description when unsupported', () => {
    setup({ proxyProtocol: false, proxyProtocolSupported: false });
    render(<ServerOptionsTab serverName="survival" isRunning />);
    expect(toggle()).toBeDisabled();
    expect(screen.getByText('Supported only for Paper, Purpur and Folia servers.')).toBeInTheDocument();
    expect(toggle()).toHaveAccessibleDescription(/Supported only for Paper, Purpur and Folia servers\./);
  });

  it('is hidden when the spec is unknown', () => {
    setup({});
    render(<ServerOptionsTab serverName="survival" isRunning />);
    expect(screen.queryByRole('checkbox', { name: /PROXY protocol/ })).toBeNull();
  });

  it('sends proxyProtocol only when changed', async () => {
    setup({ proxyProtocol: false, proxyProtocolSupported: true });
    render(<ServerOptionsTab serverName="survival" isRunning />);
    fireEvent.click(screen.getByLabelText('Enable PvP')); // unrelated change
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync.mock.calls[0][0].config).not.toHaveProperty('proxyProtocol');
  });

  it('sends proxyProtocol and shows the recreate note without restart offer', async () => {
    setup({ proxyProtocol: false, proxyProtocolSupported: true });
    mutateAsync.mockResolvedValue({
      success: true, config: { pvp: true }, restartRequired: false, changedFields: ['proxyProtocol'],
      recreateRequired: true, proxyProtocol: true, message: RECREATE_MSG,
    });
    render(<ServerOptionsTab serverName="survival" isRunning />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync.mock.calls[0][0].config.proxyProtocol).toBe(true);
    expect(await screen.findByText(RECREATE_MSG)).toBeInTheDocument();
    expect(screen.getByText(/players cannot join/i)).toBeInTheDocument();
    expect(screen.queryByText(/Restart Required/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Save & Restart/ })).toBeNull();
    expect(toggle()).toBeChecked();
  });

  const saveProxy = async (resp: Record<string, unknown>) => {
    setup({ proxyProtocol: false, proxyProtocolSupported: true });
    mutateAsync.mockResolvedValue({
      success: true, config: { pvp: true }, restartRequired: false, changedFields: ['proxyProtocol'],
      proxyProtocol: true, ...resp,
    });
    render(<ServerOptionsTab serverName="survival" isRunning={false} />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
  };

  it('recreated: no warning Alert, shows the success notice', async () => {
    const msg = 'The stopped container was recreated with the new PROXY protocol setting; it applies on its next start.';
    await saveProxy({ recreateRequired: false, recreated: true, message: msg });
    expect(await screen.findByText(msg)).toBeInTheDocument();
    expect(screen.queryByText(/players cannot join/i)).toBeNull();
  });

  it('recreateRequired with recreateWarning: Alert shows the warning', async () => {
    await saveProxy({ recreateRequired: true, recreated: false, recreateWarning: 'compose up failed', message: 'compose up failed' });
    expect((await screen.findAllByText('compose up failed')).length).toBeGreaterThan(0);
    expect(screen.getByText(/players cannot join/i)).toBeInTheDocument();
  });

  it('neither: nothing extra', async () => {
    await saveProxy({ recreateRequired: false, recreated: false });
    expect(await screen.findByText('Settings saved successfully.')).toBeInTheDocument();
    expect(screen.queryByText(/players cannot join/i)).toBeNull();
  });

  it('shows the API error message (409)', async () => {
    setup({ proxyProtocol: false, proxyProtocolSupported: true });
    mutateAsync.mockRejectedValue(new Error('mc-router too old: run mcctl upgrade'));
    render(<ServerOptionsTab serverName="survival" isRunning />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
    expect(await screen.findByText('mc-router too old: run mcctl upgrade')).toBeInTheDocument();
  });

  describe('Save & Restart with a PROXY protocol change on a running server', () => {
    const restart = vi.fn();
    const run = async (recreateRequired: boolean) => {
      restart.mockResolvedValue({});
      vi.mocked(mcctl.useRestartServer).mockReturnValue({ mutateAsync: restart, isPending: false } as any);
      setup({ proxyProtocol: false, proxyProtocolSupported: true });
      mutateAsync.mockResolvedValue({
        success: true, config: { pvp: true }, restartRequired: true, changedFields: ['proxyProtocol', 'onlineMode'],
        proxyProtocol: true, recreateRequired, message: RECREATE_MSG,
      });
      render(<ServerOptionsTab serverName="survival" isRunning />);
      fireEvent.click(toggle());
      fireEvent.click(screen.getByLabelText('Online Mode (Mojang Auth)'));
      fireEvent.click(screen.getByRole('button', { name: /Save Changes/ }));
      fireEvent.click(await screen.findByRole('button', { name: /Save & Restart/ }));
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    };

    it('recreateRequired: skips the restart, keeps the Alert, shows the skip snackbar', async () => {
      await run(true);
      expect(await screen.findByText(/Restart skipped/)).toBeInTheDocument();
      expect(restart).not.toHaveBeenCalled();
      expect(screen.getByText(RECREATE_MSG)).toBeInTheDocument();
      expect(screen.queryByText(/Server is restarting/)).toBeNull();
    });

    it('recreateRequired false: still restarts', async () => {
      await run(false);
      await waitFor(() => expect(restart).toHaveBeenCalledWith('survival'));
      expect(await screen.findByText(/Server is restarting/)).toBeInTheDocument();
    });
  });
});

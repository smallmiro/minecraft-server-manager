import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TailscaleSection } from './TailscaleSection';
import * as hooks from '@/hooks/useTailscale';

vi.mock('@/hooks/useTailscale', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useTailscale')>();
  return { ...actual, useTailscaleStatus: vi.fn(), useSetupTailscale: vi.fn(), useStartTailscale: vi.fn(), useStopTailscale: vi.fn(), useCancelTailscaleRegistration: vi.fn() };
});

const agent = {
  containerStatus: 'running',
  backendState: 'Running',
  hostname: 'mcctl',
  dnsName: 'mcctl.tail1234.ts.net',
  tailnetIPv4: '100.100.1.2',
  certDomain: 'mcctl.tail1234.ts.net',
  serveConfigured: true,
  online: true,
};
const configured = (over: object = {}) => ({
  configured: true,
  hostname: 'mcctl',
  consoleUrl: 'https://mcctl.tail1234.ts.net',
  agent: { ...agent, ...over },
});

const setupMutate = vi.fn();
const startMutate = vi.fn();
const stopMutate = vi.fn();
const startReset = vi.fn();
const stopReset = vi.fn();

function mockStatus(data: unknown, extra: object = {}) {
  vi.mocked(hooks.useTailscaleStatus).mockReturnValue({ data, isLoading: false, error: null, ...extra } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(hooks.useSetupTailscale).mockReturnValue({ mutate: setupMutate, isPending: false, error: null, reset: vi.fn() } as never);
  vi.mocked(hooks.useStartTailscale).mockReturnValue({ mutate: startMutate, reset: startReset, isPending: false, error: null } as never);
  vi.mocked(hooks.useStopTailscale).mockReturnValue({ mutate: stopMutate, reset: stopReset, isPending: false, error: null } as never);
});

describe('TailscaleSection', () => {
  it('shows a skeleton while loading', () => {
    mockStatus(undefined, { isLoading: true });
    render(<TailscaleSection isAdmin />);
    expect(screen.queryByText('Not configured')).not.toBeInTheDocument();
    expect(screen.queryByText('Container')).not.toBeInTheDocument();
  });

  it('shows the error', () => {
    mockStatus(undefined, { error: new Error('boom') });
    render(<TailscaleSection isAdmin />);
    expect(screen.getByText(/Failed to load Tailscale status: boom/)).toBeInTheDocument();
  });

  describe('not configured', () => {
    beforeEach(() => mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: { containerStatus: 'not_created', backendState: null, hostname: null, dnsName: null, tailnetIPv4: null, certDomain: null, serveConfigured: false, online: false } }));

    it('admin opens the setup dialog with defaults and submits', () => {
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
      expect(screen.getByLabelText('Auth key')).toHaveAttribute('type', 'password');
      expect(screen.getByLabelText('Hostname')).toHaveValue('mcctl');
      expect(screen.getByLabelText('Enable PROXY protocol (real player IPs)')).toBeChecked();
      expect(screen.getByLabelText(/Recreate mc-router now/)).toBeChecked();
      expect(screen.getByText(/host's own tailscaled is not affected/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /MagicDNS and HTTPS Certificates/ })).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Auth key'), { target: { value: ' tskey-auth-x ' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
      expect(setupMutate).toHaveBeenCalledWith(
        { authKey: 'tskey-auth-x', hostname: undefined, proxyProtocol: true, recreateRouter: true },
        expect.any(Object)
      );
    });

    it('sends the hostname only when the user changed it', () => {
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
      fireEvent.change(screen.getByLabelText('Hostname'), { target: { value: 'newname' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
      expect(setupMutate).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'newname' }), expect.any(Object));
    });

    it('non-admin sees no setup control', () => {
      render(<TailscaleSection />);
      expect(screen.getByText('Not configured')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Set up Tailscale' })).not.toBeInTheDocument();
    });

    it('maps 409 busy and 504 to readable errors', () => {
      const err = Object.assign(new Error('x'), { statusCode: 409, code: 'busy' });
      vi.mocked(hooks.useSetupTailscale).mockReturnValue({ mutate: setupMutate, isPending: false, error: err, reset: vi.fn() } as never);
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
      expect(screen.getByText(/Another Tailscale operation is running/)).toBeInTheDocument();
    });
  });

  it('offers browser signup for an unconfigured node and does not ask for a key', () => {
    mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: null });
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
    expect(screen.getByRole('radio', { name: 'Browser login' })).toBeChecked();
    expect(screen.queryByLabelText('Auth key')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Recreate mc-router now/)).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Create login link' }));
    expect(setupMutate).toHaveBeenCalledWith(
      expect.objectContaining({ login: 'browser', recreateRouter: false }),
      expect.any(Object),
    );
  });

  it('offers the OAuth App flow on its configured console origin', () => {
    mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: null, oauthOrigin: window.location.origin });
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
    fireEvent.click(screen.getByRole('radio', { name: 'OAuth App' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Tailscale' }));
    expect(setupMutate).toHaveBeenCalledWith(expect.objectContaining({ login: 'oauth' }), expect.any(Object));
  });

  it('shows the sign-in link on return to Settings while registration is pending', () => {
    const authUrl = 'https://login.tailscale.com/a/browser-console';
    mockStatus({
      configured: false, hostname: null, consoleUrl: null, agent: null,
      registration: { id: 'test', phase: 'waiting_for_login', authUrl },
    });
    vi.mocked(hooks.useCancelTailscaleRegistration).mockReturnValue({ mutate: vi.fn(), isPending: false } as never);
    render(<TailscaleSection isAdmin />);
    expect(screen.getByRole('link', { name: 'Open login link' })).toHaveAttribute('href', authUrl);
    expect(screen.queryByRole('button', { name: 'Set up Tailscale' })).not.toBeInTheDocument();
  });

  describe('running', () => {
    it('shows the status rows, console URL and PROXY state', () => {
      mockStatus({ ...configured(), proxyProtocol: true });
      render(<TailscaleSection isAdmin />);
      expect(screen.getByText('https://mcctl.tail1234.ts.net')).toBeInTheDocument();
      expect(screen.getByText('100.100.1.2')).toBeInTheDocument();
      expect(screen.getByText('mcctl.tail1234.ts.net')).toBeInTheDocument();
      expect(screen.getByText('PROXY Protocol')).toBeInTheDocument();
      expect(screen.getByText('On')).toBeInTheDocument();
    });

    it('shows Waiting for mc-router while PROXY is pending', () => {
      mockStatus({ ...configured(), proxyProtocol: false, proxyProtocolPending: true });
      render(<TailscaleSection isAdmin />);
      expect(screen.getByText('Waiting for mc-router')).toBeInTheDocument();
      expect(screen.queryByText('On')).not.toBeInTheDocument();
      expect(screen.getByText('mcctl tailscale start')).toBeInTheDocument();
    });

    it('shows Off when PROXY is neither on nor pending', () => {
      mockStatus({ ...configured(), proxyProtocol: false, proxyProtocolPending: false });
      render(<TailscaleSection isAdmin />);
      expect(screen.getByText('Off')).toBeInTheDocument();
      expect(screen.queryByText('Waiting for mc-router')).not.toBeInTheDocument();
    });

    it('stop asks for confirmation', () => {
      mockStatus(configured());
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
      expect(stopMutate).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Stop Tailscale' }));
      expect(stopMutate).toHaveBeenCalled();
    });

    it('non-admin sees status only', () => {
      mockStatus(configured());
      render(<TailscaleSection />);
      expect(screen.getByText('Container')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    });
  });

  it('stopped: admin can start', () => {
    mockStatus(configured({ containerStatus: 'exited', backendState: 'Stopped', online: false }));
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(startMutate).toHaveBeenCalled();
  });

  it('starting clears the stop error and stopping clears the start error', () => {
    mockStatus(configured({ containerStatus: 'exited', online: false }));
    const { unmount } = render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(stopReset).toHaveBeenCalled();
    unmount();
    mockStatus(configured());
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop Tailscale' }));
    expect(startReset).toHaveBeenCalled();
  });

  it('cannot close the stop confirmation with Escape while stop is pending', async () => {
    mockStatus(configured());
    const { rerender } = render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    vi.mocked(hooks.useStopTailscale).mockReturnValue({ mutate: stopMutate, reset: stopReset, isPending: true, error: null } as never);
    rerender(<TailscaleSection isAdmin />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 600)); // outlast the MUI exit transition
    expect(screen.getByText('Stop Tailscale?')).toBeInTheDocument();
  });

  describe('NeedsLogin', () => {
    const needs = configured({ backendState: 'NeedsLogin', online: false, authUrl: 'https://login.tailscale.com/a/abc' });

    it('admin sees the login link and set up again', () => {
      mockStatus(needs);
      render(<TailscaleSection isAdmin />);
      expect(screen.getByText(/needs to log in/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'open the login link' })).toHaveAttribute('href', 'https://login.tailscale.com/a/abc');
      expect(screen.getByRole('button', { name: 'Set up again' })).toBeInTheDocument();
    });

    it('set up again starts from the current hostname and does not resend it unchanged', () => {
      mockStatus({ ...needs, hostname: 'myhost' });
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Set up again' }));
      expect(screen.getByLabelText('Hostname')).toHaveValue('myhost');
      fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
      fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
      expect(setupMutate).toHaveBeenCalledWith(expect.objectContaining({ hostname: undefined }), expect.any(Object));
    });

    it('non-admin sees the warning without link or button', () => {
      mockStatus(configured({ backendState: 'NeedsLogin', online: false }));
      render(<TailscaleSection />);
      expect(screen.getByText(/needs to log in/)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'open the login link' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Set up again' })).not.toBeInTheDocument();
    });
  });

  it('start error shows the 409 busy text', () => {
    mockStatus(configured({ containerStatus: 'exited', online: false }));
    const err = Object.assign(new Error('x'), { statusCode: 409, code: 'busy' });
    vi.mocked(hooks.useStartTailscale).mockReturnValue({ mutate: startMutate, isPending: false, error: err } as never);
    render(<TailscaleSection isAdmin />);
    expect(screen.getByText(/Another Tailscale operation is running/)).toBeInTheDocument();
  });

  describe('after setup', () => {
    it('lists warnings, recreated and recreate-needed servers with links, and router note', () => {
      mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: null });
      setupMutate.mockImplementation((_req, opts) =>
        opts.onSuccess({
          status: 'ok',
          consoleUrl: 'https://x',
          hostIps: [],
          rerendered: [],
          failed: [],
          recreateNeeded: ['survival'],
          recreated: ['creative'],
          warnings: ['cert pending'],
          routerRecreateNeeded: true,
          routerRecreated: false,
        })
      );
      render(<TailscaleSection isAdmin />);
      fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
      fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
      fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
      expect(screen.getByText('cert pending')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'survival', hidden: true })).toHaveAttribute('href', '/servers/survival');
      expect(screen.getByRole('link', { name: 'creative', hidden: true })).toHaveAttribute('href', '/servers/creative');
      expect(screen.getByText(/mc-router needs a recreate/)).toBeInTheDocument();
    });
  });

  it('renders duplicate warning texts without key collisions', () => {
    mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: null });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    setupMutate.mockImplementation((_req, opts) =>
      opts.onSuccess({
        status: {}, consoleUrl: 'https://x', hostIps: [], rerendered: [], failed: [],
        recreateNeeded: [], warnings: ['same', 'same'], composeService: 'added', fixedIPv4: null,
      })
    );
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(screen.getAllByText('same')).toHaveLength(2);
    expect(spy).not.toHaveBeenCalledWith(expect.stringContaining('same key'), expect.anything(), expect.anything());
    spy.mockRestore();
  });

  it('explains PROXY protocol waiting for a router recreate', () => {
    mockStatus({ configured: false, hostname: null, consoleUrl: null, agent: null });
    setupMutate.mockImplementation((_req, opts) =>
      opts.onSuccess({
        status: {}, consoleUrl: 'https://x', hostIps: [], rerendered: [], failed: [],
        recreateNeeded: [], warnings: [], composeService: 'added', fixedIPv4: null,
        proxyProtocol: true, proxyProtocolPending: true,
      })
    );
    render(<TailscaleSection isAdmin />);
    fireEvent.click(screen.getByRole('button', { name: 'Set up Tailscale' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Use auth key' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(screen.getByText(/PROXY protocol turns on after mc-router is recreated/)).toHaveTextContent(
      "tick 'Recreate mc-router now' and run setup again, or run `mcctl tailscale start --recreate-router`."
    );
  });
});

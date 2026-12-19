'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableRow from '@mui/material/TableRow';
import TableCell from '@mui/material/TableCell';
import Skeleton from '@mui/material/Skeleton';
import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import DialogContentText from '@mui/material/DialogContentText';
import TextField from '@mui/material/TextField';
import FormControlLabel from '@mui/material/FormControlLabel';
import Checkbox from '@mui/material/Checkbox';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import VpnLockIcon from '@mui/icons-material/VpnLock';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StopIcon from '@mui/icons-material/Stop';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { CopyButton } from '@/components/common';
import {
  useTailscaleStatus,
  useCancelTailscaleRegistration,
  registrationInProgress,
  useSetupTailscale,
  useStartTailscale,
  useStopTailscale,
  type TailscaleError,
} from '@/hooks/useTailscale';
import type { TailscaleRegistration, TailscaleSetupResult } from '@/ports/api/IMcctlApiClient';

const cellLabelSx = { fontWeight: 500, color: 'text.secondary', border: 0, width: '40%', py: 1 } as const;
const cellValueSx = { border: 0, py: 1 } as const;

/** Human text for the statuses the API documents; falls back to the server message. */
export function tailscaleErrorText(error: TailscaleError): string {
  switch (error.statusCode) {
    case 409:
      return error.code === 'busy'
        ? 'Another Tailscale operation is running. Try again in a moment.'
        : error.message;
    case 504:
      return `Tailscale login timed out. ${error.message}`;
    default:
      return error.message || 'Action failed';
  }
}

function Title() {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
      <VpnLockIcon color="primary" />
      <Typography variant="h6" component="h2">
        Remote Access (Tailscale)
      </Typography>
    </Box>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <TableRow>
      <TableCell sx={cellLabelSx}>{label}</TableCell>
      <TableCell sx={cellValueSx}>{children}</TableCell>
    </TableRow>
  );
}

function Mono({ value }: { value: string | null | undefined }) {
  if (!value) return <>-</>;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
        {value}
      </Typography>
      <CopyButton text={value} />
    </Box>
  );
}

function SetupDialog({
  open,
  onClose,
  onDone,
  currentHostname,
  defaultProxyProtocol = true,
  editing = false,
  oauthEnabled = false,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (r: TailscaleSetupResult) => void;
  currentHostname?: string | null;
  defaultProxyProtocol?: boolean;
  editing?: boolean;
  oauthEnabled?: boolean;
}) {
  const setup = useSetupTailscale();
  const [authKey, setAuthKey] = useState('');
  const initialMode = editing ? 'key' : 'browser';
  const [login, setLogin] = useState<'key' | 'browser' | 'oauth'>(initialMode);
  // null = untouched: shown as the current hostname (else mcctl) and left out of the request
  const [editedHostname, setHostname] = useState<string | null>(null);
  const hostname = editedHostname ?? (currentHostname || 'mcctl');
  const [proxyOverride, setProxyProtocol] = useState<boolean>();
  const proxyProtocol = proxyOverride ?? defaultProxyProtocol;
  const [recreateOverride, setRecreateRouter] = useState<boolean>();
  const recreateRouter = recreateOverride ?? (login === 'key');

  const close = () => {
    setLogin(initialMode);
    setAuthKey('');
    setHostname(null);
    setProxyProtocol(undefined);
    setRecreateRouter(undefined);
    setup.reset();
    onClose();
  };

  const submit = () => {
    setup.mutate(
      {
        ...(login === 'key' ? { authKey: authKey.trim() || undefined } : { login }),
        hostname: editedHostname?.trim() || undefined, proxyProtocol, recreateRouter,
      },
      {
        onSuccess: (result) => {
          if ('authorizeUrl' in result) {
            window.location.assign(result.authorizeUrl);
            return;
          }
          if (!('id' in result)) onDone(result);
          close();
        },
      }
    );
  };

  return (
    <Dialog open={open} onClose={setup.isPending ? undefined : close} fullWidth maxWidth="sm" aria-labelledby="ts-setup-title">
      <DialogTitle id="ts-setup-title">Set up Tailscale</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ mb: 2 }}>
          <Typography variant="body2" fontWeight={500} sx={{ mb: 0.5 }}>
            Before you start, in the Tailscale admin console:
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            <li>
              <a href="https://login.tailscale.com/admin/dns" target="_blank" rel="noopener noreferrer">
                Enable MagicDNS and HTTPS Certificates
              </a>
            </li>
            {login === 'key' && <li>
              Create an{' '}
              <a href="https://login.tailscale.com/admin/settings/keys" target="_blank" rel="noopener noreferrer">
                auth key
              </a>{' '}
              (a tagged key is recommended)
            </li>}
          </Box>
          <Typography variant="body2" sx={{ mt: 1 }}>
            This starts a separate Tailscale container. The host&apos;s own tailscaled is not affected.
          </Typography>
        </Alert>
        {setup.error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {tailscaleErrorText(setup.error)}
          </Alert>
        )}
        <RadioGroup
          row
          aria-label="Authentication method"
          value={login}
          onChange={(_event, value) => setLogin(value as typeof login)}
        >
          {!editing && <FormControlLabel value="browser" control={<Radio />} label="Browser login" disabled={setup.isPending} />}
          <FormControlLabel value="key" control={<Radio />} label="Use auth key" disabled={setup.isPending} />
          {!editing && oauthEnabled && <FormControlLabel value="oauth" control={<Radio />} label="OAuth App" disabled={setup.isPending} />}
        </RadioGroup>
        {login === 'key' && (
          <TextField
            label="Auth key"
            type="password"
            autoComplete="off"
            fullWidth
            size="small"
            margin="dense"
            value={authKey}
            onChange={(e) => setAuthKey(e.target.value)}
            helperText="tskey-auth-... Used once to join the tailnet; never shown again."
            disabled={setup.isPending}
          />
        )}
        <TextField
          label="Hostname"
          fullWidth
          size="small"
          margin="dense"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          disabled={setup.isPending}
        />
        <FormControlLabel
          control={<Checkbox checked={proxyProtocol} onChange={(e) => setProxyProtocol(e.target.checked)} disabled={setup.isPending} />}
          label="Enable PROXY protocol (real player IPs)"
        />
        <FormControlLabel
          control={<Checkbox checked={recreateRouter} onChange={(e) => setRecreateRouter(e.target.checked)} disabled={setup.isPending} />}
          label="Recreate mc-router now (players are dropped for a few seconds)"
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={setup.isPending}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={setup.isPending}
          startIcon={setup.isPending ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          {setup.isPending ? 'Setting up...' : login === 'browser' ? 'Create login link' : login === 'oauth' ? 'Continue to Tailscale' : 'Set up'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ResultAlerts({ result, onDismiss }: { result: TailscaleSetupResult; onDismiss: () => void }) {
  const recreated = result.recreated ?? [];
  const links = (names: string[]) =>
    names.map((n, i) => (
      <span key={n}>
        {i > 0 && ', '}
        <Link href={`/servers/${encodeURIComponent(n)}`}>{n}</Link>
      </span>
    ));
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 2 }}>
      <Alert severity="success" onClose={onDismiss}>
        Tailscale is set up.
        {result.status?.certDomain && result.status.serveConfigured && (
          <>
            <Button component="a" href={result.consoleUrl} target="_blank" rel="noopener noreferrer">Open console</Button>
            <CopyButton text={result.consoleUrl} />
          </>
        )}
      </Alert>
      {result.warnings.map((w, i) => (
        <Alert severity="warning" key={i}>
          {w}
        </Alert>
      ))}
      {result.failed.length > 0 && (
        <Alert severity="error">
          Failed to update: {result.failed.map((f) => `${f.server} (${f.reason})`).join(', ')}
        </Alert>
      )}
      {recreated.length > 0 && (
        <Alert severity="info">Recreated without starting: {links(recreated)}</Alert>
      )}
      {result.recreateNeeded.length > 0 && (
        <Alert severity="info">
          Running servers need a recreate to get their Tailscale address: {links(result.recreateNeeded)}
        </Alert>
      )}
      {result.proxyProtocolPending && (
        <Alert severity="info">
          PROXY protocol turns on after mc-router is recreated: tick &apos;Recreate mc-router now&apos; and run setup
          again, or run `mcctl tailscale start --recreate-router`.
        </Alert>
      )}
      {result.routerRecreateNeeded && !result.routerRecreated && (
        <Alert severity="warning">mc-router needs a recreate to pick up the change (Routing page → Restart Router).</Alert>
      )}
    </Box>
  );
}

function RegistrationAlerts({ registration, dismiss }: { registration: TailscaleRegistration; dismiss: () => void }) {
  const cancel = useCancelTailscaleRegistration();
  if (registration.result) {
    return <ResultAlerts result={registration.result} onDismiss={dismiss} />;
  }
  if (!registrationInProgress(registration)) {
    return (
      <Alert severity={registration.phase === 'failed' ? 'error' : 'info'} onClose={dismiss} sx={{ mb: 2 }}>
        {registration.message ?? 'Tailscale registration ended'}
      </Alert>
    );
  }

  return (
    <Alert severity="info" sx={{ mb: 2 }}>
      {registration.phase === 'waiting_for_approval' ? (
        <Button component="a" href="https://login.tailscale.com/admin/machines" target="_blank" rel="noopener noreferrer">
          Approve the device in Tailscale
        </Button>
      ) : registration.authUrl ? (
        <>
          <Typography variant="body2">Waiting for Tailscale login</Typography>
          <Button component="a" href={registration.authUrl} target="_blank" rel="noopener noreferrer">
            Open login link
          </Button>
          <CopyButton text={registration.authUrl} />
        </>
      ) : 'Preparing the Tailscale sidecar…'}
      <Button onClick={() => cancel.mutate(registration.id)} disabled={cancel.isPending}>
        Cancel login
      </Button>
      {cancel.error && <Typography variant="body2">{tailscaleErrorText(cancel.error)}</Typography>}
    </Alert>
  );
}

export function TailscaleSection({ isAdmin = false }: { isAdmin?: boolean }) {
  const { data, isLoading, error } = useTailscaleStatus();
  const start = useStartTailscale();
  const stop = useStopTailscale();
  const [setupOpen, setSetupOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [result, setResult] = useState<TailscaleSetupResult | null>(null);
  const [dismissedRegistration, setDismissedRegistration] = useState<string>();
  const [oauthNotice, setOAuthNotice] = useState<string>();
  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get('tailscaleOAuth');
    if (status === 'denied') setOAuthNotice('Tailscale consent was declined. Choose a sign-in method to try again.');
    if (status === 'invalid') setOAuthNotice('Tailscale consent expired or belongs to a different session. Start again.');
    if (status === 'failed') setOAuthNotice('Tailscale could not complete OAuth sign-in. Try again or use another method.');
    if (status) {
      url.searchParams.delete('tailscaleOAuth');
      window.history.replaceState(window.history.state, '', url);
    }
  }, []);
  const oauthEnabled = Boolean(data?.oauthOrigin && data.oauthOrigin === window.location.origin);
  const oauthFeedback = oauthNotice && (
    <Alert severity="info" onClose={() => setOAuthNotice(undefined)} sx={{ mb: 2 }}>{oauthNotice}</Alert>
  );

  if (error) {
    return (
      <Card>
        <CardContent>
          <Title />
          <Alert severity="error">Failed to load Tailscale status: {error.message}</Alert>
        </CardContent>
      </Card>
    );
  }

  if (isLoading || !data) {
    return (
      <Card>
        <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <Skeleton variant="circular" width={24} height={24} />
            <Skeleton variant="text" width="40%" height={32} />
          </Box>
          {[0, 1].map((i) => (
            <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.75 }}>
              <Skeleton variant="text" width="35%" />
              <Skeleton variant="text" width="40%" />
            </Box>
          ))}
        </CardContent>
      </Card>
    );
  }

  const registration = isAdmin && data.registration?.id !== dismissedRegistration ? data.registration : undefined;
  const registering = registrationInProgress(registration);
  const registrationAlerts = registration && (
    <RegistrationAlerts registration={registration} dismiss={() => setDismissedRegistration(registration.id)} />
  );

  if (!data.configured) {
    return (
      <Card>
        <CardContent>
          <Title />
          <Alert severity="info" sx={{ mb: isAdmin ? 2 : 0 }}>
            <Typography variant="body2" fontWeight={500} sx={{ mb: 0.5 }}>
              Not configured
            </Typography>
            <Typography variant="body2" color="text.secondary">
              The Tailscale sidecar is not set up. It gives this console an HTTPS address on your tailnet and lets
              tailnet players connect.
            </Typography>
          </Alert>
          {result && <ResultAlerts result={result} onDismiss={() => setResult(null)} />}
          {registrationAlerts}
          {oauthFeedback}
          {isAdmin && !registering && (
            <Button variant="contained" size="small" onClick={() => setSetupOpen(true)} sx={{ fontSize: 12 }}>
              Set up Tailscale
            </Button>
          )}
          <SetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} onDone={setResult} currentHostname={data.hostname} oauthEnabled={oauthEnabled} />
        </CardContent>
      </Card>
    );
  }

  const { agent, proxyProtocol, proxyProtocolPending } = data;
  const isRunning = agent?.containerStatus === 'running';
  const needsLogin = agent?.backendState === 'NeedsLogin';
  const pending = start.isPending || stop.isPending;
  const actionError = start.error || stop.error;

  const confirmStop = () => {
    start.reset();
    stop.mutate(undefined, { onSettled: () => setStopOpen(false) });
  };

  return (
    <Card>
      <CardContent>
        <Title />
        {result && <ResultAlerts result={result} onDismiss={() => setResult(null)} />}
        {actionError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {tailscaleErrorText(actionError)}
          </Alert>
        )}
        {registrationAlerts}
        {oauthFeedback}
        {needsLogin && !registering && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            The node needs to log in to the tailnet. Set up again with a valid auth key
            {isAdmin && agent?.authUrl ? (
              <>
                {' '}
                or{' '}
                <a href={agent.authUrl} target="_blank" rel="noopener noreferrer">
                  open the login link
                </a>
              </>
            ) : null}
            .
          </Alert>
        )}
        {isAdmin && !registering && (
          <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
            {isRunning ? (
              <Button
                variant="outlined"
                size="small"
                color="error"
                startIcon={stop.isPending ? <CircularProgress size={16} /> : <StopIcon />}
                onClick={() => setStopOpen(true)}
                disabled={pending}
                sx={{ fontSize: 12 }}
              >
                {stop.isPending ? 'Stopping...' : 'Stop'}
              </Button>
            ) : (
              <Button
                variant="contained"
                size="small"
                color="success"
                startIcon={start.isPending ? <CircularProgress size={16} color="inherit" /> : <PlayArrowIcon />}
                onClick={() => {
                  stop.reset();
                  start.mutate();
                }}
                disabled={pending}
                sx={{ fontSize: 12 }}
              >
                {start.isPending ? 'Starting...' : 'Start'}
              </Button>
            )}
            <Button variant="outlined" size="small" onClick={() => setSetupOpen(true)} disabled={pending}>
              {needsLogin ? 'Set up again' : 'Edit Tailscale settings'}
            </Button>
            <Button
              component="a"
              href="https://login.tailscale.com/admin/machines"
              target="_blank"
              rel="noopener noreferrer"
              size="small"
              startIcon={<OpenInNewIcon />}
              sx={{ fontSize: 12 }}
            >
              Tailnet Admin
            </Button>
          </Box>
        )}
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableBody>
              <Row label="Container">
                <Chip
                  label={agent?.containerStatus ?? 'unknown'}
                  size="small"
                  color={isRunning ? 'success' : 'default'}
                  variant="outlined"
                />
              </Row>
              <Row label="Backend State">
                <Chip
                  label={agent?.backendState ?? 'unknown'}
                  size="small"
                  color={agent?.backendState === 'Running' ? 'success' : needsLogin ? 'warning' : 'default'}
                  variant="outlined"
                />
              </Row>
              <Row label="Node">{agent?.hostname ?? data.hostname ?? '-'}</Row>
              <Row label="Tailnet IPv4">
                <Mono value={agent?.tailnetIPv4} />
              </Row>
              <Row label="MagicDNS Name">
                <Mono value={agent?.dnsName} />
              </Row>
              <Row label="Console URL">
                <Mono value={data.consoleUrl} />
              </Row>
              {proxyProtocol !== undefined && (
                <Row label="PROXY Protocol">
                  {proxyProtocol ? 'On' : proxyProtocolPending ? 'Waiting for mc-router' : 'Off'}
                </Row>
              )}
            </TableBody>
          </Table>
        </Box>
        {isAdmin && data.routing && (
          <Box component="details" sx={{ mt: 1 }}>
            <Box component="summary">Network details</Box>
            <Table size="small">
              <TableBody>
                <Row label="Docker address"><Mono value={data.routing.dockerIPv4} /></Row>
                <Row label="Trusted proxies"><Mono value={data.routing.trustedProxies} /></Row>
              </TableBody>
            </Table>
          </Box>
        )}
        {isAdmin && !proxyProtocol && proxyProtocolPending && (
          <Alert severity="info" sx={{ mt: 2 }}>
            PROXY protocol is not active yet. Run <code>mcctl tailscale start</code>: it turns it on or says what mc-router needs.
          </Alert>
        )}
      </CardContent>
      {isAdmin && (
        <SetupDialog
          open={setupOpen}
          onClose={() => setSetupOpen(false)}
          onDone={setResult}
          currentHostname={data.hostname}
          defaultProxyProtocol={proxyProtocol === undefined ? true : proxyProtocol || proxyProtocolPending}
          editing={!needsLogin}
          oauthEnabled={oauthEnabled}
        />
      )}
      <Dialog open={stopOpen} onClose={stop.isPending ? undefined : () => setStopOpen(false)} aria-labelledby="ts-stop-title">
        <DialogTitle id="ts-stop-title">Stop Tailscale?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Players connected over the tailnet are disconnected, and the HTTPS console address stops working until the
            sidecar is started again.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStopOpen(false)} disabled={stop.isPending}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={confirmStop} disabled={stop.isPending}>
            Stop Tailscale
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}

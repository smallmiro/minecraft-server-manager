'use client';

import { useState } from 'react';
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, Skeleton, Stack, Typography,
} from '@mui/material';
import { useCluster } from '@/hooks/useCluster';
import { useMapStatus } from '@/hooks/useMcctl';
import { useWorldJobs } from '@/hooks/useWorldJobs';
import type { WorldJobRequest } from '@/ports/api/IMcctlApiClient';

function newId() {
  // getRandomValues also works when the console is served over a private LAN.
  return 'job-' + Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

function JobDialog({ request, close, submit }: {
  request: WorldJobRequest;
  close: () => void;
  submit: (request: WorldJobRequest) => void;
}) {
  const [stop, setStop] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const restore = request.action === 'restore';
  return (
    <Dialog open onClose={close} aria-labelledby="job-title">
      <DialogTitle id="job-title">{request.world} · {request.action}</DialogTitle>
      <DialogContent sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="body2">Job {request.id}</Typography>
        <Typography sx={{ my: 1 }}>
          The world must be offline. The server stays stopped until you or the router starts it.
        </Typography>
        <Stack>
          <FormControlLabel label="Stop the server if it is running"
            control={<Checkbox checked={stop} onChange={(_, value) => setStop(value)} />} />
          {restore && <FormControlLabel label={'Replace ' + request.world + ' with backup ' + request.backupId}
            control={<Checkbox checked={confirm} onChange={(_, value) => setConfirm(value)} />} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Cancel</Button>
        <Button variant="contained" disabled={restore && (!confirm || !request.backupId)}
          onClick={() => submit({ ...request, stop: stop || undefined, confirm: confirm || undefined })}>
          Run job
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ClusterWorldJobs({ world }: { world: string }) {
  const features = useCluster()!.features;
  const map = useMapStatus(world, { enabled: features.blueMap });
  const { history, submit, busy, variables, data, error } = useWorldJobs();
  const [draft, setDraft] = useState<WorldJobRequest>();
  const jobs = history.data?.jobs.filter(job => job.world === world &&
    (job.action === 'map' ? features.blueMap : features.backups)) ?? [];
  return (
    <Stack spacing={1.5}>
      <Divider />
      <Typography component="h3" variant="h6">World jobs</Typography>
      <Stack direction="row" flexWrap="wrap" gap={1}>
        {features.backups && <Button disabled={busy} variant="outlined"
          onClick={() => setDraft({ id: newId(), world, action: 'backup' })}>Back up world</Button>}
        {features.blueMap && <Button disabled={busy} variant="outlined"
          onClick={() => setDraft({ id: newId(), world, action: 'map' })}>Render map</Button>}
        {features.blueMap && map.data?.rendered && (
          <Button href={'/api/worlds/' + encodeURIComponent(world) + '/map/web/index.html'}
            target="_blank" rel="noopener noreferrer">Open map</Button>
        )}
      </Stack>
      {map.error && <Alert severity="warning">Map status unavailable. {map.error.message}</Alert>}
      {busy && <Alert severity="info">Running job {variables?.id}</Alert>}
      {error && <Alert severity="error">{error.message}</Alert>}
      {data && !busy && (
        <Alert severity={data.status === 'failed' ? 'error' : 'success'}>
          {data.message || data.result?.error || data.status}
        </Alert>
      )}
      {history.isLoading && <Skeleton aria-label="Loading jobs" height={48} />}
      {history.error && <Alert severity="error" action={
        <Button color="inherit" onClick={() => history.refetch()}>Retry</Button>
      }>{history.error.message}</Alert>}
      {jobs.map(({ id, action, status, createdAt, result, message, backupId }) => (
        <Stack key={id} sx={{ borderTop: 1, borderColor: 'divider', pt: 1 }} alignItems="flex-start">
          <Typography variant="subtitle2">{action} · {result?.skipped ? 'skipped' : status}</Typography>
          <Typography variant="body2" color="text.secondary">
            {id} · {new Date(createdAt).toLocaleString()}
          </Typography>
          {message && <Typography variant="body2">{message}</Typography>}
          {result?.error && <Typography color="error">{result.error}</Typography>}
          {result?.recovery && <Typography variant="body2">{result.recovery}</Typography>}
          {action === 'backup' && status === 'succeeded' && !result?.skipped && (
            <Button disabled={busy} onClick={() => setDraft({ action: 'restore', world, id: newId(), backupId: id })}>
              Restore backup
            </Button>
          )}
          {(status === 'failed' || status === 'running') && (
            <Button disabled={busy} onClick={() => setDraft({
              id, world, action, backupId, retry: status === 'failed' || undefined,
            })}>{status === 'failed' ? 'Retry job' : 'Resume job'}</Button>
          )}
        </Stack>
      ))}
      {draft && <JobDialog request={draft} close={() => setDraft(undefined)}
        submit={job => { setDraft(undefined); submit(job); }} />}
    </Stack>
  );
}

'use client';

import { useState } from 'react';
import {
  Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, Skeleton, Stack, Typography,
} from '@mui/material';
import { BentoPanel } from '@/components/bento';
import { ClusterWorldJobs } from '@/components/worlds/ClusterWorldJobs';
import { useBackupHistory, useBackupStatus, usePushBackup, useRestoreBackup } from '@/hooks/useMcctl';
import { useSession } from '@/lib/auth-client';
import type { BackupCommit } from '@/ports/api/IMcctlApiClient';
import { BackupScheduleList } from './BackupScheduleList';

export function ClusterBackups({ server }: { server?: { worldName?: string } }) {
  const { data, isPending } = useSession();
  if (isPending) return <Skeleton height={64} />;
  if (data?.user.role !== 'admin') return <Alert severity="info">Only administrators can manage backups.</Alert>;
  if (server) return server.worldName
    ? <ClusterWorldJobs key={server.worldName} world={server.worldName} />
    : <Alert severity="info">No world assigned.</Alert>;
  return <ArchiveOverview />;
}

function ArchiveOverview() {
  const status = useBackupStatus();
  const [stop, setStop] = useState(false);
  const push = usePushBackup();
  const [archive, setArchive] = useState<BackupCommit>();
  const [confirm, setConfirm] = useState(false);
  const restore = useRestoreBackup();
  const pending = push.isPending || restore.isPending;

  if (status.error) return <Alert severity="error" action={
    <Button color="inherit" onClick={() => status.refetch()}>Retry</Button>
  }>{status.error.message}</Alert>;
  if (!status.data) return <Skeleton aria-label="Loading backup status" height={120} />;
  if (!status.data.configured) return <Alert severity="warning">The archive volume is unavailable.</Alert>;
  return (
    <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h4" component="h1">World backups</Typography>
      <Typography>Archives use a persistent volume. Manage storage and retention manually.</Typography>
      <BentoPanel sx={{ p: 2 }}>
        <Stack spacing={1.5} alignItems="flex-start">
          <Typography variant="h6" component="h2">Back up all initialized worlds</Typography>
          <Typography variant="body2">
            Manual and scheduled backups stop all servers. They stay stopped until you or the router starts them.
          </Typography>
          <Button href="/worlds">Manage one world instead</Button>
          <FormControlLabel label="Stop all servers for this backup"
            control={<Checkbox checked={stop} onChange={(_, value) => setStop(value)} />} />
          <Button variant="contained" disabled={pending || !stop} onClick={() => {
            setStop(false);
            restore.reset();
            push.mutate({ stop: true });
          }}>{push.isPending ? 'Backing up…' : 'Back up all worlds'}</Button>
          {push.error && <Alert severity="error">{push.error.message}</Alert>}
          {push.data && <Alert severity={push.data.success ? 'success' : 'error'}>
            {push.data.message || (push.data.success ? 'Backup complete.' : 'Backup failed.')}
          </Alert>}
        </Stack>
      </BentoPanel>
      <BackupScheduleList />
      <ArchiveHistory disabled={pending} select={item => {
        setArchive(item);
        setConfirm(false);
        restore.reset();
        push.reset();
      }} />
      {restore.data && <Alert severity={restore.data.success ? 'success' : 'error'}>
        {restore.data.message || (restore.data.success ? 'Restore complete.' : 'Restore failed.')}
      </Alert>}
      <Dialog open={!!archive} onClose={() => !pending && setArchive(undefined)}>
        <DialogTitle>Restore archive</DialogTitle>
        <DialogContent sx={{ overflowWrap: 'anywhere' }}>
          <Typography>{archive?.message}</Typography>
          <Typography>Stop the server first. Restoring replaces the current world data.</Typography>
          <FormControlLabel label={'Replace the world with ' + archive?.hash}
            control={<Checkbox checked={confirm} onChange={(_, value) => setConfirm(value)} />} />
          {restore.error && <Alert severity="error">{restore.error.message}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={pending} onClick={() => setArchive(undefined)}>Cancel</Button>
          <Button disabled={pending || !confirm} color="error" onClick={() => archive && restore.mutate(
            { commitHash: archive.hash, confirm: true }, { onSuccess: () => setArchive(undefined) },
          )}>Replace world</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

function ArchiveHistory({ disabled, select }: { disabled: boolean; select: (item: BackupCommit) => void }) {
  const history = useBackupHistory();
  if (history.error) return <Alert severity="error" action={
    <Button color="inherit" onClick={() => history.refetch()}>Retry</Button>
  }>{history.error.message}</Alert>;
  if (!history.data) return <Skeleton aria-label="Loading archives" height={64} />;
  return (
    <BentoPanel sx={{ p: 2 }}>
      <Typography variant="h6" component="h2">Recent archives</Typography>
      {!history.data.commits.length && <Typography>No archives yet.</Typography>}
      {history.data.commits.map(item => (
        <Stack key={item.hash} spacing={1} alignItems="flex-start">
          <Divider flexItem />
          <Typography>{item.message}</Typography>
          <Typography variant="body2" color="text.secondary">
            {item.hash} · {new Date(item.date).toLocaleString()}
          </Typography>
          <Button disabled={disabled} onClick={() => select(item)}>Restore archive</Button>
        </Stack>
      ))}
    </BentoPanel>
  );
}

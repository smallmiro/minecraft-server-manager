'use client';

import { useState } from 'react';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
  Alert, Box, Button, FormControl, InputLabel, NativeSelect, Skeleton, Stack, Typography,
} from '@mui/material';
import { BentoPanel } from '@/components/bento';
import { useAssignWorld, useReleaseWorld, useServers, useWorld, useWorlds } from '@/hooks/useMcctl';
import { useCluster } from '@/hooks/useCluster';
import { ClusterWorldJobs } from './ClusterWorldJobs';
import { useSession } from '@/lib/auth-client';
import type { World } from '@/ports/api/IMcctlApiClient';

function assignment(world: World) {
  return world.lockedBy ?? world.servers?.[0];
}

function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <Alert severity="error" action={<Button color="inherit" onClick={retry}>Retry</Button>}>
      {error.message}
    </Alert>
  );
}

function AssignmentControls({ world, refreshing }: { world: World; refreshing: boolean }) {
  const servers = useServers();
  const assign = useAssignWorld();
  const release = useReleaseWorld();
  const [target, setTarget] = useState('');
  const owner = assignment(world);
  const worldName = world.name;
  const pending = refreshing || assign.isPending || release.isPending;
  const stopped = servers.data?.servers.some(s => s.name === (owner || target) && s.status === 'stopped');
  const error = assign.error || release.error;

  if (owner === worldName) {
    return <Typography variant="body2">This is already the default world. Assign a different world to free this claim.</Typography>;
  }
  if (servers.error) return <LoadError error={servers.error} retry={() => servers.refetch()} />;
  if (!servers.data) return <Skeleton aria-label="Loading servers" height={48} />;
  return (
    <Stack spacing={1.5} alignItems="flex-start">
      {owner || world.isLocked ? (
        <>
          <Typography variant="body2">
            {stopped
              ? owner + ' returns to its default world. The released claim stays available.'
              : 'Stop the assigned server before releasing this world.'}
          </Typography>
          <Button variant="outlined" disabled={!owner || !stopped || pending}
            onClick={() => release.mutate({ worldName })}>
            Release world
          </Button>
        </>
      ) : (
        <>
          <FormControl fullWidth variant="standard" sx={{ maxWidth: 480 }}>
            <InputLabel shrink htmlFor="world-target">Target server</InputLabel>
            <NativeSelect value={target} disabled={pending} inputProps={{ id: 'world-target' }}
              onChange={event => { setTarget(event.target.value); assign.reset(); }}>
              <option value="">Choose a stopped server</option>
              {servers.data.servers.map(server => (
                <option key={server.name} value={server.name} disabled={server.status !== 'stopped'}>
                  {server.name} ({server.status})
                </option>
              ))}
            </NativeSelect>
          </FormControl>
          {target && (
            <Typography variant="body2">
              {target} will use {worldName}. Its previous claim stays available.
            </Typography>
          )}
          <Button variant="contained" disabled={!stopped || pending}
            onClick={() => assign.mutate({ worldName, serverName: target })}>
            Assign world
          </Button>
        </>
      )}
      {error && <Alert severity="error">{error.message}</Alert>}
    </Stack>
  );
}

export function ClusterWorldDetails({ worldName }: { worldName: string }) {
  const features = useCluster()?.features;
  const { data: session } = useSession();
  const { data, error, isFetching, refetch } = useWorld(worldName);
  if (error) return <LoadError error={error} retry={() => refetch()} />;
  if (!data) return <Skeleton aria-label="Loading world" variant="rounded" height={120} />;
  const { world } = data;
  const owner = assignment(world);
  return (
    <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
      <Box>
        <Typography variant="subtitle1">{world.name}</Typography>
        <Typography component="code" variant="body2" color="text.secondary">{world.path}</Typography>
        <Typography variant="body2">{owner ? 'Assigned to ' + owner : world.isLocked ? 'Locked' : 'Available'}</Typography>
      </Box>
      {session?.user.role === 'admin'
        ? <AssignmentControls key={owner} world={world} refreshing={isFetching} />
        : <Typography variant="body2">Only administrators can change world assignments.</Typography>}
      {session?.user.role === 'admin' && (features?.backups || features?.blueMap) && (
        <ClusterWorldJobs key={worldName} world={worldName} />
      )}
    </Stack>
  );
}

export function ClusterWorlds() {
  const [selected, setSelected] = useState<string>();
  const { data, error, refetch } = useWorlds();
  return (
    <Stack spacing={2}>
      <Typography variant="h4" component="h1">Worlds</Typography>
      <Typography color="text.secondary">
        Each Kubernetes world uses a persistent volume claim. Stop the server before changing its assignment.
      </Typography>
      {error ? <LoadError error={error} retry={() => refetch()} />
        : !data ? <Skeleton aria-label="Loading worlds" variant="rounded" height={128} />
        : !data.worlds.length ? <Alert severity="info">No worlds yet. Create a server or migrate a world.</Alert>
        : data.worlds.map(world => {
          const open = selected === world.name;
          return (
            <BentoPanel key={world.name} sx={{ p: 2 }}>
              <Button fullWidth aria-expanded={open} onClick={() => setSelected(open ? undefined : world.name)}
                sx={{ justifyContent: 'space-between', gap: 2, textTransform: 'none', overflowWrap: 'anywhere' }}>
                <span>{world.name}</span>
                <Typography variant="body2" color="text.secondary" component="span"
                  sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  {assignment(world) ?? (world.isLocked ? 'Locked' : 'Available')}
                  <ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />
                </Typography>
              </Button>
              {open && <Box sx={{ p: 1 }}><ClusterWorldDetails worldName={world.name} /></Box>}
            </BentoPanel>
          );
        })}
      <BentoPanel component="aside" sx={{ p: 2, overflowWrap: 'anywhere' }}>
        <Typography variant="h6" component="h2">Offline migration</Typography>
        <Typography variant="body2">
          Stop the source server. Have a cluster operator stage an offline copy on a source claim.
          Run this command to inspect the migration plan.
        </Typography>
        <Box component="code" sx={{ display: 'block', my: 1, '& span': { display: 'inline-block' } }}>
          {'mcctl migrate cluster <world> '}
          <span>{'--source-server <source>'}</span>{' '}
          <span>{'--source-claim <claim>'}</span>{' '}
          <span>{'--id <id>'}</span>
        </Box>
        <Typography variant="body2">
          Check the source and destination, then repeat the command with <code>--apply --yes</code>.
        </Typography>
      </BentoPanel>
    </Stack>
  );
}

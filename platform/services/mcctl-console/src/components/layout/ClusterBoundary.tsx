'use client';

import type { ReactNode } from 'react';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { usePathname } from 'next/navigation';
import { Alert, Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import { useApiQuery } from '@/hooks/useApi';
import { ClusterContext } from '@/hooks/useCluster';
import { useServers } from '@/hooks/useMcctl';
import { BentoPanel } from '@/components/bento';
import { ServerOverview } from '@/components/dashboard/ServerOverview';

type Features = RuntimeCapabilities['features'];
const sections: Record<string, keyof Features> = {
  worlds: 'worlds', players: 'players', backups: 'backups', settings: 'platformSettings',
  servers: 'servers', 'audit-logs': 'audit',
};

function Connections({ connections }: Pick<RuntimeCapabilities, 'connections'>) {
  const { routerAddress, gameDomain, tailscale, playit } = connections;
  const rows = [
    ['Router address', routerAddress ?? 'Unspecified'],
    ['Game domain', gameDomain ?? 'Unspecified'],
    ['Tailscale', tailscale.configured ? tailscale.hostname ?? 'Configured' : 'Disabled'],
    ['playit.gg', playit.configured ? 'Configured' : 'Disabled'],
  ];
  return (
    <BentoPanel sx={{ p: { xs: 2, sm: 3 } }}>
      <Typography variant="h6" component="h2">Game connections</Typography>
      <Typography color="text.secondary" variant="body2">
        LAN and enabled tunnels forward to mc-router on TCP 25565. These deployment settings do not verify connectivity.
      </Typography>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' }, gap: 2, mb: 0 }}>
        {rows.map(([label, value]) => (
          <Box key={label} sx={{ minWidth: 0 }}>
            <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
            <Typography component="dd" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
    </BentoPanel>
  );
}

function ClusterServers() {
  const { data, isLoading, isError } = useServers();
  return isError ? <Alert severity="error">Unable to load servers.</Alert>
    : <ServerOverview servers={data?.servers ?? []} isLoading={isLoading} maxItems={8} showViewAll />;
}

export function ClusterBoundary({ children }: { children: ReactNode }) {
  const path = usePathname();
  const local = path.startsWith('/admin/');
  const { data, isError, isLoading, refetch } = useApiQuery<RuntimeCapabilities>(
    ['capabilities'], '/api/capabilities', { enabled: !local, retry: false, staleTime: 30000 },
  );
  // Authentication and grants live in the console, independently of the management API.
  if (local) return children;
  if (isLoading) return <Skeleton aria-label="Loading runtime capabilities" variant="rounded" height={160} />;
  if (isError || data?.runtime !== 'kubernetes' || !data.features || !data.connections?.tailscale || !data.connections.playit) {
    return (
      <Alert severity="error" action={<Button color="inherit" onClick={() => refetch()}>Retry</Button>}>
        Could not load Kubernetes capabilities. Check the management API connection.
      </Alert>
    );
  }
  const feature = sections[path.split('/')[1]];
  if (path.endsWith('/console') && (!data.features.logs || !data.features.rcon)) {
    return <Alert severity="info">The server console requires log streaming and RCON support.</Alert>;
  }
  if (feature && !data.features[feature]) {
    return <Alert severity="info">This feature is unavailable on Kubernetes. Manage cluster services through your deployment.</Alert>;
  }
  return (
    <ClusterContext.Provider value={data}>
      {path === '/dashboard' || path === '/routing' ? (
        <Stack spacing={2.5}>
          <Typography variant="h4" component="h1">{path === '/dashboard' ? 'Dashboard' : 'Routing'}</Typography>
          <Typography color="text.secondary">
            Kubernetes · Manage game servers in Servers and configure hostnames under Options.
            The deployment controls storage, host services and network access.
          </Typography>
          {path === '/dashboard' && data.features.servers && <ClusterServers />}
          <Connections connections={data.connections} />
        </Stack>
      ) : children}
    </ClusterContext.Provider>
  );
}

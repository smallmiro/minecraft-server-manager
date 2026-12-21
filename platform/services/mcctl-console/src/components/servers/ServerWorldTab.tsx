'use client';

import { useCluster } from '@/hooks/useCluster';
import { ClusterWorldDetails } from '../worlds/ClusterWorlds';
import Alert from '@mui/material/Alert';
import { WorldInfoPanel } from '../worlds/WorldInfoPanel';

export interface ServerWorldTabProps {
  serverName: string;
  /** World assigned to the server (LEVEL). */
  worldName?: string;
}

/**
 * "World" tab content for the server detail view (#525).
 * Shows the assigned world's info and live player locations.
 */
export function ServerWorldTab({ serverName, worldName }: ServerWorldTabProps) {
  const cluster = useCluster();
  // Only render the panel when a world is actually assigned. Falling back to
  // the server name fabricates a world that may not exist and surfaces a
  // misleading "Failed to load world info" error.
  if (!worldName) {
    return (
      <Alert severity="info" data-testid="server-world-none">
        No world is assigned to this server.
      </Alert>
    );
  }
  if (cluster) return <ClusterWorldDetails key={worldName} worldName={worldName} />;
  return <WorldInfoPanel worldName={worldName} serverName={serverName} />;
}

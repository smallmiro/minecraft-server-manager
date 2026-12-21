'use client';

import { createContext, useContext } from 'react';
import type { RuntimeCapabilities } from '@minecraft-docker/shared';

// The server layout only mounts the provider after successful cluster discovery.
export const ClusterContext = createContext<RuntimeCapabilities | null>(null);
export const useCluster = () => useContext(ClusterContext);

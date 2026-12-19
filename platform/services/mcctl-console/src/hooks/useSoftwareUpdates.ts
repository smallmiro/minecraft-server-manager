'use client';

import { useQuery } from '@tanstack/react-query';
import type { SoftwareUpdatesResponse } from '@/lib/software-updates';

async function fetchSoftwareUpdates(): Promise<SoftwareUpdatesResponse> {
  const response = await fetch('/api/software-updates', { cache: 'no-store' });
  if (!response.ok) throw new Error('Unable to check software updates');
  return response.json();
}

export function useSoftwareUpdates(enabled = true) {
  return useQuery({
    queryKey: ['software-updates'],
    queryFn: fetchSoftwareUpdates,
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });
}

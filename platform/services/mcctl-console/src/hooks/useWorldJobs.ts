import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorldJob, WorldJobRequest, WorldJobResult } from '@/ports/api/IMcctlApiClient';
import { apiFetch } from './useApi';

const historyKey = ['world-jobs'];

export function useWorldJobs() {
  const client = useQueryClient();
  const history = useQuery({
    queryKey: historyKey,
    queryFn: () => apiFetch<{ jobs: WorldJob[] }>('/api/worlds/jobs/history'),
    refetchInterval: 15000,
  });
  const { data, error, variables, mutate, isPending } = useMutation({
    mutationFn: (request: WorldJobRequest) => apiFetch<WorldJobResult>('/api/worlds/jobs', {
      method: 'POST', body: JSON.stringify(request),
    }),
    retry: false,
    onSettled: result => {
      client.invalidateQueries({ queryKey: historyKey });
      if (result?.status === 'running') return;
      for (const key of ['worlds', 'servers', 'backup-history', 'backup-status']) {
        client.invalidateQueries({ queryKey: [key] });
      }
    },
  });

  // Only continue a submission made on this screen. History never initiates writes.
  useEffect(() => {
    if (data?.status !== 'running' || !variables) return;
    const timer = setTimeout(() => mutate({ ...variables, retry: undefined }), 2000);
    return () => clearTimeout(timer);
  }, [data, variables, mutate]);

  return {
    history, data, error, submit: mutate, variables,
    busy: isPending || data?.status === 'running',
  };
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from './useApi';
import type {
  PlayitActionResponse,
  TailscaleRegistration,
  TailscaleSetupRequest,
  TailscaleSetupResult,
  TailscaleStatus,
  TailscaleSyncResult,
} from '@/ports/api/IMcctlApiClient';

/** Errors from apiFetch carry `statusCode` (409 busy, 400 key, 504 login timeout) and `code`. */
export type TailscaleError = Error & { statusCode?: number; code?: string };

const STATUS_KEY = ['tailscale-status'];

export function registrationInProgress(registration?: TailscaleRegistration): boolean {
  return registration?.phase === 'starting' ||
    registration?.phase === 'waiting_for_login' ||
    registration?.phase === 'waiting_for_approval';
}

/** Poll fast only while the container runs but the node is not online yet (login pending, starting). */
export function tailscalePollInterval(d?: TailscaleStatus): number {
  if (registrationInProgress(d?.registration)) return 2000;
  return d?.configured && d.agent?.containerStatus === 'running' && !d.agent.online ? 5000 : 30000;
}

export function useTailscaleStatus() {
  return useQuery<TailscaleStatus, TailscaleError>({
    queryKey: STATUS_KEY,
    queryFn: () => apiFetch<TailscaleStatus>('/api/tailscale/status'),
    refetchInterval: (query) => tailscalePollInterval(query.state.data),
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: STATUS_KEY });
    qc.invalidateQueries({ queryKey: ['router-status'] });
  };
}

export function useSetupTailscale() {
  const invalidate = useInvalidate();
  return useMutation<TailscaleSetupResult | { id: string } | { authorizeUrl: string }, TailscaleError, TailscaleSetupRequest>({
    mutationFn: (req) =>
      apiFetch<TailscaleSetupResult>('/api/tailscale/setup', { method: 'POST', body: JSON.stringify(req) }),
    onSuccess: invalidate,
  });
}

export function useCancelTailscaleRegistration() {
  const invalidate = useInvalidate();
  return useMutation<{ cancelled: boolean }, TailscaleError, string>({
    mutationFn: (id) => apiFetch(`/api/tailscale/setup/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

export function useStartTailscale() {
  const invalidate = useInvalidate();
  return useMutation<TailscaleSyncResult, TailscaleError, void>({
    mutationFn: () => apiFetch<TailscaleSyncResult>('/api/tailscale/start', { method: 'POST' }),
    onSuccess: invalidate,
  });
}

export function useStopTailscale() {
  const invalidate = useInvalidate();
  return useMutation<PlayitActionResponse, TailscaleError, void>({
    mutationFn: () => apiFetch<PlayitActionResponse>('/api/tailscale/stop', { method: 'POST' }),
    onSuccess: invalidate,
  });
}

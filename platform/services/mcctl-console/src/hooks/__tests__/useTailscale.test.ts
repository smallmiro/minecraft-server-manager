import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { tailscalePollInterval, useTailscaleStatus, useSetupTailscale, useStartTailscale, useStopTailscale } from '../useTailscale';
import * as useApi from '../useApi';

vi.mock('../useApi', () => ({ apiFetch: vi.fn() }));

describe('useTailscale hooks', () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    vi.clearAllMocks();
  });

  it('fetches status', async () => {
    const status = { configured: false, hostname: null, consoleUrl: null, agent: null };
    vi.mocked(useApi.apiFetch).mockResolvedValue(status);
    const { result } = renderHook(() => useTailscaleStatus(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(status);
    expect(useApi.apiFetch).toHaveBeenCalledWith('/api/tailscale/status');
  });

  it('setup posts the JSON body and invalidates status and router', async () => {
    vi.mocked(useApi.apiFetch).mockResolvedValue({ status: 'ok' });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useSetupTailscale(), { wrapper });
    await act(() => result.current.mutateAsync({ authKey: 'k', hostname: 'mcctl' }));
    expect(useApi.apiFetch).toHaveBeenCalledWith('/api/tailscale/setup', {
      method: 'POST',
      body: JSON.stringify({ authKey: 'k', hostname: 'mcctl' }),
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['tailscale-status'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['router-status'] });
  });

  it.each([
    ['start', useStartTailscale],
    ['stop', useStopTailscale],
  ] as const)('%s posts and invalidates status', async (name, hook) => {
    vi.mocked(useApi.apiFetch).mockResolvedValue({});
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => hook() as ReturnType<typeof useStartTailscale>, { wrapper });
    await act(async () => {
      await result.current.mutateAsync();
    });
    expect(useApi.apiFetch).toHaveBeenCalledWith(`/api/tailscale/${name}`, { method: 'POST' });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['tailscale-status'] });
  });

  it('exposes the error status code to the UI', async () => {
    const err = Object.assign(new Error('busy'), { statusCode: 409, code: 'busy' });
    vi.mocked(useApi.apiFetch).mockRejectedValue(err);
    const { result } = renderHook(() => useStartTailscale(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync().catch(() => undefined);
    });
    await waitFor(() => expect((result.current.error as { statusCode?: number }).statusCode).toBe(409));
  });

  describe('tailscalePollInterval', () => {
    const st = (configured: boolean, containerStatus: string, online: boolean) =>
      ({ configured, hostname: null, consoleUrl: null, agent: { containerStatus, online } }) as never;

    it('is 5s only while configured, running and not online', () => {
      expect(tailscalePollInterval(st(true, 'running', false))).toBe(5000);
      expect(tailscalePollInterval(st(true, 'running', true))).toBe(30000);
      expect(tailscalePollInterval(st(true, 'exited', false))).toBe(30000);
      expect(tailscalePollInterval(st(false, 'running', false))).toBe(30000);
      expect(tailscalePollInterval(undefined)).toBe(30000);
    });
  });
});

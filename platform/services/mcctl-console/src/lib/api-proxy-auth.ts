interface ApiProxyAuth {
  headers: Record<string, string>;
  redirect: RequestRedirect;
}

/** Internal mode uses mcctl-api's loopback allowlist instead of an API key. */
export function getApiProxyAuth(target: string): ApiProxyAuth | null {
  const apiKey = process.env.MCCTL_API_KEY;
  if (apiKey) return { headers: { 'X-API-Key': apiKey }, redirect: process.env.MCCTL_RUNTIME === 'kubernetes' ? 'error' : 'follow' };

  let upstream: URL;
  try {
    upstream = new URL(target);
  } catch {
    return null;
  }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(upstream.hostname);
  return loopback ? { headers: {}, redirect: 'error' } : null;
}

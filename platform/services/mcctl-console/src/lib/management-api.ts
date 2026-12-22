/** Server-only configuration shared by JSON, uploads and streaming proxies. */
export function managementApiUrl(): string {
  const configured = process.env.MCCTL_API_URL?.trim();
  if (process.env.MCCTL_RUNTIME !== 'kubernetes') return configured || 'http://localhost:5001';
  const invalid = new Error('Configure the internal management Service URL and API key.');
  if (!configured || !process.env.MCCTL_API_KEY?.trim()) throw invalid;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw invalid;
  }
  if (!['http:', 'https:'].includes(url.protocol) ||
      /^(localhost\.?|127\..*|0\.0\.0\.0|\[::1\])$/.test(url.hostname) ||
      url.username || url.password || url.search || url.hash) throw invalid;
  return url.href.replace(/\/$/, '');
}

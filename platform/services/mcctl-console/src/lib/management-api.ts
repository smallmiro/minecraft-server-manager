export function managementApiUrl(): string {
  return process.env.MCCTL_API_URL || 'http://localhost:5001';
}

import { setTimeout as delay } from 'node:timers/promises';
import type { ManagementApi } from '../infrastructure/adapters/ManagementApi.js';

interface JobReport {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  result?: Record<string, unknown>;
  message?: string;
}

/** Poll by replaying the same idempotent request. A disconnect never releases the PVC lock. */
export async function runClusterJob(api: ManagementApi, input: Record<string, unknown>) {
  const deadline = Date.now() + 30 * 60_000;
  let payload = input;
  do {
    const report = await api.request<JobReport>('/worlds/jobs', 'POST', payload);
    if (payload.retry) { payload = { ...payload }; delete payload.retry; }
    if (report.status === 'succeeded') {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    if (report.status !== 'running') {
      throw new Error(report.message || 'World operation failed. Inspect the Job before retrying.');
    }
    await delay(2000);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the world operation. Resume with the same ID and arguments.');
}

import type { FastifyInstance } from 'fastify';
import type { KubernetesWorldJobInput, KubernetesWorldJobResult } from '@minecraft-docker/shared';

/** A browser may go away after the first 202. Keep reconciling under the
 * original consent, including offline restoration of the StatefulSet. */
export function archiveRunner(app: FastifyInstance) {
  const jobs = app.container.worldJobs!;
  const pending = new Map<string, NodeJS.Timeout>();
  let closing = false;
  app.addHook('onClose', async () => {
    closing = true;
    for (const timer of pending.values()) clearTimeout(timer);
    pending.clear();
  });
  return async function submit(input: KubernetesWorldJobInput): Promise<KubernetesWorldJobResult> {
    const result = await jobs.run(input);
    if (result.status === 'running' && !pending.has(input.id) && !closing) {
      const { retry: _retry, ...poll } = input;
      const until = Date.now() + 125 * 60_000;
      const reconcile = async () => {
        try {
          if (closing || (await jobs.run(poll)).status !== 'running') {
            pending.delete(input.id);
            return;
          }
        } catch {
          app.log.warn({ jobId: input.id }, 'Could not reconcile world job. Resume with the same parameters.');
          pending.delete(input.id);
          return;
        }
        if (closing || Date.now() > until) pending.delete(input.id);
        else pending.set(input.id, setTimeout(reconcile, 5000).unref());
      };
      pending.set(input.id, setTimeout(reconcile, 5000).unref());
    }
    return result;
  };
}

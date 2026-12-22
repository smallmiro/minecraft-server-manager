import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import type { IMapRenderer, KubernetesWorldJobs, MapRenderOptions } from '@minecraft-docker/shared';

/** The existing render endpoint targets an offline world. Use the Job API
 * when a running server should be stopped explicitly before rendering. */
export class ClusterMapRenderer implements IMapRenderer {
  constructor(private readonly jobs: Pick<KubernetesWorldJobs, 'run'>) {}

  async renderWorld(world: string, options?: MapRenderOptions) {
    const id = randomUUID();
    const input = { id, action: 'map' as const, world,
      ...(options?.dimensions?.length && { dimensions: options.dimensions }) };
    const until = Date.now() + 125 * 60_000;
    do {
      const job = await this.jobs.run(input);
      if (job.status === 'failed') throw new Error(job.message ?? 'Map render failed');
      if (job.status === 'succeeded') {
        const webroot = '/api/worlds/' + encodeURIComponent(world) + '/map/web';
        const maps = Array.isArray(job.result?.maps) ? job.result.maps.map(String) : [];
        return { world, maps, webroot, entry: webroot + '/index.html' };
      }
      await wait(2000);
    } while (Date.now() < until);
    throw new Error('Timed out waiting for map job ' + id + '. Check world jobs.');
  }
}

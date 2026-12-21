import type { IWorldAssignmentPort, WorldAssignmentSnapshot } from '../../../application/ports/outbound/IWorldAssignmentPort.js';
import { checkAssign, planRelease, WorldAssignmentError } from '../../../domain/services/worldAssignment.js';
import { resolveWorldName } from '../../../domain/value-objects/WorldName.js';
import { ServerSpecError } from '../../../domain/server-spec/ServerSpecDocument.js';
import { assertEnvFileValue, parseEnvDocument } from '../../../utils/env-file.js';
import type { KubernetesServerSpecRepository } from './server-spec.js';

/** A cluster LEVEL names an independent claim, even though the Pod mounts it under /data. */
export class KubernetesWorldAssignmentAdapter implements IWorldAssignmentPort {
  constructor(private readonly repo: KubernetesServerSpecRepository) {}

  async snapshot(): Promise<WorldAssignmentSnapshot> {
    const result: WorldAssignmentSnapshot = { assignments: [], undetermined: [] };
    for (const { name: server } of await this.repo.list()) {
      try {
        const spec = await this.repo.load(server);
        if (spec) result.assignments.push({ server, world: spec.document.world.level });
        else result.undetermined.push(server);
      } catch (error) {
        if (!(error instanceof ServerSpecError)) throw error;
        result.undetermined.push(server);
      }
    }
    return result;
  }

  async listAssignments() {
    return (await this.snapshot()).assignments;
  }

  async preview(server: string, configEnv: string) {
    const value = await this.snapshot();
    const world = resolveWorldName(Object.fromEntries(parseEnvDocument(configEnv).values));
    value.undetermined = value.undetermined.filter(n => n !== server);
    value.assignments = value.assignments.filter(a => a.server !== server);
    value.assignments.push({ world, server });
    value.assignments.sort((a, b) => a.server.localeCompare(b.server));
    return value;
  }

  // Host .env is never loaded by a cluster server.
  previewPlatformEnv(_dotenv: string) { return this.snapshot(); }

  async assign(world: string, server: string, options: { seed?: string } = {}) {
    if (options.seed !== undefined) assertEnvFileValue('SEED', options.seed);
    const snapshot = await this.snapshot();
    const error = checkAssign(snapshot, world, server);
    if (error) throw error;
    const previous = snapshot.assignments.find(a => a.server === server)!.world;
    await this.repo.reassign(server, world, previous, options.seed);
  }

  async release(world: string) {
    const plan = planRelease(await this.snapshot(), world);
    if (plan instanceof WorldAssignmentError) throw plan;
    await this.repo.reassign(plan.server, plan.fallback, world, undefined, true);
    return plan;
  }
}

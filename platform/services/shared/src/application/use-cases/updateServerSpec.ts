import { ServerSpecError, unrestoredFiles, type ServerSpecDocument } from '../../domain/server-spec/ServerSpecDocument.js';
import type {
  IServerSpecRepository,
  WriteServerSpecOptions,
} from '../ports/outbound/IServerSpecRepository.js';

/**
 * Change one server's spec (ADR-0003 §6): load (hand edits absorbed, or an
 * import), apply `mutate` to a copy, write with the loaded revision. A
 * revision conflict (another writer in between) is retried once with a fresh
 * load. Every config writer goes through this, so server.yaml stays the one
 * definition. Returns the written document.
 */
export async function updateServerSpec(
  repo: IServerSpecRepository,
  name: string,
  mutate: (doc: ServerSpecDocument) => ServerSpecDocument,
  options: Omit<WriteServerSpecOptions, 'expectedRevision' | 'create'> = {}
): Promise<ServerSpecDocument> {
  for (let attempt = 0; ; attempt++) {
    const loaded = await repo.load(name);
    if (!loaded) throw new ServerSpecError('not_found', `Server '${name}' not found`, name);
    const next = mutate(structuredClone(loaded.document));
    try {
      await repo.write(next, { ...options, expectedRevision: loaded.revision });
      return next;
    } catch (error) {
      // A write that left files behind is not retried: the caller decides on what is on disk.
      if (attempt === 0 && error instanceof ServerSpecError && error.code === 'conflict' && unrestoredFiles(error).length === 0) {
        continue;
      }
      throw error;
    }
  }
}

/**
 * Render every server again without changing its spec (#675, ADR-0003 §6):
 * after a new HOST_IP the nip.io router hosts are re-derived, custom hosts
 * and the playit domain stay. A compose with edits outside the spec is left
 * alone (its rendered output did not change for the spec). Servers that
 * cannot be read are reported, not fatal. Moved from the CLI (#898).
 */
export async function rerenderServerSpecs(
  repo: IServerSpecRepository
): Promise<{ updated: string[]; failed: Array<{ server: string; reason: string }> }> {
  const updated: string[] = [];
  const failed: Array<{ server: string; reason: string }> = [];
  for (const { name } of await repo.list()) {
    try {
      await updateServerSpec(repo, name, (doc) => doc);
      updated.push(name);
    } catch (error) {
      failed.push({ server: name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { updated, failed };
}

import type { IContainerRuntimePort } from '../../../application/ports/outbound/IContainerRuntimePort.js';
import type { IServerConsolePort } from '../../../application/ports/outbound/IServerConsolePort.js';
import { checkNamespace, InClusterKubernetesClient, type KubernetesClient } from './client.js';
import { KubernetesRuntimeAdapter } from './runtime.js';
import { KubernetesServerConsoleAdapter } from './console.js';

export {
  InClusterKubernetesClient, KubernetesApiError, type KubernetesClient,
  type KubernetesRequest, type KubernetesResource,
} from './client.js';
export { KubernetesRuntimeAdapter, KubernetesServerConsoleAdapter };

export function createKubernetesRuntime(namespace: string, client: KubernetesClient = new InClusterKubernetesClient(namespace)): {
  client: KubernetesClient;
  runtime: IContainerRuntimePort;
  console: IServerConsolePort;
} {
  checkNamespace(namespace);
  if (namespace !== client.namespace) throw new Error('Server namespace mismatch');
  return { client, runtime: new KubernetesRuntimeAdapter(client), console: new KubernetesServerConsoleAdapter(client) };
}
export { KubernetesServerSpecRepository } from './server-spec.js';
export { kubernetesWorldClaim, type KubernetesServerOptions } from './resources.js';
export { KubernetesWorldJobs } from './world-jobs.js';
export { KubernetesWorldAssignmentAdapter } from './world-assignment.js';
export type { KubernetesWorldJobInput, KubernetesWorldJobOptions, KubernetesWorldJobResult } from './world-worker.js';
export type { KubernetesWorldOperation } from './world-journal.js';
export { KubernetesWorldBackupAdapter } from './world-backup.js';

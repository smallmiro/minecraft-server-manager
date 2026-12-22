import { ServerSpecError } from '../../../domain/server-spec/ServerSpecDocument.js';
import { ROLE_LABEL } from '../workloadNames.js';
import { kubernetesWorldClaim } from './resources.js';
import type { KubernetesClient } from './client.js';
import type { Metadata } from './runtime.js';

export const LOCK = 'io.mcctl.lock';
export const WORLD = 'io.mcctl.world';
export const PVC = 'persistentvolumeclaims';

export function conflict(message: string): never {
  throw new ServerSpecError('conflict', message);
}

export interface Claim {
  metadata: Metadata;
  spec?: { storageClassName?: string; accessModes?: string[] };
}

export function checkClaim(claim: Claim, namespace: string, world: string, storageClass = 'longhorn') {
  const meta = claim.metadata;
  if (!meta.uid || !meta.resourceVersion || meta.name !== kubernetesWorldClaim(world) ||
      meta.namespace !== namespace || meta.deletionTimestamp || meta.ownerReferences?.length ||
      meta.labels?.[ROLE_LABEL] !== 'world' || meta.annotations?.[WORLD] !== world ||
      claim.spec?.storageClassName !== storageClass || !claim.spec.accessModes?.includes('ReadWriteOnce')) {
    conflict('Cannot verify world claim ownership and storage');
  }
}

export interface VolumePod {
  metadata: Metadata;
  spec?: { volumes?: { persistentVolumeClaim?: { claimName: string } }[] };
  status?: {
    phase?: string;
    containerStatuses?: { name: string; state?: { terminated?: { exitCode: number; message?: string } } }[];
  };
}

// A named StatefulSet Pod is not necessarily the only writer. Terminating
// Pods may still hold the mount. Completed Job Pods retain only their status.
export async function volumePods(client: KubernetesClient) {
  const { items } = await client.request<{ items: VolumePod[] }>('pods');
  return items.filter(p => p.metadata.namespace === client.namespace);
}

export function inUse(pods: VolumePod[], ...claims: string[]) {
  return pods.some(p => p.status?.phase !== 'Succeeded' && p.status?.phase !== 'Failed' &&
    p.spec?.volumes?.some(v => v.persistentVolumeClaim && claims.includes(v.persistentVolumeClaim.claimName)));
}

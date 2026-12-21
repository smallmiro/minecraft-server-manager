import { createHash } from 'node:crypto';
import { type ServerSpecDocument, ServerSpecError, validateHostname } from '../../../domain/server-spec/ServerSpecDocument.js';
import { serverLabelsOf } from '../workloadNames.js';

export interface KubernetesServerOptions {
  storageClass?: string;
  worldSize?: string;
  domain?: string;
  image?: string;
}

/** LEVEL is case-sensitive and can contain underscores. Keep it verbatim on the claim. */
export function kubernetesWorldClaim(level: string): string {
  return 'mc-world-' + createHash('sha256').update(level).digest('hex').slice(0, 32);
}

export function hostnames(doc: ServerSpecDocument, domain = 'mc.local'): string[] {
  const hosts = [doc.name + '.' + domain, ...doc.routing.customHostnames];
  if (doc.routing.playitDomain) hosts.push(doc.routing.playitDomain);
  if (hosts.some(h => validateHostname(h))) {
    throw new ServerSpecError('invalid_spec', 'Invalid Kubernetes routing hostname', doc.name);
  }
  return [...new Set(hosts.map(h => h.toLowerCase()))];
}

export function resources(doc: ServerSpecDocument, namespace: string, options: KubernetesServerOptions) {
  const name = 'mc-' + doc.name;
  const labels = serverLabelsOf(doc.name);
  const metadata = { name, namespace, labels };
  const { routing } = doc;
  const route = {
    'mc-router.itzg.me/externalServerName': hostnames(doc, options.domain).join(','),
    'mc-router.itzg.me/autoScaleUp': String(routing.autoScale.up),
    'mc-router.itzg.me/autoScaleDown': String(routing.autoScale.down),
    'mc-router.itzg.me/proxyProtocol': String(routing.proxyProtocol ?? false),
    'mc-router.itzg.me/autoScaleAsleepMOTD': routing.asleepMotd ?? '',
    'mc-router.itzg.me/autoScaleLoadingMOTD': routing.loadingMotd ?? '',
  };
  const ports = [{ name: 'minecraft', port: 25565 }, { name: 'rcon', port: 25575 }];
  const env = {
    ...doc.env, TYPE: doc.type, LEVEL: doc.world.level, EULA: 'TRUE', ENABLE_RCON: 'true',
    SERVER_PORT: '25565', RCON_PORT: '25575',
    ...(doc.version && { VERSION: doc.version }),
    ...(doc.memory && { MEMORY: doc.memory }),
  };
  const container = {
    name: 'minecraft', image: options.image ?? doc.image,
    ports: ports.map(({ name, port }) => ({ name, containerPort: port })),
    env: [
      // Preserve literal input in Kubernetes' $(VAR) syntax.
      ...Object.entries(env).map(([name, value]) => ({ name, value: value.replaceAll('$', () => '$$') })),
      { name: 'RCON_PASSWORD', valueFrom: { secretKeyRef: { name, key: 'RCON_PASSWORD' } } },
    ],
    volumeMounts: [{ name: 'data', mountPath: '/data' }],
    readinessProbe: { exec: { command: ['mc-health'] }, timeoutSeconds: 5, periodSeconds: 10 },
  };
  const claimName = kubernetesWorldClaim(doc.world.level);
  return {
    metadata,
    claim: {
      apiVersion: 'v1', kind: 'PersistentVolumeClaim',
      metadata: {
        namespace, name: claimName, labels: { ...labels, 'io.mcctl.role': 'world' },
        annotations: { 'io.mcctl.world': doc.world.level },
      },
      spec: {
        accessModes: ['ReadWriteOnce'], storageClassName: options.storageClass ?? 'longhorn',
        resources: { requests: { storage: options.worldSize ?? '10Gi' } },
      },
    },
    service: {
      apiVersion: 'v1', kind: 'Service', metadata: { ...metadata, annotations: route },
      spec: { type: 'ClusterIP', selector: labels, ports },
    },
    statefulSet: {
      apiVersion: 'apps/v1', kind: 'StatefulSet', metadata: { ...metadata, annotations: route },
      // replicas belongs to the router and is only supplied on creation.
      spec: {
        serviceName: name, updateStrategy: { type: 'OnDelete' }, selector: { matchLabels: labels },
        template: {
          metadata: { labels },
          spec: {
            automountServiceAccountToken: false, terminationGracePeriodSeconds: 120,
            containers: [container], volumes: [{ name: 'data', persistentVolumeClaim: { claimName } }],
          },
        },
      },
    },
  };
}

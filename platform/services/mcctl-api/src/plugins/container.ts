/**
 * Composition root for mcctl-api (#667): the one place that builds adapters,
 * repositories and use cases. Routes take what they need from
 * `fastify.container`; tests pass fakes with `buildApp({ container })`.
 *
 * Lifetimes match what the routes did before the container existed:
 * - a method that builds per call is a factory (per request, or once per
 *   plugin when a route calls it at registration);
 * - a memoized method (marked "one per app") is built on its first call. Its
 *   SQLite handle opens on the first query (#673), so a database that cannot
 *   be opened fails only that feature, and `close()` releases it.
 */
import { ClusterMapRenderer } from '../services/cluster-map-renderer.js';
import { join } from 'node:path';
import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import {
  AnvilBlockScanner,
  ApiPromptAdapter,
  AvahiHostnameRegistrarAdapter,
  BackupScheduleUseCase,
  BlueMapCliRenderer,
  BlueMapMarkerWriter,
  Config,
  ConfigEnvWorldAssignmentAdapter,
  ConfigSnapshotDatabase,
  ConfigSnapshotScheduleUseCaseImpl,
  ConfigSnapshotUseCaseImpl,
  CreateServerUseCase,
  DeleteServerUseCase,
  createKubernetesRuntime, KubernetesWorldBackupAdapter, KubernetesWorldJobs, KubernetesApiError, KubernetesServerSpecRepository, kubernetesWorldClaim,
  type IServerSpecRepository,
  DockerComposeRuntimeAdapter,
  DockerRouterStatusAdapter,
  DockerPlayitAgentAdapter,
  DockerTailscaleAgentAdapter,
  DockerRuntimeEnvironmentAdapter,
  DockerServerConsoleAdapter,
  FileServerSpecRepository,
  FileSystemConfigFileCollector,
  FileSystemConfigSnapshotStorage,
  GetServerSummariesUseCase,
  GitWorldBackupAdapter,
  Paths,
  PlayerManagementUseCase,
  PlayerRepository,
  PlayerSessionUseCase,
  PrismarineWorldDataReader,
  RconCliAdapter,
  ServerRepository,
  SetupTailscaleUseCase,
  SqliteAuditLogRepository,
  SqliteBackupScheduleRepository,
  SqliteConfigSnapshotRepository,
  SqliteConfigSnapshotScheduleRepository,
  SqlitePlayerSessionRepository,
  StartTailscaleUseCase,
  StopTailscaleUseCase,
  TailscaleFilesAdapter,
  WorldInfoUseCase,
  WorldManagementUseCase,
  WorldRepository,
  WorldStatsUseCase,
  YamlUserRepository,
  resolveHostIpsAsync,
  serverProxyProtocolDeps,
  type ServerProxyProtocolDeps,
  type IBackupScheduleUseCase,
  type IConfigSnapshotRepository,
  type IConfigSnapshotScheduleUseCase,
  type IConfigSnapshotUseCase,
  type IContainerRuntimePort,
  type ICreateServerUseCase,
  type IGetServerSummariesUseCase,
  type IMapRenderer,
  type IPlayerManagementUseCase,
  type IPlayitAgentPort,
  type IPlayerSessionUseCase,
  type IServerConsolePort,
  type ITailscaleAgentPort,
  type ITailscaleFilesPort,
  type IWorldAssignmentPort,
  type IWorldBackupPort,
  type IWorldInfoUseCase,
  type IWorldRepository,
  type IWorldStatsUseCase,
} from '@minecraft-docker/shared';
import { config, childProcessEnv } from '../config/index.js';
import { resolveBlueMapDockerDir } from '../lib/docker-dir.js';
import { persistAuditLog } from '../services/audit-log-service.js';
import { clusterProvisioning } from '../services/ClusterProvisioning.js';
import { serverSpecRepositories } from '../lib/server-spec.js';

/** Request-specific values for the world use case's prompt adapter. */
export interface WorldUseCaseOptions {
  serverName?: string;
  worldName?: string;
  worldSeed?: string;
  confirmValue?: boolean;
}

export interface ApiContainer {
  readonly archivesEnabled?: boolean;
  readonly mapOrigin?: string;
  readonly operationHistory?: KubernetesWorldJobs['listOperations'];
  readonly worldJobs?: Pick<KubernetesWorldJobs, 'listWorlds' | 'run'>;
  readonly serverSpecs?: IServerSpecRepository;
  readonly gameDomain?: string;
  readonly runtimeKind: 'docker-compose' | 'kubernetes';
  /** POST /api/servers: the request's sudo password goes to avahi as an adapter option, never an env var. */
  createServerUseCase(options: { sudoPassword?: string; startTimeoutMs?: number }): ICreateServerUseCase;
  /** DELETE /api/servers/:name, with the request's sudo password as in create. */
  deleteServerUseCase(options: { sudoPassword?: string }): Pick<DeleteServerUseCase, 'deprovision'>;
  /** GET /api/servers?include=summary. One per app: its 10s TTL cache lives on it (#764). */
  serverSummariesUseCase(): IGetServerSummariesUseCase;
  containerRuntime(): IContainerRuntimePort;
  /** PATCH /api/servers/:name/config `proxyProtocol` (#901): spec repository, router, runtime and file paths. */
  serverProxyProtocolDeps(): ServerProxyProtocolDeps;
  /** RCON commands (`docker exec ... rcon-cli`, #875). */
  serverConsole(): IServerConsolePort;
  worldRepository(): IWorldRepository;
  worldAssignmentPort(): IWorldAssignmentPort;
  worldManagementUseCase(options?: WorldUseCaseOptions): WorldManagementUseCase;
  worldInfoUseCase(): IWorldInfoUseCase;
  worldStatsUseCase(): IWorldStatsUseCase;
  mapRenderer(): IMapRenderer;
  mapMarkerWriter(): Pick<BlueMapMarkerWriter, 'writeMarkers'>;
  worldBackupPort(): IWorldBackupPort;
  /** One per app (backup-schedules.db). */
  backupScheduleUseCase(): IBackupScheduleUseCase;
  /** One per app (config-snapshots.db, shared with configSnapshotRepository). */
  configSnapshotScheduleUseCase(): IConfigSnapshotScheduleUseCase;
  /** One per app (config-snapshots.db, shared with configSnapshotScheduleUseCase). */
  configSnapshotRepository(): IConfigSnapshotRepository;
  /** One per app (config-snapshots.db, shared with the two above). */
  configSnapshotUseCase(): IConfigSnapshotUseCase;
  /** One per app (data/audit.db). */
  auditLogRepository(): SqliteAuditLogRepository;
  /** One per app (players.db). */
  playerSessionUseCase(): IPlayerSessionUseCase;
  /** One per app, on top of playerSessionUseCase. */
  playerManagementUseCase(): IPlayerManagementUseCase;
  /** playit.gg agent, started with the current `.env` (childProcessEnv). */
  playitAgent(): IPlayitAgentPort;
  /** Tailscale sidecar (#902), started with the current `.env` (childProcessEnv). */
  tailscaleAgent(): ITailscaleAgentPort;
  tailscaleFiles(): ITailscaleFilesPort;
  setupTailscaleUseCase(): Pick<SetupTailscaleUseCase, 'execute'>;
  startTailscaleUseCase(): Pick<StartTailscaleUseCase, 'execute'>;
  stopTailscaleUseCase(): Pick<StopTailscaleUseCase, 'execute'>;
  userRepository(): Pick<YamlUserRepository, 'findByUsername' | 'verifyPassword'>;
}

/** Memoize a builder: the first call builds, later calls return the same value. */
function once<T>(build: () => T): { get: () => T; value: () => T | undefined } {
  let value: T | undefined;
  return { get: () => (value ??= build()), value: () => value };
}

/** The production container. `close()` releases the SQLite handles it opened. */
export function createApiContainer(): ApiContainer & { close(): void } {
  const runtimeKind = process.env.MCCTL_RUNTIME ?? 'docker-compose';
  if (runtimeKind !== 'kubernetes' && runtimeKind !== 'docker-compose') {
    throw new Error('MCCTL_RUNTIME must be docker-compose or kubernetes');
  }
  const namespace = process.env.MCCTL_SERVER_NAMESPACE ?? '';
  if (runtimeKind === 'kubernetes' &&
      (namespace.length > 63 || !/^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/.test(namespace))) {
    throw new Error('Kubernetes requires a valid MCCTL_SERVER_NAMESPACE');
  }
  const cluster = runtimeKind === 'kubernetes' ? createKubernetesRuntime(namespace) : undefined;
  const gameDomain = process.env.MCCTL_GAME_DOMAIN || 'mc.local';
  const serverSpecs = cluster && new KubernetesServerSpecRepository(cluster.client, {
    domain: gameDomain, storageClass: process.env.MCCTL_STORAGE_CLASS,
    worldSize: process.env.MCCTL_WORLD_SIZE, image: process.env.MCCTL_GAME_IMAGE,
  });
  const archiveClaim = process.env.MCCTL_ARCHIVE_CLAIM;
  const jobImage = process.env.MCCTL_JOB_IMAGE;
  const worldJobs = cluster && serverSpecs && jobImage ? new KubernetesWorldJobs(cluster.client, serverSpecs, {
    image: jobImage, archiveClaim, storageClass: process.env.MCCTL_STORAGE_CLASS, worldSize: process.env.MCCTL_WORLD_SIZE,
  }) : undefined;
  const provisioning = cluster && serverSpecs && clusterProvisioning(serverSpecs, cluster.runtime, async level => {
    try {
      await cluster.client.request('persistentvolumeclaims', { name: kubernetesWorldClaim(level) });
      return true;
    } catch (error) {
      if (error instanceof KubernetesApiError && error.status === 404) return false;
      throw error;
    }
  });
  // Read on each build: tests point config.mcctlRoot at a temp root before buildApp.
  const root = () => config.mcctlRoot;
  const runtimeAt = (at: string, startTimeoutMs?: number) =>
    cluster?.runtime ?? new DockerComposeRuntimeAdapter({
      root: at,
      env: () => childProcessEnv(),
      ...(startTimeoutMs !== undefined ? { startTimeoutMs } : {}),
    });

  const tailscaleAgent = () => new DockerTailscaleAgentAdapter({ root: root(), env: () => childProcessEnv() });
  const tailscaleDeps = () => {
    const paths = new Paths(root());
    const runtime = runtimeAt(paths.root);
    const agent = tailscaleAgent();
    return {
      agent,
      recreateRouter: () => agent.recreateRouter(),
      files: new TailscaleFilesAdapter(paths),
      specs: new FileServerSpecRepository(paths, undefined, runtime),
      runtime,
      detectHostIps: () => resolveHostIpsAsync(paths),
    };
  };

  const serverSummaries = once(() => {
    const paths = new Paths(root());
    return new GetServerSummariesUseCase(
      serverSpecs ? { getConfig: async (name: string) => {
        const doc = (await serverSpecs.load(name))?.document;
        return doc ? { name, type: doc.type, version: doc.version ?? '', memory: doc.memory } : null;
      } } : new ServerRepository(paths),
      runtimeAt(paths.root),
      cluster?.console ?? new DockerServerConsoleAdapter()
    );
  });
  const backupScheduleRepository = once(
    () => new SqliteBackupScheduleRepository(join(root(), 'backups', 'meta', 'backup-schedules.db'))
  );
  const backupScheduleUseCase = once(() => new BackupScheduleUseCase(backupScheduleRepository.get()));
  const configSnapshotDatabase = once(
    () => new ConfigSnapshotDatabase(join(root(), 'backups', 'meta', 'config-snapshots.db'))
  );
  const configSnapshotScheduleUseCase = once(
    () => new ConfigSnapshotScheduleUseCaseImpl(new SqliteConfigSnapshotScheduleRepository(configSnapshotDatabase.get()))
  );
  const configSnapshotRepository = once(() => new SqliteConfigSnapshotRepository(configSnapshotDatabase.get()));
  const configSnapshotUseCase = once(() => {
    const at = root();
    const paths = new Paths(at);
    return new ConfigSnapshotUseCaseImpl(
      configSnapshotRepository.get(),
      new FileSystemConfigSnapshotStorage(join(at, 'backups', 'meta', 'config-snapshot-storage')),
      new FileSystemConfigFileCollector(paths.servers),
      // A restored config.env is checked against the world assignments (#670)
      new ConfigEnvWorldAssignmentAdapter(paths),
      runtimeAt(at)
    );
  });
  const auditLogRepository = once(() => new SqliteAuditLogRepository(join(root(), 'data', 'audit.db')));
  const playerSessionRepository = once(
    () => new SqlitePlayerSessionRepository(join(root(), 'data', 'players.db'))
  );
  const playerSessionUseCase = once(() => new PlayerSessionUseCase(playerSessionRepository.get(), {
    log: (entry) => persistAuditLog(auditLogRepository.get(), entry),
  }));
  const playerManagementUseCase = once(
    () =>
      new PlayerManagementUseCase(
        new PlayerRepository(new Paths(root())),
        new RconCliAdapter(),
        playerSessionUseCase.get()
      )
  );

  // World paths resolve MCCTL_ROOT on each call (`new Paths()`), as the routes did.
  const container: ApiContainer = {
    runtimeKind, serverSpecs, gameDomain, worldJobs,
    operationHistory: worldJobs?.listOperations.bind(worldJobs),
    archivesEnabled: !!worldJobs && !!archiveClaim,
    mapOrigin: worldJobs && archiveClaim ? process.env.MCCTL_MAP_ORIGIN : undefined,
    createServerUseCase({ sudoPassword, startTimeoutMs }) {
      if (provisioning) return provisioning.create;
      const paths = new Paths(root());
      // Image pulls and modpack downloads can take a while on the first start.
      const runtime = runtimeAt(paths.root, startTimeoutMs);
      return new CreateServerUseCase(
        new ApiPromptAdapter({}),
        new ServerRepository(paths),
        new Config(paths),
        {
          specRepo: new FileServerSpecRepository(paths, undefined, runtime),
          hostnames: new AvahiHostnameRegistrarAdapter({ sudoPassword }),
          runtime,
          hostIps: () => resolveHostIpsAsync(paths),
        },
        undefined,
        undefined,
        undefined,
        new ConfigEnvWorldAssignmentAdapter(paths)
      );
    },
    deleteServerUseCase({ sudoPassword }) {
      if (provisioning) return provisioning;
      const paths = new Paths(root());
      const runtime = runtimeAt(paths.root);
      return new DeleteServerUseCase(new ApiPromptAdapter({}), new ServerRepository(paths), runtime, {
        specRepo: new FileServerSpecRepository(paths, undefined, runtime),
        hostnames: new AvahiHostnameRegistrarAdapter({ sudoPassword }),
      });
    },
    serverSummariesUseCase: serverSummaries.get,
    containerRuntime: () => runtimeAt(root()),
    serverProxyProtocolDeps: () =>
      serverProxyProtocolDeps(
        new Paths(root()),
        serverSpecRepositories.create(root()),
        new DockerRouterStatusAdapter(),
        runtimeAt(root())
      ),
    serverConsole: () => cluster?.console ?? new DockerServerConsoleAdapter(),
    worldRepository: () => new WorldRepository(new Paths()),
    worldAssignmentPort: () => {
      if (!cluster) return new ConfigEnvWorldAssignmentAdapter(new Paths());
      if (!worldJobs) throw new Error('Cluster world worker is not configured');
      return worldJobs.assignments;
    },
    worldManagementUseCase(options) {
      const paths = new Paths();
      const prompt = new ApiPromptAdapter({
        serverName: options?.serverName,
        worldName: options?.worldName,
        worldSeed: options?.worldSeed,
        confirmValue: options?.confirmValue ?? true,
      });
      const runtime = runtimeAt(paths.root);
      // LEVEL and SEED writes go through the ServerSpec repository (#675), which checks the server is stopped
      const specRepo = new FileServerSpecRepository(paths, undefined, runtime);
      const assignments = new ConfigEnvWorldAssignmentAdapter(paths, specRepo);
      return new WorldManagementUseCase(
        prompt,
        new WorldRepository(paths, assignments),
        new ServerRepository(paths),
        assignments,
        runtime
      );
    },
    worldInfoUseCase: () =>
      new WorldInfoUseCase(new WorldRepository(new Paths()), new PrismarineWorldDataReader(), new RconCliAdapter()),
    worldStatsUseCase: () => new WorldStatsUseCase(new WorldRepository(new Paths()), new AnvilBlockScanner()),
    mapRenderer: () => worldJobs ? new ClusterMapRenderer(worldJobs) :
      new BlueMapCliRenderer({
        worldsDir: new Paths().worlds,
        mapsDir: join(root(), 'maps'),
        dockerDir: resolveBlueMapDockerDir(root()),
      }),
    mapMarkerWriter: () => new BlueMapMarkerWriter(),
    worldBackupPort() {
      if (cluster) {
        if (!worldJobs || !archiveClaim) throw new Error('Archive PVC is not configured');
        return new KubernetesWorldBackupAdapter(worldJobs);
      }
      const at = root();
      return new GitWorldBackupAdapter({
        root: at,
        runtime: runtimeAt(at),
        environment: new DockerRuntimeEnvironmentAdapter(),
        console: new DockerServerConsoleAdapter(),
      });
    },
    backupScheduleUseCase: backupScheduleUseCase.get,
    configSnapshotScheduleUseCase: configSnapshotScheduleUseCase.get,
    configSnapshotRepository: configSnapshotRepository.get,
    configSnapshotUseCase: configSnapshotUseCase.get,
    auditLogRepository: auditLogRepository.get,
    playerSessionUseCase: playerSessionUseCase.get,
    playerManagementUseCase: playerManagementUseCase.get,
    playitAgent: () => new DockerPlayitAgentAdapter({ root: root(), env: () => childProcessEnv() }),
    tailscaleAgent,
    tailscaleFiles: () => new TailscaleFilesAdapter(new Paths(root())),
    setupTailscaleUseCase: () => new SetupTailscaleUseCase(tailscaleDeps()),
    startTailscaleUseCase: () => new StartTailscaleUseCase(tailscaleDeps()),
    stopTailscaleUseCase: () => new StopTailscaleUseCase({ agent: tailscaleAgent() }),
    userRepository: () => new YamlUserRepository(join(root(), 'users.yaml')),
  };

  return {
    ...container,
    close() {
      backupScheduleRepository.value()?.close();
      configSnapshotDatabase.value()?.close();
      playerSessionRepository.value()?.close();
      auditLogRepository.value()?.close();
    },
  };
}

let current: ApiContainer | undefined;

/**
 * The running app's container, for the audit-log and config-snapshot service
 * modules that routes call directly (#673). They reach the container's handle
 * instead of opening the database a second time.
 */
export function currentContainer(): ApiContainer {
  if (!current) throw new Error('No app container: build the app with buildApp() first');
  return current;
}

export interface ContainerPluginOptions {
  /** Replaces members of the production container (tests pass fakes here). */
  container?: Partial<ApiContainer>;
}

/**
 * Decorates `fastify.container`. Register it before the routes: its onClose
 * runs after theirs, so schedulers stop before their databases close.
 */
const containerPlugin: FastifyPluginAsync<ContainerPluginOptions> = async (fastify, opts) => {
  const defaults = createApiContainer();
  const container: ApiContainer = { ...defaults, ...opts.container };
  fastify.decorate('container', container);
  current = container;
  fastify.addHook('onClose', async () => {
    if (current === container) current = undefined;
    defaults.close();
  });
};

declare module 'fastify' {
  interface FastifyInstance {
    container: ApiContainer;
  }
}

export default fp(containerPlugin, {
  name: 'container',
  fastify: '5.x',
});

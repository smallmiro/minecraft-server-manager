import type { RuntimeCapabilities } from '@minecraft-docker/shared';
/**
 * API Client Interface for mcctl-api communication
 * Port interface for the BFF proxy layer
 */

export interface PlayerList {
  online: number;
  max: number;
  players: string[];
}

export interface ServerSummary {
  name: string;
  container: string;
  status: 'running' | 'stopped' | 'created' | 'exited' | 'not_created' | 'unknown';
  health: 'healthy' | 'unhealthy' | 'starting' | 'none' | 'unknown';
  hostname: string;
  /** Summary fields: only present with `include=summary`, each optional. */
  type?: string;
  version?: string;
  memory?: string;
  /** Running servers only; null = RCON failed/timed out; absent when not running. */
  players?: PlayerList | null;
  /** Bytes; running servers only, when available. */
  stats?: { memoryUsage: number; memoryLimit: number };
}

export interface ServerStats {
  cpuPercent: number;
  memoryUsage: number;
  memoryLimit: number;
  memoryPercent: number;
}

export interface ServerDetail extends ServerSummary {
  type?: string;
  version?: string;
  memory?: string;
  uptime?: string;
  uptimeSeconds?: number;
  players?: {
    online: number;
    max: number;
    players: string[];
  };
  stats?: ServerStats;
  worldName?: string;
  worldSize?: string;
}

export interface ServerListTotals {
  playersOnline: number;
  playersMax: number;
  running: number;
}

export interface ServerListResponse {
  servers: ServerSummary[];
  total: number;
  /** Only with `include=summary`. */
  totals?: ServerListTotals;
}

export interface ServerDetailResponse {
  server: ServerDetail;
}

export interface CreateServerRequest {
  name: string;
  type?: string;
  version?: string;
  memory?: string;
  seed?: string;
  worldUrl?: string;
  worldName?: string;
  autoStart?: boolean;
  sudoPassword?: string;
  // Modpack-specific fields (for MODRINTH/AUTO_CURSEFORGE types)
  modpack?: string;
  modpackVersion?: string;
  modLoader?: string;
  /**
   * Mods to exclude from modpack installation (e.g. client-only mods that crash
   * a dedicated server). Maps to MODRINTH_EXCLUDE_FILES / CF_EXCLUDE_MODS.
   */
  excludeFiles?: string[];
}

export interface CreateServerResponse {
  success: boolean;
  server: {
    name: string;
    container: string;
    status: string;
  };
  /** The server was created but did not start, or is still starting in the background (#675): server.status is 'created'. */
  warning?: string;
}

export interface DeleteServerResponse {
  success: boolean;
  server: string;
  message: string;
  /** Non-fatal problem, e.g. the mDNS hostname was not removed */
  warning?: string;
}

export interface ActionResponse {
  success: boolean;
  server: string;
  action: 'start' | 'stop' | 'restart';
  timestamp: string;
  message?: string;
  error?: string;
}

export interface ExecCommandRequest {
  command: string;
}

export interface ExecCommandResponse {
  success: boolean;
  output: string;
}

export interface LogsResponse {
  logs: string;
  lines: number;
}

export interface World {
  name: string;
  path: string;
  isLocked: boolean;
  lockedBy?: string;
  size?: string;
  lastModified?: string;
  /** Names of servers configured to use this world. */
  servers?: string[];
  /** Dimension availability (only present for worlds that fold in split satellites). */
  dimensions?: {
    nether: boolean;
    end: boolean;
  };
}

export interface WorldJobRequest {
  id: string;
  action: 'backup' | 'restore' | 'map';
  world: string;
  backupId?: string;
  confirm?: true;
  stop?: true;
  retry?: true;
}

export interface WorldJobResult {
  id: string;
  status: 'running' | 'succeeded' | 'failed';
  message?: string;
  result?: { skipped?: boolean; error?: string; recovery?: string; backupId?: string };
}

export interface WorldJob extends WorldJobResult {
  action: WorldJobRequest['action'];
  world: string;
  createdAt: string;
  backupId?: string;
}

export interface WorldListResponse {
  worlds: World[];
  total: number;
  /** Duplicate assignments and unreadable server configs (#670); reported, never fixed. */
  assignmentWarnings?: string[];
}

export interface WorldDetailResponse {
  world: World;
}

// ===== World Info (#525) =====

export type WorldDimension = 'overworld' | 'nether' | 'end';

export interface WorldLevelData {
  levelName: string;
  seed: string;
  spawn: { x: number; y: number; z: number };
  gameMode: string;
  difficulty: string;
  hardcore: boolean;
  dayTime: number;
  dayCount: number;
  raining: boolean;
  thundering: boolean;
  versionName: string;
  dataVersion: number;
  worldBorder: { size: number; centerX: number; centerZ: number };
  dataPacks: string[];
  gameRules?: Record<string, string>;
}

export interface WorldInfo {
  name: string;
  level: WorldLevelData;
  dimensions: { overworld: boolean; nether: boolean; end: boolean };
  sizeBytes: number;
  regionCount: number;
  lastModified: string | null;
}

export interface PlayerLocation {
  uuid: string;
  name?: string;
  x: number;
  y: number;
  z: number;
  dimension: WorldDimension;
  health?: number;
  food?: number;
  xpLevel?: number;
  online: boolean;
}

export interface WorldInfoResponse {
  info: WorldInfo;
}

export interface PlayerLocationsResponse {
  players: PlayerLocation[];
}

// World Map (#529, Phase 2 — BlueMap)
export interface MapStatusResponse {
  rendered: boolean;
  maps: string[];
  lastModified?: string;
}

export interface MapRenderProgress {
  map: string;
  percent: number;
  eta?: string;
}

export interface MapRenderResult {
  world: string;
  maps: string[];
  webroot: string;
  entry: string;
}

export interface MapRenderRequest {
  dimensions?: WorldDimension[];
  force?: boolean;
}

// World Structure markers (#530, Phase 3)
export interface MapMarkersResponse {
  counts: Record<string, number>;
  total: number;
}

// World block stats (#531, Phase 4)
export interface BlockCount {
  id: string;
  count: number;
}

export interface BlockStatsResult {
  world: string;
  analyzedAt: string;
  durationMs: number;
  dimensions: string[];
  regionsScanned: number;
  totalBlocks: number;
  blockTypeCount: number;
  ores: Record<string, number>;
  topBlocks: BlockCount[];
}

export interface StatsAnalyzeProgress {
  dimension: string;
  regionsDone: number;
  regionsTotal: number;
}

export interface CreateWorldRequest {
  name: string;
  seed?: string;
  serverName?: string;
  autoStart?: boolean;
}

export interface CreateWorldResponse {
  success: boolean;
  worldName: string;
  seed?: string;
  serverName?: string;
  started?: boolean;
}

export interface AssignWorldRequest {
  serverName: string;
}

export interface AssignWorldResponse {
  success: boolean;
  worldName: string;
  serverName: string;
}

export interface ReleaseWorldResponse {
  success: boolean;
  worldName: string;
  previousServer?: string;
  /** The world the previous holder now uses: its own name (#670). */
  fallbackWorld?: string;
  /** Whether worlds/<fallbackWorld> already exists (else created on next start). */
  fallbackExists?: boolean;
}

export interface DeleteWorldResponse {
  success: boolean;
  worldName: string;
  size?: string;
}

// ============================================================
// Server Configuration Types
// ============================================================

export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';
export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator';
export type LevelType = 'default' | 'flat' | 'largeBiomes' | 'amplified' | 'buffet';

export interface ServerConfig {
  /** Router-level setting (not in config.env); merged in by the settings UI */
  proxyProtocol?: boolean;

  // ── Gameplay ──
  difficulty?: Difficulty;
  gameMode?: GameMode;
  maxPlayers?: number;
  pvp?: boolean;
  forceGamemode?: boolean;
  hardcore?: boolean;
  allowFlight?: boolean;
  allowNether?: boolean;
  enableCommandBlock?: boolean;
  spawnProtection?: number;
  spawnAnimals?: boolean;
  spawnMonsters?: boolean;
  spawnNpcs?: boolean;

  // ── World ──
  motd?: string;
  level?: string;
  levelType?: LevelType;
  seed?: string;
  generateStructures?: boolean;
  maxWorldSize?: number;
  icon?: string;

  // ── Security ──
  onlineMode?: boolean;
  enableWhitelist?: boolean;
  enforceWhitelist?: boolean;
  enforceSecureProfile?: boolean;

  // ── Performance & JVM ──
  memory?: string;
  useAikarFlags?: boolean;
  viewDistance?: number;
  simulationDistance?: number;
  maxTickTime?: number;
  initMemory?: string;
  maxMemory?: string;
  jvmXxOpts?: string;

  // ── Auto-pause / Auto-stop ──
  enableAutopause?: boolean;
  autopauseTimeoutEst?: number;
  autopauseTimeoutInit?: number;
  autopausePeriod?: number;
  enableAutostop?: boolean;
  autostopTimeoutEst?: number;

  // ── Native Auto-pause (MC 1.21.2+) ──
  pauseWhenEmptySeconds?: number;

  // ── System ──
  tz?: string;
  resourcePack?: string;
  enableRcon?: boolean;
  resourcePackSha1?: string;
  resourcePackEnforce?: boolean;
  resourcePackPrompt?: string;
  rconPassword?: string;
  rconPort?: number;
  stopDuration?: number;
  uid?: number;
  gid?: number;

  // ── Remote Access ──
  websocketConsole?: boolean;
  websocketAddress?: string;
  websocketPassword?: string;
  websocketDisableAuthentication?: boolean;
  websocketAllowedOrigins?: string;
  websocketLogBufferSize?: number;
  enableSsh?: boolean;

  // ── Configuration Repositories ──
  paperConfigRepo?: string;
  pufferfishConfigRepo?: string;
  purpurConfigRepo?: string;
  serverPropertiesRepoUrl?: string;
}

export interface ServerConfigResponse {
  config: ServerConfig;
  /** Omitted when the server spec cannot be read (unknown) */
  proxyProtocol?: boolean;
  proxyProtocolSupported?: boolean;
}

export type UpdateServerConfigRequest = Partial<ServerConfig> & {
  /** Sent only when changed; applies after a container recreate */
  proxyProtocol?: boolean;
};

export interface UpdateServerConfigResponse {
  success: boolean;
  config: ServerConfig;
  restartRequired: boolean;
  changedFields: string[];
  /** true only when the user still has to recreate the container */
  recreateRequired?: boolean;
  /** true when a stopped container was recreated automatically */
  recreated?: boolean;
  recreateWarning?: string;
  proxyProtocol?: boolean;
  message?: string;
}

export interface WorldResetResponse {
  success: boolean;
  message: string;
  worldName: string;
}

// ============================================================
// Hostname Management Types
// ============================================================

export interface HostnameInfo {
  hostname: string;
  type: 'system' | 'custom';
  description?: string;
}

export interface HostnameResponse {
  playitDomain?: string | null;
  serverName: string;
  hostnames: string[];
  systemHostnames: HostnameInfo[];
  customHostnames: string[];
}

export interface UpdateHostnamesResponse {
  success: boolean;
  serverName: string;
  hostnames: string[];
  systemHostnames: HostnameInfo[];
  customHostnames: string[];
  recreateRequired: boolean;
}

export interface ApplyHostnamesResponse {
  success: boolean;
  serverName: string;
}

// ============================================================
// Router Status Types
// ============================================================

export type ContainerStatus =
  | 'running'
  | 'exited'
  | 'paused'
  | 'restarting'
  | 'dead'
  | 'created'
  | 'not_found'
  | 'not_created';

export type HealthStatus =
  | 'healthy'
  | 'unhealthy'
  | 'starting'
  | 'none'
  | 'unknown';

export interface RouteInfo {
  hostname: string;
  target: string;
  serverStatus: ContainerStatus;
  serverType?: string;
  serverVersion?: string;
  /** mc-router label autoscale.up; absent when container labels could not be read. */
  autoScaleUp?: boolean;
  autoScaleDown?: boolean;
  /** Whether mc-router's management API lists this hostname; absent when it could not be read. */
  discoveredByRouter?: boolean;
}

export interface RouterAutoScale {
  up: boolean;
  down: boolean;
  /** Idle duration before scale-down, e.g. "10m". */
  downAfter?: string;
  /** Raw MOTD: may contain literal `\n` sequences and `§x` formatting codes. */
  asleepMotd?: string;
}

export interface RouterResolver {
  hostIp?: string;
  hostIps: string[];
}

export interface RouterDetail {
  name: string;
  status: ContainerStatus;
  health: HealthStatus;
  port: number;
  uptime?: string;
  uptimeSeconds?: number;
  mode?: string;
  image?: string;
  autoScale?: RouterAutoScale;
  resolver?: RouterResolver;
  routes: RouteInfo[];
}

export interface RouterTailscale {
  running: boolean;
  dnsName: string | null;
  tailnetIPv4: string | null;
  consoleUrl: string | null;
  /** Effective: true only while serve sends PROXY and the running router accepts the sidecar */
  proxyProtocol: boolean;
  /** Wanted but not active yet (older APIs omit it) */
  proxyProtocolPending?: boolean;
}

export interface RouterPlayitSummary {
  enabled: boolean;
  agentRunning: boolean;
  secretKeyConfigured: boolean;
}

export interface AvahiInfo {
  name: string;
  status: string;
  type: string;
}

export interface RouterStatusResponse {
  router: RouterDetail;
  avahi?: AvahiInfo;
  playit?: RouterPlayitSummary;
  tailscale?: RouterTailscale;
}

export interface RouterActionResponse {
  success: boolean;
  message: string;
}

export interface ApiError {
  error: string;
  message: string;
}

// ============================================================
// Playit.gg Types
// ============================================================

export interface PlayitServerInfo {
  serverName: string;
  playitDomain: string | null;
  lanHostname: string;
}

export interface PlayitAgentStatus {
  enabled: boolean;
  agentRunning: boolean;
  secretKeyConfigured: boolean;
  containerStatus: ContainerStatus;
  uptime?: string;
  uptimeSeconds?: number;
  servers: PlayitServerInfo[];
}

export interface PlayitActionResponse {
  success: boolean;
  message: string;
}

// ============================================================
// Tailscale Types
// ============================================================

export interface TailscaleAgentInfo {
  containerStatus: string;
  backendState: string | null;
  hostname: string | null;
  dnsName: string | null;
  tailnetIPv4: string | null;
  certDomain: string | null;
  serveConfigured: boolean;
  online: boolean;
  /** Admins only, while NeedsLogin */
  authUrl?: string;
}

export interface TailscaleRegistration {
  id: string;
  phase: 'starting' | 'waiting_for_login' | 'waiting_for_approval' | 'complete' | 'failed' | 'cancelled' | 'expired';
  authUrl?: string;
  result?: TailscaleSetupResult;
  message?: string;
}

export interface TailscaleStatus {
  configured: boolean;
  hostname: string | null;
  consoleUrl: string | null;
  agent: TailscaleAgentInfo;
  registration?: TailscaleRegistration;
  oauthOrigin?: string;
  proxyProtocol?: boolean;
  proxyProtocolPending?: boolean;
  routing?: { dockerIPv4: string | null; trustedProxies: string | null };
}

export interface TailscaleSetupRequest {
  login?: 'browser' | 'oauth';
  authKey?: string;
  hostname?: string;
  proxyProtocol?: boolean;
  recreateRouter?: boolean;
}

export interface TailscaleSyncResult {
  /** Agent status after the sync */
  status: TailscaleAgentInfo;
  consoleUrl: string;
  hostIps: string[];
  rerendered: string[];
  failed: { server: string; reason: string }[];
  recreateNeeded: string[];
  warnings: string[];
  // Added by the PROXY protocol work (#900); optional so the UI works either way
  recreated?: string[];
  routerRecreateNeeded?: boolean;
  routerRecreated?: boolean;
  /** PROXY wanted but waiting for an mc-router recreate */
  proxyProtocolPending?: boolean;
}

export interface TailscaleSetupResult extends TailscaleSyncResult {
  composeService: 'added' | 'present';
  fixedIPv4: string | null;
  proxyProtocol?: boolean;
}

// ============================================================
// Mod Management Types
// ============================================================

export interface ModListResponse {
  mods: Record<string, string[]>;
}

export interface AddModsRequest {
  slugs: string[];
  source?: string;
}

export interface AddModsResponse {
  success: boolean;
  added: string[];
  mods: string[];
}

export interface RemoveModResponse {
  success: boolean;
  removed: string;
}

export interface ModProjectDetail {
  slug: string;
  title: string;
  description: string;
  downloads: number;
  iconUrl: string | null;
  author: string;
  categories: string[];
  sourceUrl: string;
}

export interface ModProjectsResponse {
  projects: Record<string, ModProjectDetail | null>;
}

export interface ModSearchHit {
  slug: string;
  title: string;
  description: string;
  downloads: number;
  iconUrl: string | null;
  author: string;
  categories: string[];
}

export interface ModSearchResponse {
  hits: ModSearchHit[];
  totalHits: number;
  offset: number;
  limit: number;
}

// ============================================================
// Installed Mod Jar Types (#523)
// ============================================================

export interface InstalledModEntry {
  filename: string;
  excluded: boolean;
}

export interface InstalledModsResponse {
  mods: InstalledModEntry[];
}

export interface ToggleModExcludeResponse {
  success: boolean;
  filename: string;
  excluded: boolean;
  excludeList: string[];
  restartRequired: boolean;
}

export interface LoaderCompatibility {
  /** Minecraft versions supported by this loader, newest-first. */
  gameVersions: string[];
  /** Recommended modpack version number per game version. */
  recommended: Record<string, string>;
}

export interface ModVersionsResponse {
  slug: string;
  /** Supported mod loaders, sorted alphabetically. */
  loaders: string[];
  /** Per-loader compatibility info. */
  byLoader: Record<string, LoaderCompatibility>;
}

// ============================================================
// File Management Types
// ============================================================

export interface FileEntry {
  name: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

export interface FileListResponse {
  path: string;
  files: FileEntry[];
}

export interface FileContentResponse {
  path: string;
  content: string;
  size: number;
  modifiedAt: string;
}

export interface FileWriteResponse {
  success: boolean;
  path: string;
  size: number;
  modifiedAt: string;
}

export interface FileActionResponse {
  success: boolean;
  path: string;
}

export interface FileRenameResponse {
  success: boolean;
  oldPath: string;
  newPath: string;
}

export interface FileUploadResponse {
  success: boolean;
  path: string;
  files: string[];
}

// ============================================================
// Backup Types
// ============================================================

export interface BackupStatusResponse {
  configured: boolean;
  lastBackup?: string;
  repository?: string;
}

export interface BackupPushResponse {
  success: boolean;
  commitHash?: string;
  message?: string;
}

export interface BackupCommit {
  hash: string;
  date: string;
  message: string;
  author: string;
}

export interface BackupHistoryResponse {
  commits: BackupCommit[];
  total: number;
}

export interface BackupRestoreResponse {
  success: boolean;
  message?: string;
}

// ============================================================
// Backup Schedule Types
// ============================================================

export interface BackupScheduleItem {
  id: string;
  name: string;
  cronExpression: string;
  cronHumanReadable: string;
  retentionPolicy: {
    maxCount?: number;
    maxAgeDays?: number;
  };
  enabled: boolean;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  lastRunMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BackupScheduleListResponse {
  schedules: BackupScheduleItem[];
  total: number;
}

export interface CreateBackupScheduleRequest {
  name: string;
  cron: string;
  maxCount?: number;
  maxAgeDays?: number;
  enabled?: boolean;
}

export interface UpdateBackupScheduleRequest {
  name?: string;
  cron?: string;
  maxCount?: number;
  maxAgeDays?: number;
}

export interface ToggleBackupScheduleRequest {
  enabled: boolean;
}

export interface BackupScheduleActionResponse {
  success: boolean;
  message: string;
}

// ============================================================
// Player Management Types
// ============================================================

export type PlayerDataSource = 'rcon' | 'file' | 'config';

export interface WhitelistEntry {
  name: string;
  uuid: string;
}

export interface BannedPlayerEntry {
  name: string;
  uuid: string;
  reason: string;
  created: string;
  source: string;
  expires: string;
}

export interface PlayerListResponse {
  players: string[];
  total: number;
  source?: PlayerDataSource;
}

export interface WhitelistResponse {
  players: WhitelistEntry[];
  total: number;
  source?: PlayerDataSource;
  enabled?: boolean;
}

export interface WhitelistStatusResponse {
  enabled: boolean;
  source: 'config';
}

export interface BannedPlayersResponse {
  players: BannedPlayerEntry[];
  total: number;
  source: 'file';
}

export interface PlayerActionResponse {
  success: boolean;
  message: string;
  source?: PlayerDataSource;
}

/**
 * Operator info with level and role
 */
export interface OperatorInfo {
  name: string;
  uuid: string;
  level: number;
  role: string;
  bypassesPlayerLimit: boolean;
}

/**
 * Operators list response (with level information)
 */
export interface OperatorsListResponse {
  operators: OperatorInfo[];
  count: number;
  source?: PlayerDataSource;
}

/**
 * Operator action response (add/update/remove)
 */
export interface OperatorActionResponse {
  success: boolean;
  operator?: OperatorInfo;
  message?: string;
  source?: PlayerDataSource;
}

// ============================================================
// Player Roster Types (#528)
// ============================================================

/**
 * Unified online+offline player summary, as returned by the players roster
 * endpoint. `lastSeen` is the last saved value (playerdata mtime), not live.
 */
export interface PlayerSummary {
  uuid: string;
  name: string;
  online: boolean;
  lastSeen: string | null;
  isOp: boolean;
  isBanned: boolean;
  isWhitelisted: boolean;
}

export interface PlayersResponse {
  serverName: string;
  running: boolean;
  online: number;
  max: number;
  players: string[];
  roster: PlayerSummary[];
}

/**
 * `stats/<uuid>.json`-derived play statistics (#528 Phase 2). Values are as
 * last saved by the server, not live.
 */
export interface PlayerStats {
  playTimeSeconds: number;
  deaths: number;
  mobKills: number;
  playerKills: number;
  distanceMeters: number;
  blocksMined: number;
  itemsCrafted: number;
  advancementsCompleted: number;
}

/**
 * `playerdata/<uuid>.dat`-derived last-saved position/status (#528 Phase 3),
 * parsed via `prismarine-nbt`.
 */
export interface PlayerData {
  x: number;
  y: number;
  z: number;
  dimension: WorldDimension;
  health?: number;
  food?: number;
  xpLevel?: number;
  gameMode: GameMode;
  inventory: {
    slotsUsed: number;
    items: Array<{ id: string; count: number }>;
  };
}

/**
 * Live RCON position (#528 Phase 3). Only present (object or `null`) when the
 * player is currently online.
 */
export interface LivePosition {
  x: number;
  y: number;
  z: number;
  dimension?: WorldDimension;
}

/**
 * A single join/leave session, as recorded by the server-log collector
 * (#528 Phase 4). `leftAt: null` means the player is still online in that
 * session.
 */
export interface PlayerSessionEntry {
  joinedAt: string;
  leftAt: string | null;
  durationSeconds: number;
}

/**
 * Aggregated session/visit history (#528 Phase 4), collected from server
 * logs since the collector was introduced — older history may be empty.
 * `recent` is newest-first, capped at 20 entries.
 */
export interface SessionHistory {
  visitCount: number;
  totalPlaytimeSeconds: number;
  lastSeen: string | null;
  recent: PlayerSessionEntry[];
}

/**
 * Player detail as returned by `GET .../players/:uuid?include=...`.
 * `stats`/`data`/`livePosition`/`sessions` are `null` when the player has no
 * such data, and absent when not requested via `include`.
 */
export interface PlayerDetail extends PlayerSummary {
  stats?: PlayerStats | null;
  data?: PlayerData | null;
  livePosition?: LivePosition | null;
  sessions?: SessionHistory | null;
}

// ============================================================
// Config Snapshot Types
// ============================================================

export interface ConfigSnapshotFile {
  path: string;
  hash: string;
  size: number;
}

export interface ConfigSnapshotItem {
  id: string;
  serverName: string;
  createdAt: string;
  description: string;
  files: ConfigSnapshotFile[];
  scheduleId?: string;
}

export interface ConfigSnapshotListResponse {
  snapshots: ConfigSnapshotItem[];
  total: number;
}

export type FileDiffStatus = 'added' | 'modified' | 'deleted';

export interface FileDiff {
  path: string;
  status: FileDiffStatus;
  oldContent?: string;
  newContent?: string;
  oldHash?: string;
  newHash?: string;
}

export interface ConfigSnapshotDiffSummary {
  added: number;
  modified: number;
  deleted: number;
}

export interface ConfigSnapshotDiffResponse {
  baseSnapshotId: string;
  compareSnapshotId: string;
  changes: FileDiff[];
  summary: ConfigSnapshotDiffSummary;
  hasChanges: boolean;
}

export interface RestoreSnapshotOptions {
  createSnapshotBeforeRestore?: boolean;
  force?: boolean;
}

export interface RestoreConfigSnapshotResponse {
  restored: ConfigSnapshotItem;
  safetySnapshot?: ConfigSnapshotItem;
}

// ============================================================
// Config Snapshot Schedule Types
// ============================================================

export interface ConfigSnapshotScheduleItem {
  id: string;
  serverName: string;
  name: string;
  cronExpression: string;
  enabled: boolean;
  retentionCount: number;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  createdAt: string;
}

export interface ConfigSnapshotScheduleListResponse {
  schedules: ConfigSnapshotScheduleItem[];
}

export interface CreateConfigSnapshotScheduleRequest {
  serverName: string;
  name: string;
  cronExpression: string;
  retentionCount?: number;
  enabled?: boolean;
}

export interface UpdateConfigSnapshotScheduleRequest {
  name?: string;
  cronExpression?: string;
  retentionCount?: number;
}

export interface ToggleConfigSnapshotScheduleRequest {
  enabled: boolean;
}

/**
 * mcctl-api Client Interface
 * Defines the contract for API communication
 */
export interface IMcctlApiClient {
  getCapabilities(): Promise<RuntimeCapabilities>;
  // Server operations
  getServers(options?: { include?: 'summary' }): Promise<ServerListResponse>;
  getServer(name: string): Promise<ServerDetailResponse>;
  createServer(request: CreateServerRequest): Promise<CreateServerResponse>;
  deleteServer(name: string, force?: boolean, deleteWorld?: boolean, sudoPassword?: string): Promise<DeleteServerResponse>;
  startServer(name: string): Promise<ActionResponse>;
  stopServer(name: string): Promise<ActionResponse>;
  restartServer(name: string): Promise<ActionResponse>;
  execCommand(serverName: string, command: string): Promise<ExecCommandResponse>;
  getLogs(serverName: string, lines?: number): Promise<LogsResponse>;

  // World operations
  getWorlds(): Promise<WorldListResponse>;
  getWorldJobs(): Promise<{ jobs: WorldJob[] }>;
  runWorldJob(job: WorldJobRequest): Promise<WorldJobResult>;
  getWorld(name: string): Promise<WorldDetailResponse>;
  createWorld(request: CreateWorldRequest): Promise<CreateWorldResponse>;
  assignWorld(worldName: string, serverName: string): Promise<AssignWorldResponse>;
  releaseWorld(worldName: string, force?: boolean): Promise<ReleaseWorldResponse>;
  deleteWorld(worldName: string, force?: boolean): Promise<DeleteWorldResponse>;

  // Server configuration operations
  getServerConfig(serverName: string): Promise<ServerConfigResponse>;
  updateServerConfig(serverName: string, config: UpdateServerConfigRequest): Promise<UpdateServerConfigResponse>;
  resetWorld(serverName: string): Promise<WorldResetResponse>;

  // Router operations
  getRouterStatus(): Promise<RouterStatusResponse>;
  restartRouter(): Promise<RouterActionResponse>;

  // Backup operations
  getBackupStatus(): Promise<BackupStatusResponse>;
  pushBackup(message?: string, options?: { allowMissing?: boolean; stop?: true }): Promise<BackupPushResponse>;
  getBackupHistory(limit?: number): Promise<BackupHistoryResponse>;
  restoreBackup(commitHash: string, confirm?: true): Promise<BackupRestoreResponse>;

  // Backup schedule operations
  getBackupSchedules(): Promise<BackupScheduleListResponse>;
  getBackupSchedule(id: string): Promise<BackupScheduleItem>;
  createBackupSchedule(request: CreateBackupScheduleRequest): Promise<BackupScheduleItem>;
  updateBackupSchedule(id: string, request: UpdateBackupScheduleRequest): Promise<BackupScheduleItem>;
  toggleBackupSchedule(id: string, enabled: boolean): Promise<BackupScheduleItem>;
  deleteBackupSchedule(id: string): Promise<BackupScheduleActionResponse>;

  // Player management operations
  getWhitelist(serverName: string): Promise<WhitelistResponse>;
  getWhitelistStatus(serverName: string): Promise<WhitelistStatusResponse>;
  setWhitelistStatus(serverName: string, enabled: boolean): Promise<WhitelistStatusResponse>;
  addToWhitelist(serverName: string, player: string): Promise<PlayerActionResponse>;
  removeFromWhitelist(serverName: string, player: string): Promise<PlayerActionResponse>;
  getBans(serverName: string): Promise<BannedPlayersResponse>;
  banPlayer(serverName: string, player: string, reason?: string): Promise<PlayerActionResponse>;
  unbanPlayer(serverName: string, player: string): Promise<PlayerActionResponse>;

  // Player roster operations (#528)
  getPlayers(serverName: string): Promise<PlayersResponse>;
  getPlayer(serverName: string, uuid: string, include?: string[]): Promise<PlayerDetail>;

  // OP management operations (with level support)
  getOpsWithLevel(serverName: string): Promise<OperatorsListResponse>;
  addOpWithLevel(serverName: string, player: string, level?: number): Promise<OperatorActionResponse>;
  updateOpLevel(serverName: string, player: string, level: number): Promise<OperatorActionResponse>;
  removeOp(serverName: string, player: string): Promise<OperatorActionResponse>;

  // Legacy OP operations (backwards compatibility)
  getOps(serverName: string): Promise<PlayerListResponse>;
  addOp(serverName: string, player: string): Promise<PlayerActionResponse>;

  // Hostname management operations
  getHostnames(serverName: string): Promise<HostnameResponse>;
  updateHostnames(serverName: string, customHostnames: string[]): Promise<UpdateHostnamesResponse>;
  /** Recreate the server container so saved hostnames reach mc-router (#671). */
  applyHostnames(serverName: string): Promise<ApplyHostnamesResponse>;

  // Mod management operations
  getServerMods(serverName: string): Promise<ModListResponse>;
  addServerMods(serverName: string, slugs: string[], source?: string): Promise<AddModsResponse>;
  removeServerMod(serverName: string, slug: string): Promise<RemoveModResponse>;
  searchMods(query: string, limit?: number, offset?: number, type?: string): Promise<ModSearchResponse>;
  getModProjects(slugs: string[], source?: string): Promise<ModProjectsResponse>;
  getModVersions(slug: string, source?: string): Promise<ModVersionsResponse>;

  // Playit.gg operations
  getPlayitStatus(): Promise<PlayitAgentStatus>;
  startPlayit(): Promise<PlayitActionResponse>;
  stopPlayit(): Promise<PlayitActionResponse>;

  // Tailscale operations
  getTailscaleStatus(): Promise<TailscaleStatus>;
  setupTailscale(request: TailscaleSetupRequest): Promise<TailscaleSetupResult | { id: string }>;
  registerTailscaleOAuth(token: string, options: Omit<TailscaleSetupRequest, 'login' | 'authKey'>): Promise<{ id: string }>;
  cancelTailscaleRegistration(id: string): Promise<{ cancelled: boolean }>;
  startTailscale(): Promise<TailscaleSyncResult>;
  stopTailscale(): Promise<PlayitActionResponse>;

  // File management operations
  listFiles(serverName: string, path: string): Promise<FileListResponse>;
  readFile(serverName: string, path: string): Promise<FileContentResponse>;
  writeFile(serverName: string, path: string, content: string): Promise<FileWriteResponse>;
  deleteFile(serverName: string, path: string): Promise<FileActionResponse>;
  createDirectory(serverName: string, path: string): Promise<FileActionResponse>;
  renameFile(serverName: string, oldPath: string, newPath: string): Promise<FileRenameResponse>;

  // Config snapshot operations
  listConfigSnapshots(serverName: string, limit?: number, offset?: number): Promise<ConfigSnapshotListResponse>;
  getConfigSnapshot(serverName: string, snapshotId: string): Promise<ConfigSnapshotItem>;
  createConfigSnapshot(serverName: string, description?: string): Promise<ConfigSnapshotItem>;
  deleteConfigSnapshot(serverName: string, snapshotId: string): Promise<void>;
  getConfigSnapshotDiff(snapshotId1: string, snapshotId2: string): Promise<ConfigSnapshotDiffResponse>;
  restoreConfigSnapshot(serverName: string, snapshotId: string, options?: RestoreSnapshotOptions): Promise<RestoreConfigSnapshotResponse>;

  // Config snapshot schedule operations
  getConfigSnapshotSchedules(serverName?: string): Promise<ConfigSnapshotScheduleListResponse>;
  createConfigSnapshotSchedule(request: CreateConfigSnapshotScheduleRequest): Promise<ConfigSnapshotScheduleItem>;
  updateConfigSnapshotSchedule(id: string, request: UpdateConfigSnapshotScheduleRequest): Promise<ConfigSnapshotScheduleItem>;
  toggleConfigSnapshotSchedule(id: string, enabled: boolean): Promise<ConfigSnapshotScheduleItem>;
  deleteConfigSnapshotSchedule(id: string): Promise<void>;
}

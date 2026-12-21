/**
 * Infrastructure Adapters
 * Concrete implementations of application ports
 */

export { ServerRepository } from './ServerRepository.js';
export { WorldRepository, findWorldLayout, type WorldLayout } from './WorldRepository.js';
export { DocsAdapter } from './DocsAdapter.js';
export { YamlUserRepository } from './YamlUserRepository.js';
export { openSqlite, LazySqlite } from './sqlite.js';
export { SqliteUserRepository } from './SqliteUserRepository.js';
export { SqliteAuditLogRepository, type AuditLogStats } from './SqliteAuditLogRepository.js';
export {
  ApiPromptAdapter,
  ApiModeError,
  type ApiPromptOptions,
  type WorldSetupType,
  type MessageType,
  type CollectedMessage,
} from './ApiPromptAdapter.js';
export { SqliteBackupScheduleRepository } from './SqliteBackupScheduleRepository.js';
export { ConfigSnapshotDatabase } from './ConfigSnapshotDatabase.js';
export { SqliteConfigSnapshotRepository } from './SqliteConfigSnapshotRepository.js';
export { SqliteConfigSnapshotScheduleRepository } from './SqliteConfigSnapshotScheduleRepository.js';
export { FileSystemConfigSnapshotStorage } from './FileSystemConfigSnapshotStorage.js';
export { FileSystemConfigFileCollector } from './FileSystemConfigFileCollector.js';
export {
  ConfigSnapshotSchedulerService,
  type CronJobInfo,
  type ISchedulerLogger,
} from './ConfigSnapshotSchedulerService.js';
export { PrismarineWorldDataReader } from './PrismarineWorldDataReader.js';
export { PlayerRepository } from './PlayerRepository.js';
export { SqlitePlayerSessionRepository } from './SqlitePlayerSessionRepository.js';
export { parseStructuresFromRegion } from './AnvilStructureReader.js';
export { AnvilBlockScanner, decodeSection } from './AnvilBlockScanner.js';
export { iterateRegionChunks } from './anvilRegion.js';
export {
  resolveRegionDirs,
  hasRegionData,
  type DimensionRegionDir,
} from './dimensionRegions.js';
export {
  BlueMapMarkerWriter,
  buildMarkerSets,
  type BlueMapMarker,
  type BlueMapMarkerSet,
} from './BlueMapMarkerWriter.js';
export {
  RconCliAdapter,
  parsePos,
  parseDimension,
  type CommandRunner,
} from './RconCliAdapter.js';
export {
  BlueMapCliRenderer,
  MapRenderError,
  parseProgressLine,
  type BlueMapCliRendererPaths,
} from './BlueMapCliRenderer.js';
export {
  DockerComposeRuntimeAdapter,
  DockerServerConsoleAdapter,
  DockerRouterStatusAdapter,
  DockerPlayitAgentAdapter,
  DockerRuntimeEnvironmentAdapter,
} from './DockerComposeRuntimeAdapter.js';
export { DockerTailscaleAgentAdapter } from './DockerTailscaleAgentAdapter.js';
export {
  TailscaleFilesAdapter,
  TAILSCALE_IMAGE,
  ensureTailscaleService,
  renderTailscaleServeConfig,
  readConsolePort,
} from './TailscaleFilesAdapter.js';
export { AvahiHostnameRegistrarAdapter } from './AvahiHostnameRegistrarAdapter.js';
export { McRouterApiAdapter, type McRouterApiAdapterOptions } from './McRouterApiAdapter.js';
export { containerNameOf, serverHostnameOf, workloadNameOf, serverLabelsOf, ROLE_LABEL, SERVER_LABEL } from './workloadNames.js';
export {
  GitWorldBackupAdapter,
  type GitWorldBackupAdapterOptions,
} from './GitWorldBackupAdapter.js';
export { ConfigEnvWorldAssignmentAdapter } from './ConfigEnvWorldAssignmentAdapter.js';
export { FileServerSpecRepository } from './server-spec/FileServerSpecRepository.js';
export type { ServerSpecImport } from './server-spec/importDockerServer.js';
export { PROXY_PROTOCOL_LABEL, USES_PROXY_PROTOCOL } from './server-spec/DockerComposeRenderer.js';
export {
  paperGlobalPath,
  setPaperGlobalProxyProtocol,
  preparePaperGlobalProxyProtocol,
  writePaperGlobal,
  readComposeRouterImage,
  serverProxyProtocolDeps,
} from './proxyProtocolFiles.js';
export * from './kubernetes/index.js';

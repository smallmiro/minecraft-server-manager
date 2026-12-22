import type { RuntimeCapabilities } from '@minecraft-docker/shared';
import { managementApiUrl } from '@/lib/management-api';
import {
  IMcctlApiClient,
  ServerListResponse,
  ServerDetailResponse,
  CreateServerRequest,
  CreateServerResponse,
  DeleteServerResponse,
  ActionResponse,
  ExecCommandResponse,
  LogsResponse,
  WorldListResponse,
  WorldDetailResponse,
  WorldJob,
  WorldJobRequest,
  WorldJobResult,
  WorldInfoResponse,
  PlayerLocationsResponse,
  MapStatusResponse,
  MapMarkersResponse,
  BlockStatsResult,
  CreateWorldRequest,
  CreateWorldResponse,
  AssignWorldResponse,
  ReleaseWorldResponse,
  DeleteWorldResponse,
  ServerConfigResponse,
  UpdateServerConfigRequest,
  UpdateServerConfigResponse,
  WorldResetResponse,
  RouterStatusResponse,
  RouterActionResponse,
  BackupStatusResponse,
  BackupPushResponse,
  BackupHistoryResponse,
  BackupRestoreResponse,
  BackupScheduleListResponse,
  BackupScheduleItem,
  CreateBackupScheduleRequest,
  UpdateBackupScheduleRequest,
  BackupScheduleActionResponse,
  PlayerListResponse,
  PlayerDetail,
  PlayersResponse,
  WhitelistResponse,
  WhitelistStatusResponse,
  BannedPlayersResponse,
  PlayerActionResponse,
  OperatorsListResponse,
  OperatorActionResponse,
  HostnameResponse,
  UpdateHostnamesResponse,
  ApplyHostnamesResponse,
  PlayitAgentStatus,
  PlayitActionResponse,
  TailscaleStatus,
  TailscaleSetupRequest,
  TailscaleSetupResult,
  TailscaleSyncResult,
  ModListResponse,
  AddModsResponse,
  RemoveModResponse,
  ModSearchResponse,
  ModProjectsResponse,
  ModVersionsResponse,
  FileListResponse,
  FileContentResponse,
  FileWriteResponse,
  FileActionResponse,
  FileRenameResponse,
  ConfigSnapshotListResponse,
  ConfigSnapshotItem,
  ConfigSnapshotDiffResponse,
  RestoreSnapshotOptions,
  RestoreConfigSnapshotResponse,
  ConfigSnapshotScheduleListResponse,
  ConfigSnapshotScheduleItem,
  CreateConfigSnapshotScheduleRequest,
  UpdateConfigSnapshotScheduleRequest,
  ApiError,
} from '../ports/api/IMcctlApiClient';
import type {
  PlatformSettingsResponse,
  PlatformSettingsUpdateRequest,
  PlatformSettingsUpdateResponse,
} from '../types/platform-settings';

/**
 * API Error class for mcctl-api errors
 */
export class McctlApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly error: string,
    message: string,
    /** Full error response body (e.g. 400 field errors, 409 currentRevision) */
    public readonly body?: unknown
  ) {
    super(message);
    this.name = 'McctlApiError';
  }
}

/**
 * User context for request headers
 */
export interface UserContext {
  username: string;
  role: string;
}

/**
 * Configuration for McctlApiAdapter
 */
export interface McctlApiConfig {
  baseUrl: string;
  apiKey: string;
  userContext?: UserContext;
}

/**
 * McctlApiAdapter - Implementation of IMcctlApiClient
 * Communicates with mcctl-api using X-API-Key authentication
 */
export class McctlApiAdapter implements IMcctlApiClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly userContext?: UserContext;

  constructor(config: McctlApiConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, ''); // Remove trailing slash
    this.apiKey = config.apiKey;
    this.userContext = config.userContext;
  }

  /**
   * Internal fetch wrapper with authentication
   */
  private async fetch<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;

    // Build headers with optional user context
    const headers: Record<string, string> = {
      'X-API-Key': this.apiKey,
    };

    // Only set Content-Type when there's a body
    if (options.body) {
      headers['Content-Type'] = 'application/json';
    }

    // Add user context headers if available
    if (this.userContext) {
      headers['X-User'] = this.userContext.username;
      headers['X-Role'] = this.userContext.role;
    }

    const response = await fetch(url, {
      ...options,
      ...(process.env.MCCTL_RUNTIME === 'kubernetes' && { redirect: 'error' as const }),
      headers: {
        ...headers,
        ...options.headers,
      },
    });

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({
        error: 'UnknownError',
        message: response.statusText,
      })) as ApiError;

      throw new McctlApiError(
        response.status,
        errorBody.error,
        errorBody.message,
        errorBody
      );
    }

    return response.json() as Promise<T>;
  }

  // ============================================================
  // Server Operations
  // ============================================================

  async getCapabilities(): Promise<RuntimeCapabilities> {
    return this.fetch<RuntimeCapabilities>('/api/capabilities', { cache: 'no-store' });
  }

  async getServers(options?: { include?: 'summary' }): Promise<ServerListResponse> {
    const query = options?.include === 'summary' ? '?include=summary' : '';
    return this.fetch<ServerListResponse>(`/api/servers${query}`);
  }

  async getServer(name: string): Promise<ServerDetailResponse> {
    return this.fetch<ServerDetailResponse>(`/api/servers/${encodeURIComponent(name)}`);
  }

  async createServer(request: CreateServerRequest): Promise<CreateServerResponse> {
    return this.fetch<CreateServerResponse>('/api/servers', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  async deleteServer(
    name: string,
    force?: boolean,
    deleteWorld?: boolean,
    sudoPassword?: string
  ): Promise<DeleteServerResponse> {
    const params = new URLSearchParams();
    if (force) params.set('force', 'true');
    if (deleteWorld) params.set('deleteWorld', 'true');
    const qs = params.toString();
    const query = qs ? `?${qs}` : '';
    return this.fetch<DeleteServerResponse>(
      `/api/servers/${encodeURIComponent(name)}${query}`,
      { method: 'DELETE', body: sudoPassword ? JSON.stringify({ sudoPassword }) : undefined }
    );
  }

  async startServer(name: string): Promise<ActionResponse> {
    return this.fetch<ActionResponse>(
      `/api/servers/${encodeURIComponent(name)}/start`,
      { method: 'POST' }
    );
  }

  async stopServer(name: string): Promise<ActionResponse> {
    return this.fetch<ActionResponse>(
      `/api/servers/${encodeURIComponent(name)}/stop`,
      { method: 'POST' }
    );
  }

  async restartServer(name: string): Promise<ActionResponse> {
    return this.fetch<ActionResponse>(
      `/api/servers/${encodeURIComponent(name)}/restart`,
      { method: 'POST' }
    );
  }

  async execCommand(serverName: string, command: string): Promise<ExecCommandResponse> {
    return this.fetch<ExecCommandResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/exec`,
      {
        method: 'POST',
        body: JSON.stringify({ command }),
      }
    );
  }

  async getLogs(serverName: string, lines: number = 100): Promise<LogsResponse> {
    return this.fetch<LogsResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/logs?lines=${lines}`
    );
  }

  // ============================================================
  // World Operations
  // ============================================================

  async getWorlds(): Promise<WorldListResponse> {
    return this.fetch<WorldListResponse>('/api/worlds');
  }

  async getWorldJobs(): Promise<{ jobs: WorldJob[] }> {
    return this.fetch('/api/worlds/jobs/history', { cache: 'no-store' });
  }

  async runWorldJob(job: WorldJobRequest): Promise<WorldJobResult> {
    return this.fetch('/api/worlds/jobs', { method: 'POST', body: JSON.stringify(job) });
  }

  async getWorld(name: string): Promise<WorldDetailResponse> {
    return this.fetch<WorldDetailResponse>(`/api/worlds/${encodeURIComponent(name)}`);
  }

  async getWorldInfo(name: string): Promise<WorldInfoResponse> {
    return this.fetch<WorldInfoResponse>(`/api/worlds/${encodeURIComponent(name)}/info`);
  }

  async getWorldPlayers(name: string): Promise<PlayerLocationsResponse> {
    return this.fetch<PlayerLocationsResponse>(`/api/worlds/${encodeURIComponent(name)}/players`);
  }

  async getLivePlayers(serverName: string): Promise<PlayerLocationsResponse> {
    return this.fetch<PlayerLocationsResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/players/live`
    );
  }

  async getWorldMapStatus(name: string): Promise<MapStatusResponse> {
    return this.fetch<MapStatusResponse>(`/api/worlds/${encodeURIComponent(name)}/map/status`);
  }

  async writeMapMarkers(name: string): Promise<MapMarkersResponse> {
    return this.fetch<MapMarkersResponse>(
      `/api/worlds/${encodeURIComponent(name)}/map/markers`,
      { method: 'POST' }
    );
  }

  async getWorldStats(name: string): Promise<BlockStatsResult> {
    return this.fetch<BlockStatsResult>(`/api/worlds/${encodeURIComponent(name)}/stats`);
  }

  async createWorld(request: CreateWorldRequest): Promise<CreateWorldResponse> {
    return this.fetch<CreateWorldResponse>('/api/worlds', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  async assignWorld(worldName: string, serverName: string): Promise<AssignWorldResponse> {
    return this.fetch<AssignWorldResponse>(
      `/api/worlds/${encodeURIComponent(worldName)}/assign`,
      {
        method: 'POST',
        body: JSON.stringify({ serverName }),
      }
    );
  }

  async releaseWorld(worldName: string, force?: boolean): Promise<ReleaseWorldResponse> {
    const query = force ? '?force=true' : '';
    return this.fetch<ReleaseWorldResponse>(
      `/api/worlds/${encodeURIComponent(worldName)}/release${query}`,
      { method: 'POST' }
    );
  }

  async deleteWorld(worldName: string, force?: boolean): Promise<DeleteWorldResponse> {
    const query = force ? '?force=true' : '';
    return this.fetch<DeleteWorldResponse>(
      `/api/worlds/${encodeURIComponent(worldName)}${query}`,
      { method: 'DELETE' }
    );
  }

  // ============================================================
  // Server Configuration Operations
  // ============================================================

  async getServerConfig(serverName: string): Promise<ServerConfigResponse> {
    return this.fetch<ServerConfigResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/config`
    );
  }

  async updateServerConfig(
    serverName: string,
    config: UpdateServerConfigRequest
  ): Promise<UpdateServerConfigResponse> {
    return this.fetch<UpdateServerConfigResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/config`,
      {
        method: 'PATCH',
        body: JSON.stringify(config),
      }
    );
  }

  async resetWorld(serverName: string): Promise<WorldResetResponse> {
    return this.fetch<WorldResetResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/world/reset`,
      { method: 'POST' }
    );
  }

  // ============================================================
  // Router Operations
  // ============================================================

  async getRouterStatus(): Promise<RouterStatusResponse> {
    return this.fetch<RouterStatusResponse>('/api/router/status');
  }

  async restartRouter(): Promise<RouterActionResponse> {
    return this.fetch<RouterActionResponse>('/api/router/restart', { method: 'POST' });
  }

  // ============================================================
  // Backup Operations
  // ============================================================

  async getBackupStatus(): Promise<BackupStatusResponse> {
    return this.fetch<BackupStatusResponse>('/api/backup/status');
  }

  async pushBackup(message?: string, options: { allowMissing?: boolean; stop?: true } = {}): Promise<BackupPushResponse> {
    const payload = {
      ...(message ? { message } : {}),
      ...(options.stop ? { stop: true } : {}),
      ...(options.allowMissing ? { allowMissing: true } : {}),
    };
    const body = Object.keys(payload).length > 0 ? JSON.stringify(payload) : undefined;
    return this.fetch<BackupPushResponse>('/api/backup/push', {
      method: 'POST',
      body,
    });
  }

  async getBackupHistory(limit: number = 20): Promise<BackupHistoryResponse> {
    return this.fetch<BackupHistoryResponse>(
      `/api/backup/history?limit=${limit}`
    );
  }

  async restoreBackup(commitHash: string, confirm?: true): Promise<BackupRestoreResponse> {
    return this.fetch<BackupRestoreResponse>('/api/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ commitHash, confirm }),
    });
  }

  // ============================================================
  // Platform Settings Operations (#683)
  // ============================================================

  async getPlatformSettings(): Promise<PlatformSettingsResponse> {
    return this.fetch<PlatformSettingsResponse>('/api/platform-settings');
  }

  async updatePlatformSettings(
    request: PlatformSettingsUpdateRequest
  ): Promise<PlatformSettingsUpdateResponse> {
    return this.fetch<PlatformSettingsUpdateResponse>('/api/platform-settings', {
      method: 'PUT',
      body: JSON.stringify(request),
    });
  }

  // ============================================================
  // Backup Schedule Operations
  // ============================================================

  async getBackupSchedules(): Promise<BackupScheduleListResponse> {
    return this.fetch<BackupScheduleListResponse>('/api/backup/schedules');
  }

  async getBackupSchedule(id: string): Promise<BackupScheduleItem> {
    return this.fetch<BackupScheduleItem>(`/api/backup/schedules/${encodeURIComponent(id)}`);
  }

  async createBackupSchedule(request: CreateBackupScheduleRequest): Promise<BackupScheduleItem> {
    return this.fetch<BackupScheduleItem>('/api/backup/schedules', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  async updateBackupSchedule(id: string, request: UpdateBackupScheduleRequest): Promise<BackupScheduleItem> {
    return this.fetch<BackupScheduleItem>(`/api/backup/schedules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(request),
    });
  }

  async toggleBackupSchedule(id: string, enabled: boolean): Promise<BackupScheduleItem> {
    return this.fetch<BackupScheduleItem>(
      `/api/backup/schedules/${encodeURIComponent(id)}/toggle`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }
    );
  }

  async deleteBackupSchedule(id: string): Promise<BackupScheduleActionResponse> {
    return this.fetch<BackupScheduleActionResponse>(
      `/api/backup/schedules/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  // ============================================================
  // Player Management Operations
  // ============================================================

  async getWhitelist(serverName: string): Promise<WhitelistResponse> {
    return this.fetch<WhitelistResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/whitelist`
    );
  }

  async getWhitelistStatus(serverName: string): Promise<WhitelistStatusResponse> {
    return this.fetch<WhitelistStatusResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/whitelist/status`
    );
  }

  async setWhitelistStatus(serverName: string, enabled: boolean): Promise<WhitelistStatusResponse> {
    return this.fetch<WhitelistStatusResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/whitelist/status`,
      { method: 'PUT', body: JSON.stringify({ enabled }) }
    );
  }

  async addToWhitelist(serverName: string, player: string): Promise<PlayerActionResponse> {
    return this.fetch<PlayerActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/whitelist`,
      { method: 'POST', body: JSON.stringify({ player }) }
    );
  }

  async removeFromWhitelist(serverName: string, player: string): Promise<PlayerActionResponse> {
    return this.fetch<PlayerActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/whitelist/${encodeURIComponent(player)}`,
      { method: 'DELETE' }
    );
  }

  async getBans(serverName: string): Promise<BannedPlayersResponse> {
    return this.fetch<BannedPlayersResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/bans`
    );
  }

  async banPlayer(serverName: string, player: string, reason?: string): Promise<PlayerActionResponse> {
    return this.fetch<PlayerActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/bans`,
      { method: 'POST', body: JSON.stringify({ player, reason }) }
    );
  }

  async unbanPlayer(serverName: string, player: string): Promise<PlayerActionResponse> {
    return this.fetch<PlayerActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/bans/${encodeURIComponent(player)}`,
      { method: 'DELETE' }
    );
  }

  // ============================================================
  // Player Roster Operations (#528)
  // ============================================================

  async getPlayers(serverName: string): Promise<PlayersResponse> {
    return this.fetch<PlayersResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/players`
    );
  }

  async getPlayer(serverName: string, uuid: string, include?: string[]): Promise<PlayerDetail> {
    const params = new URLSearchParams();
    if (include && include.length > 0) params.set('include', include.join(','));
    const qs = params.toString();
    return this.fetch<PlayerDetail>(
      `/api/servers/${encodeURIComponent(serverName)}/players/${encodeURIComponent(uuid)}${qs ? `?${qs}` : ''}`
    );
  }

  // ============================================================
  // OP Management Operations (with level support)
  // ============================================================

  async getOpsWithLevel(serverName: string): Promise<OperatorsListResponse> {
    return this.fetch<OperatorsListResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/ops`
    );
  }

  async addOpWithLevel(serverName: string, player: string, level: number = 4): Promise<OperatorActionResponse> {
    return this.fetch<OperatorActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/ops`,
      { method: 'POST', body: JSON.stringify({ player, level }) }
    );
  }

  async updateOpLevel(serverName: string, player: string, level: number): Promise<OperatorActionResponse> {
    return this.fetch<OperatorActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/ops/${encodeURIComponent(player)}`,
      { method: 'PATCH', body: JSON.stringify({ level }) }
    );
  }

  async removeOp(serverName: string, player: string): Promise<OperatorActionResponse> {
    return this.fetch<OperatorActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/ops/${encodeURIComponent(player)}`,
      { method: 'DELETE' }
    );
  }

  // ============================================================
  // Legacy OP Operations (backwards compatibility)
  // ============================================================

  async getOps(serverName: string): Promise<PlayerListResponse> {
    // Map new response to legacy format
    return this.getOpsWithLevel(serverName).then((response) => ({
      players: response.operators.map((op) => op.name),
      total: response.count,
      source: response.source,
    }));
  }

  async addOp(serverName: string, player: string): Promise<PlayerActionResponse> {
    // Use default level 4
    return this.addOpWithLevel(serverName, player, 4).then((response) => ({
      success: response.success,
      message: response.message || `Added ${player} as operator`,
      source: response.source,
    }));
  }

  // ============================================================
  // Hostname Management Operations
  // ============================================================

  async getHostnames(serverName: string): Promise<HostnameResponse> {
    return this.fetch<HostnameResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/hostnames`
    );
  }

  async updateHostnames(serverName: string, customHostnames: string[]): Promise<UpdateHostnamesResponse> {
    return this.fetch<UpdateHostnamesResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/hostnames`,
      {
        method: 'PUT',
        body: JSON.stringify({ customHostnames }),
      }
    );
  }

  async applyHostnames(serverName: string): Promise<ApplyHostnamesResponse> {
    return this.fetch<ApplyHostnamesResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/hostnames/apply`,
      { method: 'POST' }
    );
  }

  // ============================================================
  // Mod Management Operations
  // ============================================================

  async getServerMods(serverName: string): Promise<ModListResponse> {
    return this.fetch<ModListResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/mods`
    );
  }

  async addServerMods(serverName: string, slugs: string[], source?: string): Promise<AddModsResponse> {
    return this.fetch<AddModsResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/mods`,
      {
        method: 'POST',
        body: JSON.stringify({ slugs, source }),
      }
    );
  }

  async removeServerMod(serverName: string, slug: string): Promise<RemoveModResponse> {
    return this.fetch<RemoveModResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/mods/${encodeURIComponent(slug)}`,
      { method: 'DELETE' }
    );
  }

  async searchMods(query: string, limit: number = 10, offset: number = 0, type?: string): Promise<ModSearchResponse> {
    const params = new URLSearchParams({ q: query, limit: String(limit), offset: String(offset) });
    if (type) params.set('type', type);
    return this.fetch<ModSearchResponse>(`/api/mods/search?${params}`);
  }

  async getModProjects(slugs: string[], source?: string): Promise<ModProjectsResponse> {
    const params = new URLSearchParams({ slugs: slugs.join(',') });
    if (source) params.set('source', source);
    return this.fetch<ModProjectsResponse>(`/api/mods/projects?${params}`);
  }

  async getModVersions(slug: string, source?: string): Promise<ModVersionsResponse> {
    const params = new URLSearchParams();
    if (source) params.set('source', source);
    const qs = params.toString();
    return this.fetch<ModVersionsResponse>(
      `/api/mods/${encodeURIComponent(slug)}/versions${qs ? `?${qs}` : ''}`
    );
  }

  // ============================================================
  // Playit.gg Operations
  // ============================================================

  async getPlayitStatus(): Promise<PlayitAgentStatus> {
    return this.fetch<PlayitAgentStatus>('/api/playit/status');
  }

  async startPlayit(): Promise<PlayitActionResponse> {
    return this.fetch<PlayitActionResponse>('/api/playit/start', {
      method: 'POST',
    });
  }

  async stopPlayit(): Promise<PlayitActionResponse> {
    return this.fetch<PlayitActionResponse>('/api/playit/stop', {
      method: 'POST',
    });
  }

  // ============================================================
  // Tailscale Operations
  // ============================================================

  async getTailscaleStatus(): Promise<TailscaleStatus> {
    return this.fetch<TailscaleStatus>('/api/tailscale/status');
  }

  async setupTailscale(request: TailscaleSetupRequest): Promise<TailscaleSetupResult | { id: string }> {
    return this.fetch<TailscaleSetupResult | { id: string }>('/api/tailscale/setup', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  async registerTailscaleOAuth(token: string, options: Omit<TailscaleSetupRequest, 'login' | 'authKey'>): Promise<{ id: string }> {
    return this.fetch('/api/tailscale/setup/oauth', {
      method: 'POST',
      body: JSON.stringify({ ...options, provisioningToken: token }),
    });
  }

  async cancelTailscaleRegistration(id: string): Promise<{ cancelled: boolean }> {
    return this.fetch(`/api/tailscale/setup/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  }

  async startTailscale(): Promise<TailscaleSyncResult> {
    return this.fetch<TailscaleSyncResult>('/api/tailscale/start', { method: 'POST' });
  }

  async stopTailscale(): Promise<PlayitActionResponse> {
    return this.fetch<PlayitActionResponse>('/api/tailscale/stop', { method: 'POST' });
  }

  // ============================================================
  // File Management Operations
  // ============================================================

  async listFiles(serverName: string, path: string): Promise<FileListResponse> {
    const params = new URLSearchParams({ path });
    return this.fetch<FileListResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files?${params}`
    );
  }

  async readFile(serverName: string, path: string): Promise<FileContentResponse> {
    const params = new URLSearchParams({ path });
    return this.fetch<FileContentResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files/read?${params}`
    );
  }

  async writeFile(serverName: string, path: string, content: string): Promise<FileWriteResponse> {
    const params = new URLSearchParams({ path });
    return this.fetch<FileWriteResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files/write?${params}`,
      { method: 'PUT', body: JSON.stringify({ content }) }
    );
  }

  async deleteFile(serverName: string, path: string): Promise<FileActionResponse> {
    const params = new URLSearchParams({ path });
    return this.fetch<FileActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files?${params}`,
      { method: 'DELETE' }
    );
  }

  async createDirectory(serverName: string, path: string): Promise<FileActionResponse> {
    const params = new URLSearchParams({ path });
    return this.fetch<FileActionResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files/mkdir?${params}`,
      { method: 'POST' }
    );
  }

  async renameFile(serverName: string, oldPath: string, newPath: string): Promise<FileRenameResponse> {
    return this.fetch<FileRenameResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/files/rename`,
      { method: 'POST', body: JSON.stringify({ oldPath, newPath }) }
    );
  }

  // ============================================================
  // Config Snapshot Operations
  // ============================================================

  async listConfigSnapshots(serverName: string, limit: number = 20, offset: number = 0): Promise<ConfigSnapshotListResponse> {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    return this.fetch<ConfigSnapshotListResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/config-snapshots?${params}`
    );
  }

  async getConfigSnapshot(serverName: string, snapshotId: string): Promise<ConfigSnapshotItem> {
    return this.fetch<ConfigSnapshotItem>(
      `/api/servers/${encodeURIComponent(serverName)}/config-snapshots/${encodeURIComponent(snapshotId)}`
    );
  }

  async createConfigSnapshot(serverName: string, description?: string): Promise<ConfigSnapshotItem> {
    return this.fetch<ConfigSnapshotItem>(
      `/api/servers/${encodeURIComponent(serverName)}/config-snapshots`,
      {
        method: 'POST',
        body: JSON.stringify({ description }),
      }
    );
  }

  async deleteConfigSnapshot(serverName: string, snapshotId: string): Promise<void> {
    await this.fetch<void>(
      `/api/servers/${encodeURIComponent(serverName)}/config-snapshots/${encodeURIComponent(snapshotId)}`,
      { method: 'DELETE' }
    );
  }

  async getConfigSnapshotDiff(snapshotId1: string, snapshotId2: string): Promise<ConfigSnapshotDiffResponse> {
    return this.fetch<ConfigSnapshotDiffResponse>(
      `/api/config-snapshots/${encodeURIComponent(snapshotId1)}/diff/${encodeURIComponent(snapshotId2)}`
    );
  }

  async restoreConfigSnapshot(
    serverName: string,
    snapshotId: string,
    options?: RestoreSnapshotOptions
  ): Promise<RestoreConfigSnapshotResponse> {
    return this.fetch<RestoreConfigSnapshotResponse>(
      `/api/servers/${encodeURIComponent(serverName)}/config-snapshots/${encodeURIComponent(snapshotId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({
          createSnapshotBeforeRestore: options?.createSnapshotBeforeRestore ?? true,
          force: options?.force ?? false,
        }),
      }
    );
  }

  // ============================================================
  // Config Snapshot Schedule Operations
  // ============================================================

  async getConfigSnapshotSchedules(serverName?: string): Promise<ConfigSnapshotScheduleListResponse> {
    const params = serverName ? `?serverName=${encodeURIComponent(serverName)}` : '';
    return this.fetch<ConfigSnapshotScheduleListResponse>(
      `/api/config-snapshot-schedules${params}`
    );
  }

  async createConfigSnapshotSchedule(request: CreateConfigSnapshotScheduleRequest): Promise<ConfigSnapshotScheduleItem> {
    return this.fetch<ConfigSnapshotScheduleItem>(
      '/api/config-snapshot-schedules',
      {
        method: 'POST',
        body: JSON.stringify(request),
      }
    );
  }

  async updateConfigSnapshotSchedule(id: string, request: UpdateConfigSnapshotScheduleRequest): Promise<ConfigSnapshotScheduleItem> {
    return this.fetch<ConfigSnapshotScheduleItem>(
      `/api/config-snapshot-schedules/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(request),
      }
    );
  }

  async toggleConfigSnapshotSchedule(id: string, enabled: boolean): Promise<ConfigSnapshotScheduleItem> {
    return this.fetch<ConfigSnapshotScheduleItem>(
      `/api/config-snapshot-schedules/${encodeURIComponent(id)}/toggle`,
      {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      }
    );
  }

  async deleteConfigSnapshotSchedule(id: string): Promise<void> {
    await this.fetch<void>(
      `/api/config-snapshot-schedules/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }
}

/**
 * Create a McctlApiAdapter instance from environment variables
 * @param userContext Optional user context for X-User and X-Role headers
 */
export function createMcctlApiClient(userContext?: UserContext): McctlApiAdapter {
  const baseUrl = managementApiUrl();
  const apiKey = process.env.MCCTL_API_KEY || '';

  if (!apiKey) {
    console.warn('MCCTL_API_KEY is not set. API requests may fail.');
  }

  return new McctlApiAdapter({ baseUrl, apiKey, userContext });
}

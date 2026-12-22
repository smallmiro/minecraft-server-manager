import {
  AuditLog, BackupSchedule, ConfigSnapshot, ConfigSnapshotFile, ConfigSnapshotSchedule,
  FileDiff, ServerName, SnapshotDiff,
  type AuditLogQueryOptions, type IAuditLogPort, type IBackupScheduleUseCase,
  type IConfigSnapshotScheduleUseCase, type IConfigSnapshotUseCase,
} from '@minecraft-docker/shared';
import { apiSegment, ManagementApi, ManagementApiError } from './ManagementApi.js';

type Backup = ReturnType<BackupSchedule['toJSON']>;
type Schedule = ReturnType<ConfigSnapshotSchedule['toJSON']>;
type Snapshot = ReturnType<ConfigSnapshot['toJSON']>;
type Audit = ReturnType<AuditLog['toJSON']>;

function scheduleDates(row: Backup | Schedule) {
  return {
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
    lastRunAt: row.lastRunAt ? new Date(row.lastRunAt) : null,
  };
}

function backup(row: Backup) {
  return BackupSchedule.create({ ...row, ...scheduleDates(row) });
}

function schedule(row: Schedule) {
  return ConfigSnapshotSchedule.create({
    ...row, ...scheduleDates(row), serverName: ServerName.fromExisting(row.serverName),
  });
}

function snapshot(row: Snapshot) {
  return ConfigSnapshot.fromData({
    ...row, createdAt: new Date(row.createdAt), serverName: ServerName.fromExisting(row.serverName),
    files: row.files.map(ConfigSnapshotFile.create),
  });
}

async function lookup<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ManagementApiError && error.status === 404) return null;
    throw error;
  }
}

export function remoteBackupSchedules(api: ManagementApi): IBackupScheduleUseCase {
  const path = '/backup/schedules';
  const item = (id: string) => path + '/' + apiSegment(id);
  const toggle = (id: string, enabled: boolean) =>
    api.request<Backup>(item(id) + '/toggle', 'PATCH', { enabled }).then(backup);
  return {
    create: params => api.request<Backup>(path, 'POST', params).then(backup),
    findAll: async () => (await api.request<{ schedules: Backup[] }>(path)).schedules.map(backup),
    findById: id => lookup(api.request<Backup>(item(id)).then(backup)),
    update: (id, params) => api.request<Backup>(item(id), 'PUT', params).then(backup),
    remove: id => api.write(item(id), 'DELETE'),
    enable: id => toggle(id, true),
    disable: id => toggle(id, false),
    async recordRun() { throw new Error('Only the API scheduler can record runs.'); },
  };
}

export function remoteSnapshotSchedules(api: ManagementApi): IConfigSnapshotScheduleUseCase {
  const path = '/config-snapshot-schedules';
  const item = (id: string) => path + '/' + apiSegment(id);
  const list = async (query = '') =>
    (await api.request<{ schedules: Schedule[] }>(path + query)).schedules.map(schedule);
  const toggle = async (id: string, enabled: boolean) => {
    await api.write(item(id) + '/toggle', 'PATCH', { enabled });
  };
  return {
    create: (serverName, name, cronExpression, retentionCount) =>
      api.request<Schedule>(path, 'POST', { serverName, name, cronExpression, retentionCount }).then(schedule),
    update: (id, updates) => api.request<Schedule>(item(id), 'PUT', {
      ...updates, cronExpression: updates.cronExpression?.expression,
    }).then(schedule),
    enable: id => toggle(id, true),
    disable: id => toggle(id, false),
    delete: id => api.write(item(id), 'DELETE'),
    findAll: () => list(),
    findByServer: serverName => list('?serverName=' + encodeURIComponent(serverName)),
    async recordRun() { throw new Error('Only the API scheduler can record runs.'); },
  };
}

export function remoteSnapshots(api: ManagementApi): IConfigSnapshotUseCase {
  const path = '/config-snapshots';
  const forServer = (name: string) => '/servers/' + apiSegment(name) + path;
  const byId = (id: string) => api.request<Snapshot>(path + '/' + apiSegment(id));
  const ownedPath = async (id: string) => forServer((await byId(id)).serverName) + '/' + apiSegment(id);
  const page = (name?: string, limit = 20, offset = 0) =>
    api.request<{ snapshots: Snapshot[]; total: number }>(
      (name ? forServer(name) : path) + '?limit=' + limit + '&offset=' + offset
    );
  return {
    create: (name, description) => api.request<Snapshot>(forServer(name), 'POST', { description }).then(snapshot),
    list: async (name, limit, offset) => (await page(name, limit, offset)).snapshots.map(snapshot),
    count: async name => (await page(name, 1)).total,
    findById: id => lookup(byId(id).then(snapshot)),
    async diff(base, compare) {
      const result = await api.request<ReturnType<SnapshotDiff['toJSON']>>(
        path + '/' + apiSegment(base) + '/diff/' + apiSegment(compare)
      );
      return SnapshotDiff.create({ ...result, changes: result.changes.map(FileDiff.create) });
    },
    async restore(id, force = false) {
      await api.write(await ownedPath(id) + '/restore', 'POST', { force });
    },
    delete: async id => api.write(await ownedPath(id), 'DELETE'),
  };
}

export function remoteAudit(api: ManagementApi): IAuditLogPort {
  const path = '/audit-logs';
  const page = (options: AuditLogQueryOptions) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(options)) {
      if (v !== undefined) query.set(k, v instanceof Date ? v.toISOString() : String(v));
    }
    return api.request<{ logs: Audit[]; total: number }>(path + '?' + query);
  };
  const findAll = async (options: AuditLogQueryOptions = {}) => {
    const rows: AuditLog[] = [];
    const start = options.offset ?? 0;
    let remaining = options.limit ?? Infinity;
    while (remaining > 0) {
      const { logs, total } = await page({ ...options, limit: Math.min(200, remaining), offset: start + rows.length });
      rows.push(...logs.map(row => AuditLog.create({ ...row, timestamp: new Date(row.timestamp) })));
      if (!logs.length || start + rows.length >= total) break;
      remaining -= logs.length;
    }
    return rows;
  };
  return {
    log: ({ action, targetName, targetType, status, details, errorMessage }) =>
      api.write(path, 'POST', { action, targetName, targetType, status, details, errorMessage }),
    findAll,
    findByTarget: (targetType, targetName) => findAll({ targetType, targetName }),
    findByActor: actor => findAll({ actor }),
    findByAction: action => findAll({ action }),
    count: async options => (await page({ ...options, limit: 1 })).total,
    deleteOlderThan: async date =>
      (await api.request<{ deleted: number }>(path, 'DELETE', { before: date.toISOString() })).deleted,
  };
}

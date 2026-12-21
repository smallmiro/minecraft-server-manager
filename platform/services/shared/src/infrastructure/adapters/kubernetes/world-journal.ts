import { ROLE_LABEL } from '../workloadNames.js';
import type { Metadata } from './runtime.js';
import type { KubernetesWorldJobInput, KubernetesWorldJobResult } from './world-worker.js';

export interface KubernetesWorldOperation extends KubernetesWorldJobResult {
  action: KubernetesWorldJobInput['action'];
  world: string;
  createdAt: string;
  backupId?: string;
}

export interface Operation {
  metadata: Metadata & { creationTimestamp?: string };
  data: Record<string, string>;
}

export function validName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/.test(value);
}

// Termination messages and historical ConfigMaps are not application-owned log streams.
export function summary(value: unknown): string | undefined {
  if (typeof value !== 'string' || /password|authorization|api[_-]?key|secret|token|bearer\s/i.test(value)) return undefined;
  return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 512) || undefined;
}

export function safeReport(raw: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const key of ['ok', 'verified', 'skipped', 'unchanged']) {
    if (typeof raw[key] === 'boolean') result[key] = raw[key];
  }
  for (const key of ['bytes', 'files']) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) result[key] = value;
  }
  for (const key of ['error', 'recovery']) {
    const value = summary(raw[key]);
    if (value) result[key] = value;
  }
  if (validName(raw.backupId)) result.backupId = raw.backupId;
  if (Array.isArray(raw.maps)) {
    result.maps = raw.maps.filter(m => ['overworld', 'nether', 'end'].includes(m)).slice(0, 3);
  }
  return result;
}

/** Old journals recorded the request identity only inside the worker's final outcome. */
export function operationRecord(op: Operation, namespace: string, nameFor: (id: string) => string): KubernetesWorldOperation | null {
  const { metadata, data } = op;
  if (!data || metadata.namespace !== namespace || metadata.deletionTimestamp ||
      metadata.labels?.[ROLE_LABEL] !== 'world-operation') return null;
  let outcome: KubernetesWorldJobResult | undefined;
  if (data.done) {
    try {
      outcome = JSON.parse(data.outcome!);
    } catch {
      return null;
    }
    if (outcome?.status !== 'succeeded' && outcome?.status !== 'failed') return null;
  }
  const report = outcome?.result;
  const id = data.id ?? outcome?.id;
  const world = data.world ?? report?.world;
  const action = data.action ?? report?.action;
  const date = Date.parse(metadata.creationTimestamp ?? data.createdAt ?? '');
  if (!validName(id) || (outcome && outcome.id !== id) || metadata.name !== nameFor(id) ||
      typeof world !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(world) ||
      typeof action !== 'string' || !['inspect', 'migrate', 'backup', 'restore', 'map'].includes(action) ||
      !Number.isFinite(date)) return null;

  const message = summary(outcome?.message) ?? summary(data.message);
  const backupId = data.backupId ?? report?.backupId;
  return {
    id, world, action: action as KubernetesWorldOperation['action'], createdAt: new Date(date).toISOString(),
    status: outcome?.status ?? 'running',
    ...(message && { message }), ...(validName(backupId) && { backupId }),
    ...(report && { result: safeReport(report) }),
  };
}

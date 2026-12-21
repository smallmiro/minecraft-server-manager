import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { inspectSource, MigrationError, parseJob, type MigrationJob, type ArchiveJob } from './source.js';
import { inventory, publish, type CopyHooks } from './copy.js';
import { backup } from './archive.js';
import { restore } from './restore.js';

interface Report extends Partial<Omit<MigrationJob, 'action'>> {
  action?: MigrationJob['action'] | ArchiveJob['action'];
  backupId?: string;
  skipped?: boolean;
  unchanged?: boolean;
  recovery?: string;
  maps?: string[];
  ok: boolean;
  storage?: 'shared' | 'internal' | 'legacy-link';
  paths: string[];
  bytes: number;
  files: number;
  assignments: string[];
  conflicts: string[];
  downtime: string;
  verified: boolean;
  alreadyMigrated: boolean;
  error?: string;
}

export async function runJob(
  raw: string,
  paths: { input: string; data: string; archives?: string },
  hooks: CopyHooks = {},
): Promise<Report> {
  const report: Report = {
    ok: false, paths: [], bytes: 0, files: 0, assignments: [], conflicts: [],
    downtime: 'Stop source before snapshot and keep destination offline through copy and SHA-256 verification.',
    verified: false, alreadyMigrated: false,
  };
  try {
    const job = parseJob(raw);
    Object.assign(report, job);
    if (!('sourceServer' in job)) {
      report.downtime = 'Keep the server stopped until the Job finishes and releases its lock.';
      const archives = paths.archives ?? '/archives';
      const result = job.action === 'restore'
        ? await restore(job, paths.data, archives, hooks, report)
        : job.action === 'backup'
          ? await backup(job, paths.data, archives, hooks)
          : await (await import('./map.js')).renderMap(job, paths.data, archives, hooks);
      return Object.assign(report, result, { ok: true });
    }
    const source = await inspectSource(paths.input, job);
    const { storage, paths: sources, assignments, conflicts } = source;
    Object.assign(report, { storage, paths: sources, assignments, conflicts });
    const { trees, bytes, files } = await inventory(source);
    Object.assign(report, { bytes, files });
    if (job.action === 'migrate') {
      if (conflicts.length) throw new MigrationError('Resolve source conflicts before migrating');
      report.alreadyMigrated = await publish(paths.data, job, source, trees, hooks);
      report.verified = true;
    }
    report.ok = true;
  } catch (error) {
    // Filesystem errors can contain untrusted names and private host paths.
    report.error = error instanceof MigrationError ? error.message : 'World job failed';
    report.recovery = report.action === 'restore' && !report.unchanged
      ? 'Retry the same restore ID while the server remains stopped.'
      : 'Check the input and storage capacity before retrying the Job.';
  }
  return report;
}

export function terminationMessage(report: Report): string {
  const encoded = JSON.stringify(report);
  if (Buffer.byteLength(encoded) <= 3500) return encoded;
  const summary = { ...report, assignments: report.assignments.slice(0, 4), assignmentCount: report.assignments.length, truncated: true };
  return JSON.stringify(summary);
}

async function main() {
  const report = await runJob(process.env.MCCTL_JOB ?? '', { input: '/input', data: '/data' });
  await writeFile('/dev/termination-log', terminationMessage(report));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  void main().catch(() => { process.exitCode = 1; });
}

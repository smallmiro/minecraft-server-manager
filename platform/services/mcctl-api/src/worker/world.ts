import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { inspectSource, MigrationError, parseJob, type MigrationJob } from './source.js';
import { inventory, publish, type CopyHooks } from './copy.js';

interface Report extends Partial<MigrationJob> {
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
  paths: { input: string; data: string },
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

import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditActionEnum } from '../src/domain/value-objects/AuditAction.js';
import type { AuditLogData } from '../src/domain/entities/AuditLog.js';
import { SqliteAuditLogRepository } from '../src/infrastructure/adapters/SqliteAuditLogRepository.js';

const entry = (over: Partial<AuditLogData>): AuditLogData => ({
  action: AuditActionEnum.SERVER_CONFIG_UPDATE,
  actor: 'admin', targetType: 'server', targetName: 's1', details: null, status: 'success', ...over,
});

let dir: string;
let path: string;
let repo: SqliteAuditLogRepository;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'audit-secrets-'));
  path = join(dir, 'audit.db');
  repo = new SqliteAuditLogRepository(path);
});

afterEach(() => {
  repo.close();
  rmSync(dir, { recursive: true, force: true });
});

const stored = () => {
  const db = new Database(path, { readonly: true });
  try {
    return JSON.stringify(db.prepare('SELECT * FROM audit_logs').all());
  } finally {
    db.close();
  }
};

test('a changed password is stored masked, other values are kept', async () => {
  await repo.log(entry({
    details: {
      changedFields: ['rconPassword', 'websocketPassword', 'motd'],
      changes: {
        rconPassword: { before: 'old-hunter2', after: 'new-hunter2' },
        websocketPassword: { after: 'new-hunter2' },
        motd: { before: 'Hi', after: 'Hello' },
      },
    },
  }));

  expect(stored()).not.toContain('hunter2');
  expect((await repo.findAll())[0]!.details).toEqual({
    changedFields: ['rconPassword', 'websocketPassword', 'motd'],
    changes: { rconPassword: '***', websocketPassword: '***', motd: { before: 'Hi', after: 'Hello' } },
  });
});

test('a failed change is stored masked, its error message included', async () => {
  await repo.log(entry({
    status: 'failure',
    details: { updates: { rconPassword: 'hunter2', motd: 'Hi' } },
    errorMessage: 'cannot write RCON_PASSWORD=hunter2',
  }));

  expect(stored()).not.toContain('hunter2');
  const [log] = await repo.findAll();
  expect(log!.details).toEqual({ updates: { rconPassword: '***', motd: 'Hi' } });
  expect(log!.errorMessage).toBe('cannot write RCON_PASSWORD=***');
});

test('rows stored before the fix are masked on read', async () => {
  await repo.log(entry({ details: { changes: {} } }));
  const db = new Database(path);
  db.prepare('UPDATE audit_logs SET details = ?, error_message = ?')
    .run('{"changes":{"rconPassword":{"before":"hunter2"}}}', 'RCON_PASSWORD=hunter2');
  const { id } = db.prepare('SELECT id FROM audit_logs').get() as { id: string };
  db.close();

  const logs = [...(await repo.findAll()), (await repo.findById(id))!];
  expect(logs).toHaveLength(2);
  expect(JSON.stringify(logs)).not.toContain('hunter2');
  expect(logs[0]!.details).toEqual({ changes: { rconPassword: '***' } });
});

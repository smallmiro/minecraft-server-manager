import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { AuditActionEnum, type WorldBackupError } from '@minecraft-docker/shared';
import { redactText } from '@minecraft-docker/shared/utils';
import { managementActor } from '../lib/management-client.js';
import { writeAuditLog } from '../services/audit-log-service.js';
import { backupErrorStatus, shortHash } from '../lib/world-backup.js';
import {
  BackupStatusResponseSchema,
  BackupPushRequestSchema,
  BackupPushResponseSchema,
  BackupHistoryResponseSchema,
  BackupRestoreRequestSchema,
  BackupRestoreResponseSchema,
  ErrorResponseSchema,
  type BackupPushRequest,
  type BackupRestoreRequest,
} from '../schemas/backup.js';

interface BackupPushRoute {
  Body: BackupPushRequest;
}

interface BackupRestoreRoute {
  Body: BackupRestoreRequest;
}

const errorResponses = {
  400: ErrorResponseSchema,
  404: ErrorResponseSchema,
  409: ErrorResponseSchema,
  500: ErrorResponseSchema,
  503: ErrorResponseSchema,
};

/**
 * Backup management routes plugin (ADR-0001 "Backup Port", #732).
 * All work goes through IWorldBackupPort; there is no script lookup.
 */
const backupPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const cluster = fastify.container.runtimeKind === 'kubernetes';
  const backup = () => fastify.container.worldBackupPort();

  const sendError = (reply: FastifyReply, error: WorldBackupError) => {
    const { status, error: name } = backupErrorStatus(error.code);
    if (status >= 500) fastify.log.error({ code: error.code }, error.message);
    return reply.code(status).send({ error: name, message: error.message });
  };

  const audit = (
    request: FastifyRequest, action: AuditActionEnum, targetName: string,
    details: Record<string, unknown> | null, error?: WorldBackupError,
  ) => writeAuditLog({
    action, actor: managementActor(request), targetType: 'backup', targetName, details,
    status: error ? 'failure' : 'success',
    errorMessage: error ? redactText(error.message) : null,
  });

  fastify.get('/api/backup/status', {
    schema: {
      description: 'Get backup configuration status',
      tags: ['backup'],
      response: { 200: BackupStatusResponseSchema, 500: ErrorResponseSchema },
    },
  }, async (_request, reply) => {
    const r = await backup().status();
    if (!r.ok) return sendError(reply, r.error);
    const { configured, repository, branch, lastBackup } = r.value;
    return reply.send({ configured, repository, branch, lastBackup: lastBackup?.date.toISOString() });
  });

  fastify.post<BackupPushRoute>('/api/backup/push', {
    schema: {
      description: 'Push worlds backup to GitHub',
      tags: ['backup'],
      body: BackupPushRequestSchema,
      response: { 200: BackupPushResponseSchema, ...errorResponses },
    },
  }, async (request: FastifyRequest<BackupPushRoute>, reply: FastifyReply) => {
    if (cluster && request.body?.stop !== true) {
      return reply.code(400).send({ error: 'BadRequest', message: 'Confirm stopping all servers for backup' });
    }
    const { message, allowMissing } = request.body ?? {};
    const r = await backup().push({ message, allowMissing: allowMissing === true });
    const note = message === undefined ? {} : { message: redactText(message) };
    if (!r.ok) {
      await audit(request, AuditActionEnum.BACKUP_PUSH, 'worlds', note, r.error);
      return sendError(reply, r.error);
    }
    await audit(request, AuditActionEnum.BACKUP_PUSH, r.value.commit || 'worlds', { ...note, changed: r.value.changed });
    for (const w of [...r.value.warnings, ...r.value.skipped]) fastify.log.warn(`backup: ${w}`);
    return reply.send({
      success: true,
      commitHash: cluster ? r.value.commit : shortHash(r.value.commit),
      message: cluster ? 'World archives created' : r.value.changed ? 'Backup pushed successfully' : 'No changes to backup',
    });
  });

  fastify.get('/api/backup/history', {
    schema: {
      description: 'Get backup history (git commits)',
      tags: ['backup'],
      response: { 200: BackupHistoryResponseSchema, 400: ErrorResponseSchema, 500: ErrorResponseSchema },
    },
  }, async (_request, reply) => {
    const status = await backup().status();
    if (!status.ok) return sendError(reply, status.error);
    if (!status.value.configured) {
      return reply.code(400).send({ error: 'BadRequest', message: 'Backup not configured' });
    }
    const r = await backup().history(cluster ? 100 : 20); // a cluster has one per world
    if (!r.ok) return sendError(reply, r.error);
    const commits = r.value.map((c) => ({
      hash: cluster ? c.hash : shortHash(c.hash)!,
      message: c.message,
      date: c.date.toISOString(),
      author: c.author,
    }));
    return reply.send({ commits, total: commits.length });
  });

  fastify.post<BackupRestoreRoute>('/api/backup/restore', {
    schema: {
      description: 'Restore worlds from a backup commit (all servers must be stopped)',
      tags: ['backup'],
      body: BackupRestoreRequestSchema,
      response: { 200: BackupRestoreResponseSchema, ...errorResponses },
    },
  }, async (request: FastifyRequest<BackupRestoreRoute>, reply: FastifyReply) => {
    if (cluster && request.body?.confirm !== true) {
      return reply.code(400).send({ error: 'BadRequest', message: 'Confirm restoring the selected backup' });
    }
    const { commitHash } = request.body;
    const r = await backup().restore(commitHash);
    const details = r.ok && r.value.skipped.length ? { skipped: r.value.skipped } : null;
    await audit(request, AuditActionEnum.BACKUP_RESTORE, commitHash, details, r.ok ? undefined : r.error);
    if (!r.ok) return sendError(reply, r.error);
    for (const s of r.value.skipped) fastify.log.warn(`restore skipped ${s}`);
    return reply.send({ success: true, message: `Restored to commit ${commitHash}`, skipped: r.value.skipped });
  });
};

export default fp(backupPlugin, {
  name: 'backup-routes',
  fastify: '5.x',
});

export { backupPlugin };

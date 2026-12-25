/**
 * AuditAction Value Object
 * Represents actions that are audited in the system
 */
export enum AuditActionEnum {
  // Server lifecycle
  SERVER_CREATE = 'server.create',
  SERVER_DELETE = 'server.delete',
  SERVER_START = 'server.start',
  SERVER_STOP = 'server.stop',
  SERVER_RESTART = 'server.restart',

  // Server configuration
  SERVER_CONFIG_UPDATE = 'server.config',
  SERVER_HOSTNAME_UPDATE = 'server.hostname',

  // Console command (#1116); details.command has its secrets masked
  SERVER_RCON = 'server.rcon',

  // Player connections
  PLAYER_JOIN = 'player.join',
  PLAYER_LEAVE = 'player.leave',

  // Player management
  PLAYER_WHITELIST_ADD = 'player.whitelist.add',
  PLAYER_WHITELIST_REMOVE = 'player.whitelist.remove',
  PLAYER_WHITELIST_TOGGLE = 'player.whitelist.toggle',
  PLAYER_BAN = 'player.ban',
  PLAYER_UNBAN = 'player.unban',
  PLAYER_OP = 'player.op',
  PLAYER_OP_LEVEL_UPDATE = 'player.op.level',
  PLAYER_DEOP = 'player.deop',
  PLAYER_KICK = 'player.kick',

  // World management
  WORLD_CREATE = 'world.create',
  WORLD_DELETE = 'world.delete',
  WORLD_ASSIGN = 'world.assign',
  WORLD_RELEASE = 'world.release',
  WORLD_MAP_RENDER = 'world.map.render',

  // System
  AUDIT_PURGE = 'audit.purge',
  PLATFORM_SETTINGS_UPDATE = 'platform.settings.update',

  // Mod management
  MOD_ADD = 'mod.add',
  MOD_REMOVE = 'mod.remove',

  // Playit.gg agent
  PLAYIT_START = 'playit.start',
  PLAYIT_STOP = 'playit.stop',

  // Tailscale sidecar (#898)
  TAILSCALE_SETUP = 'tailscale.setup',
  TAILSCALE_START = 'tailscale.start',
  TAILSCALE_STOP = 'tailscale.stop',

  // mc-router
  ROUTER_RESTART = 'router.restart',

  // File management
  FILE_READ = 'file.read',
  FILE_WRITE = 'file.write',
  FILE_DELETE = 'file.delete',
  FILE_MKDIR = 'file.mkdir',
  FILE_RENAME = 'file.rename',
  FILE_UPLOAD = 'file.upload',
  FILE_DOWNLOAD = 'file.download',

  // World backup (#1116)
  BACKUP_PUSH = 'backup.push',
  BACKUP_RESTORE = 'backup.restore',

  // Backup schedule management
  BACKUP_SCHEDULE_CREATE = 'backup.schedule.create',
  BACKUP_SCHEDULE_UPDATE = 'backup.schedule.update',
  BACKUP_SCHEDULE_DELETE = 'backup.schedule.delete',
  BACKUP_SCHEDULE_ENABLE = 'backup.schedule.enable',
  BACKUP_SCHEDULE_DISABLE = 'backup.schedule.disable',
  BACKUP_SCHEDULE_RUN = 'backup.schedule.run',

  // Config snapshot management
  CONFIG_SNAPSHOT_CREATE = 'config.snapshot.create',
  CONFIG_SNAPSHOT_DELETE = 'config.snapshot.delete',
  CONFIG_SNAPSHOT_RESTORE = 'config.snapshot.restore',

  // Config snapshot schedule management
  CONFIG_SNAPSHOT_SCHEDULE_CREATE = 'config.snapshot.schedule.create',
  CONFIG_SNAPSHOT_SCHEDULE_UPDATE = 'config.snapshot.schedule.update',
  CONFIG_SNAPSHOT_SCHEDULE_DELETE = 'config.snapshot.schedule.delete',
  CONFIG_SNAPSHOT_SCHEDULE_ENABLE = 'config.snapshot.schedule.enable',
  CONFIG_SNAPSHOT_SCHEDULE_DISABLE = 'config.snapshot.schedule.disable',
}

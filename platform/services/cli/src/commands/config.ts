import { Paths, log, colors, setServerProxyProtocol } from '@minecraft-docker/shared';
import { ShellExecutor } from '../lib/shell.js';
import { writeServerConfig } from '../lib/server-config.js';
import { getContainer } from '../infrastructure/index.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyEnvChanges } from '@minecraft-docker/shared/utils';

/** Keys that decide where a server's world lives, besides LEVEL/WORLD_NAME (#670). */
const WORLD_LOCATION_KEYS = new Set(['EXTRA_ARGS']);

export interface ConfigCommandOptions {
  root?: string;
  serverName?: string;
  key?: string;
  value?: string;
  json?: boolean;
  // Shortcut flags
  cheats?: boolean;
  noCheats?: boolean;
  pvp?: boolean;
  noPvp?: boolean;
  commandBlock?: boolean;
  noCommandBlock?: boolean;
  /** `--proxy-protocol on|off` (#901); a bare flag arrives as `true` and is rejected. */
  proxyProtocol?: string | boolean;
}

// Shortcut flag mappings
const SHORTCUTS: Record<string, { key: string; value: string }> = {
  cheats: { key: 'ALLOW_CHEATS', value: 'true' },
  noCheats: { key: 'ALLOW_CHEATS', value: 'false' },
  pvp: { key: 'PVP', value: 'true' },
  noPvp: { key: 'PVP', value: 'false' },
  commandBlock: { key: 'ENABLE_COMMAND_BLOCK', value: 'true' },
  noCommandBlock: { key: 'ENABLE_COMMAND_BLOCK', value: 'false' },
};

/**
 * View or modify server configuration
 */
export async function configCommand(options: ConfigCommandOptions): Promise<number> {
  const paths = new Paths(options.root);

  if (!paths.isInitialized()) {
    log.error('Platform not initialized. Run: mcctl init');
    return 1;
  }

  if (!options.serverName) {
    log.error('Server name is required');
    log.info('Usage: mcctl config <server> [key] [value]');
    log.info('       mcctl config <server> --cheats');
    log.info('       mcctl config <server> --proxy-protocol on|off');
    return 1;
  }

  const shell = new ShellExecutor(paths);

  // Check if server exists
  const config = shell.readConfig(options.serverName);
  if (config === null) {
    log.error(`Server '${options.serverName}' not found`);
    return 1;
  }

  if (options.proxyProtocol !== undefined) {
    return setProxyProtocol(paths, options);
  }

  // Handle shortcut flags
  for (const [flagName, mapping] of Object.entries(SHORTCUTS)) {
    if (options[flagName as keyof ConfigCommandOptions]) {
      const success = await shell.writeConfigValue(options.serverName, mapping.key, mapping.value);
      if (success) {
        console.log(colors.green(`✓ ${mapping.key}=${mapping.value}`));
        log.info('Restart server to apply changes: mcctl stop <server> && mcctl start <server>');
        return 0;
      } else {
        log.error(`Failed to update ${mapping.key}`);
        return 1;
      }
    }
  }

  // View all config
  if (!options.key) {
    if (options.json) {
      console.log(JSON.stringify(config, null, 2));
    } else {
      console.log(colors.bold(`\nConfiguration for ${options.serverName}:\n`));
      for (const [key, value] of Object.entries(config)) {
        console.log(`  ${colors.cyan(key)}=${value}`);
      }
      console.log('');
    }
    return 0;
  }

  // View specific key
  if (options.value === undefined) {
    const currentValue = config[options.key];
    if (currentValue === undefined) {
      log.error(`Key '${options.key}' not found in config`);
      return 1;
    }
    if (options.json) {
      console.log(JSON.stringify({ [options.key]: currentValue }));
    } else {
      console.log(`${options.key}=${currentValue}`);
    }
    return 0;
  }

  // An empty value removes the key: the image default applies again
  if (options.value === '') {
    return removeConfigKey(paths, options.serverName, options.key, config, options.json);
  }

  // Set config value
  const oldValue = config[options.key];

  // LEVEL (or WORLD_NAME when no LEVEL is set) is a world assignment (#670)
  let success: boolean;
  const world = await assignIfWorldChanges(options, config);
  if (world === 'refused' || !(await locationChangeAllowed(paths, options))) {
    return 1;
  } else if (world === 'assigned' && options.key === 'LEVEL') {
    success = true; // the assignment port wrote LEVEL
  } else {
    success = await shell.writeConfigValue(options.serverName, options.key, options.value);
  }

  if (success) {
    if (options.json) {
      console.log(JSON.stringify({
        server: options.serverName,
        key: options.key,
        oldValue: oldValue ?? null,
        newValue: options.value,
      }));
    } else {
      if (oldValue !== undefined) {
        console.log(colors.green(`✓ ${options.key}: ${oldValue} → ${options.value}`));
      } else {
        console.log(colors.green(`✓ ${options.key}=${options.value} (added)`));
      }
      log.info('Restart server to apply changes: mcctl stop <server> && mcctl start <server>');
    }
    return 0;
  } else {
    log.error(`Failed to update ${options.key}`);
    return 1;
  }
}

/** `config <server> KEY ""`: remove KEY from the server's config (through server.yaml, like a write). */
async function removeConfigKey(
  paths: Paths,
  serverName: string,
  key: string,
  config: Record<string, string>,
  json?: boolean
): Promise<number> {
  // LEVEL/WORLD_NAME decide the world: change them with a value, which runs the assignment rules (#670)
  if (key === 'LEVEL' || key === 'WORLD_NAME') {
    log.error(`${key} cannot be removed: set a world name instead (mcctl config ${serverName} ${key} <world>)`);
    return 1;
  }
  const had = config[key] !== undefined;
  if (had) {
    try {
      await writeServerConfig(paths, serverName, { remove: [key] });
    } catch (error) {
      log.error(error instanceof Error ? error.message : String(error));
      return 1;
    }
  }
  if (json) {
    console.log(JSON.stringify({ server: serverName, key, removed: had }));
  } else if (had) {
    console.log(colors.green(`✓ ${key} removed (was ${config[key]}); the image default applies`));
    log.info('Restart server to apply changes: mcctl stop <server> && mcctl start <server>');
  } else {
    console.log(`${key} is not set in config; nothing to remove`);
  }
  return 0;
}

/**
 * Route a LEVEL/WORLD_NAME change that changes the server's effective world
 * (LEVEL, else WORLD_NAME) through the assignment rules: R1, R7 and a
 * stopped server. A WORLD_NAME under a set LEVEL changes nothing and is
 * written as before.
 */
async function assignIfWorldChanges(
  options: ConfigCommandOptions,
  config: Record<string, string>
): Promise<'unchanged' | 'assigned' | 'refused'> {
  const { key, value, serverName } = options;
  if ((key !== 'LEVEL' && key !== 'WORLD_NAME') || !value || !serverName) return 'unchanged';

  const container = getContainer(options.root);
  try {
    const snapshot = await container.worldAssignmentPort.snapshot();
    const before = snapshot.assignments.find((a) => a.server === serverName)?.world;
    const after = key === 'LEVEL' ? value : config['LEVEL']?.trim() || value;
    if (before === after) return 'unchanged';

    const result = await container.worldManagementUseCase.assignWorldByName(after, serverName, {
      requireExisting: false,
    });
    if (!result.success) {
      log.error(result.error || 'Failed to change the world');
      return 'refused';
    }
    return 'assigned';
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return 'refused';
  }
}

/**
 * A write to a world-location key (EXTRA_ARGS --universe) that moves the
 * server between worlds/ and its data directory is checked like any other
 * assignment change: the proposed config.env must pass the assignment rules
 * and the server must be stopped.
 */
async function locationChangeAllowed(paths: Paths, options: ConfigCommandOptions): Promise<boolean> {
  const { key, value, serverName } = options;
  if (!key || !WORLD_LOCATION_KEYS.has(key) || value === undefined || !serverName) return true;
  try {
    const content = readFileSync(join(paths.servers, serverName, 'config.env'), 'utf-8');
    const proposed = applyEnvChanges(content, { set: { [key]: value } });
    const refused = await getContainer(options.root).worldManagementUseCase.checkConfigChange(serverName, proposed);
    if (refused) {
      log.error(refused.message);
      return false;
    }
    return true;
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** `config <server> --proxy-protocol on|off` (#901): writes the spec and paper-global.yml; a stopped container is recreated by the use case, a running one is left alone. */
async function setProxyProtocol(paths: Paths, options: ConfigCommandOptions): Promise<number> {
  const server = options.serverName!;
  const flag = typeof options.proxyProtocol === 'string' ? options.proxyProtocol.toLowerCase() : '';
  if (flag !== 'on' && flag !== 'off') {
    log.error(`Invalid value for --proxy-protocol: allowed values are on, off`);
    return 1;
  }
  const enabled = flag === 'on';

  try {
    const result = await setServerProxyProtocol(getContainer(options.root).serverProxyProtocolDeps, server, enabled);
    if (options.json) {
      console.log(JSON.stringify({
        server,
        proxyProtocol: result.enabled,
        changed: result.changed,
        recreated: result.recreated,
        recreateRequired: result.recreateRequired,
        ...(result.recreateWarning ? { recreateWarning: result.recreateWarning } : {}),
        paperGlobalPath: result.paperGlobalPath,
      }));
      return 0;
    }
    const state = result.enabled ? 'on' : 'off';
    console.log(colors.green(result.changed
      ? `✓ PROXY protocol ${state} for ${server}`
      : `✓ PROXY protocol already ${state} for ${server}`));
    if (result.recreated) {
      log.info('✓ Stopped container recreated with the new setting; it applies on the next start (including an auto-scale wake)');
    }
    if (result.recreateWarning) log.warn(result.recreateWarning);
    if (result.recreateRequired) {
      log.info(`Apply with: mcctl stop ${server} && mcctl start ${server} (restart does not apply; container must be recreated)`);
      if (result.enabled) {
        log.warn(
          'Until the container is recreated, a restart or an auto-scale wake starts the server with the new setting ' +
          'behind the old router route, and players cannot join. Recreate it right away.'
        );
      }
    }
    return 0;
  } catch (error) {
    log.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

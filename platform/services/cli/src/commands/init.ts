import { existsSync, mkdirSync, copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { stdinInput } from '../infrastructure/terminal-input.js';
import { isIPv4 } from 'node:net';
import { join, dirname } from 'node:path';
import { ensureMinecraftNetwork, restartRouterService } from '../infrastructure/compose-project.js';
import { randomUUID } from 'node:crypto';
import { Paths, Config, log, colors, checkPlatformPrerequisites, tailscaleSetupIssues, DEFAULT_TAILSCALE_HOSTNAME } from '@minecraft-docker/shared';
import type { McctlConfig } from '@minecraft-docker/shared';
import { selectHostIPs, getNetworkInterfaces } from '../lib/prompts/ip-select.js';
import { multiselect, text, select, confirm, password, isCancel } from '@clack/prompts';
import { detectDockerGid, setDockerGid } from '../lib/docker-gid.js';
import { randomizeRconPassword } from '../lib/rcon-password.js';
import { displayPrerequisiteReport } from '../lib/prerequisite-display.js';
import { writeAgentFiles } from '../lib/agent-files-report.js';
import { printBanner, type UpdateCheckResult } from '../lib/banner.js';
import {
  getInstalledVersion,
  fetchLatestVersionForced,
  isUpdateAvailable,
} from '../lib/update-checker.js';
import { atomicWriteFileSync, parseEnvDocument } from '@minecraft-docker/shared/utils';
import { rerenderServers } from '../lib/server-config.js';
import { ensurePlayitService } from './playit.js';
import { tailscaleDeps, runTailscaleSetup } from './tailscale.js';

/** The server image needs the Linux user's IDs to write the bind-mounted worlds directory. */
export function serverOwnerEnv(platform: NodeJS.Platform, uid?: number, gid?: number) {
  if (platform !== 'linux' || !uid || !gid) return undefined;
  return { UID: String(uid), GID: String(gid) };
}

/**
 * Initialize the platform
 */
export async function initCommand(options: {
  root?: string;
  skipValidation?: boolean;
  skipDocker?: boolean;
  reconfigure?: boolean;
  upgrade?: boolean;
  playitKey?: string;
  playitKeyStdin?: boolean;
  noPlayit?: boolean;
  tailscaleKey?: string;
  noTailscale?: boolean;
  hostIp?: string;
  noTelemetry?: boolean;
}, input = stdinInput): Promise<number> {
  // Route to upgrade command if --upgrade flag is set
  if (options.upgrade) {
    const { upgradeCommand } = await import('./upgrade.js');
    return upgradeCommand({ root: options.root });
  }

  const paths = new Paths(options.root);
  const config = new Config(paths);

  // Get version info for banner
  const version = getInstalledVersion();

  // Check for updates (non-blocking, with timeout)
  let updateInfo: UpdateCheckResult | null = null;
  try {
    const latestVersion = await fetchLatestVersionForced();
    if (latestVersion && isUpdateAvailable(version, latestVersion)) {
      updateInfo = {
        currentVersion: version,
        latestVersion,
        updateCommand: 'npm install -g @minecraft-docker/mcctl',
      };
    }
  } catch {
    // Silently ignore update check failures
  }

  // Print creeper banner
  printBanner({ version, updateInfo });

  console.log(`  Data directory: ${colors.cyan(paths.root)}`);
  console.log('');

  if (options.tailscaleKey && options.noTailscale) {
    log.error('--tailscale-key and --no-tailscale contradict each other');
    return 1;
  }

  // Check if already initialized
  if (paths.isInitialized()) {
    if (options.tailscaleKey) {
      log.warn('--tailscale-key is ignored on an initialized platform. Run: mcctl tailscale setup --auth-key <key>');
    }
    if (options.reconfigure) {
      return reconfigureCommand(paths, config);
    }
    log.warn('Platform is already initialized');
    console.log(`  Config: ${paths.configFile}`);
    console.log(`  Compose: ${paths.composeFile}`);
    console.log('');
    console.log('  To reconfigure settings:');
    console.log(`    ${colors.cyan('mcctl init --reconfigure')}`);
    console.log('');
    console.log('  To reinitialize, delete the data directory first:');
    console.log(`    ${colors.dim(`rm -rf ${paths.root}`)}`);
    console.log('');
    return 0;
  }

  const hostIps = options.hostIp?.split(',').map(ip => ip.trim());
  if (hostIps?.some(ip => !isIPv4(ip))) {
    log.error('--host-ip requires a comma-separated list of IPv4 addresses');
    return 1;
  }
  if (options.tailscaleKey) {
    const issues = tailscaleSetupIssues({ authKey: options.tailscaleKey, hostname: DEFAULT_TAILSCALE_HOSTNAME, hasNodeState: false });
    if (issues.length > 0) {
      log.error(`--tailscale-key: ${issues.join('; ')}`);
      return 1;
    }
  }
  if (options.playitKeyStdin && (options.playitKey !== undefined || options.noPlayit)) {
    log.error('--playit-key-stdin cannot be combined with --playit-key or --no-playit');
    return 1;
  }
  const suppliedPlayitKey = options.playitKeyStdin ? await input.readLine() : options.playitKey;
  if (options.playitKeyStdin && !suppliedPlayitKey?.trim()) {
    log.error('Supply a playit.gg key on stdin');
    return 1;
  }
  if (!input.isTerminal) {
    if (!hostIps) {
      log.error('Supply --host-ip when stdin is not a terminal');
      return 1;
    }
    if (!suppliedPlayitKey && !options.noPlayit) {
      log.error('Supply --no-playit or --playit-key when stdin is not a terminal');
      return 1;
    }
  }

  // Step 1: Validate prerequisites
  if (!options.skipValidation) {
    console.log(colors.cyan('[1/6] Checking prerequisites...'));

    const report = checkPlatformPrerequisites();
    if (!displayPrerequisiteReport(report)) {
      return 1;
    }

    console.log('');
  }

  // Step 2: Create directory structure
  console.log(colors.cyan('[2/6] Creating directory structure...'));

  const directories = [
    paths.root,
    paths.servers,
    paths.serverTemplate,
    paths.worlds,
    join(paths.root, 'shared', 'plugins'),
    paths.backups,
  ];

  for (const dir of directories) {
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
      console.log(`  Created: ${dir.replace(paths.root, '~/minecraft-servers')}`);
    }
  }
  console.log('');

  // Step 3: Copy template files
  console.log(colors.cyan('[3/6] Copying template files...'));

  const owner = serverOwnerEnv(process.platform, process.getuid?.(), process.getgid?.());
  const templateFiles: Array<{ src: string; dest: string; transform?: (content: string) => string }> = [
    { src: 'docker-compose.yml', dest: 'docker-compose.yml' },
    { src: '.env.example', dest: '.env', transform: randomizeRconPassword },
    { src: 'gitignore.template', dest: '.gitignore' },
    { src: 'servers/compose.template.yml', dest: 'servers/compose.yml' },
    {
      src: 'servers/global.env', dest: 'servers/global.env',
      // Keep UID out of the platform .env: Bash reserves it as a read-only variable.
      transform: content => owner ? `${content.trimEnd()}\nUID=${owner.UID}\nGID=${owner.GID}\n` : content,
    },
    { src: 'servers/_template/docker-compose.yml', dest: 'servers/_template/docker-compose.yml' },
    { src: 'servers/_template/config.env', dest: 'servers/_template/config.env' },
  ];

  for (const { src, dest, transform } of templateFiles) {
    const srcPath = join(paths.templates, src);
    const destPath = join(paths.root, dest);

    if (!existsSync(srcPath)) {
      log.warn(`Template not found: ${src}`);
      continue;
    }

    const destDir = dirname(destPath);
    if (!existsSync(destDir)) {
      mkdirSync(destDir, { recursive: true });
    }

    if (transform) {
      let content = readFileSync(srcPath, 'utf-8');
      content = transform(content);
      atomicWriteFileSync(destPath, content);
    } else {
      copyFileSync(srcPath, destPath);
    }

    console.log(`  Copied: ${dest}`);
  }
  if (setDockerGid(join(paths.root, '.env'), detectDockerGid())) {
    console.log('  ✓ Set DOCKER_GID from docker socket');
  }
  console.log('');

  // Step 4: Configure host IP(s)
  console.log(colors.cyan('[4/6] Configuring host IP address(es)...'));

  let selectedIPs: string | null;
  if (hostIps) {
    selectedIPs = [...new Set(hostIps)].join(',');
  } else {
    // Detect available network interfaces
    const interfaces = getNetworkInterfaces();
    if (interfaces.length > 0) {
      console.log('');
      console.log('  Detected network interfaces:');
      for (const iface of interfaces.slice(0, 5)) {  // Show max 5
        console.log(`    ${colors.cyan(iface.address)} (${iface.name})`);
      }
      if (interfaces.length > 5) {
        console.log(`    ... and ${interfaces.length - 5} more`);
      }
      console.log('');
    }

    selectedIPs = await selectHostIPs();
  }

  const addresses = selectedIPs?.split(',') ?? [];
  const primaryIp = addresses[0];
  if (!primaryIp) log.warn('IP selection cancelled. Using auto-detection.');
  if (existsSync(paths.envFile)) {
    const updates: Record<string, string> = { HOST_IP: primaryIp ?? '' };
    if (addresses.length > 1) updates['HOST_IPS'] = addresses.join(',');
    await config.updateEnv(updates);
    if (primaryIp) console.log(`  ✓ Set HOST_IP=${primaryIp}`);
    if (addresses.length > 1) console.log(`  ✓ Set HOST_IPS=${selectedIPs}`);
  }
  console.log('');

  // Step 4.5: Configure playit.gg (optional)
  console.log(colors.cyan('[4.5/6] Configuring playit.gg (optional)...'));

  let playitEnabled = false;
  let playitSecretKey: string | undefined;

  // Determine playit setup from options or prompt
  if (suppliedPlayitKey) {
    // Non-interactive initialization
    playitEnabled = true;
    playitSecretKey = suppliedPlayitKey;
    console.log('  ✓ playit.gg enabled');
  } else if (options.noPlayit) {
    // Non-interactive: --no-playit provided
    playitEnabled = false;
    console.log('  ✓ playit.gg disabled (via --no-playit)');
  } else {
    // Interactive mode: prompt user
    console.log('');
    console.log('  playit.gg enables external access without port forwarding.');
    console.log('  Setup: https://playit.gg/account/agents/new-docker');
    console.log('');

    const enablePlayit = await confirm({
      message: 'Enable playit.gg tunneling?',
      initialValue: false,
    });

    if (isCancel(enablePlayit)) {
      log.warn('Playit setup cancelled. Continuing without playit.gg.');
      playitEnabled = false;
    } else if (enablePlayit) {
      playitEnabled = true;

      // Prompt for SECRET_KEY
      const secretKey = await password({
        message: 'playit.gg SECRET_KEY?',
        validate: (value) => {
          if (!value || value.trim().length === 0) {
            return 'SECRET_KEY is required';
          }
          return undefined;
        },
      });

      if (isCancel(secretKey)) {
        log.warn('SECRET_KEY input cancelled. Disabling playit.gg.');
        playitEnabled = false;
      } else {
        playitSecretKey = secretKey as string;
        console.log('  ✓ playit.gg SECRET_KEY configured');
      }
    } else {
      playitEnabled = false;
      console.log('  ✓ playit.gg disabled');
    }
  }

  // Update .env file with PLAYIT_SECRET_KEY if enabled
  if (playitEnabled && playitSecretKey) {
    const envPath = join(paths.root, '.env');
    if (existsSync(envPath)) {
      let envContent = readFileSync(envPath, 'utf-8');

      // Check if PLAYIT_SECRET_KEY line already exists (commented or not)
      if (envContent.includes('PLAYIT_SECRET_KEY=')) {
        // Replace existing line
        envContent = envContent.replace(
          /^#?\s*PLAYIT_SECRET_KEY=.*$/m,
          `PLAYIT_SECRET_KEY=${playitSecretKey}`
        );
      } else {
        // Add new line in the playit.gg section
        const playitSectionRegex = /# External Access \(playit\.gg\)[\s\S]*?(?=\n#|$)/;
        const match = envContent.match(playitSectionRegex);
        if (match) {
          const insertPos = match.index! + match[0].length;
          envContent =
            envContent.slice(0, insertPos) +
            `\nPLAYIT_SECRET_KEY=${playitSecretKey}` +
            envContent.slice(insertPos);
        } else {
          // Fallback: append at the end
          envContent += `\n# playit.gg\nPLAYIT_SECRET_KEY=${playitSecretKey}\n`;
        }
      }

      atomicWriteFileSync(envPath, envContent);
      console.log(`  ✓ Saved PLAYIT_SECRET_KEY to .env`);
    }
    ensurePlayitService(paths);
  }
  console.log('');

  // Step 4.6: Tailscale (optional). The sidecar is set up after the Docker network exists (below).
  let tailscaleKey: string | undefined;
  if (options.tailscaleKey) {
    tailscaleKey = options.tailscaleKey;
  } else if (!options.noTailscale && input.isTerminal) {
    console.log(colors.cyan('[4.6/6] Configuring Tailscale (optional)...'));
    console.log('  Tailscale publishes the console over HTTPS inside your tailnet.');
    const enable = await confirm({ message: 'Set up Tailscale?', initialValue: false });
    if (!isCancel(enable) && enable) {
      for (let attempt = 0; attempt < 2 && !tailscaleKey; attempt++) {
        const key = await password({ message: 'Tailscale auth key (tskey-...)?', mask: '•' });
        const typed = isCancel(key) ? '' : String(key).trim();
        if (!typed) break;
        const issues = tailscaleSetupIssues({ authKey: typed, hostname: DEFAULT_TAILSCALE_HOSTNAME, hasNodeState: false });
        if (issues.length === 0) tailscaleKey = typed;
        else log.warn(issues.join('; '));
      }
      if (!tailscaleKey) log.warn('No valid auth key. Skipping Tailscale; run later: mcctl tailscale setup');
    }
    console.log('');
  }

  // Step 5: Create mcctl config
  console.log(colors.cyan('[5/6] Creating configuration...'));

  const mcctlConfig: McctlConfig = {
    version: '0.1.0',
    initialized: new Date().toISOString(),
    dataDir: paths.root,
    defaultType: 'PAPER',
    defaultVersion: '26.1.1',
    autoStart: true,
    avahiEnabled: true,
    playitEnabled,
    installId: randomUUID(),
    ...(options.noTelemetry && { telemetry: false }),
  };

  config.save(mcctlConfig);
  console.log(`  Created: .mcctl.json`);
  writeAgentFiles(paths);
  console.log('');

  // Step 6: Setup Docker (optional)
  if (!options.skipDocker) {
    console.log(colors.cyan('[6/6] Setting up Docker network...'));

    const envPath = join(paths.root, '.env');
    const envValues = existsSync(envPath) ? parseEnvDocument(readFileSync(envPath, 'utf-8')).values : new Map<string, string>();
    const networkName = envValues.get('MINECRAFT_NETWORK') || undefined;
    const network = ensureMinecraftNetwork(networkName, envValues.get('MINECRAFT_SUBNET') || undefined);
    const shownName = networkName ?? 'minecraft-net';
    if (network === 'exists') {
      console.log(`  ✓ Network ${shownName} already exists`);
    } else if (network === 'created') {
      console.log(`  ✓ Created network: ${shownName}`);
    } else {
      log.warn('Failed to create Docker network (may already exist)');
    }
    console.log('');
  }

  if (tailscaleKey) {
    console.log(colors.cyan('Setting up Tailscale...'));
    if (options.skipDocker) {
      log.warn('--skip-docker: Tailscale was not set up. Run: mcctl tailscale setup');
    } else if ((await runTailscaleSetup(tailscaleDeps.create(paths), { authKey: tailscaleKey }, input, { routerHint: false })) !== 0) {
      log.warn('Tailscale setup failed. Fix the problem above and run: mcctl tailscale setup');
    }
    console.log('');
  }

  // Success message
  console.log(colors.green('═'.repeat(60)));
  console.log(colors.green('  ✓ Platform initialized successfully!'));
  console.log(colors.green('═'.repeat(60)));
  console.log('');
  console.log('  Next steps:');
  console.log('');
  console.log(`  1. Edit configuration (optional):`);
  console.log(`     ${colors.dim(`nano ${paths.envFile}`)}`);
  console.log('');
  console.log(`  2. Create your first server:`);
  console.log(`     ${colors.cyan('mcctl create myserver')}`);
  console.log('');
  console.log(`  3. Start the router (init does not start it):`);
  console.log(`     ${colors.cyan('mcctl router start')}`);
  console.log('');
  console.log(`  4. Connect via Minecraft:`);
  console.log(`     ${colors.cyan('myserver.local:25565')}`);
  console.log('');
  console.log('  AI assistants: start Claude Code, Codex, Antigravity or pi in the data');
  console.log('  directory (see AGENTS.md there). MCP tools need: mcctl console init');
  console.log('');
  console.log('  For help:');
  console.log(`     ${colors.dim('mcctl --help')}`);
  console.log('');

  return 0;
}

/**
 * Configurable settings for reconfiguration
 */
interface ConfigurableSetting {
  key: string;
  label: string;
  source: 'env' | 'config';
  currentValue: string;
  type: 'text' | 'select' | 'confirm' | 'password' | 'ip';
  validate?: (value: string) => string | undefined;
  options?: Array<{ value: string; label: string }>;
}

/**
 * Reconfigure existing platform settings
 */
async function reconfigureCommand(paths: Paths, config: Config): Promise<number> {
  console.log('');
  console.log(colors.bold('═'.repeat(60)));
  console.log(colors.bold('  Minecraft Server Platform - Reconfigure'));
  console.log(colors.bold('═'.repeat(60)));
  console.log('');

  // Load current settings
  const envConfig = config.loadEnv();
  let mcctlConfig = config.load();

  if (!mcctlConfig) {
    // Create default config from .env values for platforms initialized before v2.3.0
    log.warn('Configuration file (.mcctl.json) not found, creating with defaults...');
    mcctlConfig = {
      version: '2.3.0',
      initialized: new Date().toISOString(),
      dataDir: paths.root,
      defaultType: 'PAPER' as const,
      defaultVersion: envConfig.DEFAULT_VERSION || '26.1.1',
      autoStart: true,
      avahiEnabled: false,
      playitEnabled: !!envConfig.PLAYIT_SECRET_KEY,
    };
    config.save(mcctlConfig);
  }

  // Display current settings
  const displayIPs = envConfig.HOST_IPS || envConfig.HOST_IP || 'auto-detect';
  console.log(colors.cyan('Current Settings:'));
  console.log('');
  console.log('  Network:');
  console.log(`    HOST_IP(s):        ${colors.yellow(displayIPs)}`);
  console.log(`    Timezone:          ${colors.yellow(envConfig.TZ || 'system default')}`);
  console.log('');
  console.log('  Security:');
  console.log(`    RCON Password:     ${colors.yellow(envConfig.RCON_PASSWORD ? '********' : 'not set')}`);
  console.log('');

  // Build settings list
  const settings: ConfigurableSetting[] = [
    {
      key: 'HOST_IP',
      label: 'Host IP(s)',
      source: 'env',
      currentValue: displayIPs,
      type: 'ip',
    },
    {
      key: 'TZ',
      label: 'Timezone',
      source: 'env',
      currentValue: envConfig.TZ || 'system default',
      type: 'text',
    },
    {
      key: 'RCON_PASSWORD',
      label: 'RCON Password',
      source: 'env',
      currentValue: envConfig.RCON_PASSWORD ? '********' : 'not set',
      type: 'password',
      validate: (value) => {
        if (value.length < 8) {
          return 'Password must be at least 8 characters';
        }
        return undefined;
      },
    },
  ];

  // Multiselect for settings to change
  const selectedKeys = await multiselect({
    message: 'Select settings to change:',
    options: settings.map((s) => ({
      value: s.key,
      label: s.label,
      hint: `Current: ${s.currentValue}`,
    })),
    required: false,
  });

  if (isCancel(selectedKeys) || (selectedKeys as string[]).length === 0) {
    console.log('');
    log.info('No changes made');
    return 0;
  }

  const keysToChange = selectedKeys as string[];
  const envUpdates: Record<string, string> = {};
  const configUpdates: Partial<McctlConfig> = {};
  let ipChanged = false;
  let newHostIPs = '';

  // Prompt for each selected setting
  for (const key of keysToChange) {
    const setting = settings.find((s) => s.key === key);
    if (!setting) continue;

    console.log('');

    if (setting.type === 'ip') {
      // Use the existing IP selection prompt
      const selectedIPs = await selectHostIPs();
      if (isCancel(selectedIPs) || selectedIPs === null) {
        continue;
      }
      const ipList = selectedIPs.split(',');
      const primaryIP = ipList[0];
      envUpdates['HOST_IP'] = primaryIP!;
      if (ipList.length > 1) {
        envUpdates['HOST_IPS'] = selectedIPs;
      } else if (envConfig.HOST_IPS) {
        // HOST_IPS takes precedence over HOST_IP, so a single choice must clear it
        envUpdates['HOST_IPS'] = '';
      }
      newHostIPs = selectedIPs;
      ipChanged = true;
      console.log(`  ${colors.green('✓')} HOST_IP=${primaryIP}`);
      if (ipList.length > 1) {
        console.log(`  ${colors.green('✓')} HOST_IPS=${selectedIPs}`);
      }
    } else if (setting.type === 'text') {
      const result = await text({
        message: `Enter ${setting.label}:`,
        placeholder: setting.currentValue,
        defaultValue: setting.currentValue === 'system default' ? '' : setting.currentValue,
        validate: setting.validate,
      });
      if (isCancel(result)) continue;
      const value = result as string;
      if (setting.source === 'env') {
        envUpdates[key] = value;
      } else {
        (configUpdates as Record<string, string>)[key] = value;
      }
      console.log(`  ${colors.green('✓')} ${key}=${value}`);
    } else if (setting.type === 'select' && setting.options) {
      const result = await select({
        message: `Select ${setting.label}:`,
        options: setting.options,
        initialValue: setting.currentValue,
      });
      if (isCancel(result)) continue;
      const value = result as string;
      if (setting.source === 'env') {
        envUpdates[key] = value;
      } else {
        (configUpdates as Record<string, string>)[key] = value;
      }
      console.log(`  ${colors.green('✓')} ${key}=${value}`);
    } else if (setting.type === 'confirm') {
      const result = await confirm({
        message: `Enable ${setting.label}?`,
        initialValue: setting.currentValue === 'true',
      });
      if (isCancel(result)) continue;
      const value = result as boolean;
      if (setting.source === 'env') {
        envUpdates[key] = String(value);
      } else {
        (configUpdates as Record<string, boolean>)[key] = value;
      }
      console.log(`  ${colors.green('✓')} ${key}=${value}`);
    } else if (setting.type === 'password') {
      const result = await password({
        message: `Enter ${setting.label}:`,
        validate: setting.validate,
      });
      if (isCancel(result)) continue;
      const value = result as string;
      envUpdates[key] = value;
      console.log(`  ${colors.green('✓')} ${key}=********`);
    }
  }

  // Apply changes to .env file
  if (Object.keys(envUpdates).length > 0) {
    try {
      await config.updateEnv(envUpdates);
    } catch (error) {
      log.error(`Failed to update .env: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    console.log('');
    log.info('Updated .env file');
  }

  // Apply changes to .mcctl.json
  if (Object.keys(configUpdates).length > 0) {
    const updatedConfig: McctlConfig = { ...mcctlConfig, ...configUpdates };
    config.save(updatedConfig);
    console.log('');
    log.info('Updated .mcctl.json');
  }

  // Handle IP change - update server hostnames
  if (ipChanged && newHostIPs) {
    console.log('');
    const updateServers = await confirm({
      message: 'Update existing servers with new IP hostnames?',
      initialValue: true,
    });

    if (!isCancel(updateServers) && updateServers) {
      const updatedCount = await updateServerHostnames(paths);
      if (updatedCount > 0) {
        console.log(`  ${colors.green('✓')} Updated ${updatedCount} server(s)`);
      }
    }

    // Router labels live on the server containers: only a recreate (stop/start) applies them
    console.log('');
    console.log(colors.yellow('  Stop and start each server (mcctl stop <name> && mcctl start <name>) so the new hostnames apply.'));

    // Prompt to restart mc-router
    const restartRouter = await confirm({
      message: 'Restart mc-router to apply changes?',
      initialValue: true,
    });

    if (!isCancel(restartRouter) && restartRouter) {
      try {
        restartRouterService(paths.root);
        console.log(`  ${colors.green('✓')} mc-router restarted`);
      } catch {
        log.warn('Failed to restart mc-router (may not be running)');
      }
    }
  }

  // Success message
  console.log('');
  console.log(colors.green('═'.repeat(60)));
  console.log(colors.green('  ✓ Configuration updated successfully!'));
  console.log(colors.green('═'.repeat(60)));
  console.log('');

  return 0;
}

/**
 * Render every server again (ADR-0003 §6): the nip.io router hosts follow
 * the new HOST_IPS in .env, custom hosts stay.
 */
async function updateServerHostnames(paths: Paths): Promise<number> {
  const { updated, failed } = await rerenderServers(paths);
  for (const { server, reason } of failed) log.warn(`Failed to update ${server}: ${reason}`);
  return updated.length;
}

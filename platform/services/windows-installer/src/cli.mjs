import { isIPv4 } from 'node:net';
import { selectLocale, translator } from './messages.mjs';
import { safeFailure, searchUrl } from './powershell.mjs';

const commands = new Set(['install', 'start', 'network', 'repair', 'uninstall', 'startup', 'tailscale']);
const startupActions = new Set(['status', 'enable', 'disable']);
const tailscaleActions = new Set(['setup', 'status', 'start', 'stop']);
const booleans = { '--help': 'help', '-h': 'help', '--version': 'version', '-v': 'version',
  '--open': 'open', '--keep-distro': 'keepDistro', '--restart': 'restart' };
const values = { '--locale': 'locale', '--lan-console': 'lanConsole', '--lan-minecraft': 'lanMinecraft' };
const cancelled = Symbol('cancelled');
const cleanLine = (value) => typeof value === 'string' ? value.replace(/[\p{C}]/gu, '').trim() : '';
const installStages = new Set(['preflight', 'wsl', 'distribution', 'provision', 'services', 'verify', 'system']);

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    const separator = token.indexOf('=');
    const flag = separator < 0 ? token : token.slice(0, separator);
    if (Object.hasOwn(booleans, flag) && separator < 0) {
      options[booleans[flag]] = true;
    } else if (Object.hasOwn(values, flag)) {
      const key = values[flag];
      const value = separator < 0 ? argv[++index] : token.slice(separator + 1);
      if (!value || value.startsWith('-') || (key !== 'locale' && !['on', 'off'].includes(value))) options.invalid = true;
      else options[key] = key === 'locale' ? value : value === 'on';
    } else if (!options.command && commands.has(token)) {
      options.command = token;
    } else if (options.command === 'tailscale' && !options.tailscaleAction && tailscaleActions.has(token)) {
      options.tailscaleAction = token;
    } else if (options.command === 'startup' && !options.startupAction && startupActions.has(token)) {
      options.startupAction = token;
    } else {
      options.invalid = true;
    }
  }
  options.command ??= 'install';
  if ((options.open && options.command !== 'start') || (options.keepDistro && options.command !== 'uninstall') ||
    (options.restart && !['install', 'repair'].includes(options.command)) ||
    ((options.lanConsole !== undefined || options.lanMinecraft !== undefined) && options.command !== 'network')) {
    options.invalid = true;
  }
  return options;
}

function printHelp(write, t) {
  write(t('helpUsage'));
  for (const [label, key] of [
    ['install [--restart]', 'helpInstall'], ['start [--open]', 'helpStart'],
    ['network [--lan-console on|off] [--lan-minecraft on|off]', 'helpNetwork'],
    ['repair [--restart]', 'helpRepair'], ['uninstall [--keep-distro]', 'helpUninstall'],
    ['startup [status|enable|disable]', 'helpStartup'],
    ['tailscale [status|setup|start|stop]', 'helpTailscale'],
    ['--locale en|ko|ja', 'helpLocale'], ['--help | --version', 'helpFlags'],
  ]) write('  ' + label + '\n    ' + t(key));
}

async function ask(io, method, options) {
  const result = await io[method](options);
  if (result === null) throw cancelled;
  return result;
}

function confirm(io, t, key, initialValue = false) {
  return ask(io, 'confirm', { message: t(key), initialValue, active: t('yes'), inactive: t('no') });
}

function password(io, t, key, validate) {
  return ask(io, 'password', { message: t(key), validate });
}

async function confirmedPassword(io, t, key, validate) {
  const entered = await password(io, t, key, validate);
  await password(io, t, key + 'Confirm', (value) => value !== entered ? t('mismatchedPasswords') : undefined);
  return entered;
}

async function collectIdentities(io, t, settings, credentials, { linux, dashboard, savedLinuxUser, rejectedLinuxUser }) {
  if (linux) {
    if (!savedLinuxUser || rejectedLinuxUser) {
      settings.linuxUser = await ask(io, 'text', {
        message: t(rejectedLinuxUser ? 'linuxUserReplacement' : 'linuxUser'),
        initialValue: rejectedLinuxUser ? undefined : 'mcctl',
        validate: (value) => {
          if (value && value === rejectedLinuxUser) return t('fix:linux-account-conflict');
          if (value === 'root' || !/^[a-z_][a-z0-9_-]{0,31}$/.test(value)) return t('invalidLinuxUser');
        },
      });
    }
    credentials.LinuxPassword = await confirmedPassword(io, t, 'linuxPassword',
      (value) => !value || /[\x00-\x1f\x7f]/.test(value) ? t('invalidLinuxPassword') : undefined);
  }
  if (!dashboard) return;
  credentials.AdminName = (await ask(io, 'text', {
    message: t('adminName'),
    validate: (value) => !value.trim() || /[\x00-\x1f\x7f]/.test(value) ? t('invalidAdminName') : undefined,
  })).trim();
  credentials.AdminEmail = (await ask(io, 'text', {
    message: t('adminEmail'),
    validate: (value) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim()) ? t('invalidAdminEmail') : undefined,
  })).trim();
  credentials.Password = await confirmedPassword(io, t, 'adminPassword', (value) => {
    if (value === credentials.LinuxPassword) return t('differentPassword');
    if (value.length < 8 || /[\x00-\x1f\x7f]/.test(value) || !/[A-Z]/.test(value) ||
      !/[a-z]/.test(value) || !/\d/.test(value)) return t('invalidAdminPassword');
  });
}

function reviewDistro(io, t, target) {
  io.write(t('currentTarget', { distro: cleanLine(target.name) }));
  const details = Array.isArray(target.details) ? target.details
    : typeof target.details === 'string' ? target.details.split(/\r?\n/) : [];
  for (const detail of details.map(cleanLine).filter(Boolean)) io.write(detail);
}

function writeToggles(io, t, settings) {
  for (const key of ['lanConsole', 'lanMinecraft', 'autoStart']) {
    if (typeof settings[key] === 'boolean') io.write(t(key) + ' · ' + t(settings[key] ? 'enabled' : 'disabled'));
  }
}

function progressReporter(io, t) {
  const stages = new Map();
  let failed;
  let stage;
  const render = (component, state) => t('progress', { component: t('component:' + component), state: t(state) });
  const update = (event) => {
    const { component, state } = event;
    if (stages.get(component) === state) return;
    stages.set(component, state);
    if (state === 'failed') failed = component;
    if (installStages.has(component) && state === 'active') stage = component;
    const active = [...stages].filter(([, status]) => status === 'active').map(([name]) => name);
    io.write(render(component, state));
    io.active?.(active.length ? active.map((name) => t('component:' + name)).join(', ') : '');
  };
  return {
    update,
    finish(code, component) {
      const active = [...stages].filter(([, state]) => state === 'active').map(([name]) => name);
      const failingComponent = component ?? failed ?? active.at(-1);
      const failedInstall = code !== 0 && code !== 3010 && code !== 1223;
      for (const name of active) {
        update({ component: name, state: failedInstall && name === failingComponent ? 'failed' : 'waiting' });
      }
      io.active?.('');
      return { lastComponent: failed ?? active.at(-1), stage };
    },
  };
}

async function recovery(result, { io, backend, interactive, version, t }) {
  const failure = safeFailure(result.failure, result.lastComponent);
  io.write(t('failure', { component: t('component:' + failure.component), code: failure.code }));
  if (result.stage && result.stage !== failure.component) io.write(t('failureStage', { stage: t('component:' + result.stage) }));
  io.write(t('fix:' + failure.code, failure));
  if (backend.logPath) io.write(t('logPath', { path: backend.logPath }));
  if (!interactive) return false;
  while (true) {
    const actions = backend.logPath ? ['google', 'log', 'retry', 'exit'] : ['google', 'retry', 'exit'];
    const choice = await io.select({
      message: t('recovery'), initialValue: 'retry',
      options: actions.map((action) => ({ value: action, label: t(action) })),
    });
    if (choice === 'retry') return true;
    if (choice === 'exit' || choice === null) return false;
    if (!(await backend.open(choice === 'log' ? backend.logPath : searchUrl(failure, version)))) io.write(t('openFailed'));
  }
}

async function runBackend(command, context, options = {}) {
  const { backend, io, version, locale, t } = context;
  const progress = progressReporter(io, t);
  const result = await backend.run(command, { version, locale, ...options, onStatus: progress.update });
  return { ...result, ...progress.finish(result.code, result.failure?.component) };
}

async function withRecovery(run, context) {
  while (true) {
    const result = await run();
    if (result.code === 0 || result.reported) return result;
    if (result.code === 3010) context.io.write(context.t('reboot'));
    else if (result.code === 1223) context.io.write(context.t('cancelled'));
    else if (await recovery(result, context)) continue;
    return result;
  }
}

function printNetwork(data, { io, t }) {
  const ip = data?.HostIp;
  const services = Array.isArray(data?.Services) ? data.Services : [];
  for (const [name, port, label, address] of [
    ['console', 5000, 'lanConsole', 'consoleAddress'], ['minecraft', 25565, 'lanMinecraft', 'minecraftAddress'],
  ]) {
    const service = services.find((entry) => entry?.Name === name && entry.Port === port);
    if (!service) continue;
    const needsRepair = service.Pending || (service.Enabled && !service.Configured);
    io.write(t(label) + ' · ' + t(needsRepair ? 'networkRepair' : service.Enabled ? 'enabled' : 'disabled'));
    if (service.Enabled && service.Configured && !service.Pending) {
      if (!isIPv4(ip ?? '') || ip === '0.0.0.0' || ip.startsWith('127.')) {
        io.write(t('noLanAddress'));
        continue;
      }
      const endpoint = name === 'console' ? `http://${ip}:${port}` : `<server>.${ip}.nip.io:${port}`;
      io.write(t(address, { address: endpoint }));
    }
  }
}

async function start(context, open) {
  const result = await withRecovery(() => runBackend('start', context, { open }), context);
  if (result.code !== 0) return result.code;
  context.io.write(context.t('localDashboard'));
  const network = await withRecovery(() => runBackend('network', context), context);
  if (network.code === 0) printNetwork(network.data, context);
  return network.code;
}

async function startup(context, action = 'status') {
  const { io, t, interactive, version } = context;
  if (action === 'enable' && !interactive) {
    io.write(t('bootStartupConsole'));
    return 1;
  }
  const result = await runBackend('startup', context, { action });
  if (result.code !== 0) {
    io.write(t(result.code === 1223 ? 'cancelled' : 'bootStartupFailed'));
    return result.code;
  }
  const state = action === 'status' ? result.data?.state : action === 'enable' ? 'enabled' : 'disabled';
  const labels = {
    enabled: 'bootStartupEnabled',
    disabled: 'bootStartupDisabled',
    needsRepair: 'bootStartupNeedsRepair',
    runFailed: 'bootStartupRunFailed',
    runUnverified: 'bootStartupRunUnverified',
  };
  if (!Object.hasOwn(labels, state)) {
    io.write(t('bootStartupFailed'));
    return 1;
  }
  io.write(t(labels[state], { version }));
  return 0;
}

async function network(context, args) {
  const { io, t, interactive } = context;
  const settings = { lanConsole: args.lanConsole, lanMinecraft: args.lanMinecraft };
  if (settings.lanConsole === undefined && settings.lanMinecraft === undefined) {
    const current = await withRecovery(() => runBackend('network', context), context);
    if (current.code !== 0) return current.code;
    printNetwork(current.data, context);
    if (!interactive || !(await confirm(io, t, 'networkEdit'))) return 0;
    const services = Array.isArray(current.data?.Services) ? current.data.Services : [];
    for (const [name, key] of [['console', 'lanConsole'], ['minecraft', 'lanMinecraft']]) {
      const service = services.find((entry) => entry?.Name === name);
      if (typeof service?.Enabled !== 'boolean') continue;
      const enabled = await confirm(io, t, key, service.Enabled);
      if (enabled !== service.Enabled) settings[key] = enabled;
    }
    if (settings.lanConsole === undefined && settings.lanMinecraft === undefined) return 0;
  }
  const result = await withRecovery(() => runBackend('network', context, { settings }), context);
  if (result.code === 0) printNetwork(result.data, context);
  return result.code;
}

function printTailscale(data, { io, t }) {
  if (data?.setUp !== true) {
    io.write(t('tailscaleNotSetUp'));
    return;
  }
  if (data.online !== true) {
    const state = data.backendState === 'NeedsLogin' ? 'tailscaleNeedsLogin' : 'tailscaleOffline';
    io.write(t(state));
    return;
  }
  io.write(t('tailscaleOnline'));
  if (data.serveConfigured !== true) {
    io.write(t('tailscaleServeMissing'));
    return;
  }
  const host = typeof data.dnsName === 'string' ? data.dnsName.toLowerCase().replace(/\.$/, '') : '';
  if (host.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}ts\.net$/.test(host) &&
    [`https://${host}`, `https://${host}/`].includes(data.consoleUrl)) {
    io.write(t('tailscaleConsoleAddress', { address: `https://${host}` }));
  }
  const ip = data.tailnetIPv4;
  if (isIPv4(ip ?? '')) {
    const [first, second] = ip.split('.').map(Number);
    if (first === 100 && second >= 64 && second <= 127) {
      io.write(t('minecraftAddress', { address: `<server>.${ip}.nip.io:25565` }));
    }
  }
}

async function tailscale(context, action = 'status', optional = false) {
  const { io, t, interactive } = context;
  if (action === 'setup' && !interactive) {
    io.write(t('interactiveRequired'));
    return 2;
  }
  if (action === 'setup') io.write(t('tailscaleRequirements'));
  const result = await runBackend('tailscale', context, { action });
  if (result.code !== 0) {
    io.write(t(optional ? 'tailscaleSkipped' : 'tailscaleFailed'));
    return result.code;
  }
  if (action === 'status') printTailscale(result.data, context);
  if (action === 'stop') io.write(t('tailscaleStopped'));
  if (action === 'setup' || action === 'start') return tailscale(context, 'status', optional);
  return 0;
}

function existingChoices(inspected) {
  return (Array.isArray(inspected.distributions) ? inspected.distributions : []).filter(
    (distro) => distro?.eligible && typeof distro.name === 'string' && distro.name.trim() && !/^[-]|[\p{C}"]/u.test(distro.name) &&
      /^[a-fA-F0-9]{64}$/.test(distro.planHash ?? ''),
  );
}

async function prepareInstall(context, args, inspected) {
  const { io, t, interactive } = context;
  const resume = inspected.installed || inspected.pending;
  const choices = existingChoices(inspected);
  const settings = {};
  const credentials = {};
  if (args.command === 'repair' && !resume) return { error: { code: 'not-found' } };
  if (inspected.pending && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(inspected.pendingVersion ?? '') &&
    inspected.pendingVersion !== context.version) {
    io.write(t('pendingVersion', { version: inspected.pendingVersion }));
    return { code: 1 };
  }
  if (resume) {
    const reselect = inspected.pending === true && inspected.mode === 'new' && inspected.linuxUserReselectRequired === true;
    const linux = reselect || inspected.linuxCredentialsRequired === true;
    const dashboard = inspected.dashboardCredentialsRequired === true;
    const target = inspected.mode === 'existing' ? choices.find((distro) => distro.name === inspected.distro) : undefined;
    if (!interactive && (linux || dashboard || inspected.planChanged)) {
      io.write(t('interactiveRequired'));
      return { code: 2 };
    }
    io.write(t('repairChanges'));
    if (target && interactive) {
      reviewDistro(io, t, target);
      credentials.PlanHash = target.planHash;
      settings.distro = target.name;
      if (!(await confirm(io, t, 'consent'))) throw cancelled;
    }
    await collectIdentities(io, t, settings, credentials, {
      linux, dashboard, savedLinuxUser: inspected.linuxUser, rejectedLinuxUser: reselect ? inspected.linuxUser : undefined,
    });
  } else {
    if (!interactive) {
      io.write(t('interactiveRequired'));
      return { code: 2 };
    }
    const options = choices.map((distro) => ({ value: distro.name, label: cleanLine(distro.name) }));
    if (inspected.newAvailable !== false) {
      options.unshift({ value: '', label: t('newDistro', { distro: cleanLine(inspected.newDistro) || 'minecraft-os' }) });
    }
    if (!options.length) {
      io.write(t('noTarget'));
      return { code: 1 };
    }
    const selected = await ask(io, 'select', { message: t('chooseDistro'), options });
    const target = choices.find((distro) => distro.name === selected);
    if (target) {
      reviewDistro(io, t, target);
      credentials.PlanHash = target.planHash;
      settings.distro = target.name;
    } else {
      io.write(t('newChanges'));
    }
    await collectIdentities(io, t, settings, credentials, { linux: !target, dashboard: !target?.existingInstall });
    settings.lanConsole = await confirm(io, t, 'lanConsole');
    settings.lanMinecraft = await confirm(io, t, 'lanMinecraft');
    settings.autoStart = await confirm(io, t, 'autoStart');
    writeToggles(io, t, settings);
    if (!(await confirm(io, t, 'consent'))) throw cancelled;
  }
  return { resume, settings, credentials };
}

async function install(context, args) {
  let plan;
  let introduced = false;
  const result = await withRecovery(async () => {
    if (!plan) {
      const inspected = await runBackend('inspect', context, { locale: args.locale ? context.locale : undefined });
      if (inspected.code !== 0) return inspected;
      if (!args.locale && inspected.data?.locale) {
        context.locale = selectLocale(inspected.data.locale);
        context.t = translator(context.locale);
      }
      if (!introduced) {
        context.io.write(context.t('introduction'));
        introduced = true;
      }
      plan = await prepareInstall(context, args, inspected.data ?? {});
      if (plan.code) return { code: plan.code, reported: true };
    }
    if (plan.error) {
      const failure = plan.error;
      plan = undefined;
      return { code: 1, failure };
    }
    const attempt = await runBackend('install', context, plan);
    if (['plan-changed', 'linux-account-conflict'].includes(attempt.failure?.code)) plan = undefined;
    return attempt;
  }, context);
  if (result.code === 3010 && result.restartId && (args.restart || (context.interactive &&
    await context.io.confirm({
      message: context.t('restartPrompt'), initialValue: false,
      active: context.t('yes'), inactive: context.t('no'),
    }) === true))) {
    const restart = await runBackend('restart', context, { restartId: result.restartId });
    if (restart.failure?.code === 'launch') context.io.write(context.t('restartFailed'));
  }
  if (result.code !== 0) return result.code;
  context.io.write(context.t('done'));
  const code = await start(context, true);
  if (code === 0 && !plan.resume && context.interactive) {
    const choice = await context.io.confirm({
      message: context.t('tailscalePrompt'), initialValue: false,
      active: context.t('yes'), inactive: context.t('no'),
    });
    if (choice === true) await tailscale(context, 'setup', true);
  }
  return code;
}

export async function runCli(argv, dependencies) {
  const { io, backend, platform, version, interactive } = dependencies;
  const args = parseArguments(argv);
  const locale = selectLocale(args.locale, args.locale || platform !== 'win32' ? undefined : await backend.locale());
  const context = { io, backend, version, interactive, locale, t: translator(locale) };
  const { t } = context;
  if (args.invalid) { io.write(t('usageError')); return 2; }
  if (args.help) { printHelp(io.write, t); return 0; }
  if (args.version) { io.write(version); return 0; }
  if (platform !== 'win32') { io.write(t('windowsOnly')); return 1; }
  try {
    switch (args.command) {
      case 'install':
      case 'repair':
        return await install(context, args);
      case 'start':
        return await start(context, args.open);
      case 'startup':
        return await startup(context, args.startupAction);
      case 'network':
        return await network(context, args);
      case 'tailscale':
        return await tailscale(context, args.tailscaleAction);
      case 'uninstall': {
        if (interactive && !(await confirm(io, t, 'removeConsent'))) throw cancelled;
        const keepDistro = args.keepDistro || !interactive || await confirm(io, t, 'keepDistro', true);
        const result = await withRecovery(() => runBackend('uninstall', context, { keepDistro }), context);
        if (result.code === 0) io.write(t('removed'));
        return result.code;
      }
    }
  } catch (error) {
    if (error !== cancelled) throw error;
    io.write(context.t('cancelled'));
    return 1223;
  }
}

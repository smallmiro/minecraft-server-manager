import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 as path } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { catalogs } from './messages.mjs';

const components = new Set(Object.keys(catalogs.en)
  .filter((key) => key.startsWith('component:')).map((key) => key.slice(10)));
const failureCodes = new Set(Object.keys(catalogs.en)
  .filter((key) => key.startsWith('fix:')).map((key) => key.slice(4)));
const states = new Set(['active', 'verified', 'reused', 'failed', 'waiting']);
const legacyStates = {
  Running: 'active', Installing: 'active', Done: 'reused',
  Verified: 'verified', Reused: 'reused', Stopped: 'failed', Failed: 'failed', Waiting: 'waiting',
};
const scripts = {
  inspect: 'inspect.ps1',
  install: 'install.ps1',
  restart: 'install.ps1',
  start: 'start.ps1',
  network: 'network.ps1',
  uninstall: 'uninstall.ps1',
  startup: 'startup.ps1',
  tailscale: 'tailscale.ps1',
};

const adminPhases = new Set(['admin-start', 'wsl-feature', 'wsl-install', 'wsl-update', 'handoff',
  'integration', 'lan-address', 'startup', 'forwarding', 'firewall', 'lan-check', 'power', 'verification']);

export function safeFailure(failure, lastComponent) {
  if (failure?.code === 'elevated') {
    const { component, phase, nativeExit } = failure;
    if (component === 'system' && adminPhases.has(phase) && Number.isInteger(nativeExit)
      && nativeExit >= -2147483648 && nativeExit <= 2147483647 && nativeExit !== 0) {
      return { component, code: 'elevated', phase, nativeExit };
    }
    return { component: 'system', code: 'internal' };
  }
  return {
    component: components.has(failure?.component) ? failure.component
      : components.has(lastComponent) ? lastComponent : 'installer',
    code: failureCodes.has(failure?.code) ? failure.code : 'internal',
  };
}

export function searchUrl(failure, version) {
  const diagnostic = safeFailure(failure);
  const url = new URL('https://www.google.com/search');
  const release = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[a-z]+(?:\.\d+)?)?$/.test(version) ? version : '';
  url.searchParams.set('q', ['mcctl WSL', release,
    catalogs.en['component:' + diagnostic.component], diagnostic.code].filter(Boolean).join(' '));
  return url.href;
}

export function parseStatus(line) {
  const fields = line.trim().split(/\s+/);
  const [marker, component, value, extra] = fields;
  if (marker === 'MCCTL_FAILURE' && value === 'elevated') {
    if (fields.length !== 5 || !/^-?\d{1,10}$/.test(fields[4])) return undefined;
    const failure = safeFailure({ component, code: value, phase: extra, nativeExit: Number(fields[4]) });
    return failure.code === 'elevated' ? failure : undefined;
  }
  if (marker === 'MCCTL_RESTART' && /^[a-f0-9]{32}$/.test(component ?? '') && value === undefined) return { restartId: component };
  if (extra === undefined && components.has(component)) {
    if (marker === 'MCCTL_STATUS' && states.has(value)) return { component, state: value };
    if (marker === 'MCCTL_FAILURE' && failureCodes.has(value)) return { component, code: value };
  }
  const legacy = /^([A-Za-z]+): ([-A-Za-z0-9 ]+)$/.exec(line.trim());
  if (legacy) {
    const name = legacy[2].toLowerCase().replaceAll(' ', '-');
    if (Object.hasOwn(legacyStates, legacy[1]) && components.has(name)) {
      return { component: name, state: legacyStates[legacy[1]] };
    }
  }
}

function addNetworkOptions(args, settings = {}) {
  for (const [name, value] of [['-LanConsole', settings.lanConsole], ['-LanMinecraft', settings.lanMinecraft]]) {
    if (typeof value === 'boolean') args.push(name, value ? 'Enabled' : 'Disabled');
  }
}

export function makePowerShellCall(command, options, installerRoot) {
  if (!Object.hasOwn(scripts, command)) throw new TypeError('Unknown PowerShell command');
  const { locale, version, settings = {}, credentials = {} } = options;
  const interactive = command === 'restart' || (command === 'uninstall' && !options.keepDistro) ||
    (command === 'startup' && options.action === 'enable') ||
    (command === 'tailscale' && ['setup', 'start'].includes(options.action));
  const args = ['-NoLogo', '-NoProfile'];
  if (!interactive) args.push('-NonInteractive');
  args.push('-ExecutionPolicy', 'Bypass', '-File', path.join(installerRoot, scripts[command]));
  if (locale) args.push('-Locale', locale);

  if (command === 'inspect') args.push('-McctlSpec', version);
  if (command === 'restart') args.push('-RestartPending', options.restartId, '-McctlSpec', version);
  if (command === 'install') {
    args.push('-TerminalInput', '-McctlSpec', version);
    if (options.resume) args.push('-Resume');
    if (settings.distro) args.push('-UseExistingDistro', settings.distro, '-Yes');
    if (settings.linuxUser) args.push('-LinuxUser', settings.linuxUser);
    addNetworkOptions(args, settings);
    if (settings.autoStart === false) args.push('-NoAutoStart');
    return { args, stdin: Buffer.from(JSON.stringify(credentials) + '\n', 'utf8') };
  }
  if (command === 'start' && options.open) args.push('-Open');
  if (command === 'network') {
    args.push('-Json');
    addNetworkOptions(args, settings);
  }
  if (command === 'uninstall' && options.keepDistro) args.push('-KeepDistro');
  if (command === 'tailscale' || command === 'startup') {
    args.push('-Action', options.action);
    if (options.action === 'status') args.push('-Json');
  }
  return { args, interactive };
}

function powershell(executable, args, { stdin, interactive, onLine, onExit } = {}) {
  return new Promise((resolve) => {
    const stdio = interactive ? 'inherit' : [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'];
    const child = spawn(executable, args, { shell: false, stdio });
    child.on('error', () => resolve({ code: 1, failure: { code: 'launch' } }));
    let interrupted = false;
    // Both processes receive the console interrupt. Wait for PowerShell to release its lock.
    const onInterrupt = () => { interrupted = true; };
    process.on('SIGINT', onInterrupt);
    child.on('close', (code) => {
      process.removeListener('SIGINT', onInterrupt);
      onExit?.();
      resolve({ code: interrupted || code === 0xc000013a ? 1223 : code ?? 1 });
    });
    if (interactive) return;
    for (const stream of [child.stdout, child.stderr]) {
      const lines = createInterface({ input: stream, crlfDelay: Infinity, terminal: false });
      lines.on('line', onLine ? (line) => onLine(line, stream === child.stdout) : () => {});
    }
    if (stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin, () => stdin.fill(0));
      child.stdin.on('close', () => stdin.fill(0));
    }
  });
}

function installerRoot() {
  const source = new URL('../../../installers/windows/', import.meta.url);
  const workspace = new URL('../../../../pnpm-workspace.yaml', import.meta.url);
  if (existsSync(workspace) && existsSync(new URL('install.ps1', source))) return fileURLToPath(source);
  return fileURLToPath(new URL('../installer/', import.meta.url));
}

export function createBackend({ env = process.env, root = installerRoot() } = {}) {
  const executable = path.join(env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const directory = env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'mcctl/installer');
  const capture = async (command) => {
    let value = '';
    const result = await powershell(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { onLine: (line, stdout) => { if (stdout) value = line.trim(); } });
    return result.code === 0 ? value : '';
  };

  return {
    locale: () => capture('(Get-UICulture).Name'),
    logPath: directory && path.join(directory, 'install.log'),
    async run(command, options) {
      const call = makePowerShellCall(command, options, root);
      const readsJson = command === 'inspect' || command === 'network' ||
        ((command === 'tailscale' || command === 'startup') && options.action === 'status');
      let json = '';
      let failure;
      let restartId;
      const result = await powershell(executable, call.args, {
        ...call,
        onLine(line, stdout) {
          const event = parseStatus(line);
          if (event?.code) failure = event;
          else if (event?.restartId) {
            if (stdout && command === 'install') restartId = event.restartId;
          }
          else if (event) options.onStatus?.(event);
          else if (stdout && readsJson && json.length < 256_000) json += line + '\n';
        },
      });
      if (result.code !== 0) {
        const diagnostic = { ...result, failure: failure ?? result.failure };
        if (result.code === 3010 && restartId) diagnostic.restartId = restartId;
        return diagnostic;
      }
      if (!readsJson) return result;
      try {
        const data = JSON.parse(json.replace(/^\uFEFF/, ''));
        if (data && typeof data === 'object' && !Array.isArray(data)) return { ...result, data };
      } catch {
        // Unexpected PowerShell output is never printed as a diagnostic.
      }
      return { code: 1, failure: failure ?? { code: 'internal' } };
    },
    async open(target) {
      const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        '[Console]::InputEncoding = New-Object Text.UTF8Encoding($false); Start-Process -FilePath ([Console]::ReadLine()) -ErrorAction Stop'];
      const result = await powershell(executable, args, { stdin: Buffer.from(target + '\n', 'utf8') });
      return result.code === 0;
    },
  };
}

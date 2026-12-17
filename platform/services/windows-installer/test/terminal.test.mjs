import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCli } from '../src/cli.mjs';
import { catalogs, selectLocale } from '../src/messages.mjs';
import { makePowerShellCall, parseStatus, searchUrl } from '../src/powershell.mjs';

const setupVersion = '3.2.1';
const restartId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const installed = {
  installed: true,
  distro: 'mcctl',
  linuxUser: 'steve',
  mode: 'new',
  dashboardCredentialsRequired: false,
  linuxCredentialsRequired: false,
};

function harness({ input = [], results = {}, interactive = true, windowsLocale = 'en-US' } = {}) {
  const calls = [];
  const output = [];
  const opened = [];
  const take = (options) => {
    const value = input.shift();
    if (value === undefined) assert.fail(`Unexpected prompt: ${options.message}`);
    if (options.select && value !== null) assert(options.select.some((choice) => choice.value === value));
    if (options.validate && value !== null) assert.equal(options.validate(value), undefined);
    return value;
  };
  return {
    calls, output, opened,
    options: {
      version: setupVersion,
      platform: 'win32',
      interactive,
      io: {
        write: (line) => output.push(line),
        select: ({ options, ...prompt }) => take({ ...prompt, select: options }),
        text: take,
        password: take,
        confirm: take,
      },
      backend: {
        locale: async () => windowsLocale,
        logPath: 'C:/Users/Local Name/AppData/Local/mcctl/installer/install.log',
        open: async (target) => { opened.push(target); return true; },
        run: async (command, options) => {
          calls.push({ command, ...options });
          const response = results[command];
          return typeof response === 'function' ? response(options) : response ?? { code: 0 };
        },
      },
    },
  };
}

test('Windows locale, override, English fallback and message catalog completeness', async () => {
  assert.equal(selectLocale(undefined, 'ko-KR'), 'ko');
  assert.equal(selectLocale('JA_jp', 'ko-KR'), 'ja');
  assert.equal(selectLocale('fr-FR', 'ko-KR'), 'en');
  assert.equal(selectLocale(undefined, 'fr-FR'), 'en');
  for (const language of ['ko', 'ja']) {
    assert.deepEqual(Object.keys(catalogs[language]).sort(), Object.keys(catalogs.en).sort());
    assert(Object.values(catalogs[language]).every(Boolean));
  }
  const h = harness({ windowsLocale: 'ko-KR' });
  assert.equal(await runCli(['--help', '--locale=ja'], h.options), 0);
  assert.match(h.output.join('\n'), /インストール/);
  assert.equal(h.calls.length, 0);
});

test('new distro collects distinct credentials, asks for consent and opens without repeating setup', async () => {
  const h = harness({
    input: ['', 'steve', 'Linux-password-1', 'Linux-password-1', 'Steve', 'steve@example.org',
      'Dashboard-password-2', 'Dashboard-password-2', true, false, true, true, false],
    results: {
      inspect: { code: 0, data: { installed: false, distributions: [] } },
      install: ({ onStatus }) => {
        onStatus({ component: 'docker-engine', state: 'active' });
        onStatus({ component: 'docker-engine', state: 'verified' });
        return { code: 0 };
      },
      network: { code: 0, data: { HostIp: '192.168.1.24', Services: [
        { Name: 'console', Port: 5000, Enabled: true, Configured: true },
        { Name: 'minecraft', Port: 25565, Enabled: true, Configured: true },
      ] } },
    },
  });
  assert.equal(await runCli(['install', '--locale', 'ko'], h.options), 0);
  assert.deepEqual(h.calls.map(({ command }) => command), ['inspect', 'install', 'start', 'network']);
  const [{}, install, start] = h.calls;
  assert.equal(install.locale, 'ko');
  assert.equal(install.settings.linuxUser, 'steve');
  assert.equal(install.settings.lanConsole, true);
  assert.equal(install.settings.lanMinecraft, false);
  assert.equal(install.settings.autoStart, true);
  assert.deepEqual(install.credentials, {
    LinuxPassword: 'Linux-password-1', Password: 'Dashboard-password-2',
    AdminName: 'Steve', AdminEmail: 'steve@example.org',
  });
  assert.equal(start.open, true);
  assert.match(h.output.join('\n'), /Docker Engine/);
  assert.match(h.output.join('\n'), /<server>\.192\.168\.1\.24\.nip\.io:25565/);
  assert.doesNotMatch(h.output.join('\n'), /Linux-password|Dashboard-password|steve@example.org/);
});

test('existing distribution requires the inspected plan and preserves credentials', async () => {
  const planHash = 'c'.repeat(64);
  const distro = { name: 'Ubuntu 26.04', eligible: true, existingInstall: true, details: ['Docker will be reused'], planHash };
  const h = harness({
    input: [distro.name, false, true, false, true, false],
    results: { inspect: { code: 0, data: { installed: false, distributions: [distro] } } },
  });
  assert.equal(await runCli(['install'], h.options), 0);
  assert.match(h.output.join('\n'), /Docker will be reused/);
  assert.deepEqual(h.calls[1].credentials, { PlanHash: planHash });
  assert.equal(h.calls[1].settings.distro, distro.name);
  assert(!h.calls[1].settings.autoStart);

  const canceled = harness({
    input: [distro.name, false, false, false, false],
    results: { inspect: { code: 0, data: { installed: false, distributions: [distro] } } },
  });
  assert.equal(await runCli(['install'], canceled.options), 1223);
  assert.equal(canceled.calls.length, 1);
});

test('repair preserves configured identities and the pending language', async () => {
  const h = harness({
    input: [false],
    results: { inspect: { code: 0, data: { ...installed, pending: true, locale: 'ja' } }, install: { code: 3010, restartId } },
  });
  assert.equal(await runCli(['repair'], h.options), 3010);
  assert.deepEqual(h.calls.map(({ command, locale }) => [command, locale]), [['inspect', undefined], ['install', 'ja']]);
  assert.equal(h.calls[1].resume, true);
  assert.deepEqual(h.calls[1].credentials, {});
  assert.match(h.output.join('\n'), /再起動/);
});

test('an explicit repair locale overrides the saved language', async () => {
  const h = harness({
    input: [false],
    results: { inspect: { code: 0, data: { ...installed, pending: true, locale: 'ja' } }, install: { code: 3010, restartId } },
  });
  assert.equal(await runCli(['repair', '--locale', 'ko'], h.options), 3010);
  assert.deepEqual(h.calls.map(({ command, locale }) => [command, locale]), [['inspect', 'ko'], ['install', 'ko']]);
  assert.match(h.output.join('\n'), /Windows를 다시 시작/);
});

test('reboot-required setup offers a restart in the saved language and preserves its exit code', async () => {
  const h = harness({
    input: [true],
    results: {
      inspect: { code: 0, data: { ...installed, pending: true, locale: 'ja' } },
      install: { code: 3010, restartId },
      restart: { code: 1223 },
    },
  });
  assert.equal(await runCli(['repair'], h.options), 3010);
  assert.deepEqual(h.calls.map(({ command }) => command), ['inspect', 'install', 'restart']);
  assert.equal(h.calls[2].locale, 'ja');
  assert.equal(h.calls[2].version, setupVersion);
  assert.equal(h.calls[2].restartId, restartId);
  assert.equal(h.calls[2].credentials, undefined);
});

test('unattended setup restarts only when requested and keeps the reboot-required exit code', async () => {
  for (const requested of [false, true]) {
    const h = harness({
      interactive: false,
      results: { inspect: { code: 0, data: installed }, install: { code: 3010, restartId } },
    });
    assert.equal(await runCli(['repair', ...(requested ? ['--restart'] : [])], h.options), 3010);
    assert.deepEqual(h.calls.map(({ command }) => command),
      requested ? ['inspect', 'install', 'restart'] : ['inspect', 'install']);
  }
});

test('restart forwards only the package version and locale to the Windows engine', () => {
  const call = makePowerShellCall('restart', { locale: 'ko', version: setupVersion, restartId }, 'C:/installer');
  assert.equal(call.interactive, true);
  assert.deepEqual(call.args.slice(-6), ['-Locale', 'ko', '-RestartPending', restartId, '-McctlSpec', setupVersion]);
  assert.equal(call.stdin, undefined);
  assert.deepEqual(parseStatus('MCCTL_RESTART\t' + restartId), { restartId });
  assert.equal(parseStatus('MCCTL_RESTART\tinvalid'), undefined);
});

test('a reboot code without a bound checkpoint cannot trigger an automatic restart', async () => {
  const h = harness({
    results: { inspect: { code: 0, data: installed }, install: { code: 3010 } },
  });
  assert.equal(await runCli(['repair', '--restart'], h.options), 3010);
  assert.deepEqual(h.calls.map(({ command }) => command), ['inspect', 'install']);
});

test('retry reviews a changed existing-distro plan before sending its new consent hash', async () => {
  let inspections = 0;
  let attempts = 0;
  const h = harness({
    input: [true, 'retry', true],
    results: {
      inspect: () => {
        inspections++;
        return { code: 0, data: { ...installed, mode: 'existing', distributions: [{
          name: installed.distro, eligible: true, existingInstall: true,
          details: ['Current changes ' + inspections], planHash: String(inspections).repeat(64),
        }] } };
      },
      install: () => ({
        code: ++attempts === 1 ? 1 : 0,
        failure: attempts === 1 ? { component: 'distribution', code: 'plan-changed' } : undefined,
      }),
    },
  });
  assert.equal(await runCli(['repair'], h.options), 0);
  const installs = h.calls.filter(({ command }) => command === 'install');
  assert.deepEqual(installs.map(({ credentials }) => credentials.PlanHash), ['1'.repeat(64), '2'.repeat(64)]);
  assert.match(h.output.join('\n'), /Current changes 1.*Current changes 2/s);
});

test('repair can request a missing Linux password without replacing its saved user', async () => {
  const h = harness({
    input: ['Linux-secret-1', 'Linux-secret-1'],
    results: { inspect: { code: 0, data: { ...installed, linuxCredentialsRequired: true } } },
  });
  assert.equal(await runCli(['repair'], h.options), 0);
  assert.equal(h.calls[1].settings.linuxUser, undefined);
  assert.deepEqual(h.calls[1].credentials, { LinuxPassword: 'Linux-secret-1' });
});

test('retry inspects the saved Linux account conflict and sends a replacement user and password', async () => {
  let inspections = 0;
  let attempts = 0;
  const h = harness({
    input: ['retry', 'builder', 'Replacement-secret-1', 'Replacement-secret-1'],
    results: {
      inspect: () => {
        const conflict = inspections++ !== 0;
        return { code: 0, data: {
          pending: true, mode: 'new', linuxUser: 'daemon',
          linuxCredentialsRequired: conflict, linuxUserReselectRequired: conflict,
        } };
      },
      install: () => ++attempts === 1
        ? { code: 1, failure: { component: 'distribution', code: 'linux-account-conflict' } }
        : { code: 0 },
    },
  });
  assert.equal(await runCli(['repair'], h.options), 0);
  assert.deepEqual(h.calls.map(({ command }) => command), ['inspect', 'install', 'inspect', 'install', 'start', 'network']);
  assert.equal(h.calls[3].resume, true);
  assert.equal(h.calls[3].settings.linuxUser, 'builder');
  assert.deepEqual(h.calls[3].credentials, { LinuxPassword: 'Replacement-secret-1' });
  assert.match(h.output.join('\n'), /existing user or group/i);
});

test('a different package version cannot continue a pending Windows installation', async () => {
  const h = harness({
    results: { inspect: { code: 0, data: { pending: true, pendingVersion: '3.2.0' } } },
  });
  assert.equal(await runCli(['repair'], h.options), 1);
  assert.deepEqual(h.calls.map(({ command }) => command), ['inspect']);
  assert.match(h.output.join('\n'), /@minecraft-docker\/mcctl-wsl@3\.2\.0 repair/);
});

test('declined or failed optional Tailscale enrollment keeps the completed local installation', async () => {
  for (const choice of [false, null, true]) {
    const h = harness({
      input: ['', 'steve', 'Linux-password-1', 'Linux-password-1', 'Steve', 'steve@example.org',
        'Dashboard-password-2', 'Dashboard-password-2', false, false, false, true, choice],
      results: {
        inspect: { code: 0, data: { distributions: [] } },
        tailscale: { code: 1, failure: { code: 'internal', message: 'private-auth-key' } },
      },
    });
    assert.equal(await runCli(['install'], h.options), 0);
    assert.deepEqual(h.calls.map(({ command }) => command),
      ['inspect', 'install', 'start', 'network', ...(choice === true ? ['tailscale'] : [])]);
    assert.doesNotMatch(h.output.join('\n'), /private-auth-key/);
  }
});

test('Tailscale shows the console and Minecraft addresses for the verified online node', async () => {
  const h = harness({ interactive: false, results: { tailscale: { code: 0, data: {
    setUp: true, online: true, serveConfigured: true, container: 'running', dnsName: 'games.example.ts.net.',
    consoleUrl: 'https://games.example.ts.net/', tailnetIPv4: '100.64.2.3', authUrl: 'https://example.org/private',
  } } } });
  assert.equal(await runCli(['tailscale', 'status'], h.options), 0);
  assert.equal(h.calls[0].action, 'status');
  assert.match(h.output.join('\n'), /https:\/\/games\.example\.ts\.net/);
  assert.match(h.output.join('\n'), /<server>\.100\.64\.2\.3\.nip\.io:25565/);
  assert.doesNotMatch(h.output.join('\n'), /private/);
  assert.equal(await runCli(['tailscale', 'setup'], h.options), 2);
  assert.equal(h.calls.length, 1);
});

test('Tailscale does not report access addresses until Serve is configured', async () => {
  const h = harness({ interactive: false, results: { tailscale: { code: 0, data: {
    setUp: true, online: true, serveConfigured: false, dnsName: 'games.example.ts.net',
    consoleUrl: 'https://games.example.ts.net/',
  } } } });
  assert.equal(await runCli(['tailscale', 'status'], h.options), 0);
  assert.match(h.output.join('\n'), /Serve/);
  assert.doesNotMatch(h.output.join('\n'), /games\.example\.ts\.net/);
});

test('Tailscale passes no auth key and uses native terminal input for enrollment', () => {
  const setup = makePowerShellCall('tailscale', { locale: 'ja', action: 'setup' }, 'C:/installer');
  assert.equal(setup.interactive, true);
  assert.equal(setup.stdin, undefined);
  assert.deepEqual(setup.args.slice(-4), ['-Locale', 'ja', '-Action', 'setup']);
  const status = makePowerShellCall('tailscale', { locale: 'ja', action: 'status' }, 'C:/installer');
  assert.equal(status.interactive, false);
  assert.deepEqual(status.args.slice(-3), ['-Action', 'status', '-Json']);
});

test('elevated failures retain only a known phase and a signed process exit code', async () => {
  const line = 'MCCTL_FAILURE system elevated firewall 87';
  const failure = parseStatus(line);
  assert.deepEqual(failure, { component: 'system', code: 'elevated', phase: 'firewall', nativeExit: 87 });
  for (const bad of [line + ' private', line.replace('firewall', 'secret'), line.replace('87', '2147483648')]) {
    assert.equal(parseStatus(bad), undefined);
  }
  for (const locale of ['en', 'ko', 'ja']) {
    const h = harness({ input: ['exit'], results: {
      inspect: { code: 0, data: installed },
      install: { code: 1, failure: { ...failure, message: 'private' } },
    } });
    assert.equal(await runCli(['repair', '--locale', locale], h.options), 1);
    assert.match(h.output.join(' '), /firewall.*87/);
    assert.doesNotMatch(h.output.join(' '), /private/);
  }
});

test('npm registry recovery names the failed package and retries without forwarding registry details', async () => {
  let attempts = 0;
  const h = harness({
    input: ['google', 'retry'],
    results: {
      inspect: { code: 0, data: installed },
      install: ({ onStatus }) => {
        onStatus({ component: 'mcctl', state: 'active' });
        if (++attempts === 2) {
          onStatus({ component: 'mcctl', state: 'verified' });
          return { code: 0 };
        }
        return { code: 1, failure: { component: 'mcctl', code: 'npm-unavailable',
          message: 'https://alice:private-token@registry.example' } };
      },
    },
  });
  assert.equal(await runCli(['repair'], h.options), 0);
  const output = h.output.join('\n');
  assert.match(output, /mcctl failed \(npm-unavailable\)/);
  assert.match(output, /package or version is unavailable/i);
  assert.doesNotMatch(output, /PM2 failed|alice|private-token|registry.example/);
  assert.match(decodeURIComponent(h.opened[0]), /mcctl\+npm-unavailable/);
  assert.doesNotMatch(h.opened[0], /alice|private-token|registry.example/);
  assert.equal(attempts, 2);
});

test('known diagnostics offer local recovery and retry without passing raw output to Google', async () => {
  let attempts = 0;
  const h = harness({
    input: ['google', 'log', 'retry'],
    results: {
      inspect: { code: 0, data: installed },
      install: ({ onStatus }) => {
        attempts++;
        onStatus({ component: 'provision', state: 'active' });
        onStatus({ component: 'package-index', state: 'active' });
        if (attempts === 2) {
          onStatus({ component: 'package-index', state: 'verified' });
          onStatus({ component: 'provision', state: 'verified' });
          return { code: 0 };
        }
        return {
          code: 1,
          failure: { component: 'package-index', code: 'apt',
            message: 'private-name:token C:\\Users\\Secret 192.168.1.2' },
        };
      },
    },
  });
  assert.equal(await runCli(['repair'], h.options), 0);
  assert.equal(h.calls.filter(({ command }) => command === 'install').length, 2);
  assert.match(h.output.join('\n'), /Ubuntu package index failed \(apt\)/);
  assert.match(h.output.join('\n'), /Ubuntu package repository and network connection/);
  assert.match(h.output.join('\n'), /Stage: Linux provisioning/);
  assert.match(h.output.join('\n'), /install\.log/);
  assert.doesNotMatch(h.output.join('\n'), /private-name|token|Secret|192\.168\.1\.2/);
  assert.equal(new URL(h.opened[0]).origin, 'https://www.google.com');
  assert.match(new URL(h.opened[0]).searchParams.get('q'), /Ubuntu package index apt$/);
  assert.doesNotMatch(decodeURIComponent(h.opened[0]), /private-name|token|Secret|192\.168\.1\.2/);
  assert.equal(h.opened[1], h.options.backend.logPath);
});

test('network updates can be scripted and noninteractive uninstall keeps the distro', async () => {
  const h = harness({ interactive: false });
  assert.equal(await runCli(['network', '--lan-console=on', '--lan-minecraft', 'off'], h.options), 0);
  assert.equal(h.calls[0].settings.lanConsole, true);
  assert.equal(h.calls[0].settings.lanMinecraft, false);
  assert.equal(await runCli(['uninstall'], h.options), 0);
  assert.equal(h.calls[1].keepDistro, true);
  assert.equal(await runCli(['network', '--lan-console', 'invalid'], h.options), 2);
  assert.equal(h.calls.length, 2);
});

test('interactive network changes send only the ports the user changed', async () => {
  const data = { HostIp: '192.168.1.10', Services: [
    { Name: 'console', Port: 5000, Enabled: true, Configured: true },
    { Name: 'minecraft', Port: 25565, Enabled: true, Configured: true },
  ] };
  const changed = harness({ input: [true, false, true], results: { network: { code: 0, data } } });
  assert.equal(await runCli(['network'], changed.options), 0);
  assert.equal(changed.calls.length, 2);
  assert.equal(changed.calls[1].settings.lanConsole, false);
  assert.equal(changed.calls[1].settings.lanMinecraft, undefined);

  const unchanged = harness({ input: [true, true, true], results: { network: { code: 0, data } } });
  assert.equal(await runCli(['network'], unchanged.options), 0);
  assert.equal(unchanged.calls.length, 1);
});

test('the dashboard link is shown only when LAN configuration is active', async () => {
  const h = harness({ interactive: false, results: { network: { code: 0, data: {
    HostIp: '192.168.1.10', Services: [
      { Name: 'console', Port: 5000, Enabled: true, Configured: false },
      { Name: 'minecraft', Port: 25565, Enabled: false, Configured: false, Pending: true },
    ],
  } } } });
  assert.equal(await runCli(['network'], h.options), 0);
  assert.equal(h.output.filter((line) => line.includes('Needs repair')).length, 2);
  assert.doesNotMatch(h.output.join('\n'), /192\.168/);
});

test('startup controls use the same Windows installation and a local masked password prompt', async () => {
  const h = harness({ results: { startup: ({ action }) => ({
    code: 0, data: action === 'status' ? { state: 'enabled' } : undefined,
  }) } });
  assert.equal(await runCli(['startup'], h.options), 0);
  assert.equal(h.calls[0].action, 'status');
  assert.match(h.output.join('\n'), /before Windows sign-in is enabled/i);
  assert.equal(await runCli(['startup', 'enable'], h.options), 0);
  assert.equal(h.calls[1].action, 'enable');
  assert.equal(await runCli(['startup', 'disable'], h.options), 0);
  assert.equal(h.calls[2].action, 'disable');
  const enabled = makePowerShellCall('startup', { action: 'enable' }, 'C:/installer');
  assert.equal(enabled.interactive, true);
  assert.equal(enabled.stdin, undefined);
  assert.deepEqual(enabled.args.slice(-2), ['-Action', 'enable']);
  assert.match(enabled.args.join(' '), /startup\.ps1/);
  const status = makePowerShellCall('startup', { action: 'status' }, 'C:/installer');
  assert.equal(status.interactive, false);
  assert(status.args.includes('-Json'));
});

test('startup status explains a failed scheduled run and manual recovery in each locale', async () => {
  for (const [locale, failure] of [['en', /last.*failed/i], ['ko', /실행.*실패/], ['ja', /前回.*失敗/]]) {
    const h = harness({ results: { startup: { code: 0, data: { state: 'runFailed' } } } });
    assert.equal(await runCli(['startup', 'status', '--locale', locale], h.options), 0);
    assert.match(h.output.join('\n'), failure);
    assert.match(h.output.join('\n'), /\nnpx\.cmd --yes "@minecraft-docker\/mcctl-wsl@3\.2\.1" start --open$/);
  }
});

test('startup status can report that the last run has not been verified', async () => {
  const h = harness({ results: { startup: { code: 0, data: { state: 'runUnverified' } } } });
  assert.equal(await runCli(['startup', 'status'], h.options), 0);
  assert.match(h.output.join('\n'), /no completed.*result/i);
});

test('PowerShell receives one UTF-8 JSON line and no credentials in argv', () => {
  const payload = {
    LinuxPassword: 'Linux\u30D1\u30B9-1', Password: 'Dashboard-password-2',
    AdminName: 'Steve', AdminEmail: 'steve@example.org',
  };
  const call = makePowerShellCall('install', {
    locale: 'ko', version: setupVersion, credentials: payload, settings: {
      linuxUser: 'steve', lanConsole: false, lanMinecraft: true, autoStart: false,
    },
  }, 'C:/Users/Local Name/installer');
  assert.deepEqual(call.args.slice(0, 7), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy',
    'Bypass', '-File', 'C:\\Users\\Local Name\\installer\\install.ps1']);
  assert.deepEqual(call.args.slice(7), ['-Locale', 'ko', '-TerminalInput', '-McctlSpec', setupVersion,
    '-LinuxUser', 'steve', '-LanConsole', 'Disabled', '-LanMinecraft', 'Enabled', '-NoAutoStart']);
  for (const value of Object.values(payload)) assert(!call.args.includes(value));
  assert(Buffer.isBuffer(call.stdin));
  assert.equal(call.stdin.toString('utf8').trim().split('\n').length, 1);
  assert.deepEqual(JSON.parse(call.stdin.toString('utf8')), payload);
});

test('progress and diagnostics recognize only supported identifiers and codes', () => {
  assert.deepEqual(parseStatus('MCCTL_STATUS docker-engine active'), { component: 'docker-engine', state: 'active' });
  assert.deepEqual(parseStatus('MCCTL_FAILURE docker-engine apt-dns'), { component: 'docker-engine', code: 'apt-dns' });
  assert.deepEqual(parseStatus('Installing: docker-engine'), { component: 'docker-engine', state: 'active' });
  for (const component of ['package-index', 'docker-repository', 'nodejs-repository']) {
    assert.deepEqual(parseStatus(`MCCTL_STATUS\t${component}\tactive`), { component, state: 'active' });
    assert.deepEqual(parseStatus(`MCCTL_FAILURE\t${component}\tapt`), { component, code: 'apt' });
  }
  assert.equal(parseStatus('MCCTL_FAILURE docker-engine apt-dns private-token'), undefined);
  assert.equal(parseStatus('MCCTL_STATUS private-user active'), undefined);
  const malicious = { component: 'user-home', code: 'C:\\Users\\secret', version: '192.168.2.33' };
  assert.doesNotMatch(decodeURIComponent(searchUrl(malicious, setupVersion)), /user-home|secret|192\.168/);
});

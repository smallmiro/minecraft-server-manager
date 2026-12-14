import {
  copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const packageDir = fileURLToPath(new URL('../', import.meta.url));
const repo = resolve(packageDir, '../../..');
const sourceDir = join(repo, 'platform/installers/windows');
const destination = join(packageDir, 'installer');

export const installerFiles = [
  'install.ps1',
  'inspect.ps1',
  'start.ps1',
  'network.ps1',
  'startup.ps1',
  'tailscale.ps1',
  'uninstall.ps1',
  'mcctl-boot.ps1',
  'mcctl-components.txt',
  'lib/Admin.ps1',
  'lib/Batch.ps1',
  'lib/BootToken.cs',
  'lib/Engine.ps1',
  'lib/Inspection.ps1',
  'lib/InstallerLanguage.ps1',
  'lib/Machine.ps1',
  'lib/Runtime.ps1',
  'lib/Tailscale.ps1',
  'lib/Wizard.ps1',
  'locales/installer.en.json',
  'locales/installer.ja.json',
  'locales/installer.ko.json',
  'steps/Distro.ps1',
  'steps/Guest.ps1',
  'steps/Integration.ps1',
  'steps/Network.ps1',
  'steps/Power.ps1',
  'steps/Removal.ps1',
  'steps/Services.ps1',
  'steps/Settings.ps1',
  'steps/Startup.ps1',
  'steps/Windows.ps1',
  'wsl/provision.sh',
  'wsl/rootfs.json',
];

function assertAsset(root, relative) {
  if (!lstatSync(root).isDirectory()) throw new Error('Expected an installer source directory.');
  let asset = root;
  const segments = relative.split('/');
  for (const [index, segment] of segments.entries()) {
    asset = join(asset, segment);
    const stat = lstatSync(asset, { throwIfNoEntry: false });
    const valid = index === segments.length - 1 ? stat?.isFile() : stat?.isDirectory();
    if (!valid) throw new Error('Missing or unexpected installer asset: ' + relative);
  }
  return asset;
}

function removeStaged(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new Error('Expected a regular staged installer directory.');
  if (entry) rmSync(path, { recursive: true });
}

export function copyInstaller(source, output, license, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a numeric installer version.');
  const assets = installerFiles.map((relative) => [assertAsset(source, relative), relative]);
  assets.push([assertAsset(dirname(license), basename(license)), 'mcctl-LICENSE.txt']);
  const staging = mkdtempSync(join(dirname(output), '.installer-'));
  try {
    for (const [original, name] of assets) {
      const target = join(staging, name);
      mkdirSync(dirname(target), { recursive: true });
      if (name === 'wsl/provision.sh') {
        writeFileSync(target, readFileSync(original, 'utf8').replaceAll('\r\n', '\n'));
      } else {
        copyFileSync(original, target);
      }
    }
    writeFileSync(join(staging, 'version.txt'), version);
    removeStaged(output);
    renameSync(staging, output);
  } finally {
    removeStaged(staging);
  }
}

function readVersion(file) {
  return JSON.parse(readFileSync(file, 'utf8')).version;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv[2] === '--clean') {
    removeStaged(destination);
  } else {
    const projectVersion = readVersion(join(repo, 'package.json'));
    if (readVersion(join(packageDir, 'package.json')) !== projectVersion ||
      readVersion(join(packageDir, '../cli/package.json')) !== projectVersion) {
      throw new Error('The Windows installer, mcctl CLI and workspace package versions must match.');
    }
    copyInstaller(sourceDir, destination, join(repo, 'LICENSE'), projectVersion);
  }
}

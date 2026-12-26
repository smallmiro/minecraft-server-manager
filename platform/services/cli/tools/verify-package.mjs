// Check the workspace packages, or inspect the exact published CLI tarball.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const services = resolve(import.meta.dirname, '..', '..');
const errors = [];
const serverTemplates = [
  'servers/_template/config.env',
  'servers/_template/docker-compose.yml',
  'servers/global.env',
];

function verifyArchive(name, tarball) {
  const entries = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).trim().split(/\r?\n/);
  const files = new Set(entries);
  if (entries.some((entry) => entry === 'package/scripts' || entry.startsWith('package/scripts/'))) {
    errors.push(`${name}: package contains scripts/`);
  }
  if (name !== 'shared' && !files.has('package/docker/bluemap/Dockerfile')) {
    errors.push(`${name}: package is missing docker/bluemap/Dockerfile`);
  }
  // mcctl-api also looks for the shared templates when the CLI is absent (#882).
  const templates = name === 'cli'
    ? [...serverTemplates, 'docker-compose.yml', '.env.example', 'gitignore.template', 'servers/compose.template.yml',
      'agent/AGENTS.md', 'agent/skills/mcctl-ops/SKILL.md', 'agent/skills/mcctl-cli/SKILL.md',
      'agent/claude-agent.md', 'agent/codex-agent.toml', 'agent/antigravity-agent.md']
    : name === 'shared' ? serverTemplates : [];
  for (const path of templates) {
    if (!files.has(`package/templates/${path}`)) errors.push(`${name}: package is missing templates/${path}`);
  }
}

const args = process.argv.slice(2);
if (args.length === 2 && args[0] === '--tarball') {
  verifyArchive('cli', resolve(args[1]));
} else if (args.length) {
  errors.push('Usage: node verify-package.mjs [--tarball <mcctl-cli.tgz>]');
} else {
  for (const name of ['cli', 'mcctl-api', 'shared']) {
    const tmp = mkdtempSync(join(tmpdir(), 'mcctl-verify-'));
    try {
      // stderr stays visible, so a failing pack or prepack (sync-docker) shows its cause
      execFileSync('pnpm', ['pack', '--pack-destination', tmp], {
        cwd: join(services, name),
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      const tgz = readdirSync(tmp).find((f) => f.endsWith('.tgz'));
      if (tgz) {
        verifyArchive(name, join(tmp, tgz));
      } else {
        errors.push(`${name}: pnpm pack produced no tarball`);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(args.length ? 'verify:package OK (published CLI tarball)' : 'verify:package OK (cli, mcctl-api, shared)');

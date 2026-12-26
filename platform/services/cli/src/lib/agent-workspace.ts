import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { atomicWriteFileSync } from '@minecraft-docker/shared/utils';

/**
 * Files that let Claude Code, Codex, Antigravity and pi manage an installation
 * (#1133). Text of the user is never replaced: markdown and TOML get a marked
 * block, JSON gets one server entry, and skills and subagents are overwritten
 * only while they carry the `mcctl:managed` line. No file holds a key.
 */
export interface AgentFileResult {
  path: string;
  action: 'created' | 'updated' | 'skipped';
  reason?: string;
}

/** New content, `null` when nothing has to change, or why the file is left alone. */
type Merge = (current: string | null) => string | null | { skip: string };

const OWNED = 'mcctl:managed';

/** Replace the marked block, or append it. */
function block(body: string, begin: string, end: string, current: string | null): ReturnType<Merge> {
  const text = `${begin}\n${body.trimEnd()}\n${end}`;
  if (current === null) return `${text}\n`;
  const from = current.indexOf(begin);
  const to = current.indexOf(end);
  if (from === -1 && to === -1) return `${current.trimEnd()}\n\n${text}\n`;
  if (from === -1 || to < from) return { skip: `the ${begin} / ${end} markers are incomplete` };
  const next = current.slice(0, from) + text + current.slice(to + end.length);
  return next === current ? null : next;
}

const markdown = (body: string): Merge => (current) =>
  block(body, '<!-- mcctl:begin -->', '<!-- mcctl:end -->', current);

const claudeMd: Merge = (current) =>
  current !== null && !current.includes('<!-- mcctl:begin -->') && /^@(\.\/)?AGENTS\.md\s*$/m.test(current)
    ? null
    : markdown('@AGENTS.md')(current);

const owned = (body: string): Merge => (current) => {
  if (current === body) return null;
  if (current !== null && !current.includes(OWNED)) return { skip: 'changed by you (no mcctl:managed line)' };
  return body;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const jsonConfig = (root: string): Merge => (current) => {
  const entry = { command: 'mcctl', args: ['mcp'], env: { MCCTL_ROOT: root } };
  let config: unknown = {};
  try {
    if (current !== null && current.trim()) config = JSON.parse(current);
  } catch {
    return { skip: 'not valid JSON; add the mcctl server yourself' };
  }
  if (!isObject(config) || (config.mcpServers !== undefined && !isObject(config.mcpServers))) {
    return { skip: 'unexpected structure; add the mcctl server yourself' };
  }
  const servers = (config.mcpServers ?? {}) as Record<string, unknown>;
  const existing = servers.mcctl;
  if (existing !== undefined) {
    // Only an entry exactly as generated here follows a moved installation
    const env = isObject(existing) && isObject(existing.env) ? existing.env : {};
    const generated = JSON.stringify(existing) === JSON.stringify({ ...entry, env: { MCCTL_ROOT: env.MCCTL_ROOT } });
    if (!generated || env.MCCTL_ROOT === root) return null;
  }
  return `${JSON.stringify({ ...config, mcpServers: { ...servers, mcctl: entry } }, null, 2)}\n`;
};

const codexConfig = (root: string): Merge => (current) => {
  const body = `[mcp_servers.mcctl]\ncommand = "mcctl"\nargs = ["mcp"]\nenv = { MCCTL_ROOT = ${JSON.stringify(root)} }`;
  if (current !== null && !current.includes('# mcctl:begin')) {
    // A second definition of the table would make Codex reject the whole file
    if (/mcp_servers\s*\.\s*["']?mcctl\b/.test(current)) return null;
    if (/^\s*mcp_servers\s*=/m.test(current) || /^\s*["']?mcctl["']?\s*=/m.test(current)) {
      return { skip: 'cannot add the mcctl server safely; add it yourself' };
    }
  }
  return block(body, '# mcctl:begin', '# mcctl:end', current);
};

function plan(root: string, templates: string): Array<[string, Merge]> {
  const template = (name: string) => readFileSync(join(templates, 'agent', name), 'utf-8');
  const skills = ['.agents', '.claude'].flatMap((dir) =>
    ['mcctl-ops', 'mcctl-cli'].map((skill): [string, Merge] =>
      [`${dir}/skills/${skill}/SKILL.md`, owned(template(`skills/${skill}/SKILL.md`))]));
  return [
    ['AGENTS.md', markdown(template('AGENTS.md'))],
    ['CLAUDE.md', claudeMd],
    ...skills,
    ['.claude/agents/mcctl-operator.md', owned(template('claude-agent.md'))],
    ['.codex/agents/mcctl-operator.toml', owned(template('codex-agent.toml'))],
    ['.agents/agents/mcctl-operator.md', owned(template('antigravity-agent.md'))],
    ['.mcp.json', jsonConfig(root)],
    ['.codex/config.toml', codexConfig(root)],
    ['.agents/mcp_config.json', jsonConfig(root)],
    ['.pi/mcp.json', jsonConfig(root)],
  ];
}

const isSymlink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

/** Returns the files that were (dry run: would be) written, and those left alone. */
export function syncAgentWorkspace(root: string, templates: string, options: { dryRun?: boolean } = {}): AgentFileResult[] {
  const results: AgentFileResult[] = [];
  for (const [path, merge] of plan(root, templates)) {
    const target = join(root, path);
    try {
      const link = isSymlink(target);
      const current = existsSync(target) ? readFileSync(target, 'utf-8') : null;
      const next = merge(current);
      if (next === null) continue;
      if (link || typeof next !== 'string') {
        results.push({ path, action: 'skipped', reason: link ? 'is a symbolic link' : (next as { skip: string }).skip });
        continue;
      }
      if (!options.dryRun) {
        mkdirSync(dirname(target), { recursive: true });
        atomicWriteFileSync(target, next);
      }
      results.push({ path, action: current === null ? 'created' : 'updated' });
    } catch (error) {
      // One unreadable or read-only file must not stop init or upgrade
      results.push({ path, action: 'skipped', reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}

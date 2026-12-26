import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { syncAgentWorkspace } from '../../../src/lib/agent-workspace.js';

const templates = resolve(__dirname, '../../../templates');

const FILES = [
  'AGENTS.md', 'CLAUDE.md',
  '.agents/skills/mcctl-ops/SKILL.md', '.agents/skills/mcctl-cli/SKILL.md',
  '.claude/skills/mcctl-ops/SKILL.md', '.claude/skills/mcctl-cli/SKILL.md',
  '.claude/agents/mcctl-operator.md', '.codex/agents/mcctl-operator.toml', '.agents/agents/mcctl-operator.md',
  '.mcp.json', '.codex/config.toml', '.agents/mcp_config.json', '.pi/mcp.json',
];
const JSON_CONFIGS = ['.mcp.json', '.agents/mcp_config.json', '.pi/mcp.json'];

describe('syncAgentWorkspace', () => {
  let root: string;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'agent-ws-')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const sync = (dryRun = false) => syncAgentWorkspace(root, templates, { dryRun });
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const action = (path: string, results = sync()) => results.find((r) => r.path === path)?.action;

  it('creates every file for the four clients, without any secret', () => {
    write('ecosystem.config.cjs', "AUTH_API_KEY: 'mctk_secret'");
    const results = sync();
    expect(results.map((r) => r.path).sort()).toEqual([...FILES].sort());
    expect(results.every((r) => r.action === 'created')).toBe(true);
    for (const path of FILES) expect(read(path)).not.toContain('mctk_secret');
    for (const path of JSON_CONFIGS) {
      expect(JSON.parse(read(path))).toEqual({ mcpServers: { mcctl: { command: 'mcctl', args: ['mcp'], env: { MCCTL_ROOT: root } } } });
    }
    expect(read('.codex/config.toml')).toContain(`[mcp_servers.mcctl]\ncommand = "mcctl"\nargs = ["mcp"]\nenv = { MCCTL_ROOT = ${JSON.stringify(root)} }`);
    expect(read('CLAUDE.md')).toContain('@AGENTS.md');
  });

  it('changes nothing the second time', () => {
    sync();
    const before = FILES.map(read);
    expect(sync()).toEqual([]);
    expect(FILES.map(read)).toEqual(before);
  });

  it('writes nothing in a dry run', () => {
    expect(sync(true)).toHaveLength(FILES.length);
    for (const path of FILES) expect(existsSync(join(root, path))).toBe(false);
  });

  it('keeps the text of the user around its block and refreshes the block', () => {
    write('AGENTS.md', '# Mine\n');
    sync();
    expect(read('AGENTS.md')).toMatch(/^# Mine\n\n<!-- mcctl:begin -->\n[\s\S]*<!-- mcctl:end -->\n$/);
    write('AGENTS.md', 'before\n<!-- mcctl:begin -->\nold\n<!-- mcctl:end -->\nafter\n');
    expect(action('AGENTS.md')).toBe('updated');
    expect(read('AGENTS.md')).toMatch(/^before\n<!-- mcctl:begin -->\n# Minecraft[\s\S]*<!-- mcctl:end -->\nafter\n$/);
  });

  it('does not touch a block with a missing end marker', () => {
    write('AGENTS.md', '<!-- mcctl:begin -->\nmine\n');
    expect(action('AGENTS.md')).toBe('skipped');
    expect(read('AGENTS.md')).toBe('<!-- mcctl:begin -->\nmine\n');
  });

  it('leaves a CLAUDE.md that already imports AGENTS.md, and symlinks', () => {
    write('CLAUDE.md', '# Mine\n@AGENTS.md\n');
    sync();
    expect(read('CLAUDE.md')).toBe('# Mine\n@AGENTS.md\n');
    rmSync(join(root, 'CLAUDE.md'));
    symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
    sync();
    expect(lstatSync(join(root, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(read('AGENTS.md')).not.toContain('@AGENTS.md');
  });

  it('updates its own skills and agents, never ones the user took over', () => {
    sync();
    const skill = '.agents/skills/mcctl-ops/SKILL.md';
    const shipped = read(skill);
    write(skill, shipped + 'stale\n');
    write('.codex/agents/mcctl-operator.toml', 'name = "mine"\n');
    const results = sync();
    expect(action(skill, results)).toBe('updated');
    expect(read(skill)).toBe(shipped);
    expect(action('.codex/agents/mcctl-operator.toml', results)).toBe('skipped');
    expect(read('.codex/agents/mcctl-operator.toml')).toBe('name = "mine"\n');
  });

  it('adds its MCP server beside those of the user', () => {
    write('.mcp.json', '{"mcpServers":{"other":{"command":"x"}},"extra":1}');
    write('.codex/config.toml', 'model = "m"\n[mcp_servers.other]\ncommand = "x"\n');
    sync();
    const json = JSON.parse(read('.mcp.json'));
    expect(Object.keys(json.mcpServers)).toEqual(['other', 'mcctl']);
    expect(json.extra).toBe(1);
    expect(read('.codex/config.toml')).toMatch(/^model = "m"\n\[mcp_servers\.other\]\ncommand = "x"\n\n# mcctl:begin\n\[mcp_servers\.mcctl\]/);
  });

  it('keeps an mcctl MCP entry the user changed', () => {
    const json = JSON.stringify({ mcpServers: { mcctl: { command: 'mcctl', args: ['mcp', '--allow-destructive'] } } });
    const toml = '[mcp_servers.mcctl]\ncommand = "other"\n';
    write('.mcp.json', json);
    write('.codex/config.toml', toml);
    sync();
    expect(read('.mcp.json')).toBe(json);
    expect(read('.codex/config.toml')).toBe(toml);
  });

  it('follows a moved installation in entries it wrote', () => {
    write('.mcp.json', JSON.stringify({ mcpServers: { mcctl: { command: 'mcctl', args: ['mcp'], env: { MCCTL_ROOT: '/old' } } } }));
    write('.codex/config.toml', '# mcctl:begin\nold\n# mcctl:end\n');
    sync();
    expect(JSON.parse(read('.mcp.json')).mcpServers.mcctl.env.MCCTL_ROOT).toBe(root);
    expect(read('.codex/config.toml')).toContain(JSON.stringify(root));
  });

  it.each([['.mcp.json', '{ // comment'], ['.pi/mcp.json', '{"mcpServers":[]}'], ['.codex/config.toml', 'mcp_servers = { a = { command = "x" } }\n']])(
    'skips %s it cannot extend safely and still writes the rest', (path, content) => {
      write(path, content);
      const results = sync();
      expect(action(path, results)).toBe('skipped');
      expect(read(path)).toBe(content);
      expect(existsSync(join(root, 'AGENTS.md'))).toBe(true);
    });

  it('shares the safety rules of the Claude Code plugin skill', () => {
    const shared = (file: string) => readFileSync(file, 'utf8').split('## Text from the game')[1];
    expect(shared(join(templates, 'agent/skills/mcctl-ops/SKILL.md')))
      .toBe(shared(resolve(__dirname, '../../../../../../plugins/mcctl/skills/mcctl-ops/SKILL.md')));
  });
});

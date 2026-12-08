import * as yaml from 'js-yaml';

export interface ComposePatchResult {
  content: string;
  changes: string[];
  skipped?: 'no-router' | 'no-template' | 'invalid';
}

interface Block {
  lines: string[];
  start: number; // index of the "<service>:" line
  end: number; // exclusive end of the service block (trailing blank/comment lines excluded)
}

const IMAGE_RE = /^(\s+image:\s*)(["']?)itzg\/mc-router:([^\s"'#]+)\2(\s*#.*)?\r?$/;
const meaningful = (l: string) => l.trim() !== '' && !l.trim().startsWith('#');
const indentOf = (l: string) => l.length - l.trimStart().length;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Locate the block of service `name`. Line-based so comments and formatting stay untouched. */
function findService(content: string, name: string): Block | null {
  const lines = content.split('\n');
  const services = lines.findIndex((l) => /^services:\s*(#.*)?$/.test(l));
  if (services < 0) return null;
  const first = lines.findIndex((l, i) => i > services && meaningful(l));
  if (first < 0) return null;
  const childIndent = indentOf(lines[first]!);
  if (childIndent === 0) return null;

  const keyRe = new RegExp(`^${escape(name)}:\\s*(#.*)?$`);
  let start = -1;
  for (let i = first; i < lines.length; i++) {
    const l = lines[i]!;
    if (meaningful(l) && indentOf(l) === 0) return null; // left the services map
    if (indentOf(l) === childIndent && keyRe.test(l.trim())) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;

  let end = start + 1;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (meaningful(l)) {
      if (indentOf(l) <= childIndent) break;
      end = i + 1;
    }
  }
  return { lines, start, end };
}

const blockLines = (b: Block) => b.lines.slice(b.start + 1, b.end);
/** Indent of the service's own keys (first non-comment line inside the block). */
const childIndent = (b: Block) => indentOf(blockLines(b).find(meaningful) ?? '');

type Service = Record<string, unknown> | undefined;
const parseService = (content: string, name: string): Service =>
  (yaml.load(content) as { services?: Record<string, Record<string, unknown>> } | null)?.services?.[name];
const routerTag = (b: Block) => blockLines(b).map((l) => l.match(IMAGE_RE)?.[3]).find(Boolean);

function newer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

const isVersion = (t: string) => /^\d+(\.\d+)*$/.test(t);

/**
 * Service keys added from the template's router when the user's service has none (logging: #662).
 * labels: Tailscale finds the router only by io.mcctl.role (#674, #941); a router with its own labels is left alone.
 */
const ADDED: Array<[service: string, key: string]> = [
  ['router', 'group_add'],
  ['router', 'logging'],
  ['router', 'labels'],
  ['playit', 'logging'],
];
/** Service keys this patch manages: compared with the template, everything else must stay as it was. */
const MANAGED: Array<[service: string, key: string]> = [['router', 'image'], ...ADDED];

/** router.environment entries added from the template when missing (PROXY protocol receive, #900). */
const ENV_ADDED = ['RECEIVE_PROXY_PROTOCOL', 'TRUSTED_PROXIES'];

/** The names in a router `environment`, whichever style (map, or list of `KEY=value` / `KEY`). */
function envNames(environment: unknown): string[] {
  if (Array.isArray(environment)) return environment.map((e) => String(e).split('=')[0]!);
  return environment && typeof environment === 'object' ? Object.keys(environment) : [];
}

/** The parsed compose without the MANAGED keys and ENV_ADDED entries. */
function withoutManaged(content: string): unknown {
  const doc = yaml.load(content) as { services?: Record<string, Record<string, unknown>> } | null;
  const environment = doc?.services?.['router']?.['environment'];
  if (Array.isArray(environment)) {
    doc!.services!['router']!['environment'] = environment.filter((e) => !ENV_ADDED.includes(String(e).split('=')[0]!));
  } else if (environment && typeof environment === 'object') {
    for (const key of ENV_ADDED) delete (environment as Record<string, unknown>)[key];
  }
  for (const [service, key] of MANAGED) {
    const svc = doc?.services?.[service];
    if (svc && typeof svc === 'object') delete svc[key];
  }
  return doc;
}

/**
 * `content` with the template's `key` block (and the comment lines right
 * above it) added to service `service` when it has none, before its
 * networks: key or at its end; unchanged when the service or the template
 * key is missing. Throws when `content` does not parse.
 */
function addTemplateKey(content: string, service: string, key: string, tpl: Block): string {
  const block = findService(content, service);
  if (!block) return content;
  const userIndent = childIndent(block);
  const keyRe = new RegExp(`^\\s+${escape(key)}:`);
  // also counts YAML merge keys
  if (blockLines(block).some((l) => keyRe.test(l)) || parseService(content, service)?.[key] !== undefined) return content;

  const tplIndent = childIndent(tpl);
  const tplLines = blockLines(tpl).map((l) => l.replace(/\r$/, ''));
  const g = tplLines.findIndex((l) => indentOf(l) === tplIndent && keyRe.test(l));
  if (g < 0) return content;
  let gEnd = g + 1;
  while (gEnd < tplLines.length && meaningful(tplLines[gEnd]!) && indentOf(tplLines[gEnd]!) > tplIndent) gEnd++;
  let gStart = g;
  while (gStart > 0 && tplLines[gStart - 1]!.trim().startsWith('#')) gStart--;
  const eol = content.includes('\r\n') ? '\r' : '';
  const insert = tplLines
    .slice(gStart, gEnd)
    .map((l) => ' '.repeat(Math.round((indentOf(l) / tplIndent) * userIndent)) + l.trimStart() + eol);

  const { lines, start, end } = block;
  let at = lines.findIndex((l, i) => i > start && i < end && indentOf(l) === userIndent && /^\s+networks:/.test(l));
  if (at < 0) at = end;
  while (at - 1 > start && lines[at - 1]!.trim().startsWith('#')) at--; // keep comments with their key
  return [...lines.slice(0, at), ...insert, ...lines.slice(at)].join('\n');
}

/**
 * `content` with the template's ENV_ADDED entries added to the router's
 * block-style `environment` (map or list) when missing, after its last entry,
 * in the style of the user's entries. Existing values are never changed.
 * Unchanged when the router has no block-style environment. Throws when
 * `content` does not parse.
 */
function addRouterEnv(content: string, template: string): { content: string; added: string[] } {
  const wanted = parseService(template, 'router')?.['environment'];
  const block = findService(content, 'router');
  if (!block || !wanted || typeof wanted !== 'object' || Array.isArray(wanted)) return { content, added: [] };
  const userEnv = parseService(content, 'router')?.['environment'];
  const present = envNames(userEnv);
  const missing = ENV_ADDED.filter((k) => k in wanted && !present.includes(k));
  if (missing.length === 0 || !userEnv || typeof userEnv !== 'object') return { content, added: [] };

  const { lines, start, end } = block;
  const indent = childIndent(block);
  const at = lines.findIndex((l, i) => i > start && i < end && indentOf(l) === indent && /^\s+environment:\s*(#.*)?\r?$/.test(l));
  if (at < 0) return { content, added: [] };
  let last = at;
  let first = -1;
  for (let i = at + 1; i < end; i++) {
    if (!meaningful(lines[i]!)) continue;
    if (indentOf(lines[i]!) <= indent) break;
    if (first < 0) first = i;
    last = i; // deeper lines (a block scalar's text) belong to the entry above
  }
  if (first < 0) return { content, added: [] };
  // the entries' own indent, not the last line's (which may be a block scalar's continuation)
  const pad = ' '.repeat(indentOf(lines[first]!));
  const eol = content.includes('\r\n') ? '\r' : '';
  const value = (k: string) => String((wanted as Record<string, unknown>)[k]);
  const insert = missing.map((k) => (Array.isArray(userEnv) ? `${pad}- "${k}=${value(k)}"` : `${pad}${k}: "${value(k)}"`) + eol);
  return { content: [...lines.slice(0, last + 1), ...insert, ...lines.slice(last + 1)].join('\n'), added: missing };
}

/**
 * Patch only router.image (bump if lower than the template's) and the ADDED keys (add if missing)
 * in a user's docker-compose.yml. The result is re-parsed and refused unless nothing else changed.
 */
export function patchRouterCompose(user: string, template: string): ComposePatchResult {
  const unchanged = (skipped?: ComposePatchResult['skipped']): ComposePatchResult => ({
    content: user,
    changes: [],
    ...(skipped && { skipped }),
  });

  const tpl = findService(template, 'router');
  if (!tpl) return unchanged('no-template');
  const block = findService(user, 'router');
  if (!block) return unchanged('no-router');

  const changes: string[] = [];
  const lines = [...block.lines];
  const userIndent = childIndent(block);

  // image: bump only a lower itzg/mc-router version tag
  const tplTag = routerTag(tpl);
  const imageIdx = lines.findIndex(
    (l, i) => i > block.start && i < block.end && indentOf(l) === userIndent && IMAGE_RE.test(l),
  );
  if (tplTag && imageIdx >= 0) {
    const m = lines[imageIdx]!.match(IMAGE_RE)!;
    const oldTag = m[3]!;
    if (isVersion(oldTag) && isVersion(tplTag) && newer(tplTag, oldTag)) {
      lines[imageIdx] = lines[imageIdx]!.replace(`mc-router:${oldTag}`, `mc-router:${tplTag}`);
      for (let i = imageIdx - 1; i > block.start && lines[i]!.trim().startsWith('#'); i--) {
        lines[i] = lines[i]!.replace(`Pinned to v${oldTag}`, `Pinned to v${tplTag}`);
      }
      changes.push(`router.image ${oldTag} → ${tplTag}`);
    }
  }

  // Keys the user lacks get the template's lines
  let content = lines.join('\n');
  for (const [service, key] of ADDED) {
    try {
      const next = addTemplateKey(content, service, key, tpl);
      if (next !== content) changes.push(`${service}.${key} added`);
      content = next;
    } catch {
      return unchanged('invalid');
    }
  }

  try {
    const env = addRouterEnv(content, template);
    content = env.content;
    for (const key of env.added) changes.push(`router.environment.${key} added`);
  } catch {
    return unchanged('invalid');
  }

  if (changes.length === 0) return unchanged();

  try {
    if (JSON.stringify(withoutManaged(content)) !== JSON.stringify(withoutManaged(user))) {
      return unchanged('invalid');
    }
    const want = parseService(template, 'router');
    if (changes.some((c) => c.startsWith('router.image')) && parseService(content, 'router')?.['image'] !== want?.['image']) {
      return unchanged('invalid');
    }
    const added = changes.filter((c) => c.startsWith('router.environment.')).map((c) => c.split('.')[2]!.split(' ')[0]!);
    if (added.length > 0) {
      const want = parseService(template, 'router')?.['environment'] as Record<string, unknown>;
      const got = parseService(content, 'router')?.['environment'];
      const gotValue = (k: string) =>
        Array.isArray(got)
          ? (got as unknown[]).map(String).find((e) => e.startsWith(`${k}=`))?.slice(k.length + 1)
          : (got as Record<string, unknown>)[k];
      if (added.some((k) => String(gotValue(k)) !== String(want[k]))) return unchanged('invalid');
    }
    for (const [service, key] of ADDED) {
      if (!changes.includes(`${service}.${key} added`)) continue;
      if (JSON.stringify(parseService(content, service)?.[key]) !== JSON.stringify(want?.[key])) return unchanged('invalid');
    }
  } catch {
    return unchanged('invalid');
  }
  return { content, changes };
}

// Moved to shared (#898) so mcctl-api can add services too.
export { addComposeService } from '@minecraft-docker/shared';

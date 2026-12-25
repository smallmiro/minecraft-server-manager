import { posix } from 'node:path';

/**
 * Mask secrets before text reaches a model or the audit log. Deliberately over-masks:
 * losing part of a harmless line is cheaper than leaking a password.
 */
const MASK = '***';

const isSecretName = (name: string) =>
  /passw|passphrase|passcode|secret|token|credential|webhook|cookie|jwt|authorization|(private|api|auth|access|license|encryption|signing)[._-]?key|(pass|pwd)[._-]?\d*$|(^|[._-])(pw|keys?)$/i.test(name) ||
  /[a-z]Keys?$/.test(name);

/** Audit fields that list setting names, never values. */
const isNameList = (name: string) => /^(changed|removed|invalid|exclude)Keys?$/.test(name);

/** Files whose whole content is the secret, e.g. Velocity's forwarding.secret. */
const isSecretFile = (path: string) =>
  /(\.(secret|pem|key|p12|jks)|(^|\/)(secret|token|password|key)s?(\.txt)?)(\.(bak|old|orig|txt))?$/i
    .test(posix.normalize(path).replace(/\/+$/, ''));

// File content is up to 5 MB, so every pattern has to stay linear: bound any
// quantifier that can overlap with the start of the next match.
const PATTERNS: Array<[RegExp, string]> = [
  // eslint-disable-next-line no-control-regex
  [/\x1b\[[\d;]{0,20}m/g, ''],
  [/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(-----END [^-\n]*PRIVATE KEY-----|$)/g, MASK],
  [/(:\/\/)[^\s/"']+@/g, '$1' + MASK + '@'],
  [/(\/api\/webhooks\/|hooks\.slack\.com\/services\/)[^\s"']+/g, '$1' + MASK],
  [/(\bBearer\s+)[\w.~+/=-]{8,}/gi, '$1' + MASK],
  [/((?:password|passwd|secret|token)['"]?[ \t]+(?:to|is|as)[ \t]+)\S+/gi, '$1' + MASK],
  [/(--[\w-]{0,40}(?:password|pass|token|secret|key)[ \t]+)\S.*/gi, '$1' + MASK],
  [/(\/(?:login|register|changepassword)[ \t]+)\S.*/gi, '$1' + MASK],
  [/((?<![\w/])\/(?:[\w-]{1,40}:)?(?:l|login|reg|register|changepw|changepass|authme)[ \t]+)\S.*/gi, '$1' + MASK],
  [/\b(tskey-|gh[opsu]_|github_pat_|glpat-)[\w-]+/g, MASK],
  [/(<([\w.-]{0,64}(?:password|secret|token|key)[\w.-]{0,64})(?:\s[^>]{0,200})?>)(?:<!\[CDATA\[[\s\S]{0,2000}?\]\]>|[^<]+)(<\/\2>)/gi, '$1' + MASK + '$3'],
];

/** `name=`, `name:`, `"name":`, `name =` */
// The lookbehind keeps matching linear on long unbroken lines.
const ASSIGNMENT = /(?<![\w.-])([\w.-]+)\\?["']?\]?[ \t]*[:=]/g;

/** `name: RCON_PASSWORD`, whose secret sits in a neighbouring `value`. */
const NAMED = /(?<![\w.-])(?:name|key)\\?["']?[ \t]*[:=][ \t]*\\?["']?([\w.-]+)/gi;
const VALUE = /((?<![\w.-])\w{0,20}value\\?["']?[ \t]*[:=][ \t]*)(\\?"(?:[^"\\]|\\[^"])*\\?"|'[^']*'|\S.*)/gi;

const LOG_LINE = /^\[?(\d{4}-\d\d-\d\d[ T]|\d\d[A-Za-z]{3}\d{4} )?\d\d:\d\d:\d\d/;

interface Block {
  indent: number;
  /** The value is still empty: a list or bracket may start on the next line. */
  list: boolean;
  depth: number;
  quote?: string;
  /** Lines an unclosed quote may still cover, so a stray one cannot mask a whole file. */
  quoteLines: number;
  continued: boolean;
}

/** Net bracket depth of a line outside strings and comments, and its last significant character. */
function scan(line: string): { depth: number; last: string } {
  let depth = 0;
  let last = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (/\s/.test(c)) continue;
    const afterSpace = i === 0 || /\s/.test(line[i - 1]!);
    if (afterSpace && (c === '#' || line.startsWith('//', i))) break;
    if (line.startsWith('/*', i)) {
      const end = line.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      for (i++; i < line.length && line[i] !== c; i++) if (line[i] === '\\') i++;
    } else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    last = c;
  }
  return { depth, last };
}
const continues = (s: string) => /(^|[^\\])(\\\\)*\\\r?$/.test(s);

function openQuote(value: string): string | undefined {
  const triple = ['"""', "'''"].find((q) => value.split(q).length === 2);
  if (triple) return triple;
  const quote = value[0];
  return (quote === '"' || quote === "'") && !value.slice(1).replace(/\\./g, '').includes(quote) ? quote : undefined;
}

function openBlock(line: string, value: string): Block {
  const quote = openQuote(value);
  const { depth, last } = /^[[{]/.test(value) ? scan(value) : { depth: 0, last: '' };
  return {
    indent: /^[ \t]*(- )*/.exec(line)![0].length,
    list: /^([#&!].*)?$/.test(value),
    // Only a value that visibly goes on: `{x9k2` is a password, `[minecraft:foo` a log message.
    depth: /[[{,"']/.test(last) ? depth : 0,
    quote,
    quoteLines: quote?.length === 3 ? 200 : 20,
    continued: continues(value),
  };
}

/** Whether `line` still belongs to the secret opened by an earlier line. Updates `block`. */
function covers(block: Block, line: string): boolean {
  const trimmed = line.trim();
  if (block.quote) {
    if (line.includes(block.quote) || --block.quoteLines <= 0) block.quote = undefined;
    return true;
  }
  if (block.continued) {
    block.continued = continues(line);
    return true;
  }
  if (block.depth > 0) {
    block.depth += scan(line).depth;
    return true;
  }
  const indent = line.length - line.trimStart().length;
  if (block.list && indent === block.indent && /^[[{]/.test(trimmed)) {
    block.list = false;
    block.depth = scan(line).depth;
    return true;
  }
  return !trimmed || indent > block.indent || (block.list && indent === block.indent && trimmed.startsWith('- '));
}

export function redactText(text: string): string {
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);

  // A secret value can continue on later lines: YAML blocks and lists,
  // pretty-printed JSON, TOML arrays and multiline strings.
  let block: Block | undefined;
  let named = false;
  const out: string[] = [];
  const maskValues = (s: string) => s.replace(VALUE, '$1' + MASK);

  for (const line of text.split('\n')) {
    if (block && !LOG_LINE.test(line)) {
      if (covers(block, line)) {
        out.push(line.trim() ? MASK : line);
        continue;
      }
    }
    // An unindented comment does not end a YAML list or map, but may hold a secret itself.
    const comment = block && !LOG_LINE.test(line) && /^\s*(#|\/\/)/.test(line);
    if (comment && block!.list) {
      out.push(MASK);
      continue;
    }
    if (!comment) block = undefined;

    const wasNamed = named;
    named = [...line.matchAll(NAMED)].some((match) => isSecretName(match[1]!));
    if (named && out.length && !LOG_LINE.test(line)) out.push(maskValues(out.pop()!));
    let masked = named ? maskValues(line) : line;

    for (const match of masked.matchAll(ASSIGNMENT)) {
      if (!isSecretName(match[1]!) && !(wasNamed && /value$/i.test(match[1]!))) continue;
      const end = match.index + match[0].length;
      if (!comment) block = openBlock(masked, masked.slice(end).trim());
      masked = masked.slice(0, end) + MASK;
      break;
    }
    out.push(masked);
  }
  return out.join('\n');
}

export function redact(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value);
  const secretFile = 'path' in value && typeof value.path === 'string' && isSecretFile(value.path);
  const named = entries.some(([key, item]) => /^(name|key)$/i.test(key) && typeof item === 'string' && isSecretName(item));
  return Object.fromEntries(entries.map(([key, item]) => {
    // Booleans such as secretKeyConfigured say whether a secret exists, not what it is.
    if (item == null || typeof item === 'boolean') return [key, item];
    if (isNameList(key)) return [key, redact(item)];
    if (isSecretName(key) || (secretFile && /content$/i.test(key)) ||
        (named && /(value|default|before|after)$/i.test(key))) return [key, MASK];
    return [key, redact(item)];
  }));
}

/** Prose ("bad password joke" is a kick reason) or vanilla syntax without passwords. */
const NO_PASSWORDS = new RegExp('^\\s*/?(?:minecraft:)?(?:say|me|tell|msg|w|tellraw|teammsg|tm|title|kick|ban|ban-ip|broadcast|bc|' +
  'give|team\\s+(?:add|empty|join|leave|list|modify|remove)|scoreboard|tag|op|deop|whitelist|pardon|pardon-ip|tp|teleport|effect|gamerule|execute|clear|setblock|fill|summon|' +
  'item|xp|experience|time|weather|advancement|bossbar|attribute|trigger|function)\\s', 'i');
const EXECUTE = /^\s*\/?(?:minecraft:)?execute\s/i;

const LOGIN = /^(?:(?:force)?(?:login|register)|unregister|changepassword|changepass|changepw)$/;
/** Only trusted where a command name or an auth plugin's subcommand stands. */
const LOGIN_SHORT = /^(?:l|reg|cp|password|passwd)$/;
const SECRET_WORD = /(?:pass(?:w(?:or)?d|phrase|code|-?change)|(?:^|[._-]|set)(?:pass|pw)|pwd|secret|token|credential|(?:api|auth|private|access|license)[._-]?key)$/;
/** As the command itself, "battlepass" is a plugin and "token give Steve 5" a currency. */
const SECRET_COMMAND = /^(?:set)?(?:password|passwd|pass|pw|secret|token)$/;

/**
 * Mask the secrets of a console command, keeping the rest readable for the
 * audit log. Passwords are positional there: `authme register Steve hunter2`.
 */
export function redactCommand(command: string): string {
  // Mask what `execute` runs on its own, so that no condition can hide it.
  const segments = command.split(/(\srun\s)/i);
  let start = 0;
  let prefix = '';
  while (start + 1 < segments.length && EXECUTE.test(segments[start]! + ' ')) {
    prefix += redactText(segments[start]!) + segments[start + 1]!;
    start += 2;
  }
  return prefix + redactSimple(segments.slice(start).join(''));
}

function redactSimple(command: string): string {
  const text = redactText(command);
  if (NO_PASSWORDS.test(text)) return text;

  // Words at even indexes, the whitespace between them at odd ones.
  const parts = text.trim().split(/(\s+)/);
  const word = (i: number) => (parts[i] ?? '').toLowerCase().replace(/^\/?(?:[\w-]{1,40}:)?/, '');
  const isHead = (i: number) => i === 0 || (i >= 4 && i <= 6 && word(i - 4) === 'sudo');

  for (let i = 0; i < parts.length; i += 2) {
    const name = word(i);
    // The word after an auth plugin's subcommand is the player, worth keeping.
    const auth = i > 0 && isHead(i - 2) && /auth|login/.test(word(i - 2));
    if (auth && name === 'unregister') continue;
    const login = LOGIN.test(name) || (LOGIN_SHORT.test(name) && (auth || isHead(i))) || (auth && name === 'update');
    const secret = i > 0 ? SECRET_WORD.test(name) : SECRET_COMMAND.test(name) && (name.startsWith('set') || parts.length === 3);
    if (!login && !secret) continue;
    const from = i + (login && auth && parts.length > i + 4 ? 4 : 2);
    if (parts[from]) return parts.slice(0, from).join('') + MASK;
  }
  return text;
}

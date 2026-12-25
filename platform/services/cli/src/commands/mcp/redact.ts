import { posix } from 'node:path';

/**
 * Mask secrets before API output reaches a model. Deliberately over-masks:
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
  [/(--[\w-]{0,40}(?:password|pass|token|secret|key)[ \t]+)\S+/gi, '$1' + MASK],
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
const VALUE = /((?<![\w.-])\w{0,20}value\\?["']?[ \t]*[:=][ \t]*)(\\?"(?:[^"\\]|\\[^"])*\\?"|'[^']*'|[^\s,}]+)/gi;

const LOG_LINE = /^\[?(\d{4}-\d\d-\d\d[ T])?\d\d:\d\d:\d\d/;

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

const uncommented = (s: string) => s.replace(/(^|\s)(#|\/\/).*$/, '').trimEnd();
const brackets = (s: string) => {
  const code = uncommented(s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, ''));
  return (code.match(/[[{]/g)?.length ?? 0) - (code.match(/[\]}]/g)?.length ?? 0);
};
const continues = (s: string) => /(^|[^\\])(\\\\)*\\\r?$/.test(s);

function openQuote(value: string): string | undefined {
  const triple = ['"""', "'''"].find((q) => value.split(q).length === 2);
  if (triple) return triple;
  const quote = value[0];
  return (quote === '"' || quote === "'") && !value.slice(1).replace(/\\./g, '').includes(quote) ? quote : undefined;
}

function openBlock(line: string, value: string): Block {
  const quote = openQuote(value);
  return {
    indent: /^[ \t]*(- )*/.exec(line)![0].length,
    list: /^([#&!].*)?$/.test(value),
    // Only a value that visibly goes on: `{x9k2` is a password, `[minecraft:foo` a log message.
    depth: /^[[{]/.test(value) && /[[{,]$/.test(uncommented(value)) ? brackets(value) : 0,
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
    block.depth += brackets(line);
    return true;
  }
  const indent = line.length - line.trimStart().length;
  if (block.list && indent === block.indent && /^[[{]/.test(trimmed)) {
    block.list = false;
    block.depth = brackets(line);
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
      // An unindented comment does not end a YAML list or map.
      if (/^\s*#/.test(line)) {
        out.push(line);
        continue;
      }
    }
    block = undefined;

    const wasNamed = named;
    named = [...line.matchAll(NAMED)].some((match) => isSecretName(match[1]!));
    if (named && out.length && !LOG_LINE.test(line)) out.push(maskValues(out.pop()!));
    let masked = named ? maskValues(line) : line;

    for (const match of masked.matchAll(ASSIGNMENT)) {
      if (!isSecretName(match[1]!) && !(wasNamed && /value$/i.test(match[1]!))) continue;
      const end = match.index + match[0].length;
      block = openBlock(masked, masked.slice(end).trim());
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

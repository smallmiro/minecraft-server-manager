import { posix } from 'node:path';

/**
 * Mask secrets before API output reaches a model. Deliberately over-masks:
 * losing part of a harmless line is cheaper than leaking a password.
 */
const MASK = '***';

const isSecretName = (name: string) =>
  /passw|passphrase|secret|token|credential|webhook|(private|api|auth|access|license)[._-]?key|(^|[._-])(pwd|pass|keys?)$/i.test(name) ||
  /[a-z](Keys?|Pass|Pwd)$/.test(name);

/** Files whose whole content is the secret, e.g. Velocity's forwarding.secret. */
const isSecretFile = (path: string) =>
  /\.(secret|pem|key|p12|jks)$|(^|\/)(secret|token|password)s?(\.txt)?$/i.test(posix.normalize(path).replace(/\/+$/, ''));

const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(-----END [^-\n]*PRIVATE KEY-----|$)/g, MASK],
  [/(:\/\/)[^\s/"']+@/g, '$1' + MASK + '@'],
  [/(\/api\/webhooks\/)[^\s"']+/g, '$1' + MASK],
  [/(\bBearer\s+)[\w.~+/=-]{8,}/gi, '$1' + MASK],
  [/((?:password|passwd|secret|token)['"]?[ \t]+(?:to|is|as)[ \t]+)\S+/gi, '$1' + MASK],
  [/(--(?:password|token|secret)[ \t]+)\S+/gi, '$1' + MASK],
  [/(\/(?:login|register|changepassword)[ \t]+)\S.*/gi, '$1' + MASK],
  [/\b(tskey-|ghp_|github_pat_)[\w-]+/g, MASK],
  [/(<([\w.-]*(?:password|secret|token)[\w.-]*)(?:\s[^>]*)?>)[^<]+(<\/\2>)/gi, '$1' + MASK + '$3'],
];

/** `name=`, `name:`, `"name":`, `name =` */
// The lookbehind keeps matching linear on long unbroken lines.
const ASSIGNMENT = /(?<![\w.-])([\w.-]+)\\?["']?\]?[ \t]*[:=]/g;

export function redactText(text: string): string {
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);

  // A secret value can continue on later lines: YAML blocks and lists,
  // pretty-printed JSON, TOML arrays and multiline strings.
  let block: { indent: number; list: boolean; depth: number; quote?: string } | undefined;
  const brackets = (s: string) => (s.match(/[[{]/g)?.length ?? 0) - (s.match(/[\]}]/g)?.length ?? 0);

  return text.split('\n').map((line) => {
    if (block) {
      const indent = line.length - line.trimStart().length;
      if (block.quote) {
        if (line.includes(block.quote)) block = undefined;
        return MASK;
      }
      if (block.depth > 0) {
        block.depth += brackets(line);
        return MASK;
      }
      if (!line.trim() || indent > block.indent ||
          (block.list && indent === block.indent && line.trimStart().startsWith('- '))) {
        return line.trim() ? MASK : line;
      }
      block = undefined;
    }

    for (const match of line.matchAll(ASSIGNMENT)) {
      if (!isSecretName(match[1]!)) continue;
      const end = match.index + match[0].length;
      const value = line.slice(end).trim();
      const quote = ['"""', "'''"].find((q) => value.split(q).length === 2);
      block = {
        indent: /^[ \t]*(- )*/.exec(line)![0].length,
        list: value === '',
        depth: /^[[{]/.test(value) ? brackets(value) : 0,
        quote,
      };
      return line.slice(0, end) + MASK;
    }
    return line;
  }).join('\n');
}

export function redact(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const secretFile = 'path' in value && typeof value.path === 'string' && isSecretFile(value.path);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    // Booleans such as secretKeyConfigured say whether a secret exists, not what it is.
    if (item == null || typeof item === 'boolean') return [key, item];
    if (isSecretName(key) || (secretFile && /content$/i.test(key))) return [key, MASK];
    return [key, redact(item)];
  }));
}

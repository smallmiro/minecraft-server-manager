import { spawn, spawnSync } from 'node:child_process';

/**
 * Execute a command and return stdout
 * Uses spawnSync to properly handle arguments with special characters
 * Docker helpers put '--' before container names so a name like '--help' is never read as an option
 */
export function execCommand(command: string, args: string[]): string {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) {
      return '';
    }
    return (result.stdout ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * Execute a command asynchronously and return result
 * For docker commands that need async/await pattern
 * `timeout` (ms) kills the child when it passes; it then closes with a non-zero code.
 * `env` replaces the inherited environment (#898: compose prefers it over `.env`).
 */
export function execCommandAsync(
  command: string,
  args: string[],
  options?: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv; input?: string }
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options?.cwd,
      ...(options?.timeout !== undefined ? { timeout: options.timeout } : {}),
      ...(options?.env !== undefined ? { env: options.env } : {}),
    });

    let stdout = '';
    let stderr = '';

    if (options?.input !== undefined) {
      child.stdin?.on('error', () => undefined); // child may close stdin before reading all input
      child.stdin?.end(options.input);
    }

    child.stdout?.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
    });

    child.on('error', () => {
      resolve({ code: 1, stdout: '', stderr: 'Failed to execute command' });
    });
  });
}

/**
 * Spawn a command with explicit argv (no shell), streaming complete stdout and
 * stderr lines to onLine as they arrive, and resolve with the exit code and the
 * captured output once the process closes.
 */
export function execCommandStreaming(
  file: string,
  args: string[],
  onLine: (line: string) => void,
  options?: { cwd?: string; env?: NodeJS.ProcessEnv }
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: options?.cwd,
      env: options?.env,
    });
    const out = { stdout: '', stderr: '' };

    for (const key of ['stdout', 'stderr'] as const) {
      let buf = '';
      const stream = child[key];
      stream.setEncoding('utf-8');
      stream.on('data', (chunk: string) => {
        out[key] += chunk;
        buf += chunk;
        // Emit complete lines as they arrive so progress streams in real time.
        let nl: number;
        while ((nl = buf.indexOf('\n')) !== -1) {
          onLine(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
        }
      });
      stream.on('end', () => {
        if (buf.length > 0) onLine(buf);
      });
    }

    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, ...out });
    });
  });
}

#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { clearLine, cursorTo } from 'node:readline';
import { confirm, isCancel, password, select, text } from '@clack/prompts';
import { runCli } from './cli.mjs';
import { selectLocale, translator } from './messages.mjs';
import { createBackend } from './powershell.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
const backend = createBackend();

function prompt(method) {
  return async (options) => {
    const value = await method(options);
    return isCancel(value) ? null : value;
  };
}

function createTerminal() {
  let timer;
  let activeMessage = '';
  let frame = 0;
  const output = process.stdout;
  const frames = ['|', '/', '-', '\\'];
  function clear() {
    cursorTo(output, 0);
    clearLine(output, 0);
  }
  function draw() {
    clear();
    const available = Math.max(0, (output.columns || 80) - 4);
    output.write(frames[frame++ % frames.length] + ' ' + activeMessage.slice(0, available));
  }

  return {
    write(line) {
      if (timer) clear();
      output.write(line + '\n');
    },
    active(message) {
      if (!interactive) return;
      activeMessage = message;
      if (message && !timer) {
        timer = setInterval(draw, 100);
        timer.unref();
      } else if (!message && timer) {
        clearInterval(timer);
        timer = undefined;
      }
      if (message) draw();
      else clear();
    },
    select: prompt(select),
    text: prompt(text),
    password: prompt((options) => password({ ...options, mask: '*' })),
    confirm: prompt(confirm),
  };
}

const io = createTerminal();
try {
  process.exitCode = await runCli(process.argv.slice(2), {
    io, backend, interactive, version, platform: process.platform,
  });
} catch {
  io.active('');
  const locale = selectLocale(undefined, Intl.DateTimeFormat().resolvedOptions().locale);
  io.write(translator(locale)('fix:internal'));
  process.exitCode = 1;
}

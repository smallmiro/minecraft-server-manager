import { describe, expect, it } from 'vitest';
import { redactCommand } from '../src/utils/redact.js';

describe('redactCommand', () => {
  // Console commands have no leading slash, and passwords there are positional.
  it.each([
    ['authme register Steve hunter2', 'authme register Steve ***'],
    ['authme register Steve hunter2 a@b.c', 'authme register Steve ***'],
    ['authme:authme password Steve hunter2', 'authme:authme password Steve ***'],
    ['authme cp Steve hunter2', 'authme cp Steve ***'],
    ['/authme cp Steve hunter2', '/authme ***'],
    ['authme register hunter2 ', 'authme register ***'],
    ['nlogin changepass Steve hunter2', 'nlogin changepass Steve ***'],
    ['execute as Steve run authme reg Steve hunter2', 'execute as Steve run authme reg Steve ***'],
    ['login hunter2', 'login ***'],
    ['/login hunter2', '/login ***'],
    ['register hunter2 hunter2', 'register ***'],
    ['sudo Steve login hunter2', 'sudo Steve login ***'],
    ['sudo Steve /login hunter2', 'sudo Steve /login ***'],
    ['changepassword hunter2 hunter2', 'changepassword ***'],
    ['myplugin set password hunter2', 'myplugin set password ***'],
    ['myplugin config db.password hunter2', 'myplugin config db.password ***'],
    ['myplugin set api-key hunter2', 'myplugin set api-key ***'],
    ['discord setbottoken hunter2', 'discord setbottoken ***'],
    ['webhook https://discord.com/api/webhooks/1/hunter2', 'webhook https://discord.com/api/webhooks/***'],
  ])('%s', (command, expected) => {
    expect(redactCommand(command)).toBe(expected);
  });

  it.each([
    'list', 'op Steve', 'ban Steve griefing the token shop', 'kick Steve bad password joke', 'whitelist add Steve',
    'give Steve minecraft:tripwire_hook 5', 'gamerule keepInventory true', 'time set day', 'save-all flush',
    'say the secret door is open', 'say please login again', 'tellraw @a "password reset is done"',
    'tokens add Steve 100', 'authme unregister Steve', 'authme reload', 'scoreboard objectives add keys dummy',
  ])('keeps %s', (command) => {
    expect(redactCommand(command)).toBe(command);
  });

  it('still masks assignments and recognizable tokens in chat', () => {
    expect(redactCommand('say password: hunter2')).not.toContain('hunter2');
    expect(redactCommand('data merge storage x {password:"hunter2"}')).not.toContain('hunter2');
  });

  it('is linear on long input', () => {
    const start = Date.now();
    for (const part of ['login ', 'run ', 'a', ' ', 'password']) redactCommand(part.repeat(200_000));
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

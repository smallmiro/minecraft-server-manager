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
    ['sudo Steve unregister hunter2', 'sudo Steve unregister ***'],
    ['sudo Steve /unregister hunter2', 'sudo Steve /unregister ***'],
    ['librelogin user pass-change Steve hunter2', 'librelogin user pass-change ***'],
    ['auth update Steve hunter2', 'auth update Steve ***'],
    ['execute as Steve run sudo Steve l hunter2', 'execute as Steve run sudo Steve l ***'],
    ['myplugin setpass hunter2', 'myplugin setpass ***'],
    ['myplugin set mysql.pass hunter2', 'myplugin set mysql.pass ***'],
    ['myplugin set db_pwd hunter2', 'myplugin set db_pwd ***'],
    ['myplugin set license-key hunter2', 'myplugin set license-key ***'],
    ['setpassword hunter2', 'setpassword ***'],
    ['token hunter2', 'token ***'],
    ['execute if score token x matches 1 run login hunter2', 'execute if score token x matches 1 run login ***'],
    ['execute as @a run execute at @s run login hunter2', 'execute as @a run execute at @s run login ***'],
    ['sudo Steve authme cp Steve hunter2', 'sudo Steve authme cp Steve ***'],
    ['sudo Steve nlogin l hunter2', 'sudo Steve nlogin l ***'],
    ['sudo AuthGuy register hunter2 hunter2', 'sudo AuthGuy register ***'],
    ['cmi sudo Steve l hunter2', 'cmi sudo Steve l ***'],
    ['forceregister Steve hunter2', 'forceregister ***'],
    ['setpw hunter2', 'setpw ***'],
    ['team password hunter2', 'team password ***'],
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
    'execute if score token x matches 1 run op Evil', 'give Steve token 5', 'team join register Steve',
    'scoreboard players set Steve login 5', 'token give Steve 5', 'battlepass give Steve 5',
    'lp user Steve permission set essentials.bypass true', 'co bypass Steve', 'warp compass Steve',
    'tokens add Steve 100', 'authme unregister Steve', 'authme reload', 'scoreboard objectives add keys dummy',
  ])('keeps %s', (command) => {
    expect(redactCommand(command)).toBe(command);
  });

  it('still masks assignments and recognizable tokens in chat', () => {
    expect(redactCommand('say password: hunter2')).not.toContain('hunter2');
    expect(redactCommand('data merge storage x {password:"hunter2"}')).not.toContain('hunter2');
  });

  it('never hides the command an execute runs', () => {
    expect(redactCommand('execute as @a[scores={token=1..}] run op Evil')).toMatch(/ run op Evil$/);
  });

  it('is linear on long input', () => {
    const start = Date.now();
    for (const part of ['login ', 'run ', 'execute run ', 'execute  ', 'a', ' ', 'password']) redactCommand(part.repeat(200_000));
    expect(Date.now() - start).toBeLessThan(2000);
  });
});

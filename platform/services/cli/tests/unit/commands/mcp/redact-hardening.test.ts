import { describe, expect, it } from 'vitest';
import { redact, redactText } from '../../../../src/commands/mcp/redact.js';

describe('redactText on less regular formats', () => {
  it.each([
    ['env name and value', '- name: RCON_PASSWORD\n  value: hunter2\nmotd: ok'],
    ['env value and name', '- value: hunter2\n  name: RCON_PASSWORD'],
    ['json name and value', '{"name":"RCON_PASSWORD","value":"hunter2"}'],
    ['json value and name', '{"value":"hunter2","name":"RCON_PASSWORD"}'],
    ['pretty json name and value', '{\n  "key": "rconPassword",\n  "value": "hunter2"\n}'],
    ['list after a comment', 'api-keys: # mine\n- hunter2'],
    ['list with an anchor', 'api-keys: &keys\n- hunter2'],
    ['list with a comment line', 'api-keys:\n# mine\n- hunter2'],
    ['map with a comment line', 'tokens:\n  a: 1\n# other\n  b: hunter2'],
    ['commented secret after a secret', 'RCON_PASSWORD=abc\n#CF_API_KEY=hunter2\nMOTD=x'],
    ['commented secret in yaml', 'database:\n  password: abc\n  # password: hunter2\n  host: x'],
    ['hash line in a block scalar', 'token: |\n  # hunter2\nmotd: ok'],
    ['commented list item', 'api-keys:\n# - hunter2\n- a'],
    ['secret inside a named value', '{"name":"api-key","value":{"password": "hunter2"}}'],
    ['flow map inside a named value', '- {name: token, value: {password: hunter2}}'],
    ['named value with spaces', '- name: DB_PASSWORD\n  value: my hunter2'],
    ['hash inside an array string', 'tokens = ["a # b",\n"hunter2"]'],
    ['leading comma array', 'tokens = ["a"\n,"hunter2"]'],
    ['block comment in an array', 'tokens = [ "a", /* x */\n"hunter2" ]'],
    ['crlf array with a comment', 'tokens = [\r\n# old ]\r\n"hunter2",\r\n]'],
    ['flag before an assignment', 'run --key password: hunter2'],
    ['open double quote', 'API_TOKEN="abc\nhunter2"\nmotd=ok'],
    ['properties continuation', 'rcon.password=abc\\\nhunter2\nmotd=ok'],
    ['bracket in a comment', 'tokens = [\n# old ]\n"hunter2",\n]'],
    ['bracket in a string', 'tokens = [\n"a]b",\n"hunter2",\n]'],
    ['array on the next line', '"tokens":\n[\n"hunter2"\n]'],
    ['lowercase compound', 'dbpass: hunter2'],
    ['uppercase compound', 'MYSQLPASS=hunter2'],
    ['numbered name', 'DB_PASS_1=hunter2'],
    ['short pw', 'mysql-pw: hunter2'],
    ['encryption key', 'encryptionkey: hunter2'],
    ['basic auth', 'Authorization: Basic hunter2'],
    ['ansi colour', '\x1b[33mrcon.password\x1b[0m: hunter2'],
    ['prefixed cli flag', 'run --rcon-password hunter2'],
    ['camel case xml', '<apiKey>hunter2</apiKey>'],
    ['cdata xml', '<password><![CDATA[hunter2]]></password>'],
    ['slack webhook', 'https://hooks.slack.com/services/T0/B0/hunter2'],
    ['login alias', 'Steve issued server command: /l hunter2'],
    ['register alias', 'Steve issued server command: /reg hunter2 hunter2'],
    ['authme admin', 'Steve issued server command: /authme register bob hunter2'],
  ])('masks %s', (_, text) => {
    const masked = redactText(text);
    expect(masked).not.toContain('hunter2');
    expect(masked).toContain('***');
  });

  it.each([
    'Unknown key: [minecraft:foo',
    'Failed to parse key: {"a": [1',
    'Bad key="abc',
    'Bad key="""',
  ])('does not swallow the log after %j', (broken) => {
    const rest = '[12:00:01] [Server thread/INFO]: Done (3.2s)!\n[12:00:02] [Server thread/INFO]: Steve joined';
    expect(redactText(`[12:00:00] ${broken}\n${rest}`)).toContain(rest);
  });

  it('recognises Forge timestamps', () => {
    const rest = '[25Dec2026 12:00:01.123] [Server thread/INFO]: Done';
    expect(redactText(`[25Dec2026 12:00:00.123] Bad key: {\n${rest}`)).toContain(rest);
  });

  it('keeps harmless comments after a secret', () => {
    expect(redactText('rcon.password=x\n# Max players\nmax-players=20')).toBe('rcon.password=***\n# Max players\nmax-players=20');
  });

  it('masks a password that starts with a bracket without masking the file', () => {
    expect(redactText('rcon.password={x9k2\nmotd=hi\nmax-players=20')).toBe('rcon.password=***\nmotd=hi\nmax-players=20');
  });
});

describe('redact', () => {
  // File content reaches 5 MB; a quadratic pattern would hang the server.
  it.each([
    '<token ', '<password', '<token>', '<token><![CDATA[', '--', '/l ', '://a', 'key="', 'key: [', 'name:',
    'name: token ', 'value:', 'value="', '\x1b[', '#', ' ', '\\', '\\"', ' #', ' //', '/*', '"', '[',
  ])('scales linearly on repeated %j', (part) => {
    const count = Math.ceil(400_000 / part.length);
    const start = Date.now();
    redact(part.repeat(count));
    redact((part + '\n').repeat(count));
    redact('password: ' + part.repeat(count));
    redact('tokens = [' + part.repeat(count) + ',');
    redact('tokens = [\n' + part.repeat(count) + '\r\n]');
    expect(Date.now() - start).toBeLessThan(2000);
  }, 15_000);

  it('masks values next to a secret name', () => {
    expect(redact({ key: 'rconPassword', oldValue: 'a', newValue: 'b', line: 3 }))
      .toEqual({ key: '***', oldValue: '***', newValue: '***', line: 3 });
  });

  it('keeps lists of setting names in audit details', () => {
    const details = { changedKeys: ['RCON_PASSWORD'], removedKeys: ['TZ'], excludeKey: 'MODRINTH_EXCLUDE' };
    expect(redact(details)).toEqual(details);
  });

  it('masks backups of secret files', () => {
    expect(redact({ path: '/forwarding.secret.bak', content: 'hunter2' })).toHaveProperty('content', '***');
  });
});

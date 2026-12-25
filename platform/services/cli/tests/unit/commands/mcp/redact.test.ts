import { describe, expect, it } from 'vitest';
import { redact, redactText } from '../../../../src/commands/mcp/redact.js';

describe('redactText', () => {
  it.each([
    ['properties', 'rcon.password=hunter2'],
    ['env', 'RCON_PASSWORD=hunter2'],
    ['compose env list', '      - TS_AUTHKEY=hunter2'],
    ['yaml', '  password: hunter2'],
    ['yaml block scalar', 'token: |\n  hunter2\n  hunter2\nmotd: ok'],
    ['yaml list', 'api-keys:\n- hunter2\nmotd: ok'],
    ['yaml list item', '- password: "hunter2"\n  name: ok'],
    ['yaml short pass', '  pass: hunter2'],
    ['toml', 'secretKey = "hunter2"'],
    ['toml array', 'tokens = [\n"hunter2",\n]\nmotd = "ok"'],
    ['toml multiline', 'password = """\nhunter2\n"""\nmotd = "ok"'],
    ['minified json', '{"a":1,"clientSecret":"hunter2"}'],
    ['pretty json', '{\n  "token": [\n    "hunter2"\n  ]\n}'],
    ['escaped json', '"{\\"password\\":\\"hunter2\\"}"'],
    ['xml', '<password>hunter2</password>'],
    ['private key', '-----BEGIN PRIVATE KEY-----\nhunter2\n-----END PRIVATE KEY-----'],
    ['url userinfo', 'jdbc:mysql://root:hunter2@db/minecraft'],
    ['token url', 'https://hunter2@github.com/a/b.git'],
    ['webhook', 'https://discord.com/api/webhooks/1/hunter2'],
    ['log phrase', '[12:00:00] [init] Setting rcon.password to hunter2'],
    ['bearer', 'Authorization: Bearer hunter2hunter2'],
    ['cli flag', 'rcon-cli --password hunter2 list'],
    ['login command', '[12:00:00 INFO]: Steve issued server command: /login hunter2'],
  ])('masks %s', (_, text) => {
    const masked = redactText(text);
    expect(masked).not.toContain('hunter2');
    expect(masked).toContain('***');
  });

  it('keeps ordinary settings', () => {
    const text = 'motd=A Minecraft Server\nmax-players=20\n[12:00:00] <Steve> hello\nkeepalive: true\npassword=x\nlevel-name=world';
    expect(redactText(text)).toBe(text.replace('password=x', 'password=***'));
  });
});

describe('redact', () => {
  it('stays fast on a long unbroken line', () => {
    const line = 'A'.repeat(200_000);
    const start = Date.now();
    expect(redact(line)).toBe(line);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('masks secret fields at any depth but keeps booleans', () => {
    expect(redact({
      config: { rconPassword: 'a', websocketPassword: 'b', secretKeyConfigured: true, motd: 'hi' },
      details: { changes: { rconPassword: { before: 'c', after: 'd' } } },
      list: ['RCON_PASSWORD=e'],
    })).toEqual({
      config: { rconPassword: '***', websocketPassword: '***', secretKeyConfigured: true, motd: 'hi' },
      details: { changes: { rconPassword: '***' } },
      list: ['RCON_PASSWORD=***'],
    });
  });

  it('masks the whole content of secret files', () => {
    expect(redact({ path: 'forwarding.secret/.', content: 'hunter2' })).toHaveProperty('content', '***');
    expect(redact({ path: '/forwarding.secret', content: 'hunter2' })).toEqual({ path: '/forwarding.secret', content: '***' });
    expect(redact({ path: 'config/tls.pem', status: 'modified', oldContent: 'x', newContent: 'y' }))
      .toEqual({ path: 'config/tls.pem', status: 'modified', oldContent: '***', newContent: '***' });
  });
});

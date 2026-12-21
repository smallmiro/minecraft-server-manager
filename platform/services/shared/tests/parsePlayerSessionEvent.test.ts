import { describe, it, expect } from 'vitest';
import { parsePlayerSessionEvent, parseDockerLogTimestamp } from '../src/domain/index.js';

describe('parsePlayerSessionEvent', () => {
  it('parses a join line (vanilla/Paper format, docker --timestamps prefix)', () => {
    const line =
      '2026-09-27T08:13:49.123456789Z [08:13:49] [Server thread/INFO]: Steve joined the game';

    const event = parsePlayerSessionEvent(line);

    expect(event).toEqual({
      type: 'join',
      playerName: 'Steve',
      at: new Date('2026-09-27T08:13:49.123Z'),
    });
  });

  it('parses a leave line', () => {
    const line =
      '2026-09-27T08:20:00.000000000Z [08:20:00] [Server thread/INFO]: Steve left the game';

    const event = parsePlayerSessionEvent(line);

    expect(event).toEqual({
      type: 'leave',
      playerName: 'Steve',
      at: new Date('2026-09-27T08:20:00.000Z'),
    });
  });

  it.each([
    ['[18Dec2026 08:13:49.123] [Server thread/INFO] [net.minecraft.server.MinecraftServer/]: Steve joined the game', 'join'],
    ['[08:13:49] [Region Scheduler Thread #42/INFO]: Steve left the game', 'leave'],
  ])('parses loader-specific connection messages', (message, type) => {
    expect(parsePlayerSessionEvent('2026-12-18T08:13:49.123456789Z ' + message)).toEqual({
      type, playerName: 'Steve', at: new Date('2026-12-18T08:13:49.123Z'),
    });
  });

  it.each(['[Not Secure] <Steve>', '[Server]', '* Steve'])('rejects a spoofed join after %s', (prefix) => {
    expect(parsePlayerSessionEvent(
      '2026-12-18T08:13:49.123456789Z [08:13:49] [Server thread/INFO] [MinecraftServer/]: ' +
      prefix + ' Alex joined the game'
    )).toBeNull();
  });

  it('ignores unrelated log lines', () => {
    const line = '2026-09-27T08:13:49.000000000Z [08:13:49] [Server thread/INFO]: Done (12.3s)!';

    expect(parsePlayerSessionEvent(line)).toBeNull();
  });

  it('does not match chat spoofing a join/leave message', () => {
    const line =
      '2026-09-27T08:13:49.000000000Z [08:13:49] [Server thread/INFO]: <Steve> Alex joined the game';

    expect(parsePlayerSessionEvent(line)).toBeNull();
  });

  it('ignores blank/empty lines', () => {
    expect(parsePlayerSessionEvent('')).toBeNull();
    expect(parsePlayerSessionEvent('   ')).toBeNull();
  });

  it('ignores lines with no docker timestamp prefix', () => {
    const line = '[08:13:49] [Server thread/INFO]: Steve joined the game';

    expect(parsePlayerSessionEvent(line)).toBeNull();
  });
});

describe('parseDockerLogTimestamp', () => {
  it('parses the leading RFC3339Nano timestamp of any log line', () => {
    const line = '2026-09-27T08:13:49.123456789Z [08:13:49] [Server thread/INFO]: Done (12.3s)!';

    expect(parseDockerLogTimestamp(line)).toEqual(new Date('2026-09-27T08:13:49.123Z'));
  });

  it('ignores blank/empty lines', () => {
    expect(parseDockerLogTimestamp('')).toBeNull();
    expect(parseDockerLogTimestamp('   ')).toBeNull();
  });

  it('ignores lines with no valid timestamp prefix', () => {
    expect(parseDockerLogTimestamp('[08:13:49] [Server thread/INFO]: Done (12.3s)!')).toBeNull();
  });
});

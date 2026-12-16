const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const mineflayer = require('mineflayer');

const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
const mode = process.argv[3] ?? 'both';
assert(['both', 'console-only', 'game-only'].includes(mode), 'Unexpected LAN test mode');
const origin = `http://${config.host}:5000`;

async function dashboard() {
  const login = await fetch(origin + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      email: config.adminEmail,
      password: config.password,
      callbackURL: '/dashboard',
    }),
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(login.status, 200, 'Dashboard rejected fixture login');
  const cookie = login.headers.getSetCookie().map((value) => value.split(';', 1)[0]).join('; ');
  assert(cookie, 'Dashboard did not create a session');
  const status = await fetch(origin + '/api/auth/get-session', {
    headers: { cookie },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal((await status.json()).user.email, config.adminEmail, 'Wrong authenticated account');
  const page = await fetch(origin + '/dashboard', {
    headers: { cookie },
    redirect: 'manual',
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(page.status, 200, 'Authenticated dashboard was unavailable');
}

function world() {
  return new Promise((resolve, reject) => {
    let socket;
    const player = config.player;
    const bot = mineflayer.createBot({
      host: config.routingName,
      port: 25565,
      version: '1.21.8',
      username: player,
      auth: 'offline',
      connect(client) {
        socket = net.connect({ host: config.host, port: 25565 });
        client.setSocket(socket);
      },
    });
    const timeout = setTimeout(() => {
      bot.end('peer probe timed out');
      reject(new Error('Peer stayed outside the game for 90 seconds'));
    }, 90000);
    let spawned = false;
    function fail(reason) {
      if (spawned) return;
      clearTimeout(timeout);
      reject(new Error(`Minecraft login did not reach the world: ${String(reason)}`));
    }
    bot.once('error', fail);
    bot.once('kicked', fail);
    bot.once('end', fail);
    bot.once('spawn', () => {
      spawned = true;
      clearTimeout(timeout);
      const { x, y, z } = bot.entity.position;
      try {
        assert([x, y, z].every(Number.isFinite), 'Peer position missing in the world');
        assert(net.isIPv4(socket.localAddress), 'No independent client IPv4 address');
        assert.equal(socket.localAddress, config.peer, 'Socket did not use the isolated peer address');
        assert.notEqual(socket.localAddress, config.host, 'Client and Windows gateway used the same address');
        assert(!socket.localAddress.startsWith('127.'), 'Client gameplay was not isolated from loopback');
        resolve({ player, version: bot.version, dimension: bot.game.dimension, separateAddress: true });
      } catch (error) {
        reject(error);
      } finally {
        bot.quit('fixture validation complete');
      }
    });
  });
}

function closedPort(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: config.host, port });
    socket.once('connect', () => {
      socket.destroy();
      reject(new Error(`A disabled LAN service accepted connections on port ${port}`));
    });
    socket.once('error', (error) => {
      if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ETIMEDOUT'].includes(error.code)) resolve();
      else reject(error);
    });
    socket.setTimeout(3000, () => {
      socket.destroy();
      resolve();
    });
  });
}

(async () => {
  let apiPrivate = false;
  try {
    await fetch(`http://${config.host}:5001/health`, { signal: AbortSignal.timeout(3000) });
  } catch {
    apiPrivate = true;
  }
  assert(apiPrivate, 'The private API accepted traffic through the Windows client network');
  if (mode === 'game-only') {
    await closedPort(5000);
    const game = await world();
    console.log(JSON.stringify({ consoleBlocked: true, spawned: true, apiPrivate, ...game }));
    return;
  }
  if (mode === 'console-only') {
    await closedPort(25565);
    await dashboard();
    console.log(JSON.stringify({ minecraftBlocked: true, dashboardLogin: true, apiPrivate }));
    return;
  }
  await dashboard();
  const game = await world();
  console.log(JSON.stringify({ dashboardLogin: true, spawned: true, apiPrivate, ...game }));
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

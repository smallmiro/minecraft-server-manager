const assert = require('node:assert/strict');

const origin = 'http://localhost:5000';
const world = '/api/worlds/mapfixture';
const routes = ['/stats/analyze', '/map/render?follow=true', '/map/web/index.html'];
const normalHeaders = { origin, 'content-type': 'application/json' };

function post(path, headers, body, timeout = 30000) {
  return fetch(origin + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
}

async function login() {
  assert(process.env.MCCTL_TEST_MAP_PASSWORD, 'The fixture password is missing');
  const response = await post('/api/auth/sign-in/email', normalHeaders, {
    email: 'map-check@example.test',
    password: process.env.MCCTL_TEST_MAP_PASSWORD,
    callbackURL: '/dashboard',
  });
  assert.equal(response.status, 200, 'Console login failed');
  const cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ');
  assert(cookie, 'The console did not return a session cookie');
  await response.body?.cancel();
  return { ...normalHeaders, cookie };
}

async function verifyStream(route, headers, request) {
  const response = await post(world + route, headers, request, 360000);
  assert.equal(response.status, 200, route);
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const stream = await response.text();
  assert(!/^event: (error|cancelled)\s*$/m.test(stream), route + ' returned an error event');
  assert.match(stream, /^event: done\s*$/m, route + ' did not complete');
}

async function main() {
  if (process.argv.includes('--login-only')) {
    await login();
    console.log(JSON.stringify({ Login: true }));
    return;
  }
  for (const route of routes) {
    const response = route.startsWith('/map/web')
      ? await fetch(origin + world + route, { signal: AbortSignal.timeout(30000) })
      : await post(world + route, normalHeaders, {});
    assert.equal(response.status, 401, route + ' should require a session');
    await response.body?.cancel();
  }
  if (process.env.MCCTL_TEST_PLAYWRIGHT_MODULE) {
    const { verifyWorldMapBrowser } = require('./ms18-world-map-browser.cjs');
    const browser = await verifyWorldMapBrowser({
      origin,
      world,
      email: 'map-check@example.test',
      password: process.env.MCCTL_TEST_MAP_PASSWORD,
      playwright: process.env.MCCTL_TEST_PLAYWRIGHT_MODULE,
    });
    console.log(JSON.stringify({ AnonymousDenied: true, ...browser }));
    return;
  }
  const headers = await login();
  await verifyStream(routes[0], headers, {});
  await verifyStream(routes[1], headers, { dimensions: ['overworld'] });
  const viewer = await fetch(origin + world + routes[2], { headers, signal: AbortSignal.timeout(30000) });
  assert.equal(viewer.status, 200, 'The map viewer failed to load');
  assert.match(viewer.headers.get('content-type'), /text\/html/);
  assert.match(await viewer.text(), /bluemap/i);
  console.log(JSON.stringify({ Login: true, AnonymousDenied: true, Analyzed: true, Rendered: true, MapViewer: true }));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

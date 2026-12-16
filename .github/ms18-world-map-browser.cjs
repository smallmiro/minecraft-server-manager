const assert = require('node:assert/strict');

const renderTimeout = 360000;
const viewerTimeout = renderTimeout + 90000;

async function clickStream(page, button, path) {
  const matches = request => new URL(request.url()).pathname === path && request.method() === 'POST';
  const [response] = await Promise.all([
    page.waitForResponse(candidate => matches(candidate.request()), { timeout: renderTimeout }),
    page.waitForRequest(matches),
    button.click(),
  ]);
  assert.equal(response.status(), 200, path);
  assert.match(response.headers()['content-type'], /text\/event-stream/);
  const stream = await response.text();
  assert.doesNotMatch(stream, /^event: (error|cancelled)\s*$/m, path + ' reported a failure');
  assert.match(stream, /^event: done\s*$/m, path + ' did not complete');
}

async function verifyWorldMapBrowser({ origin, world, email, password, playwright }) {
  const { chromium } = require(playwright);
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    // Use the software graphics driver on the disposable Windows runner.
    args: ['--use-gl=angle', '--use-angle=swiftshader'],
  });
  let stage = 'opening the login form';
  let page;
  const mapRoot = origin + world + '/map/web/';
  const assets = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1050 } });
    await context.route('**/*', route => {
      const protocol = new URL(route.request().url()).protocol;
      if (protocol === 'http:' || protocol === 'https:') {
        return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
      }
      return route.continue();
    });
    page = await context.newPage();
    page.setDefaultTimeout(30000);
    const loginPage = await page.goto(origin + '/login');
    assert.equal(loginPage?.status(), 200, 'The login page did not load');
    const form = page.getByTestId('auth-shell').locator('form');
    await form.locator('input[type="email"]').fill(email);
    await form.locator('input[type="password"]').fill(password);
    await Promise.all([
      page.waitForURL('**/dashboard'),
      page.getByRole('button', { name: 'Sign In', exact: true }).click(),
    ]);
    const session = await context.request.get(origin + '/api/auth/get-session');
    assert.equal(session.status(), 200, 'The browser session could not be read');
    assert.equal((await session.json()).user?.email, email, 'The browser logged into a different account');

    stage = 'opening the world details';
    const worldName = decodeURIComponent(world.split('/').at(-1));
    await page.goto(origin + '/worlds');
    await page.getByRole('button', { name: `View ${worldName} details`, exact: true }).click();
    const dialog = page.getByRole('dialog').filter({ has: page.getByText('World Details', { exact: true }) });
    await dialog.getByTestId('world-stats-empty').waitFor({ state: 'visible' });
    await dialog.getByTestId('world-map-empty').waitFor({ state: 'visible' });

    stage = 'starting analysis from the dashboard';
    await clickStream(page, dialog.getByTestId('world-stats-analyze-button'), world + '/stats/analyze');
    await dialog.getByTestId('world-stats-result').waitFor({ state: 'visible' });

    stage = 'rendering the map from the dashboard';
    page.on('response', response => {
      const url = response.url();
      if (!url.startsWith(mapRoot)) return;
      assets.push({
        path: new URL(url).pathname.slice(new URL(mapRoot).pathname.length),
        status: response.status(),
      });
    });
    const tile = page.waitForResponse(response =>
      response.status() === 200 && response.url().startsWith(mapRoot) &&
      /\/tiles\//.test(new URL(response.url()).pathname),
      { timeout: viewerTimeout },
    );
    const canvas = dialog.frameLocator('iframe[data-testid="world-map-iframe"]').locator('canvas').first();
    const [tileResponse] = await Promise.all([
      tile,
      canvas.waitFor({ state: 'visible', timeout: viewerTimeout }),
      clickStream(page, dialog.getByTestId('world-map-render-button'), world + '/map/render'),
    ]);
    stage = 'verifying the generated map in the browser';
    assert((await tileResponse.body()).length > 0, 'The generated map tile was empty');
    assert(assets.some(asset => asset.status === 200 && asset.path === 'index.html'), 'The viewer HTML did not load');
    assert(assets.some(asset => asset.status === 200 && /\.m?js$/.test(asset.path)), 'The viewer JavaScript did not load');
    assert(assets.some(asset => asset.status === 200 && asset.path.endsWith('settings.json')), 'The viewer metadata did not load');
    assert(!assets.some(asset => asset.status === 401 || asset.status === 500), 'A generated map asset failed authorization');
    return { BrowserLogin: true, BrowserAnalyze: true, BrowserRender: true, ViewerCanvas: true, LoadedMapTile: true };
  } catch (error) {
    const lastAssets = assets.slice(-10).map(asset => `${asset.status} ${asset.path}`).join(', ');
    const location = page && new URL(page.url()).pathname;
    throw new Error(`${stage} (${location ?? 'no page'}): ${error.message}${lastAssets ? ` | Map responses: ${lastAssets}` : ''}`);
  } finally {
    await browser.close();
  }
}

module.exports = { verifyWorldMapBrowser };

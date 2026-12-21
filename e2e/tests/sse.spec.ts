import { test, expect } from '../fixtures/auth';
import { getFirstServerName } from '../fixtures/config-snapshot-helpers';

test.describe('SSE Real-time Updates', () => {
  test('streams status for the fixture server through the console', async ({ authenticatedPage: page }) => {
    const serverName = await getFirstServerName();
    if (!serverName) return test.skip(true, 'Requires a server on the disposable E2E API');
    await page.goto('/servers');

    await expect(page.getByTestId('page-hero').getByText('Live', { exact: true })).toBeVisible();
    const frames = await page.evaluate((name) => new Promise<Array<{ status: string; timestamp: string }>>((resolve, reject) => {
      const source = new EventSource('/api/sse/servers-status?interval=1000');
      const messages: Array<{ status: string; timestamp: string }> = [];
      const timer = window.setTimeout(() => {
        source.close();
        reject(new Error(`Timed out waiting for successive status events for ${name}`));
      }, 10000);
      source.addEventListener('server-status', (event) => {
        const data = JSON.parse(event.data);
        if (data.serverName !== name) return;
        messages.push(data);
        if (messages.length === 2) {
          window.clearTimeout(timer);
          source.close();
          resolve(messages);
        }
      });
    }), serverName);

    expect(frames.map(({ status }) => status)).toEqual([
      expect.stringMatching(/^(running|stopped|created|exited|not_created|unknown)$/),
      expect.stringMatching(/^(running|stopped|created|exited|not_created|unknown)$/),
    ]);
    expect(Date.parse(frames[1].timestamp)).toBeGreaterThan(Date.parse(frames[0].timestamp));
  });

  test('streams new Minecraft log lines into the server terminal', () => {
    test.skip(true, 'Requires a running disposable Minecraft server and predictable log output');
  });

  test('reconnects the server terminal after a log stream disconnects', () => {
    test.skip(true, 'Requires a running disposable Minecraft server whose log stream can be interrupted');
  });

  test('clears terminal logs while keeping live log streaming active', () => {
    test.skip(true, 'Requires a running disposable Minecraft server with existing and new log output');
  });

  test('keeps the terminal log stream connected across a heartbeat', () => {
    test.skip(true, 'Requires a running disposable Minecraft server and a log stream held open through the heartbeat interval');
  });
});

import { test, expect } from '@playwright/test';
import { E2E_API_URL } from '../env';
import JSZip from 'jszip';

const API_BASE_URL = E2E_API_URL;

/**
 * Build a zip Buffer containing the given entries.
 * Each entry is a { path, content } pair; content can be any bytes.
 */
async function buildZipBuffer(entries: Array<{ path: string; content: Buffer | string }>): Promise<Buffer> {
  const zip = new JSZip();
  for (const entry of entries) {
    zip.file(entry.path, entry.content);
  }
  const ab = await zip.generateAsync({ type: 'arraybuffer' });
  return Buffer.from(ab);
}

/** Dummy level.dat content — the API only checks the filename, not the bytes. */
const DUMMY_LEVEL_DAT = Buffer.from([0x0a, 0x00, 0x00]); // minimal NBT bytes

test.describe('POST /api/worlds/upload - Import World from Zip', () => {
  test('(a) single-folder import — happy path', async ({ request }) => {
    const worldName = `e2e-upload-${Date.now()}`;

    // Build a minimal zip: world/level.dat
    const zipBuffer = await buildZipBuffer([
      { path: 'world/level.dat', content: DUMMY_LEVEL_DAT },
    ]);

    const response = await request.post(
      `${API_BASE_URL}/api/worlds/upload?name=${worldName}`,
      {
        multipart: {
          worldZip: {
            name: 'world.zip',
            mimeType: 'application/zip',
            buffer: zipBuffer,
          },
        },
      }
    );

    expect(response.status(), await response.text()).toBe(201);

    try {
      const body = await response.json();
      expect(body.success).toBe(true);
      expect(body.worldName).toBe(worldName);

      // Verify the world is retrievable
      const getResponse = await request.get(`${API_BASE_URL}/api/worlds/${worldName}`);
      expect(getResponse.status()).toBe(200);
    } finally {
      const deleted = await request.delete(`${API_BASE_URL}/api/worlds/${worldName}?force=true`);
      expect(deleted.status(), await deleted.text()).toBe(200);
    }
  });

  test('(b) split-dimension import — nether and end folded into parent', async ({ request }) => {
    const worldName = `e2e-split-${Date.now()}`;

    // Build a zip with three dimension folders (Bukkit/Paper layout)
    const zipBuffer = await buildZipBuffer([
      { path: 'world/level.dat', content: DUMMY_LEVEL_DAT },
      { path: 'world_nether/region.dat', content: Buffer.from([0x00]) },
      { path: 'world_the_end/region.dat', content: Buffer.from([0x00]) },
    ]);

    const response = await request.post(
      `${API_BASE_URL}/api/worlds/upload?name=${worldName}`,
      {
        multipart: {
          worldZip: {
            name: 'world.zip',
            mimeType: 'application/zip',
            buffer: zipBuffer,
          },
        },
      }
    );

    expect(response.status(), await response.text()).toBe(201);

    try {
      const body = await response.json();
      expect(body.success).toBe(true);
      expect(body.worldName).toBe(worldName);

      // GET /api/worlds — parent world must appear with dimensions, satellites must NOT appear
      const listResponse = await request.get(`${API_BASE_URL}/api/worlds`);
      expect(listResponse.status()).toBe(200);

      const listBody = await listResponse.json();
      const worlds: Array<{ name: string; dimensions?: { nether: boolean; end: boolean } }> =
        listBody.worlds ?? [];

      // Parent exists with both dimensions set to true
      const parent = worlds.find((w) => w.name === worldName);
      expect(parent).toBeDefined();
      expect(parent?.dimensions?.nether).toBe(true);
      expect(parent?.dimensions?.end).toBe(true);

      // Satellite entries must NOT be listed as independent worlds
      const netherEntry = worlds.find((w) => w.name === `${worldName}_nether`);
      const endEntry = worlds.find((w) => w.name === `${worldName}_the_end`);
      expect(netherEntry).toBeUndefined();
      expect(endEntry).toBeUndefined();

    } finally {
      const deleted = await request.delete(`${API_BASE_URL}/api/worlds/${worldName}?force=true`);
      expect(deleted.status(), await deleted.text()).toBe(200);
    }

    const afterDelete = await request.get(`${API_BASE_URL}/api/worlds`);
    expect(afterDelete.status(), await afterDelete.text()).toBe(200);
    const afterBody = await afterDelete.json();
    const afterWorlds: Array<{ name: string }> = afterBody.worlds;
    expect(afterWorlds.find((w) => w.name === `${worldName}_nether`)).toBeUndefined();
    expect(afterWorlds.find((w) => w.name === `${worldName}_the_end`)).toBeUndefined();
  });

  test('(c1) validation — missing name query param returns 400', async ({ request }) => {
    const zipBuffer = await buildZipBuffer([
      { path: 'world/level.dat', content: DUMMY_LEVEL_DAT },
    ]);

    const response = await request.post(`${API_BASE_URL}/api/worlds/upload`, {
      multipart: {
        worldZip: {
          name: 'world.zip',
          mimeType: 'application/zip',
          buffer: zipBuffer,
        },
      },
    });

    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body).toMatchObject({
      error: 'Bad Request',
      message: expect.stringContaining("required property 'name'"),
    });
  });

  test('(c2) validation — non-zip file part returns 400', async ({ request }) => {
    const worldName = `e2e-upload-badtype-${Date.now()}`;
    const textBuffer = Buffer.from('this is not a zip file');

    const response = await request.post(
      `${API_BASE_URL}/api/worlds/upload?name=${worldName}`,
      {
        multipart: {
          worldZip: {
            name: 'notes.txt',
            mimeType: 'text/plain',
            buffer: textBuffer,
          },
        },
      }
    );

    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({
      error: 'BadRequest',
      message: 'Only .zip files are accepted',
    });
  });
});

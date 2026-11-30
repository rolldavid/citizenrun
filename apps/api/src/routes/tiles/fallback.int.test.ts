import { insertTileVersion } from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { requestTile } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The /tiles and /map fallback, last in D-163's row 4: a path no route claims is the 404 envelope,
// never the web shell.

const VERSION = 't0abcdef0001';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const NOT_FOUND = { error: { code: 'not_found', message: 'Not found.', fields: {} } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
});

async function expectNotFoundEnvelope(response: Response, path: string): Promise<void> {
  expect(response.status, path).toBe(404);
  expect(response.headers.get('content-type'), path).toBe(JSON_CONTENT_TYPE);
  expect(response.headers.get('cache-control'), path).toBe('no-store');
  const text = await response.text();
  expect(text, path).not.toContain('<html');
  expect(JSON.parse(text), path).toEqual(NOT_FOUND);
}

describe('the tile and map fallback', () => {
  it('unknown tile paths are the 404 envelope', async () => {
    for (const path of [
      '/tiles/none/offices/3/1/2.mvt',
      `/tiles/${VERSION}/roads/3/1/2.mvt`,
      '/tiles/anything',
      `/tiles/${VERSION}/offices/3/1/2.pbf`,
    ]) {
      await expectNotFoundEnvelope(await requestTile(testApp, path), path);
    }
  });

  it('unknown map paths are the 404 envelope', async () => {
    for (const path of ['/map/anything', '/map/style-sepia.json']) {
      await expectNotFoundEnvelope(await requestTile(testApp, path), path);
    }
  });

  it('other methods', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const path = `/tiles/${VERSION}/offices/3/1/2.mvt`;
      await expectNotFoundEnvelope(await requestTile(testApp, path, { method }), method);
    }
    await expectNotFoundEnvelope(
      await requestTile(testApp, '/map/anything', { method: 'POST' }),
      'POST /map',
    );
  });

  it('other paths keep plain text', async () => {
    const response = await requestTile(testApp, '/nope', { method: 'DELETE' });
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toBe('Not found');
  });
});

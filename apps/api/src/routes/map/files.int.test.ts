import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tileVersions } from '@citizenrun/db';
import { insertTileVersion, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, portabilityProblems } from '@citizenrun/shared';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { mapAssetsDir } from '../../services/map/style.ts';
import { requestTile } from '../../services/tiles/testing/decode-tile.ts';
import type { TileRequestInit } from '../../services/tiles/testing/decode-tile.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// E-TILE-03 and E-TILE-04: TEST-api-TILE for the style files and the sprite.

const VERSION = 't0abcdef0001';
const NEXT_VERSION = 't0abcdef0002';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const STYLE_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';
const SPRITE_CACHE_CONTROL = 'public, max-age=31536000, s-maxage=31536000, immutable';
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;
// map_static allows 300 a minute per address, held in memory at half per replica (D-240).
const PER_REPLICA_LIMIT = 150;
const SOURCE_IDS = [
  'cr-offices',
  'cr-districts-federal',
  'cr-districts-state',
  'cr-districts-county',
  'cr-districts-local',
  'cr-mask',
];
const SPRITE_HASH = readFileSync(join(mapAssetsDir(), 'sprite.inputs.sha256'), 'utf8')
  .trim()
  .slice(0, 12);

type Style = {
  glyphs: string;
  sprite: string;
  sources: Record<string, { tiles?: string[]; url?: string }>;
};

let testApp: TestApp;

async function makeApp(env: Record<string, string> = {}): Promise<TestApp> {
  const app = await createTestApp({ env });
  // Early in a minute, so a burst of requests shares one window.
  const now = app.deps.clock.now();
  app.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
  return app;
}

async function makeCurrent(app: TestApp, version: string): Promise<void> {
  await insertTileVersion(app.deps.db, {
    version,
    status: 'current',
    activatedAt: app.deps.clock.now(),
  });
}

beforeEach(async () => {
  testApp = await makeApp();
});

function get(path: string, init: TileRequestInit = {}): Promise<Response> {
  return requestTile(testApp, path, init);
}

async function styleOf(response: Response): Promise<Style> {
  expect(response.status).toBe(200);
  return JSON.parse(await response.text()) as Style; // the served style, checked by each case
}

function templates(style: Style): string[] {
  return SOURCE_IDS.map((id) => style.sources[id]?.tiles?.[0] ?? '');
}

async function expectNotFoundEnvelope(response: Response, label: string): Promise<void> {
  expect(response.status, label).toBe(404);
  expect(response.headers.get('content-type'), label).toBe(JSON_CONTENT_TYPE);
  expect(response.headers.get('cache-control'), label).toBe('no-store');
  const text = await response.text();
  expect(text, label).not.toContain('<html');
  const parsed: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(parsed).success, label).toBe(true);
  expect(parsed, label).toEqual({
    error: { code: 'not_found', message: ERROR_CODES.not_found.message, fields: {} },
  });
}

describe('GET /map/:file', () => {
  it('both themes validate after the fill', async () => {
    await makeCurrent(testApp, VERSION);
    for (const theme of ['light', 'dark']) {
      const response = await get(`/map/style-${theme}.json`);
      expect(response.status, theme).toBe(200);
      expect(response.headers.get('content-type'), theme).toBe(JSON_CONTENT_TYPE);
      const style: unknown = JSON.parse(await response.text());
      expect(validateStyleMin(style as StyleSpecification), theme).toEqual([]); // the served style
      expect(portabilityProblems(style), theme).toEqual([]);
    }
  });

  it('sources carry the current version', async () => {
    await makeCurrent(testApp, VERSION);
    const first = await get('/map/style-light.json');
    const firstTag = first.headers.get('etag');
    const style = await styleOf(first);
    expect(Object.keys(style.sources).sort()).toEqual(['openmaptiles', ...SOURCE_IDS].sort());
    for (const template of templates(style)) {
      expect(template).toContain(`/tiles/${VERSION}/`);
    }

    await testApp.deps.db
      .update(tileVersions)
      .set({ status: 'retired', retiredAt: testApp.deps.clock.now() })
      .where(eq(tileVersions.version, VERSION));
    await makeCurrent(testApp, NEXT_VERSION);
    // The current version is cached 60 seconds; until then the style is unchanged.
    const cached = await get('/map/style-light.json');
    expect(cached.headers.get('etag')).toBe(firstTag);
    testApp.deps.clock.advance(61 * SECOND_MS);
    const next = await get('/map/style-light.json');
    expect(next.headers.get('etag')).not.toBe(firstTag);
    for (const template of templates(await styleOf(next))) {
      expect(template).toContain(`/tiles/${NEXT_VERSION}/`);
    }
  });

  it('no current version', async () => {
    const style = await styleOf(await get('/map/style-dark.json'));
    for (const template of templates(style)) {
      expect(template).toContain('/tiles/none/');
    }
    expect((await get('/tiles/none/offices/8/72/100.mvt')).status).toBe(404);
  });

  it('the cache headers and 304', async () => {
    await makeCurrent(testApp, VERSION);
    const response = await get('/map/style-dark.json');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(STYLE_CACHE_CONTROL);
    const etag = response.headers.get('etag') ?? '';
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    const again = await get('/map/style-dark.json', { headers: { 'If-None-Match': etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(again.headers.get('etag')).toBe(etag);
    expect(again.headers.get('cache-control')).toBe(STYLE_CACHE_CONTROL);
    const stale = await get('/map/style-dark.json', {
      headers: { 'If-None-Match': '"0000000000000000"' },
    });
    expect(stale.status).toBe(200);
  });

  it('the query string is ignored', async () => {
    await makeCurrent(testApp, VERSION);
    const plain = await get('/map/style-light.json');
    const query = await get('/map/style-light.json?v=abc');
    expect(query.headers.get('etag')).toBe(plain.headers.get('etag'));
    expect(await query.text()).toBe(await plain.text());
  });

  it('sprite and glyphs', async () => {
    await makeCurrent(testApp, VERSION);
    const style = await styleOf(await get('/map/style-light.json'));
    expect(style.sprite).toBe(`${testApp.deps.env.PUBLIC_URL}/map/sprite-${SPRITE_HASH}`);
    expect(style.glyphs).toBe(testApp.deps.env.MAP_GLYPHS_URL);
    expect(style.sources.openmaptiles?.url).toBe(testApp.deps.env.MAP_TILES_URL);

    // A second app on the same database, which already holds the current version.
    const local = await makeApp({ APP_ENV: 'local' });
    const response = await local.app.request('http://192.168.1.20:8080/map/style-light.json', {
      headers: { 'x-real-ip': '203.0.113.30' },
    });
    const fromPhone = await styleOf(response);
    expect(fromPhone.sprite).toBe(`http://192.168.1.20:8080/map/sprite-${SPRITE_HASH}`);
    for (const template of templates(fromPhone)) {
      expect(template.startsWith(`http://192.168.1.20:8080/tiles/${VERSION}/`)).toBe(true);
    }
    // Another origin is never handed the first one's URLs.
    const other = await styleOf(
      await local.app.request('http://localhost:8080/map/style-light.json', {
        headers: { 'x-real-ip': '203.0.113.30' },
      }),
    );
    expect(other.sprite).toBe(`http://localhost:8080/map/sprite-${SPRITE_HASH}`);
  });

  it('the sprite files', async () => {
    const dir = mapAssetsDir();
    for (const [suffix, file, type] of [
      ['.json', 'sprite.json', 'application/json'],
      ['.png', 'sprite.png', 'image/png'],
      ['@2x.json', 'sprite@2x.json', 'application/json'],
      ['@2x.png', 'sprite@2x.png', 'image/png'],
    ] as const) {
      const response = await get(`/map/sprite-${SPRITE_HASH}${suffix}`);
      expect(response.status, file).toBe(200);
      expect(response.headers.get('content-type'), file).toBe(type);
      expect(response.headers.get('cache-control'), file).toBe(SPRITE_CACHE_CONTROL);
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(Buffer.from(bytes).equals(readFileSync(join(dir, file))), file).toBe(true);
    }
    expect(SPRITE_HASH).toMatch(/^[0-9a-f]{12}$/);
    // A style of the release before names its own sprite, which any instance answers during a deploy.
    const earlier = join(dir, 'previous');
    const hash = readFileSync(join(earlier, 'sprite.inputs.sha256'), 'utf8').slice(0, 12);
    expect(hash).not.toBe(SPRITE_HASH);
    for (const [suffix, file] of [
      ['.json', 'sprite.json'],
      ['.png', 'sprite.png'],
      ['@2x.json', 'sprite@2x.json'],
      ['@2x.png', 'sprite@2x.png'],
    ] as const) {
      const response = await get(`/map/sprite-${hash}${suffix}`);
      expect(response.status, `the one before: ${file}`).toBe(200);
      expect(response.headers.get('cache-control'), file).toBe(SPRITE_CACHE_CONTROL);
      const bytes = new Uint8Array(await response.arrayBuffer());
      expect(Buffer.from(bytes).equals(readFileSync(join(earlier, file))), file).toBe(true);
    }
    const stale = SPRITE_HASH === '000000000000' ? '111111111111' : '000000000000';
    await expectNotFoundEnvelope(await get(`/map/sprite-${stale}.json`), 'stale hash');
    await expectNotFoundEnvelope(await get(`/map/sprite-${stale}@2x.png`), 'stale hash 2x');
  });

  it('unknown names', async () => {
    for (const path of ['/map/style-sepia.json', '/map/anything', '/map/sprite.json']) {
      await expectNotFoundEnvelope(await get(path), path);
    }
    await expectNotFoundEnvelope(await get('/map/a/b'), '/map/a/b');
  });

  it('no session is read', async () => {
    await makeCurrent(testApp, VERSION);
    const loggedOut = await get('/map/style-light.json');
    const loggedOutBody = await loggedOut.text();
    const invalid = await get('/map/style-light.json', {
      headers: {
        Authorization: `Bearer ${'A'.repeat(43)}`,
        Cookie: `os_session=${'B'.repeat(43)}`,
      },
    });
    expect(invalid.status).toBe(200);
    expect(invalid.headers.get('set-cookie')).toBeNull();
    expect(await invalid.text()).toBe(loggedOutBody);
    const user = await insertUser(testApp.deps.db);
    const bearer = await signIn(testApp.deps.db, user, 'bearer');
    const signedIn = await get('/map/style-light.json', {
      headers: { Authorization: `Bearer ${bearer.token}` },
    });
    expect(await signedIn.text()).toBe(loggedOutBody);
    expect(signedIn.headers.get('etag')).toBe(loggedOut.headers.get('etag'));
    expect(signedIn.headers.get('set-cookie')).toBeNull();
  });

  it('rate-limited', async () => {
    const ip = '203.0.113.64';
    for (let n = 1; n <= PER_REPLICA_LIMIT; n += 1) {
      const allowed = await get('/map/style-light.json', { ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await get(`/map/sprite-${SPRITE_HASH}.png`, { ip });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('cache-control')).toBe('no-store');
    const retryAfter = Number(refused.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const envelope: unknown = JSON.parse(await refused.text());
    expect(envelope).toEqual({
      error: { code: 'rate_limited', message: ERROR_CODES.rate_limited.message, fields: {} },
    });
    expect((await get('/map/style-light.json', { ip: '203.0.113.65' })).status).toBe(200);
  });

  it('HEAD', async () => {
    await makeCurrent(testApp, VERSION);
    const response = await get('/map/style-dark.json', { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(STYLE_CACHE_CONTROL);
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE);
    expect(await response.text()).toBe('');
  });
});

import { insertTileVersion, insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, MAP_LEGEND, MapMetaSchema } from '@citizenrun/shared';
import type { ErrorCode, MapMeta } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { requestTile } from '../../services/tiles/testing/decode-tile.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-TILE-05: TEST-api-TILE for GET /v1/map/meta.
const PATH = '/v1/map/meta';
const VERSION = 't0abcdef0001';
const MINUTE_MS = 60_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// map_static allows 300 a minute per address, held in memory at half per replica (D-240).
const PER_REPLICA_LIMIT = 150;
const CACHE_CONTROL = 'public, max-age=60, s-maxage=60';

type Envelope = { error: { code: string; message: string; fields: Record<string, string> } };

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
});

function meta(options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(PATH, options);
}

async function body(response: TestResponse): Promise<MapMeta> {
  expect(response.status).toBe(200);
  return MapMetaSchema.parse(await response.json());
}

const FILTER_KEYS = {
  issues: ['rent-housing', 'climate'],
  profiles: ['c1000.1'],
  days: ['20882.c1000.1'],
  open: ['0.c1000.1'],
  votes: ['20910.1.0.c1000.1'],
};

async function makeCurrent(filterKeys: typeof FILTER_KEYS | null = null): Promise<void> {
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    filterKeys,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<Envelope> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const parsed = JSON.parse(await response.text()) as Envelope; // checked against the schema below
  expect(ErrorEnvelopeSchema.safeParse(parsed).success).toBe(true);
  expect(parsed.error.code).toBe(code);
  expect(parsed.error.message).toBe(ERROR_CODES[code].message);
  return parsed;
}

describe('GET /v1/map/meta', () => {
  it('ok', async () => {
    await makeCurrent();
    const raw = await body(await meta());
    expect(raw.sources).toHaveLength(6);
    expect(raw.styles).toEqual({
      light: `${testApp.deps.env.PUBLIC_URL}/map/style-light.json`,
      dark: `${testApp.deps.env.PUBLIC_URL}/map/style-dark.json`,
    });
  });

  it('a version made before the filter keys keeps the first six sources alone', async () => {
    await makeCurrent();
    const raw = await body(await meta());
    expect(raw).not.toHaveProperty('baseStyles');
    expect(raw).not.toHaveProperty('filterKeys');
    expect(raw.sources.map((source) => source.level)).not.toContain('special');
  });

  it('a version with filter keys adds the special districts, the precincts and the labels', async () => {
    await makeCurrent(FILTER_KEYS);
    const raw = await body(await meta());
    expect(raw.filterKeys).toEqual(FILTER_KEYS);
    expect(
      raw.sources
        .slice(6)
        .map((each) => [each.id, each.layer, each.level, each.minzoom, each.maxzoom]),
    ).toEqual([
      ['cr-districts-special', 'districts', 'special', 9, 12],
      ['cr-precincts', 'precincts', 'special', 12, 12],
      ['cr-labels', 'labels', null, 3, 13],
    ]);
    expect(raw.baseStyles).toEqual({
      light: `${testApp.deps.env.PUBLIC_URL}/map/base-light.json`,
      dark: `${testApp.deps.env.PUBLIC_URL}/map/base-dark.json`,
    });
  });

  it('the base style leaves out the place names and borders of our own tiles, and nothing else', async () => {
    await makeCurrent(FILTER_KEYS);
    type Style = { layers: { id: string }[]; sources: Record<string, unknown> };
    const read = async (file: string): Promise<Style> => {
      const response = await requestTile(testApp, `/map/${file}`);
      expect(response.status).toBe(200);
      return JSON.parse(await response.text()) as Style; // a served style
    };
    for (const theme of ['light', 'dark']) {
      const named = await read(`style-${theme}.json`);
      const base = await read(`base-${theme}.json`);
      const ids = base.layers.map((layer) => layer.id);
      expect(named.layers.map((layer) => layer.id).filter((id) => !ids.includes(id))).toEqual([
        'base-boundary-county',
        'base-boundary-state',
        'base-label-state',
        'base-label-village',
        'base-label-town',
        'base-label-city',
        'base-label-city-major',
      ]);
      expect(ids).toContain('base-label-water');
      expect(ids).toContain('anchor-top');
      expect(Object.keys(base.sources)).toContain('cr-labels');
      // The style of the released apps is as it was.
      expect(Object.keys(named.sources)).not.toContain('cr-labels');
    }
  });

  it('logged out', async () => {
    await makeCurrent();
    const response = await meta({ auth: null });
    expect((await body(response)).tileVersion).toBe(VERSION);
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('no session is read', async () => {
    await makeCurrent();
    const loggedOut = await meta();
    const loggedOutText = await loggedOut.text();
    const user = await insertUser(testApp.deps.db);
    const bearer = await signIn(testApp.deps.db, user, 'bearer');
    const signedIn = await meta({ auth: bearer });
    expect(await signedIn.text()).toBe(loggedOutText);
    expect(signedIn.headers.get('etag')).toBe(loggedOut.headers.get('etag'));
  });

  it('no current version', async () => {
    const raw = await body(await meta());
    expect(raw.tileVersion).toBe('none');
    for (const source of raw.sources) {
      expect(source.tiles).toContain('/tiles/none/');
    }
    const tile = await requestTile(testApp, '/tiles/none/districts/federal/3/2/3.mvt');
    expect(tile.status).toBe(404);
  });

  it("sources equal the style's", async () => {
    await makeCurrent();
    const raw = await body(await meta());
    const styleResponse = await requestTile(testApp, '/map/style-light.json');
    expect(styleResponse.status).toBe(200);
    const style = JSON.parse(await styleResponse.text()) as { sources: Record<string, unknown> }; // the served style
    for (const source of raw.sources) {
      expect(style.sources[source.id], source.id).toEqual({
        type: 'vector',
        tiles: [source.tiles],
        minzoom: source.minzoom,
        maxzoom: source.maxzoom,
        attribution: '',
      });
    }
  });

  it('legend and cluster zoom', async () => {
    const raw = await body(await meta());
    expect(raw.legend).toEqual(MAP_LEGEND);
    expect(raw.clusterBelowZoom).toBe(13);
  });

  it('304', async () => {
    await makeCurrent();
    const first = await meta();
    const etag = first.headers.get('etag') ?? '';
    const again = await meta({ headers: { 'If-None-Match': etag } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(again.headers.get('etag')).toBe(etag);
    expect(again.headers.get('cache-control')).toBe(CACHE_CONTROL);
    const other = await meta({ headers: { 'If-None-Match': '"0000000000000000"' } });
    expect(other.status).toBe(200);
  });

  it('the client header is required', async () => {
    await expectEnvelope(await meta({ client: null }), 'client_header_required');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await meta({ client: null }), 'client_header_required');
    await expectEnvelope(await meta({ client: 'ios/0.0.1' }), 'upgrade_required');
    const ip = '203.0.113.71';
    let refused: TestResponse | null = null;
    for (let n = 0; n <= PER_REPLICA_LIMIT; n += 1) {
      refused = await meta({ ip });
    }
    if (refused === null) {
      throw new Error('No request was sent.');
    }
    const envelope = await expectEnvelope(refused, 'rate_limited');
    expect(envelope.error.fields).toEqual({});
  });

  it('rate-limited', async () => {
    const ip = '203.0.113.72';
    for (let n = 1; n <= PER_REPLICA_LIMIT; n += 1) {
      const allowed = await meta({ ip });
      expect(allowed.status, `request ${String(n)}`).toBe(200);
    }
    const refused = await meta({ ip });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    expect((await meta({ ip: '203.0.113.73' })).status).toBe(200);
  });
});

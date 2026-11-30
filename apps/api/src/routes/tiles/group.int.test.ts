import { insertTileVersion, insertTileWorld, resetStorage } from '@citizenrun/db/testing';
import type { TileWorld } from '@citizenrun/db/testing';
import { ApiError, ERROR_CODES, ErrorEnvelopeSchema, tileOf } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { setTileServerForTest, tileServerFor } from '../../services/tiles/serve-tile.ts';
import { requestTile } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// tileLimit and tileGroupHeaders: the `tiles` policy answered with the envelope, and no error
// response is ever cached.

const VERSION = 't0abcdef0001';
const MINUTE_MS = 60_000;
// `tiles` allows 2,400 a minute per address, held in memory at half per replica (D-240).
const PER_REPLICA_LIMIT = 1_200;
const IMMUTABLE = 'public, max-age=31536000, s-maxage=31536000, immutable';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let testApp: TestApp;
let world: TileWorld;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(new Date(Math.ceil(now.getTime() / MINUTE_MS) * MINUTE_MS + 5_000));
  world = await insertTileWorld(testApp.deps.db);
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
});

function cityPath(version: string = VERSION, z = 13): string {
  const { x, y } = tileOf(world.labelPoints.city, z);
  return `/tiles/${version}/offices/${String(z)}/${String(x)}/${String(y)}.mvt`;
}

async function expectEnvelope(response: Response, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = JSON.parse(await response.text());
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(Object.keys(body as object)).toEqual(['error']); // checked against the schema above
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

/** Spends one address's allowance on a cached tile and returns the refused request. */
async function exhaust(ip: string): Promise<Response> {
  const path = cityPath();
  for (let n = 1; n <= PER_REPLICA_LIMIT; n += 1) {
    const allowed = await requestTile(testApp, path, { ip });
    if (allowed.status !== 200) {
      throw new Error(`Request ${String(n)} answered ${String(allowed.status)}.`);
    }
  }
  return requestTile(testApp, path, { ip });
}

describe('the tile group', () => {
  it('rate-limited', async () => {
    const ip = '203.0.113.70';
    const refused = await exhaust(ip);
    expect(refused.status).toBe(429);
    await expectEnvelope(refused, 'rate_limited');
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(60);
    // Another address is not limited.
    expect((await requestTile(testApp, cityPath(), { ip: '203.0.113.71' })).status).toBe(200);
    await tileServerFor(testApp.deps).settled();
  });

  it('envelope on every error', async () => {
    const zoom = await requestTile(testApp, `/tiles/${VERSION}/offices/23/0/0.mvt`);
    await expectEnvelope(zoom, 'invalid_request');
    await expectEnvelope(await requestTile(testApp, cityPath('zzzzzz')), 'not_found');
    await expectEnvelope(await exhaust('203.0.113.72'), 'rate_limited');
    await tileServerFor(testApp.deps).settled();
  });

  it('errors are not cached', async () => {
    const ok = await requestTile(testApp, cityPath());
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe(IMMUTABLE);
    await tileServerFor(testApp.deps).settled();

    const answers = [
      await requestTile(testApp, `/tiles/${VERSION}/offices/23/0/0.mvt`),
      await requestTile(testApp, cityPath('zzzzzz')),
      await exhaust('203.0.113.73'),
      await requestTile(testApp, '/map/anything'),
    ];
    expect(answers.map((response) => response.status)).toEqual([400, 404, 429, 404]);
    for (const response of answers) {
      expect(response.headers.get('cache-control')).toBe('no-store');
    }

    setTileServerForTest(testApp.deps, {
      serve: () => Promise.reject(new ApiError('unavailable')),
      settled: () => Promise.resolve(),
    });
    const unavailable = await requestTile(testApp, cityPath());
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('cache-control')).toBe('no-store');
    await expectEnvelope(unavailable, 'unavailable');
  });
});

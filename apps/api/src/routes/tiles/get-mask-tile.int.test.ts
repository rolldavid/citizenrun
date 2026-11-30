import { maskUnionFillSql } from '@citizenrun/db';
import { insertTileVersion, resetStorage } from '@citizenrun/db/testing';
import { maskStatesFor, tileOf } from '@citizenrun/shared';
import type { LngLat } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getCoverage } from '../../services/map/get-coverage.ts';
import { loadSampleBundle } from '../../services/search/testing/sample-bundle.fixtures.ts';
import { EMPTY_TILE_STATUS } from '../../services/tiles/send-tile.ts';
import { TILE_CACHE_CONTROL_RETIRED, tileServerFor } from '../../services/tiles/serve-tile.ts';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import type { DecodedFeature } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// E-TILE-07 and L-tile-mask on the committed sample bundle (NC and WA, with their `tiger:state:`
// districts): TEST-tiles `mask tiles`.

const VERSION = 't0abcdef0001';
const RETIRED = 't0abcdef0000';
const T0 = new Date('2027-03-05T12:00:30.000Z');
const SAMPLE_TIMEOUT_MS = 120_000;
const RALEIGH: LngLat = [-78.6391, 35.7804];
const OPEN_WATER: LngLat = [-70.0, 33.0];
const CAPE_HATTERAS: LngLat = [-75.53, 35.25];
const EXTENT = 4096;
// The tile and its 64-unit buffer on each side (L-tile-mask).
const BUFFERED_EXTENT = EXTENT + 2 * 64;
const GZIP = { 'accept-encoding': 'gzip' };

let testApp: TestApp;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
  await loadSampleBundle(testApp.deps.db, T0);
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    status: 'current',
    activatedAt: T0,
  });
  // The union the pre-warm stores for the version before its mask tiles (D-929).
  const states = maskStatesFor((await getCoverage(testApp.deps)).areas);
  await testApp.deps.db.execute(maskUnionFillSql({ version: VERSION, states }));
}, SAMPLE_TIMEOUT_MS);

function maskPath(at: LngLat, z: number, version: string = VERSION): string {
  const { x, y } = tileOf(at, z);
  return `/tiles/${version}/mask/${String(z)}/${String(x)}/${String(y)}.mvt`;
}

async function maskFeatures(path: string): Promise<DecodedFeature[]> {
  const response = await requestTile(testApp, path, { headers: GZIP });
  expect(response.status).toBe(200);
  return decodeTile(await gunzipIfNeeded(response), 'mask');
}

function bounds(feature: DecodedFeature): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const points = feature.rings.flat();
  return {
    minX: Math.min(...points.map((point) => point.x)),
    maxX: Math.max(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

// The signed area of the rings (shoelace), in tile units squared.
function area(feature: DecodedFeature): number {
  let total = 0;
  for (const ring of feature.rings) {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      if (a !== undefined && b !== undefined) {
        total += a.x * b.y - b.x * a.y;
      }
    }
  }
  return Math.abs(total / 2);
}

async function buildCount(): Promise<number> {
  const rows = await testApp.deps.db.execute<{ count: number }>(
    sql`select coalesce(sum(count), 0)::int as count from usage_counters
        where name = 'tiles.build.day' and period = (now() at time zone 'utc')::date`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

describe('GET /tiles/:version/mask/:z/:x/:y.mvt', { timeout: SAMPLE_TIMEOUT_MS }, () => {
  it('covers the lower 48 from the sample', async () => {
    const coverage = await getCoverage(testApp.deps);
    expect(coverage.areas).toEqual(['lower48']);
    expect(coverage.states).toContain('NC');
    expect(coverage.states).toContain('WA');
  });

  it('inside North Carolina', async () => {
    const response = await requestTile(testApp, maskPath(RALEIGH, 10), { headers: GZIP });
    expect(response.status).toBe(EMPTY_TILE_STATUS);
    expect(response.headers.get('content-encoding')).toBeNull();
  });

  it('open water', async () => {
    const features = await maskFeatures(maskPath(OPEN_WATER, 8));
    expect(features).toHaveLength(1);
    const [square] = features;
    if (square === undefined) {
      return;
    }
    expect(square.id).toBe(1);
    expect(square.type).toBe(3);
    expect(square.properties).toEqual({});
    expect(square.rings).toHaveLength(1);
    const box = bounds(square);
    expect(box.minX).toBeLessThanOrEqual(0);
    expect(box.minY).toBeLessThanOrEqual(0);
    expect(box.maxX).toBeGreaterThanOrEqual(EXTENT);
    expect(box.maxY).toBeGreaterThanOrEqual(EXTENT);
  });

  it('the coast', async () => {
    const features = await maskFeatures(maskPath(CAPE_HATTERAS, 8));
    expect(features).toHaveLength(1);
    const [coast] = features;
    if (coast === undefined) {
      return;
    }
    expect(coast.id).toBe(1);
    expect(coast.type).toBe(3);
    expect(coast.properties).toEqual({});
    // The state is cut out: the polygon covers less than the whole tile with its buffer, and its
    // outline is more than the tile's square.
    expect(area(coast)).toBeGreaterThan(0);
    expect(area(coast)).toBeLessThan(BUFFERED_EXTENT * BUFFERED_EXTENT);
    expect(Math.max(...coast.rings.map((ring) => ring.length))).toBeGreaterThan(5);
  });

  it('zoom 11 is empty', async () => {
    // The first request reads the current version; the gated one after it runs no statement.
    expect((await requestTile(testApp, maskPath(OPEN_WATER, 11))).status).toBe(EMPTY_TILE_STATUS);
    const response = await requestTile(testApp, maskPath(OPEN_WATER, 11));
    expect(response.status).toBe(EMPTY_TILE_STATUS);
    expect(testApp.statementCount()).toBe(0);
  });

  it('counts an uncached build', async () => {
    expect(await buildCount()).toBe(0);
    await maskFeatures(maskPath(OPEN_WATER, 8));
    await tileServerFor(testApp.deps).settled();
    expect(await buildCount()).toBe(1);
  });

  it("builds from the current version's stored union", async () => {
    // With the state shapes gone, only the stored union can still cut North Carolina out.
    await testApp.deps.db.execute(sql`delete from district_display where level = 'state'`);
    expect((await requestTile(testApp, maskPath(RALEIGH, 10))).status).toBe(EMPTY_TILE_STATUS);
    // A retired version is built with the current version's union too.
    await insertTileVersion(testApp.deps.db, {
      version: RETIRED,
      status: 'retired',
      retiredAt: T0,
    });
    expect((await requestTile(testApp, maskPath(RALEIGH, 9, RETIRED))).status).toBe(
      EMPTY_TILE_STATUS,
    );
    await tileServerFor(testApp.deps).settled();
  });

  it('a current version with no stored union cuts the land out as before', async () => {
    await testApp.deps.db.execute(sql`delete from tile_mask_unions`);
    expect((await requestTile(testApp, maskPath(RALEIGH, 10))).status).toBe(EMPTY_TILE_STATUS);
    const features = await maskFeatures(maskPath(CAPE_HATTERAS, 8));
    expect(features).toHaveLength(1);
    const [coast] = features;
    if (coast === undefined) {
      return;
    }
    expect(area(coast)).toBeGreaterThan(0);
    expect(area(coast)).toBeLessThan(BUFFERED_EXTENT * BUFFERED_EXTENT);
  });

  it('a retired version', async () => {
    await insertTileVersion(testApp.deps.db, {
      version: RETIRED,
      status: 'retired',
      retiredAt: T0,
    });
    const response = await requestTile(testApp, maskPath(OPEN_WATER, 8, RETIRED));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_RETIRED);
    await tileServerFor(testApp.deps).settled();
  });
});

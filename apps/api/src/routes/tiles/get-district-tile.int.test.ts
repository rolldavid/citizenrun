import { insertTileVersion, insertTileWorld, resetStorage } from '@citizenrun/db/testing';
import type { TileWorld } from '@citizenrun/db/testing';
import { tileOf, tilesInBox } from '@citizenrun/shared';
import type { LngLat, TileXY } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_TILE_STATUS } from '../../services/tiles/send-tile.ts';
import { tileServerFor } from '../../services/tiles/serve-tile.ts';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import type { DecodedFeature } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// E-TILE-02 on the tile world (TEST-tiles: district tile properties, zoom gating).

const VERSION = 't0abcdef0001';
const COUNTY_DAY = 20909;
const COUNTY_BOX = [-100.0, 40.0, -99.0, 41.0] as const;
const GZIP = { 'accept-encoding': 'gzip' };

type Level = 'federal' | 'state' | 'county' | 'local';

let testApp: TestApp;
let world: TileWorld;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  world = await insertTileWorld(testApp.deps.db);
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
  // A tile response can precede the asynchronous usage counter write. Drain it
  // before the next case resets storage and asserts the starting count.
  return () => tileServerFor(testApp.deps).settled();
});

function pathOf(level: string, tile: TileXY): string {
  return `/tiles/${VERSION}/districts/${level}/${String(tile.z)}/${String(tile.x)}/${String(tile.y)}.mvt`;
}

async function districtFeatures(
  level: Level,
  tile: TileXY,
  app: TestApp = testApp,
): Promise<DecodedFeature[]> {
  const response = await requestTile(app, pathOf(level, tile), { headers: GZIP });
  if (response.status === EMPTY_TILE_STATUS) {
    return [];
  }
  expect(response.status).toBe(200);
  return decodeTile(await gunzipIfNeeded(response), 'districts');
}

function featureWithId(features: readonly DecodedFeature[], id: number): DecodedFeature {
  const found = features.find((feature) => feature.id === id);
  if (found === undefined) {
    throw new Error('The feature is not in the tile.');
  }
  return found;
}

async function buildCount(): Promise<number> {
  const rows = await testApp.deps.db.execute<{ count: number }>(
    sql`select coalesce(sum(count), 0)::int as count from usage_counters
        where name = 'tiles.build.day' and period = (now() at time zone 'utc')::date`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

function centre(box: readonly [number, number, number, number]): LngLat {
  return [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
}

describe('GET /tiles/:version/districts/:level/:z/:x/:y.mvt', () => {
  it('each level at the first zoom of its range', async () => {
    const cases: Array<{ level: Level; at: LngLat; first: number; id: number }> = [
      {
        level: 'federal',
        at: world.labelPoints.federal,
        first: 3,
        id: world.districts.federal.tileId,
      },
      { level: 'state', at: [-98.75, 39.75], first: 7, id: world.districts.state.tileId },
      {
        level: 'county',
        at: world.labelPoints.county,
        first: 5,
        id: world.districts.county.tileId,
      },
      { level: 'local', at: world.labelPoints.city, first: 8, id: world.districts.city.tileId },
    ];
    for (const { level, at, first, id } of cases) {
      const features = await districtFeatures(level, tileOf(at, first));
      expect(
        features.map((feature) => feature.id),
        level,
      ).toContain(id);
      const below = await requestTile(testApp, pathOf(level, tileOf(at, first - 1)));
      expect(below.status, level).toBe(EMPTY_TILE_STATUS);
    }
  });

  it('a state has its outline from zoom 3, without its legislative districts', async () => {
    const { db } = testApp.deps;
    const at: LngLat = [-98.75, 39.75];
    await db.execute(
      sql`update districts set source_key = 'tiger:state:99' where id = ${world.districts.state.id}::uuid`,
    );
    for (const z of [3, 6]) {
      const [outline, ...others] = await districtFeatures('state', tileOf(at, z));
      expect(others).toEqual([]);
      expect(outline?.id).toBe(world.districts.state.tileId);
      expect(outline?.properties).toEqual({
        district_id: world.districts.state.id,
        name: 'Fixture State District',
        n: 0,
        kind: 'state',
        st: 'ZZ',
      });
    }
    expect((await requestTile(testApp, pathOf('state', tileOf(at, 2)))).status).toBe(
      EMPTY_TILE_STATUS,
    );
  });

  it('properties match 03b', async () => {
    const county = featureWithId(
      await districtFeatures('county', tileOf(world.labelPoints.county, 8)),
      world.districts.county.tileId,
    );
    expect(county.type).toBe(3);
    expect(county.properties).toEqual({
      district_id: world.districts.county.id,
      name: 'Fixture County District',
      n: 1,
      o: 1,
      e: 1,
      p: 0,
      d: COUNTY_DAY,
      'o:rent-housing': 1,
      'e:rent-housing': 1,
      'p:rent-housing': 0,
      'd:rent-housing': COUNTY_DAY,
      kind: 'other',
      st: 'ZZ',
      'n:rent-housing': 1,
    });

    const state = featureWithId(
      await districtFeatures('state', tileOf([-98.75, 39.75], 8)),
      world.districts.state.tileId,
    );
    expect(state.properties).toEqual({
      district_id: world.districts.state.id,
      name: 'Fixture State District',
      n: 0,
      kind: 'other',
      st: 'ZZ',
    });

    const village = featureWithId(
      await districtFeatures('local', tileOf(world.labelPoints.village, 8)),
      world.districts.village.tileId,
    );
    expect(village.properties).toEqual({
      district_id: world.districts.village.id,
      name: 'Fixture Village District',
      n: 1,
      kind: 'other',
      st: 'ZZ',
    });
  });

  it('pay bands', async () => {
    // Five zoom 12 tiles inside the county's box, so each answer is a fresh build.
    const tiles = tilesInBox([-99.9, 40.1, -99.1, 40.9], 12).slice(0, 5);
    expect(tiles).toHaveLength(5);
    const cases: Array<{ cents: number; band: number }> = [
      { cents: 0, band: 0 },
      { cents: 999_999, band: 1 },
      { cents: 1_000_000, band: 2 },
      { cents: 4_000_000, band: 3 },
      { cents: 8_000_000, band: 4 },
    ];
    for (const [index, { cents, band }] of cases.entries()) {
      await testApp.deps.db.execute(
        sql`update offices set pay_annual_cents = ${cents}::bigint where id = ${world.offices.county.id}::uuid`,
      );
      const tile = tiles[index];
      if (tile === undefined) {
        throw new Error('Too few tiles in the box.');
      }
      const county = featureWithId(
        await districtFeatures('county', tile),
        world.districts.county.tileId,
      );
      expect(county.properties['p'], String(cents)).toBe(band);
      expect(county.properties['p:rent-housing'], String(cents)).toBe(band);
    }

    // The township's per-meeting office has no annual figure, so no band.
    const township = featureWithId(
      await districtFeatures('local', tileOf(world.labelPoints.township, 12)),
      world.districts.township.tileId,
    );
    expect(township.properties).not.toHaveProperty('p');
    expect(township.properties['d']).toBe(20850);
  });

  it('the worked opportunity example', async () => {
    const city = featureWithId(
      await districtFeatures('local', tileOf(world.labelPoints.city, 10)),
      world.districts.city.tileId,
    );
    // least(100, 100 * (0.9 * 3 / 3) * 0.9) * 60 / 100 = 48.6, bucket 3.
    expect(city.properties['o:wages-workers']).toBe(3);
    expect(city.properties['o:rent-housing']).toBe(2);
    expect(city.properties['n']).toBe(1);
  });

  it('an unknown level is 400', async () => {
    const response = await requestTile(
      testApp,
      pathOf('galactic', tileOf(world.labelPoints.county, 8)),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: {
        code: 'invalid_request',
        message: 'The request is not valid.',
        fields: { level: 'invalid_value' },
      },
    });
  });

  it('feature ids are tile_id and stable', async () => {
    const tile = tileOf(world.labelPoints.city, 8);
    const first = await districtFeatures('local', tile);
    await tileServerFor(testApp.deps).settled();
    await resetStorage();
    const replica = await createTestApp();
    const second = await districtFeatures('local', tile, replica);
    await tileServerFor(replica.deps).settled();
    expect(replica.statementCount()).toBeGreaterThan(1);
    const ids = first.map((feature) => feature.id);
    expect(second.map((feature) => feature.id)).toEqual(ids);
    expect(ids).toContain(world.districts.city.tileId);
    expect(ids).toContain(world.districts.township.tileId);
    const worldIds = Object.values(world.districts).map((district) => district.tileId);
    for (const id of ids) {
      expect(worldIds).toContain(id);
    }
  });

  it('a smaller district comes after the larger', async () => {
    const ids = (await districtFeatures('local', tileOf(world.labelPoints.city, 8))).map(
      (feature) => feature.id,
    );
    const township = ids.indexOf(world.districts.township.tileId);
    const city = ids.indexOf(world.districts.city.tileId);
    expect(township).toBeGreaterThanOrEqual(0);
    expect(city).toBeGreaterThan(township);
  });

  it('counts an uncached build', async () => {
    const tile = tileOf(centre(COUNTY_BOX), 9);
    expect(await buildCount()).toBe(0);
    expect((await districtFeatures('county', tile)).length).toBeGreaterThan(0);
    await tileServerFor(testApp.deps).settled();
    expect(await buildCount()).toBe(1);
    expect((await districtFeatures('county', tile)).length).toBeGreaterThan(0);
    await tileServerFor(testApp.deps).settled();
    expect(await buildCount()).toBe(1);
  });
});

import { gunzipSync } from 'node:zlib';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import {
  insertTileVersion,
  insertTileWorld,
  insertUser,
  resetStorage,
} from '@citizenrun/db/testing';
import type { TileWorld } from '@citizenrun/db/testing';
import { OfficeListPageSchema, tileOf } from '@citizenrun/shared';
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
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';
import { TILE_ROUTE_PATHS } from './index.ts';

// E-TILE-01 on the tile world (TEST-tiles: office tile properties, numbers, empty tiles, the
// same bytes for everyone, and no coordinate in a log line).

const VERSION = 't0abcdef0001';
const CITY_DAY = 20882;
const COUNTY_DAY = 20909;
const NUMBER_ID_FLOOR = 2 ** 50;
const OCEAN: LngLat = [-40.0, 30.0];
const CONTENT_TYPE = 'application/vnd.mapbox-vector-tile';
const IMMUTABLE = 'public, max-age=31536000, s-maxage=31536000, immutable';
const GZIP = { 'accept-encoding': 'gzip' };
const SESSION_EXPIRES_AT_MS = 90 * 86_400_000;

let testApp: TestApp;
let world: TileWorld;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  world = await insertTileWorld(testApp.deps.db);
  // The county and the city under the keys the loaders give them, so that each has its number.
  await testApp.deps.db.execute(
    sql`update districts set source_key = case id when ${world.districts.county.id}::uuid then 'tiger:county:99001' else 'tiger:place:9900001' end
        where id in (${world.districts.county.id}::uuid, ${world.districts.city.id}::uuid)`,
  );
  await insertTileVersion(testApp.deps.db, {
    version: VERSION,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
});

function pathOf(tile: TileXY): string {
  return `/tiles/${VERSION}/offices/${String(tile.z)}/${String(tile.x)}/${String(tile.y)}.mvt`;
}

function officePath(at: LngLat, z: number): string {
  return pathOf(tileOf(at, z));
}

async function officeFeatures(
  path: string,
  app: TestApp = testApp,
  headers: Record<string, string> = GZIP,
): Promise<DecodedFeature[]> {
  const response = await requestTile(app, path, { headers });
  if (response.status === EMPTY_TILE_STATUS) {
    return [];
  }
  expect(response.status).toBe(200);
  return decodeTile(await gunzipIfNeeded(response), 'offices');
}

function featureWithId(features: readonly DecodedFeature[], id: number): DecodedFeature {
  const found = features.find((feature) => feature.id === id);
  if (found === undefined) {
    throw new Error('The feature is not in the tile.');
  }
  return found;
}

function children(parent: TileXY): TileXY[] {
  const z = parent.z + 1;
  return [
    { z, x: 2 * parent.x, y: 2 * parent.y },
    { z, x: 2 * parent.x + 1, y: 2 * parent.y },
    { z, x: 2 * parent.x, y: 2 * parent.y + 1 },
    { z, x: 2 * parent.x + 1, y: 2 * parent.y + 1 },
  ];
}

function isCity(feature: DecodedFeature): boolean {
  return feature.properties['district_id'] === world.districts.city.id;
}

async function bearerFor(app: TestApp): Promise<TestAuth> {
  const user = await insertUser(app.deps.db);
  const expiresAt = new Date(app.deps.clock.now().getTime() + SESSION_EXPIRES_AT_MS);
  return signIn(app.deps.db, user, 'bearer', { expiresAt });
}

function authHeaders(app: TestApp, auth: TestAuth): Record<string, string> {
  if (auth.kind === 'bearer') {
    return { authorization: `Bearer ${auth.token}` };
  }
  const name =
    new URL(app.deps.env.PUBLIC_URL).protocol === 'https:' ? '__Host-os_session' : 'os_session';
  return { cookie: `${name}=${auth.token}` };
}

describe('GET /tiles/:version/offices/:z/:x/:y.mvt', () => {
  it('a place tile at zoom 13', async () => {
    const city = await officeFeatures(officePath(world.labelPoints.city, 13));
    expect(city).toHaveLength(1);
    const cityPlace = featureWithId(city, world.districts.city.tileId);
    expect(cityPlace.type).toBe(1);
    expect(cityPlace.properties).toEqual({
      cluster: false,
      district_id: world.districts.city.id,
      level: 'local',
      count: 1,
      st: 'ZZ',
      top_type: world.offices.city.officeTypeId,
      office_id: world.offices.city.id,
      slug: world.offices.city.slug,
      title: 'Fixture city office',
      o: 3,
      e: 3,
      p: 3,
      d: CITY_DAY,
      'n:wages-workers': 1,
      'o:wages-workers': 3,
      'e:wages-workers': 3,
      'p:wages-workers': 3,
      'd:wages-workers': CITY_DAY,
      'n:rent-housing': 1,
      'o:rent-housing': 2,
      'e:rent-housing': 3,
      'p:rent-housing': 3,
      'd:rent-housing': CITY_DAY,
    });

    // A place with several offices carries the counts and buckets, not one office's keys.
    const county = featureWithId(
      await officeFeatures(officePath(world.labelPoints.county, 13)),
      world.districts.county.tileId,
    );
    expect(county.properties).toEqual({
      cluster: false,
      district_id: world.districts.county.id,
      level: 'county',
      count: 2,
      st: 'ZZ',
      top_type: world.offices.special.officeTypeId,
      o: 2,
      e: 4,
      p: 1,
      d: COUNTY_DAY,
      'o:rent-housing': 1,
      'o:climate': 2,
      'e:rent-housing': 1,
      'e:climate': 4,
      'p:rent-housing': 0,
      'p:climate': 1,
      'd:rent-housing': COUNTY_DAY,
      'n:rent-housing': 1,
      'n:climate': 1,
    });

    // The placeholder village office: its identity and no metric.
    const village = featureWithId(
      await officeFeatures(officePath(world.labelPoints.village, 13)),
      world.districts.village.tileId,
    );
    expect(village.properties).toEqual({
      cluster: false,
      district_id: world.districts.village.id,
      level: 'local',
      count: 1,
      top_type: world.offices.village.officeTypeId,
      office_id: world.offices.village.id,
      slug: world.offices.village.slug,
      title: 'Fixture village office',
      st: 'ZZ',
    });
  });

  it('numbers below zoom 13', async () => {
    const parent = tileOf(world.labelPoints.county, 8);
    const numbers = await officeFeatures(pathOf(parent));
    expect(numbers.length).toBeGreaterThan(0);
    for (const feature of numbers) {
      expect(feature.properties['cluster']).toBe(true);
      expect(typeof feature.properties['count']).toBe('number');
      expect(typeof feature.properties['places']).toBe('number');
      expect(typeof feature.properties['expand_zoom']).toBe('number');
      expect(feature.id ?? 0).toBeGreaterThanOrEqual(NUMBER_ID_FLOOR);
      expect(feature.type).toBe(1);
    }
    const city = numbers.filter(isCity);
    expect(city).toHaveLength(1);
    expect(city[0]?.properties).toMatchObject({
      district_id: world.districts.city.id,
      name: 'Fixture City District',
      level: 'local',
      kind: 'city',
      count: 1,
      places: 1,
    });
    // One zoom closer it is in one tile, with the same number under an id of its own.
    const closer: DecodedFeature[] = [];
    for (const child of children(parent)) {
      closer.push(...(await officeFeatures(pathOf(child))).filter(isCity));
    }
    expect(closer).toHaveLength(1);
    expect(closer[0]?.properties).toEqual(city[0]?.properties);
    expect(closer[0]?.id).not.toBe(city[0]?.id);
  });

  it("a special district counts at the county's place", async () => {
    const county = featureWithId(
      await officeFeatures(officePath(world.labelPoints.county, 13)),
      world.districts.county.tileId,
    );
    expect(county.properties['count']).toBe(2);

    // The sheet the place opens: E-EXP-01 with district=<county id> lists the special office.
    const auth = await bearerFor(testApp);
    const response = await testApp.request.get('/v1/offices', {
      auth,
      query: { district: world.districts.county.id },
    });
    const text = await response.text();
    expect(response.status, text).toBe(200);
    const ids = OfficeListPageSchema.parse(JSON.parse(text)).items.map((item) => item.id);
    expect(ids).toContain(world.offices.special.id);
    expect(ids).toContain(world.offices.county.id);
  });

  it('d is a day number', async () => {
    const city = featureWithId(
      await officeFeatures(officePath(world.labelPoints.city, 13)),
      world.districts.city.tileId,
    );
    expect(city.properties['d']).toBe(20882);
  });

  it('an empty ocean tile', async () => {
    const path = officePath(OCEAN, 13);
    const first = await requestTile(testApp, path, { headers: GZIP });
    expect(first.status).toBe(EMPTY_TILE_STATUS);
    expect((await first.arrayBuffer()).byteLength).toBe(0);
    await tileServerFor(testApp.deps).settled();
    const second = await requestTile(testApp, path, { headers: GZIP });
    expect(second.status).toBe(EMPTY_TILE_STATUS);
    expect(testApp.statementCount()).toBe(0);
  });

  it('retired offices leave', async () => {
    const paths = [
      officePath(world.labelPoints.city, 13),
      officePath(world.labelPoints.city, 8),
      officePath(world.labelPoints.city, 5),
    ];
    for (const path of paths) {
      const features = await officeFeatures(path);
      expect(features.length).toBeGreaterThan(0);
      for (const feature of features) {
        expect(feature.properties['office_id']).not.toBe(world.offices.retired.id);
        expect(Object.keys(feature.properties).filter((key) => key.endsWith(':schools'))).toEqual(
          [],
        );
      }
    }
  });

  it('gzip negotiation', async () => {
    const path = officePath(world.labelPoints.city, 13);
    const zipped = await requestTile(testApp, path, { headers: GZIP });
    expect(zipped.status).toBe(200);
    expect(zipped.headers.get('content-encoding')).toBe('gzip');
    const zippedBody = new Uint8Array(await zipped.arrayBuffer());
    const unzipped = new Uint8Array(gunzipSync(zippedBody));

    const plain = await requestTile(testApp, path);
    expect(plain.status).toBe(200);
    expect(plain.headers.get('content-encoding')).toBeNull();
    const plainBody = new Uint8Array(await plain.arrayBuffer());
    expect(plainBody).toEqual(unzipped);
    expect(decodeTile(plainBody, 'offices')).toEqual(decodeTile(unzipped, 'offices'));
    expect(decodeTile(plainBody, 'offices')).toHaveLength(1);
  });

  it('immutable headers', async () => {
    const response = await requestTile(testApp, officePath(world.labelPoints.city, 13));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(response.headers.get('content-type')).toBe(CONTENT_TYPE);
  });

  it('HEAD answers the same headers', async () => {
    const path = officePath(world.labelPoints.city, 13);
    const get = await requestTile(testApp, path, { headers: GZIP });
    const head = await requestTile(testApp, path, { method: 'HEAD', headers: GZIP });
    expect(head.status).toBe(200);
    for (const name of ['cache-control', 'vary', 'content-type', 'content-encoding']) {
      expect(head.headers.get(name), name).toBe(get.headers.get(name));
    }
    expect((await head.arrayBuffer()).byteLength).toBe(0);
  });

  it('no session is read', async () => {
    const response = await requestTile(testApp, officePath(world.labelPoints.city, 13), {
      headers: {
        authorization: `Bearer ${'A'.repeat(43)}`,
        cookie: `os_session=${'B'.repeat(43)}; __Host-os_session=${'B'.repeat(43)}`,
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('the same for everyone', async () => {
    const path = officePath(world.labelPoints.county, 13);
    const { x, y } = tileOf(world.labelPoints.county, 13);
    const objectKey = `tiles/${VERSION}/offices/13/${String(x)}/${String(y)}`;
    const bodies: Uint8Array[] = [];
    // Logged out, user A by bearer and user B by cookie, each on a fresh app with no stored copy,
    // so each tile is built for its own request.
    const viewers: Array<(app: TestApp) => Promise<Record<string, string>>> = [
      () => Promise.resolve({}),
      async (app) => authHeaders(app, await bearerFor(app)),
      async (app) => {
        const user = await insertUser(app.deps.db);
        const expiresAt = new Date(app.deps.clock.now().getTime() + SESSION_EXPIRES_AT_MS);
        return authHeaders(app, await signIn(app.deps.db, user, 'cookie', { expiresAt }));
      },
    ];
    for (const viewer of viewers) {
      const app = await createTestApp();
      const response = await requestTile(app, path, { headers: await viewer(app) });
      expect(response.status).toBe(200);
      expect(response.headers.get('set-cookie')).toBeNull();
      bodies.push(new Uint8Array(await response.arrayBuffer()));
      await tileServerFor(app.deps).settled();
      const { client, bucket } = app.deps.storage.media;
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
    }
    expect(bodies[0]?.byteLength ?? 0).toBeGreaterThan(0);
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
  });

  it('server time is reported', async () => {
    const response = await requestTile(testApp, officePath(world.labelPoints.city, 13));
    expect(response.headers.get('server-timing')).toMatch(/^app;dur=\d+$/);
  });

  it('zoom 23 is 400', async () => {
    const response = await requestTile(testApp, `/tiles/${VERSION}/offices/23/0/0.mvt`);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: 'invalid_request',
        message: 'The request is not valid.',
        fields: { z: 'out_of_range' },
      },
    });
  });

  it('the tile path never reaches a log line', async () => {
    const path = '/tiles/t0abcdef0001/offices/13/1880/3087.mvt';
    expect((await requestTile(testApp, path)).status).toBe(EMPTY_TILE_STATUS);
    expect((await requestTile(testApp, path, { headers: GZIP })).status).toBe(EMPTY_TILE_STATUS);
    await tileServerFor(testApp.deps).settled();
    expect(testApp.logs.length).toBeGreaterThan(0);
    for (const line of testApp.logs) {
      for (const fragment of ['/1880/', '3087.mvt', '"x":1880', '"y":3087']) {
        expect(line.raw).not.toContain(fragment);
      }
      for (const field of ['x', 'y', 'path']) {
        expect(line.parsed).not.toHaveProperty(field);
      }
    }
    const done = testApp.logs.filter((line) => line.parsed['event'] === 'request.done');
    expect(done).toHaveLength(2);
    for (const line of done) {
      expect(line.parsed['route']).toBe(TILE_ROUTE_PATHS.offices);
    }
  });
});

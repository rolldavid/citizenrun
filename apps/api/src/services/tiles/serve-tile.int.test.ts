import { ListObjectsV2Command } from '@aws-sdk/client-s3';
import { createDb, createPool } from '@citizenrun/db';
import {
  getTestDatabaseUrl,
  insertTileVersion,
  insertTileWorld,
  resetStorage,
} from '@citizenrun/db/testing';
import type { TileWorld } from '@citizenrun/db/testing';
import { tileOf } from '@citizenrun/shared';
import type { LngLat } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { EMPTY_TILE_STATUS } from './send-tile.ts';
import {
  TILE_CACHE_CONTROL_CURRENT,
  TILE_CACHE_CONTROL_RETIRED,
  createTileServer,
  setTileServerForTest,
  tileServerFor,
} from './serve-tile.ts';
import { gunzipIfNeeded, requestTile } from './testing/decode-tile.ts';
import { readTileObject } from './tile-store.ts';
import { TILE_VERSION_CACHE_MS } from './tile-version.ts';

// L-tile-serve on the tile world: the version, the zoom gates, the cache order, the count of
// builds and the statement timeout.

const VERSION = 't0abcdef0001';
const RETIRED = 't0abcdef0000';
const NEXT = 't0abcdef0002';
const THIRD = 't0abcdef0003';
const GZIP = { 'accept-encoding': 'gzip' };

let testApp: TestApp;
let world: TileWorld;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  world = await insertTileWorld(testApp.deps.db);
});

async function currentVersion(version: string = VERSION): Promise<void> {
  await insertTileVersion(testApp.deps.db, {
    version,
    status: 'current',
    activatedAt: testApp.deps.clock.now(),
  });
}

async function retiredVersion(version: string): Promise<void> {
  await insertTileVersion(testApp.deps.db, {
    version,
    status: 'retired',
    retiredAt: testApp.deps.clock.now(),
  });
}

function officePath(version: string, at: LngLat, z: number): string {
  const { x, y } = tileOf(at, z);
  return `/tiles/${version}/offices/${String(z)}/${String(x)}/${String(y)}.mvt`;
}

function officeKey(version: string, at: LngLat, z: number): string {
  const { x, y } = tileOf(at, z);
  return `tiles/${version}/offices/${String(z)}/${String(x)}/${String(y)}`;
}

async function buildCount(): Promise<number> {
  const rows = await testApp.deps.db.execute<{ count: number }>(
    sql`select coalesce(sum(count), 0)::int as count from usage_counters
        where name = 'tiles.build.day' and period = (now() at time zone 'utc')::date`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

async function keysUnder(prefix: string): Promise<string[]> {
  const { client, bucket } = testApp.deps.storage.media;
  const listed = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
  return (listed.Contents ?? []).map((object) => object.Key ?? '');
}

async function settled(app: TestApp = testApp): Promise<void> {
  await tileServerFor(app.deps).settled();
}

async function expectEnvelope(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(body).toMatchObject({ error: { code, fields: {} } });
}

describe('L-tile-serve', () => {
  it('cache order', async () => {
    await currentVersion();
    const path = officePath(VERSION, world.labelPoints.city, 13);
    const first = await requestTile(testApp, path, { headers: GZIP });
    expect(first.status).toBe(200);
    const firstBody = await gunzipIfNeeded(first);
    expect(testApp.statementCount()).toBeGreaterThan(0);
    await settled();

    const second = await requestTile(testApp, path, { headers: GZIP });
    expect(second.status).toBe(200);
    expect(await gunzipIfNeeded(second)).toEqual(firstBody);
    expect(testApp.statementCount()).toBe(0);
    expect(
      await readTileObject(testApp.deps, officeKey(VERSION, world.labelPoints.city, 13)),
    ).not.toBeNull();
  });

  it("judges a tile's open seats at the moment its version was made", async () => {
    const made = new Date('2027-10-30T12:00:00Z');
    await insertTileVersion(testApp.deps.db, {
      version: VERSION,
      status: 'current',
      createdAt: made,
      activatedAt: made,
    });
    await retiredVersion(RETIRED);
    // The vote was held in between; the version's list of filter keys was made before it.
    testApp.deps.clock.set(new Date('2027-11-03T12:00:00Z'));
    const asked: Date[] = [];
    const server = createTileServer(testApp.deps, {
      buildSql: (_req, inputs) => {
        asked.push(inputs.now);
        return sql`select null::bytea as mvt`;
      },
    });
    const { x, y } = tileOf(world.labelPoints.city, 13);
    await server.serve({ layer: 'offices', version: VERSION, z: 13, x, y });
    await server.serve({ layer: 'offices', version: RETIRED, z: 13, x: x + 1, y });
    await server.settled();
    expect(asked).toEqual([made, made]);
  });

  it('served from the bucket on a new replica', async () => {
    await currentVersion();
    const path = officePath(VERSION, world.labelPoints.city, 13);
    const built = await requestTile(testApp, path, { headers: GZIP });
    const builtBody = new Uint8Array(await built.arrayBuffer());
    await settled();

    const replica = await createTestApp();
    const served = await requestTile(replica, path, { headers: GZIP });
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(builtBody);
    // Only the version lookup: the bytes came from the bucket.
    expect(replica.statementCount()).toBe(1);
  });

  it('counts each uncached build once', async () => {
    await currentVersion();
    expect(await buildCount()).toBe(0);
    const path = officePath(VERSION, world.labelPoints.city, 13);
    expect((await requestTile(testApp, path)).status).toBe(200);
    await settled();
    expect(await buildCount()).toBe(1);

    // From the LRU.
    expect((await requestTile(testApp, path)).status).toBe(200);
    await settled();
    expect(await buildCount()).toBe(1);

    // From the bucket, on a new replica.
    const replica = await createTestApp();
    expect((await requestTile(replica, path)).status).toBe(200);
    await settled(replica);
    expect(await buildCount()).toBe(1);

    // Two concurrent requests for one uncached tile share one build.
    const slow = await createTestApp();
    const server = createTileServer(slow.deps, {
      buildSql: () => sql`select null::bytea as mvt from pg_sleep(0.2)`,
    });
    setTileServerForTest(slow.deps, server);
    const waiting = officePath(VERSION, world.labelPoints.village, 13);
    const [a, b] = await Promise.all([requestTile(slow, waiting), requestTile(slow, waiting)]);
    expect(a.status).toBe(EMPTY_TILE_STATUS);
    expect(b.status).toBe(EMPTY_TILE_STATUS);
    await server.settled();
    expect(await buildCount()).toBe(2);
  });

  it('a build over the timeout is 503 and not cached', async () => {
    await currentVersion();
    const server = createTileServer(testApp.deps, {
      timeoutMs: 50,
      buildSql: () => sql`select null::bytea as mvt from pg_sleep(0.5)`,
    });
    setTileServerForTest(testApp.deps, server);
    const path = officePath(VERSION, world.labelPoints.city, 13);

    const response = await requestTile(testApp, path);
    await expectEnvelope(response, 503, 'unavailable');
    await server.settled();
    const timeouts = testApp.logs.filter((line) => line.parsed['event'] === 'tile.build_timeout');
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0]?.parsed).toMatchObject({ level: 'warn', layer: 'offices', z: 13 });
    expect(timeouts[0]?.parsed).not.toHaveProperty('x');
    expect(timeouts[0]?.parsed).not.toHaveProperty('y');
    expect(
      await readTileObject(testApp.deps, officeKey(VERSION, world.labelPoints.city, 13)),
    ).toBeNull();
    expect(await buildCount()).toBe(0);

    // Not cached: the next request builds again and times out again.
    const again = await requestTile(testApp, path);
    await expectEnvelope(again, 503, 'unavailable');
    expect(testApp.statementCount()).toBeGreaterThan(0);
    await server.settled();
    expect(await buildCount()).toBe(0);
  });

  it('a build runs with JIT off under the timeout', async () => {
    await currentVersion();
    // The API's own connections have JIT off already: here it is on, so the build has to turn it off.
    const pool = createPool(getTestDatabaseUrl(), { max: 3, applicationName: 'os-test-jit' });
    const app = await createTestApp({ db: createDb(pool) });
    const jitSetting = async (): Promise<string | undefined> => {
      const [row] = await app.deps.db.execute<{ jit: string }>(
        sql`select current_setting('jit') as jit`,
        'objects',
      );
      return row?.jit;
    };
    try {
      const before = await jitSetting();
      expect(before).toBe('on');
      const server = createTileServer(app.deps, {
        timeoutMs: 1500,
        // The tile's bytes are the build transaction's own settings.
        buildSql: () =>
          sql`select convert_to(current_setting('jit') || ' ' || current_setting('statement_timeout') || ' ' || current_setting('transaction_read_only'), 'UTF8') as mvt`,
      });
      setTileServerForTest(app.deps, server);
      const response = await requestTile(app, officePath(VERSION, world.labelPoints.city, 13), {
        headers: GZIP,
      });
      expect(response.status).toBe(200);
      expect(new TextDecoder().decode(await gunzipIfNeeded(response))).toBe('off 1500ms on');
      await server.settled();

      // The settings are the transaction's: outside it JIT is as the server configures it.
      expect(await jitSetting()).toBe(before);
    } finally {
      await pool.end();
    }
  });

  it('a retired version is served with the current bytes', async () => {
    await retiredVersion(RETIRED);
    await currentVersion();
    const at = world.labelPoints.city;

    const retired = await requestTile(testApp, officePath(RETIRED, at, 13));
    expect(retired.status).toBe(200);
    expect(retired.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_RETIRED);
    const retiredBody = new Uint8Array(await retired.arrayBuffer());
    await settled();
    expect(await keysUnder(`tiles/${RETIRED}/`)).toEqual([]);
    expect(await keysUnder(`tiles/${VERSION}/`)).toEqual([]);

    // The current version's bytes, built afresh on another replica.
    const replica = await createTestApp();
    const current = await requestTile(replica, officePath(VERSION, at, 13));
    expect(current.status).toBe(200);
    expect(current.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_CURRENT);
    expect(new Uint8Array(await current.arrayBuffer())).toEqual(retiredBody);
    // The replica's bucket write ends inside this case, before the next case resets the bucket.
    await settled(replica);
  });

  it('an unknown version is 404', async () => {
    await currentVersion();
    await expectEnvelope(
      await requestTile(testApp, officePath('zzzzzz', world.labelPoints.city, 13)),
      404,
      'not_found',
    );
  });

  it('a warming version is 404', async () => {
    await currentVersion();
    await insertTileVersion(testApp.deps.db, { version: NEXT, status: 'warming' });
    await expectEnvelope(
      await requestTile(testApp, officePath(NEXT, world.labelPoints.city, 13)),
      404,
      'not_found',
    );
  });

  it('no current version', async () => {
    await retiredVersion(RETIRED);
    for (const version of ['zzzzzz', RETIRED]) {
      await expectEnvelope(
        await requestTile(testApp, officePath(version, world.labelPoints.city, 13)),
        404,
        'not_found',
      );
    }
    // A gated zoom answers 404 too: the version comes first.
    await expectEnvelope(
      await requestTile(testApp, officePath(RETIRED, world.labelPoints.city, 2)),
      404,
      'not_found',
    );
  });

  it('the version is cached 60 seconds', async () => {
    await currentVersion();
    const at = world.labelPoints.city;
    expect((await requestTile(testApp, officePath(VERSION, at, 13))).status).toBe(200);
    await settled();

    // NEXT becomes current in the database.
    await testApp.deps.db.execute(
      sql`update tile_versions set status = 'retired', retired_at = now() where version = ${VERSION}`,
    );
    await currentVersion(NEXT);
    testApp.deps.clock.advance(TILE_VERSION_CACHE_MS - 1_000);
    const cached = await requestTile(testApp, officePath(VERSION, at, 13));
    expect(cached.status).toBe(200);
    expect(cached.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_CURRENT);

    testApp.deps.clock.advance(2_000);
    const expired = await requestTile(testApp, officePath(VERSION, at, 13));
    expect(expired.status).toBe(200);
    expect(expired.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_RETIRED);

    // On a replica whose cache holds NEXT, a version that became current since answers current at
    // once and replaces the cached value, so NEXT is then served as retired.
    const other = await createTestApp();
    expect((await requestTile(other, officePath(NEXT, at, 13))).status).toBe(200);
    await other.deps.db.execute(
      sql`update tile_versions set status = 'retired', retired_at = now() where version = ${NEXT}`,
    );
    await insertTileVersion(other.deps.db, {
      version: THIRD,
      status: 'current',
      activatedAt: other.deps.clock.now(),
    });
    const third = await requestTile(other, officePath(THIRD, at, 13));
    expect(third.status).toBe(200);
    expect(third.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_CURRENT);
    const old = await requestTile(other, officePath(NEXT, at, 13));
    expect(old.status).toBe(200);
    expect(old.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_RETIRED);
    await settled(other);
  });

  it('zoom gates answer empty without work', async () => {
    await currentVersion();
    const at = world.labelPoints.city;
    // The first request reads the current version; the gated answers after it run no statement.
    expect((await requestTile(testApp, officePath(VERSION, at, 2))).status).toBe(EMPTY_TILE_STATUS);
    const gated = [
      officePath(VERSION, at, 2),
      officePath(VERSION, at, 15),
      (() => {
        const { x, y } = tileOf(at, 7);
        return `/tiles/${VERSION}/districts/local/7/${String(x)}/${String(y)}.mvt`;
      })(),
      (() => {
        const { x, y } = tileOf(at, 11);
        return `/tiles/${VERSION}/mask/11/${String(x)}/${String(y)}.mvt`;
      })(),
    ];
    for (const path of gated) {
      const response = await requestTile(testApp, path, { headers: GZIP });
      expect(response.status).toBe(EMPTY_TILE_STATUS);
      expect(response.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_CURRENT);
      expect(response.headers.get('content-encoding')).toBeNull();
      expect(testApp.statementCount()).toBe(0);
    }
    await settled();
    expect(await buildCount()).toBe(0);
  });
});

import { gunzipSync } from 'node:zlib';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { writeNextVotes } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  TILE_WORLD_BOXES,
  captureLogs,
  getTestBucket,
  getTestDb,
  idAt,
  insertDataBundle,
  insertDistrict,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertTileVersion,
  insertTileWorld,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import type { TileWorld } from '@citizenrun/db/testing';
import { MapMetaSchema, tileOf, tilesInBox } from '@citizenrun/shared';
import type { LngLat, LngLatBounds, TileXY } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { coveredMaskTiles } from './prewarm-plan.ts';
import {
  TILE_CONTENT_TYPE,
  TILE_OBJECT_CACHE_CONTROL,
  createTilesPrewarmJob,
  tilesPrewarmJob,
} from './prewarm.ts';

// TEST-tiles `pre-warm`: J-tiles.prewarm over the tile world and one fixture Guam district, so the
// only covered area is `guam` and the mask walk stays small. Permanent path: none; every failure of
// the pre-warm is retried.

const SCORE = { reason: 'score' } as const;
const RUN_TIMEOUT_MS = 120_000;
const ZOOMS = [3, 4, 5, 6, 7, 8] as const;

const GUAM_BOX: LngLatBounds = [143.0, 12.0, 147.0, 16.0];
const GUAM_LABEL: LngLat = [144.8, 13.45];

type VersionRow = {
  id: string;
  version: string;
  status: string;
  bundle_id: string | null;
  activated: boolean;
  retired: boolean;
};

function polygonWkt([w, s, e, n]: LngLatBounds): string {
  const ring = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ].map(([x = 0, y = 0]) => `${String(x)} ${String(y)}`);
  return `POLYGON((${ring.join(',')}))`;
}

/** "Fixture Guam": one exact `tiger:state:66` state district at bands 1 to 3 and one office in it. */
async function insertFixtureGuam(db: Db): Promise<void> {
  const guam = await insertJurisdiction(db, { kind: 'state', state: 'GU', name: 'Fixture Guam' });
  const district = await insertDistrict(db, {
    level: 'state',
    geometryQuality: 'exact',
    jurisdictionId: guam.id,
    sourceKey: 'tiger:state:66',
    name: 'Fixture Guam District',
    wkt: polygonWkt(GUAM_BOX),
  });
  await db.execute(
    sql`update districts
        set label_point = st_setsrid(st_makepoint(${GUAM_LABEL[0]}::float8, ${GUAM_LABEL[1]}::float8), 4326)
        where id = ${district.id}::uuid`,
  );
  // The factory writes band 3; bands 1 and 2 are the same square.
  await db.execute(
    sql`insert into district_display (district_id, zoom_band, level, geom)
        select d.id, b.band, d.level, st_multi(st_transform(d.geom, 3857))
        from districts d cross join unnest(array[1, 2]::smallint[]) as b(band)
        where d.id = ${district.id}::uuid`,
  );
  await insertOffice(db, {
    districtId: district.id,
    jurisdictionId: guam.id,
    state: 'GU',
    title: 'Fixture Guam office',
    slug: 'fixture-tile-guam',
  });
}

function key(version: string, layer: string, tile: TileXY): string {
  return `tiles/${version}/${layer}/${String(tile.z)}/${String(tile.x)}/${String(tile.y)}`;
}

/** Every key a full run writes for `version`, computed from the fixture's points and boxes. */
function expectedKeys(version: string, world: TileWorld): string[] {
  const keys = new Set<string>();
  const boxes = (layer: string, list: readonly LngLatBounds[], z: number): void => {
    for (const box of list) {
      for (const tile of tilesInBox(box, z)) {
        keys.add(key(version, layer, tile));
      }
    }
  };
  for (const z of ZOOMS) {
    for (const point of [...Object.values(world.labelPoints), GUAM_LABEL]) {
      keys.add(key(version, 'offices', tileOf(point, z)));
    }
    // The one district of the fixture with a name before zoom 9 (D-1087).
    keys.add(key(version, 'labels', tileOf(GUAM_LABEL, z)));
    boxes('districts-federal', [TILE_WORLD_BOXES.federal], z);
    if (z >= 5) {
      boxes('districts-county', [TILE_WORLD_BOXES.county], z);
    }
    boxes('districts-state', [TILE_WORLD_BOXES.state, GUAM_BOX], z);
    if (z >= 8) {
      boxes(
        'districts-local',
        [TILE_WORLD_BOXES.township, TILE_WORLD_BOXES.city, TILE_WORLD_BOXES.village],
        z,
      );
    }
    for (const tile of coveredMaskTiles(['guam'], z)) {
      keys.add(key(version, 'mask', tile));
    }
  }
  return [...keys].sort();
}

/** The expected keys counted per layer and zoom, as the done line counts them. */
function countsOf(keys: readonly string[]): Record<string, Record<string, number>> {
  const counts: Record<string, Record<string, number>> = {};
  for (const entry of keys) {
    const [, , layer = '', z = ''] = entry.split('/');
    const perZoom = (counts[layer] ??= {});
    perZoom[z] = (perZoom[z] ?? 0) + 1;
  }
  return counts;
}

async function versions(): Promise<VersionRow[]> {
  return getTestDb().execute<VersionRow>(
    sql`select id::text as id, version, status, bundle_id::text as bundle_id,
               activated_at is not null as activated, retired_at is not null as retired
        from tile_versions order by created_at, id`,
    'objects',
  );
}

async function currentVersion(): Promise<VersionRow> {
  const current = (await versions()).filter((row) => row.status === 'current');
  expect(current).toHaveLength(1);
  const [row] = current;
  if (row === undefined) {
    throw new Error('No current tile version.');
  }
  return row;
}

async function readObject(objectKey: string): Promise<{
  bytes: Uint8Array;
  contentEncoding: string | undefined;
  cacheControl: string | undefined;
  contentType: string | undefined;
}> {
  const media = await getTestBucket('media');
  const result = await media.client.send(
    new GetObjectCommand({ Bucket: media.bucket, Key: objectKey }),
  );
  const bytes =
    result.Body === undefined ? new Uint8Array() : await result.Body.transformToByteArray();
  return {
    bytes,
    contentEncoding: result.ContentEncoding,
    cacheControl: result.CacheControl,
    contentType: result.ContentType,
  };
}

/** The stored mask union rows, and whether each holds land. */
async function unionBands(): Promise<{ version: string; band: number; covered: boolean }[]> {
  return getTestDb().execute(
    sql`select version, band, geom is not null as covered from tile_mask_unions order by version, band`,
    'objects',
  );
}

function doneLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'tiles.prewarm.done')
    .map((line) => line.parsed);
}

describe('J-tiles.prewarm', () => {
  let world: TileWorld;

  beforeEach(async () => {
    await resetStorage();
    const db = getTestDb();
    world = await insertTileWorld(db);
    await insertFixtureGuam(db);
  });

  it('writes zooms 3 to 8 over the covered tiles', { timeout: RUN_TIMEOUT_MS }, async () => {
    const result = await runJob(tilesPrewarmJob, SCORE);
    expect(result.outcome).toBe('completed');
    const { version } = await currentVersion();
    const written = await listTestKeys('media', `tiles/${version}/`);
    expect(written).toEqual(expectedKeys(version, world));
    expect(written.some((entry) => entry.split('/')[3] === '9')).toBe(false);
    for (const z of ZOOMS) {
      expect(
        written.some((entry) => entry.startsWith(`tiles/${version}/mask/${String(z)}/`)),
        `mask at ${String(z)}`,
      ).toBe(true);
    }
  });

  it(
    'keeps the filter keys of its tiles and queues the places',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const queued: unknown[] = [];
      const result = await runJob(tilesPrewarmJob, SCORE, {
        enqueue: (name, payload) => {
          queued.push([name, payload]);
          return Promise.resolve(null);
        },
      });
      expect(result.outcome).toBe('completed');
      expect(queued).toContainEqual(['places.overlaps', {}]);
      const [row] = await getTestDb().execute<{ keys: unknown }>(
        sql`select filter_keys as keys from tile_versions where status = 'current'`,
        'objects',
      );
      const keys = MapMetaSchema.shape.filterKeys.unwrap().parse(row?.keys);
      expect(keys.issues.length).toBeGreaterThan(0);
      expect(keys.profiles.length).toBeGreaterThan(0);
    },
  );

  it(
    'judges the open seats and the next votes of its keys at the moment its version was made',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const db = getTestDb();
      const [{ id: officeId } = { id: '' }] = await db.execute<{ id: string }>(
        sql`select id from offices where retired_at is null and state <> 'US' order by id limit 1`,
        'objects',
      );
      await insertOfficeholder(db, { officeId, notRunning: true, since: '2024-12-01' });
      // They came in the term the vote of 2023 filled.
      await insertElection(db, { officeId, kind: 'general', electionDate: '2023-11-07' });
      await insertElection(db, { officeId, kind: 'general', electionDate: '2027-11-02' });
      const job = createTilesPrewarmJob({ zooms: [8] });
      await writeNextVotes(db, [{ officeId, voteOn: '2027-11-02' }]);
      const openAt = async (at: string): Promise<{ open: number; votes: number }> => {
        const clock = new FakeClock(new Date(at));
        expect((await runJob(job, SCORE, { clock })).outcome).toBe('completed');
        const [row] = await db.execute<{ keys: unknown; made: string }>(
          sql`select filter_keys as keys, (extract(epoch from created_at) * 1000)::text as made
              from tile_versions where status = 'current'`,
          'objects',
        );
        expect(Number(row?.made)).toBe(clock.now().getTime());
        const { open, votes } = MapMetaSchema.shape.filterKeys.unwrap().parse(row?.keys);
        return { open: open?.length ?? -1, votes: votes?.length ?? -1 };
      };
      expect(await openAt('2027-10-30T12:00:00Z')).toEqual({ open: 1, votes: 1 });
      expect(await openAt('2027-11-04T12:00:00Z')).toEqual({ open: 0, votes: 0 });
    },
  );

  it('takes in the names of places with no government', { timeout: RUN_TIMEOUT_MS }, async () => {
    const [lng, lat] = GUAM_LABEL;
    const place = { state: 'GU', name: 'Fixture Village', lng, lat, population: 30_000 };
    const job = createTilesPrewarmJob({ zooms: [8], places: [{ ...place, geoid: '6600001' }] });
    expect((await runJob(job, SCORE)).outcome).toBe('completed');
    const rows = await getTestDb().execute(sql`select geoid, name from place_labels`, 'objects');
    expect(rows).toEqual([{ geoid: '6600001', name: 'Fixture Village' }]);
    const { version } = await currentVersion();
    const object = await readObject(key(version, 'labels', tileOf(GUAM_LABEL, 8)));
    expect(gunzipSync(object.bytes).toString('utf8')).toContain('Fixture Village');
  });

  it('stores gzip with the immutable header', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const { version } = await currentVersion();
    const object = await readObject(key(version, 'offices', tileOf(world.labelPoints.federal, 3)));
    expect(object.contentEncoding).toBe('gzip');
    expect(object.cacheControl).toBe(TILE_OBJECT_CACHE_CONTROL);
    expect(object.cacheControl).toBe('public, max-age=31536000, immutable');
    expect(object.contentType).toBe(TILE_CONTENT_TYPE);
    const tile = gunzipSync(object.bytes);
    expect(tile.length).toBeGreaterThan(0);
    // A vector tile starts with its first layer: field 3, length-delimited.
    expect(tile[0]).toBe(0x1a);
  });

  it('an empty tile is a zero-length object', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const { version } = await currentVersion();
    const inside = coveredMaskTiles(['guam'], 8);
    expect(inside).toHaveLength(4);
    for (const tile of inside) {
      const object = await readObject(key(version, 'mask', tile));
      expect(object.bytes.byteLength).toBe(0);
      expect(object.contentEncoding).toBeUndefined();
      expect(object.cacheControl).toBe(TILE_OBJECT_CACHE_CONTROL);
    }
    // At zoom 3 the mask covers water around the island: not empty.
    const [wide] = coveredMaskTiles(['guam'], 3);
    expect(wide).toBeDefined();
    if (wide !== undefined) {
      expect((await readObject(key(version, 'mask', wide))).bytes.byteLength).toBeGreaterThan(0);
    }
  });

  it('switches the current version', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const first = await currentVersion();
    expect(first.version).toBe(first.id.replaceAll('-', '').slice(0, 12));
    expect(first.version).toMatch(/^[0-9a-f]{12}$/);
    expect(first.activated).toBe(true);
    expect(first.retired).toBe(false);
    expect(first.bundle_id).toBeNull();

    const db = getTestDb();
    await insertDataBundle(db, { loadedAt: new Date('2027-01-01T06:00:00.000Z') });
    const newest = await insertDataBundle(db, { loadedAt: new Date('2027-02-01T06:00:00.000Z') });
    await insertDataBundle(db, { status: 'held', loadedAt: null });
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const second = await currentVersion();
    expect(second.id).not.toBe(first.id);
    expect(second.bundle_id).toBe(newest.id);
  });

  it("the previous version's prefix is deleted", { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const first = await currentVersion();
    expect(await listTestKeys('media', `tiles/${first.version}/`)).not.toEqual([]);
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const second = await currentVersion();
    const retired = (await versions()).find((row) => row.id === first.id);
    expect(retired).toMatchObject({ status: 'retired', retired: true });
    expect(await listTestKeys('media', `tiles/${first.version}/`)).toEqual([]);
    expect(await listTestKeys('media', `tiles/${second.version}/`)).toEqual(
      expectedKeys(second.version, world),
    );
    // The stored mask unions go with the prefix (D-929).
    expect(await unionBands()).toEqual([
      { version: second.version, band: 0, covered: true },
      { version: second.version, band: 1, covered: true },
      { version: second.version, band: 2, covered: true },
    ]);
  });

  it('the retired tile version moves to the trash', { timeout: RUN_TIMEOUT_MS }, async () => {
    // OPS-media-trash: the retired prefix passes through the media trash.
    const clock = new FakeClock();
    const trash = `trash/${clock.now().toISOString().slice(0, 10)}/`;
    expect((await runJob(tilesPrewarmJob, SCORE, { clock })).outcome).toBe('completed');
    const first = await currentVersion();
    const retiredKeys = await listTestKeys('media', `tiles/${first.version}/`);
    expect(retiredKeys).not.toEqual([]);
    captureLogs().clear();

    expect((await runJob(tilesPrewarmJob, SCORE, { clock })).outcome).toBe('completed');

    const second = await currentVersion();
    expect(await listTestKeys('media', `tiles/${first.version}/`)).toEqual([]);
    expect(await listTestKeys('media', `${trash}tiles/${first.version}/`)).toEqual(
      retiredKeys.map((entry) => `${trash}${entry}`),
    );
    expect(await listTestKeys('media', `tiles/${second.version}/`)).toEqual(
      expectedKeys(second.version, world),
    );
    expect(await listTestKeys('media', `${trash}tiles/${second.version}/`)).toEqual([]);
    const deleted = captureLogs()
      .lines.filter((line) => line.parsed.event === 'media.deleted')
      .map((line) => line.parsed);
    expect(deleted.length).toBeGreaterThan(0);
    expect(deleted.map((line) => line['reason'])).toEqual(deleted.map(() => 'cleanup'));
    expect(deleted.reduce((sum, line) => sum + Number(line['trashed']), 0)).toBe(
      retiredKeys.length,
    );
  });

  it(
    'stores the mask union before it builds a mask tile',
    { timeout: RUN_TIMEOUT_MS },
    async () => {
      const job = createTilesPrewarmJob({
        zooms: [3],
        // A mask tile's bytes are the count of the run's stored union rows when it is built.
        buildSql: (layer) =>
          layer === 'mask'
            ? sql`select convert_to((select count(*)::text from tile_mask_unions u
                  join tile_versions v on v.version = u.version and v.status = 'warming'), 'UTF8') as mvt`
            : sql`select null::bytea as mvt`,
      });
      expect((await runJob(job, SCORE)).outcome).toBe('completed');
      const { version } = await currentVersion();
      const [tile] = coveredMaskTiles(['guam'], 3);
      if (tile === undefined) {
        throw new Error('No covered mask tile.');
      }
      const object = await readObject(key(version, 'mask', tile));
      expect(new TextDecoder().decode(gunzipSync(object.bytes))).toBe('3');
    },
  );

  it('is idempotent', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const rows = await versions();
    expect(rows.map((row) => row.status).sort()).toEqual(['current', 'retired']);
    const current = await currentVersion();
    expect(await listTestKeys('media', 'tiles/')).toEqual(expectedKeys(current.version, world));
  });

  it("an interrupted run's warming row is retired", { timeout: RUN_TIMEOUT_MS }, async () => {
    // An id a minute old, so its version can never be the new run's.
    const leftover = await insertTileVersion(getTestDb(), {
      id: idAt(new Date(Date.now() - 60_000)),
    });
    expect(leftover.status).toBe('warming');
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const rows = await versions();
    expect(rows.find((row) => row.id === leftover.id)).toMatchObject({
      status: 'retired',
      retired: true,
      activated: false,
    });
    const current = await currentVersion();
    expect(current.id).not.toBe(leftover.id);
  });

  it('the done line carries a p95 per layer and zoom', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const { version } = await currentVersion();
    const lines = doneLines();
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? {};
    const own = Object.keys(line).filter(
      (name) => !['time', 'level', 'service', 'event', 'job', 'jobId'].includes(name),
    );
    expect(own.sort()).toEqual(['durationMs', 'p95Ms', 'reason', 'tiles', 'total', 'version']);
    expect(line['level']).toBe('info');
    expect(line['version']).toBe(version);
    expect(line['reason']).toBe('score');
    const expected = expectedKeys(version, world);
    expect(line['tiles']).toEqual(countsOf(expected));
    expect(line['total']).toBe(expected.length);
    const p95 = line['p95Ms'] as Record<string, Record<string, unknown>>; // the logged JSON object
    expect(Object.keys(p95).sort()).toEqual(Object.keys(countsOf(expected)).sort());
    for (const [layer, zooms] of Object.entries(countsOf(expected))) {
      expect(Object.keys(p95[layer] ?? {}).sort(), layer).toEqual(Object.keys(zooms).sort());
      for (const value of Object.values(p95[layer] ?? {})) {
        expect(typeof value).toBe('number');
        expect(value as number).toBeGreaterThanOrEqual(0);
      }
    }
    expect(typeof line['durationMs']).toBe('number');
    const raw = captureLogs().lines.map((entry) => entry.raw);
    expect(raw.some((text) => text.includes('tiles/'))).toBe(false);
    // No tile coordinate: no z/x/y path and no `x` or `y` field anywhere.
    expect(raw.some((text) => /\d+\/\d+\/\d+/.test(text))).toBe(false);
    expect(raw.some((text) => /"[xy]":/.test(text))).toBe(false);
  });

  it('pre-warm builds are not counted', { timeout: RUN_TIMEOUT_MS }, async () => {
    expect((await runJob(tilesPrewarmJob, SCORE)).outcome).toBe('completed');
    const rows = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from usage_counters where name = 'tiles.build.day'`,
      'objects',
    );
    expect(rows).toEqual([{ n: 0 }]);
  });

  it('a build runs with JIT off in a read-only transaction', async () => {
    const job = createTilesPrewarmJob({
      zooms: [3],
      // Each tile's bytes are its build transaction's own settings.
      buildSql: () =>
        sql`select convert_to(current_setting('jit') || ' ' || current_setting('transaction_read_only'), 'UTF8') as mvt`,
    });
    const [server] = await getTestDb().execute<{ jit: string }>(
      sql`select current_setting('jit') as jit`,
      'objects',
    );
    expect(server?.jit).toBe('on');
    expect((await runJob(job, SCORE)).outcome).toBe('completed');
    const { version } = await currentVersion();
    const object = await readObject(key(version, 'offices', tileOf(world.labelPoints.federal, 3)));
    expect(new TextDecoder().decode(gunzipSync(object.bytes))).toBe('off on');
  });

  it('the retry path', async () => {
    const media = await getTestBucket('media');
    const result = await runJob(tilesPrewarmJob, SCORE, {
      media: { client: media.client, bucket: `${media.bucket}_gone` },
    });
    expect(result.outcome).toBe('failed');
    const rows = await versions();
    expect(rows.map((row) => row.status)).toEqual(['warming']);
    expect(doneLines()).toEqual([]);
  });

  it('a shutdown mid-run is retried', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runJob(tilesPrewarmJob, SCORE, { signal: controller.signal });
    expect(result.outcome).toBe('failed');
    expect(result.error).toBeInstanceOf(RetryableJobError);
    expect((await versions()).map((row) => row.status)).toEqual(['warming']);
    expect(await listTestKeys('media', 'tiles/')).toEqual([]);
  });

  // Permanent path: none. Every failure of the pre-warm is retried.
});

import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { MAP_LEGEND, legendBucket, tileOf, tilePayBand } from '@citizenrun/shared';
import type { LngLat, LngLatBounds, TileXY } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertTileVersion,
  insertTileWorld,
} from '../testing/index.ts';
import type { TileWorld } from '../testing/index.ts';
import { placeOfficeCounts } from './civic.ts';
import type { OfficeListFilters } from './civic.ts';
import { matchToday } from './map-derived.ts';
import { prepareOverlapRuns, recomputeOverlaps, selectDueOverlaps } from './place-overlaps.ts';
import {
  districtTileFeatures,
  districtTileSql,
  legendBucketSql,
  maskTileFeatures,
  maskTileSql,
  maskUnionFillSql,
  officeTileFeatures,
  officeTileSql,
  payBandSql,
  selectTileIssueIds,
} from './tiles.ts';
import {
  DISTRICT_LEVELS,
  districtBandForZoom,
  maskBandForZoom,
  districtLayer,
  layerShowsZoom,
} from './tiles-layers.ts';
import type { DistrictLevel } from './tiles-layers.ts';

// TEST-tiles: the three builders on the hand-built world, every expected value worked by hand from
// L-map-legend, L-tile-districts, L-tile-offices and L-tile-mask.

type Props = Record<string, unknown>;
type FeatureRow = { id: number; props: Props };

// 2027-03-05 is day 20882; 2027-04-01 is 27 days later.
const CITY_DAY = 20882;
const COUNTY_DAY = 20909;
const NOW = new Date('2027-03-05T18:00:00.000Z');
// A tile and its 64-unit buffer on each side, in MVT units.
const FULL_TILE_AREA = 4224 * 4224;
const TOWNSHIP_DAY = 20850;
const FEDERAL_DAY = 20970;
const NUMBER_ID_FLOOR = 2 ** 50;
const STATE_POINT: LngLat = [-98.75, 39.75];
const WATER: LngLat = [-60.0, 40.5];
const COAST: LngLat = [-100.0, 40.5];
const LAND_BOX: LngLatBounds = [-100.0, 40.0, -99.0, 41.0];

let world: TileWorld;
let issues: string[];

function db() {
  return getTestDb();
}

beforeEach(async () => {
  world = await insertTileWorld(db());
  issues = await selectTileIssueIds(db());
});

async function featureRows(
  features: SQL,
  idColumn: 'tile_id' | 'fid' | 'id',
): Promise<FeatureRow[]> {
  const id = sql.identifier(idColumn);
  const rows = await db().execute<{ id: string; props: Props }>(
    sql`select f.${id}::text as id, jsonb_strip_nulls(to_jsonb(f) - 'geom' - ${idColumn}::text) as props
        from (${features}) f`,
    'objects',
  );
  return rows.map((row) => ({ id: Number(row.id), props: row.props }));
}

function districtRows(level: DistrictLevel, at: LngLat, z: number): Promise<FeatureRow[]> {
  const band = districtBandForZoom(z);
  if (band === null) {
    throw new Error('No band at this zoom.');
  }
  const { x, y } = tileOf(at, z);
  return featureRows(
    districtTileFeatures({ z, x, y, level, band, issues, now: NOW, legend: MAP_LEGEND }),
    'tile_id',
  );
}

function officeRowsAt(tile: TileXY): Promise<FeatureRow[]> {
  return featureRows(officeTileFeatures({ ...tile, issues, now: NOW, legend: MAP_LEGEND }), 'fid');
}

function officeRows(at: LngLat, z: number): Promise<FeatureRow[]> {
  return officeRowsAt(tileOf(at, z));
}

function rowOf(rows: readonly FeatureRow[], id: number): Props {
  const row = rows.find((candidate) => candidate.id === id);
  if (row === undefined) {
    throw new Error('The feature is not in the tile.');
  }
  return row.props;
}

async function mvtLength(statement: SQL): Promise<number> {
  const [row] = await db().execute<{ len: number }>(
    sql`select coalesce(length(t.mvt), 0)::int as len from (${statement}) t`,
    'objects',
  );
  return row?.len ?? 0;
}

// The world's districts under the keys the loaders give them, so that each has its kind.
async function keyTheWorld(): Promise<void> {
  const keys = {
    federal: 'tiger:cd:9901',
    state: 'tiger:state:99',
    county: 'tiger:county:99001',
    township: 'tiger:cousub:9900100001',
    city: 'tiger:place:9900001',
    village: 'tiger:place:9900002',
  } as const;
  for (const [key, sourceKey] of Object.entries(keys)) {
    const { id } = world.districts[key as keyof typeof keys]; // the record's own keys
    await db().execute(sql`update districts set source_key = ${sourceKey} where id = ${id}::uuid`);
  }
}

async function workOverlaps(): Promise<void> {
  await prepareOverlapRuns(db(), 100);
  for (const due of await selectDueOverlaps(db(), 100)) {
    await db().transaction((tx) => recomputeOverlaps(tx, due));
  }
}

async function moveTo(districtId: string, [lng, lat]: LngLat): Promise<void> {
  await db().execute(
    sql`update districts set label_point = st_setsrid(st_makepoint(${lng}::float8, ${lat}::float8), 4326)
        where id = ${districtId}::uuid`,
  );
}

/** The features of every tile that holds a place of the world, each tile once. */
async function rowsAround(z: number): Promise<FeatureRow[]> {
  const points = [...Object.values(world.labelPoints), STATE_POINT];
  const tiles = new Map(
    points.map((point) => [JSON.stringify(tileOf(point, z)), tileOf(point, z)]),
  );
  return (await Promise.all([...tiles.values()].map(officeRowsAt))).flat();
}

const NO_FILTER: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  q: null,
};

/** What the list of a number's place counts. */
async function listTotal(props: Props): Promise<number> {
  const id = String(props['district_id']);
  const rows = await placeOfficeCounts(db(), {
    place: props['kind'] === 'state' ? { state: String(props['st']) } : { id },
    filters: NO_FILTER,
    viewer: { personal: false },
    todayPagoPago: matchToday(NOW),
    now: NOW,
  });
  return rows.reduce((total, row) => total + row.count, 0);
}

// The fixture state's land: one `tiger:state:` district of level state at bands 1 and 2.
async function insertLand(): Promise<void> {
  const jurisdiction = await insertJurisdiction(db(), { kind: 'state', name: 'Fixture State 99' });
  const [w, s, e, n] = LAND_BOX;
  const district = await insertDistrict(db(), {
    level: 'state',
    sourceKey: 'tiger:state:99',
    jurisdictionId: jurisdiction.id,
    wkt: `POLYGON((${String(w)} ${String(s)},${String(e)} ${String(s)},${String(e)} ${String(n)},${String(w)} ${String(n)},${String(w)} ${String(s)}))`,
  });
  await db().execute(
    sql`insert into district_display (district_id, zoom_band, level, geom)
        select d.id, b.band, d.level, st_multi(st_transform(d.geom, 3857))
        from districts d cross join (values (1::smallint), (2::smallint)) as b(band)
        where d.id = ${district.id}::uuid`,
  );
}

/** The box around a display shape, its top edge a zigzag `depth` metres deep with a vertex every `step` metres. */
function zigzagSql(geom: SQL, step: number, depth: number): SQL {
  return sql`(select st_multi(st_makepolygon(st_makeline(array[
                 st_makepoint(b.x0, b.y1), st_makepoint(b.x0, b.y0), st_makepoint(b.x1, b.y0)
               ] || array(
                 select st_makepoint(b.x1 - i * ${step}::float8, b.y1 + (i % 2) * ${depth}::float8)
                 from generate_series(0, floor((b.x1 - b.x0) / ${step}::float8)::int - 1) i order by i
               ) || array[st_makepoint(b.x0, b.y1)])))
             from (select st_xmin(${geom}) x0, st_xmax(${geom}) x1, st_ymin(${geom}) y0, st_ymax(${geom}) y1) b)`;
}

type MaskRow = { id: number; props: Props; area: number | null };

// A version with no tile_versions row and so no stored union.
const UNSTORED_VERSION = 'fixture00000';

/** A new tile version with the covered states' union stored, as the pre-warm stores it (D-929). */
async function storedMaskVersion(states: readonly string[]): Promise<string> {
  const { version } = await insertTileVersion(db());
  await db().execute(maskUnionFillSql({ version, states }));
  return version;
}

/** The mask features of the tile at `at`, built against a new version's stored union, or against `version` when given. */
async function maskRows(
  at: LngLat,
  z: number,
  states: readonly string[],
  version?: string,
): Promise<MaskRow[]> {
  const band = maskBandForZoom(z);
  if (band === null) {
    throw new Error('No mask band at this zoom.');
  }
  const { x, y } = tileOf(at, z);
  const built = version ?? (await storedMaskVersion(states));
  return db().execute<MaskRow>(
    sql`select f.id, jsonb_strip_nulls(to_jsonb(f) - 'geom' - 'id') as props, st_area(f.geom) as area
        from (${maskTileFeatures({ z, x, y, band, version: built, states })}) f`,
    'objects',
  );
}

describe('L-tile-districts', () => {
  it('district features carry the L-tile-districts properties', async () => {
    const rows = await districtRows('county', world.labelPoints.county, 5);
    expect(rowOf(rows, world.districts.county.tileId)).toEqual({
      district_id: world.districts.county.id,
      name: 'Fixture County District',
      kind: 'other',
      st: 'ZZ',
      'n:rent-housing': 1,
      n: 1,
      o: 1,
      e: 1,
      p: 0,
      d: COUNTY_DAY,
      'o:rent-housing': 1,
      'e:rent-housing': 1,
      'p:rent-housing': 0,
      'd:rent-housing': COUNTY_DAY,
    });
  });

  it('a district with only a placeholder office has n and no metric', async () => {
    const rows = await districtRows('local', world.labelPoints.village, 8);
    expect(rowOf(rows, world.districts.village.tileId)).toEqual({
      district_id: world.districts.village.id,
      name: 'Fixture Village District',
      kind: 'other',
      st: 'ZZ',
      n: 1,
    });
  });

  it('a district with no office has n 0', async () => {
    const rows = await districtRows('state', world.labelPoints.county, 5);
    expect(rowOf(rows, world.districts.state.tileId)).toEqual({
      district_id: world.districts.state.id,
      name: 'Fixture State District',
      kind: 'other',
      st: 'ZZ',
      n: 0,
    });
  });

  it('a township office with no scores and per-meeting pay has only its deadline', async () => {
    const rows = await districtRows('local', world.labelPoints.township, 8);
    expect(rowOf(rows, world.districts.township.tileId)).toEqual({
      district_id: world.districts.township.id,
      name: 'Fixture Township District',
      kind: 'other',
      st: 'ZZ',
      n: 1,
      d: 20850,
    });
  });

  it('the city district counts its one live office', async () => {
    const rows = await districtRows('local', world.labelPoints.city, 8);
    expect(rowOf(rows, world.districts.city.tileId)).toEqual({
      district_id: world.districts.city.id,
      name: 'Fixture City District',
      kind: 'other',
      st: 'ZZ',
      'n:wages-workers': 1,
      'n:rent-housing': 1,
      n: 1,
      o: 3,
      e: 3,
      p: 3,
      d: CITY_DAY,
      'o:wages-workers': 3,
      'e:wages-workers': 3,
      'p:wages-workers': 3,
      'd:wages-workers': CITY_DAY,
      'o:rent-housing': 2,
      'e:rent-housing': 3,
      'p:rent-housing': 3,
      'd:rent-housing': CITY_DAY,
    });
  });

  it('features are largest first', async () => {
    const rows = await districtRows('local', world.labelPoints.city, 8);
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(world.districts.township.tileId);
    expect(ids).toContain(world.districts.city.tileId);
    expect(ids.indexOf(world.districts.township.tileId)).toBeLessThan(
      ids.indexOf(world.districts.city.tileId),
    );
  });

  it('an outline is thinned below the last zoom and whole at it', async () => {
    // Teeth of 4 metres: under one unit of a zoom 11 tile (4.8), over one of a zoom 12 tile (2.4).
    await db().execute(
      sql`update district_display dd
          set geom = st_setsrid(${zigzagSql(sql`dd.geom`, 20, 4)}, 3857)
          where district_id = ${world.districts.city.id}::uuid`,
    );
    const vertices = async (z: number): Promise<number> => {
      const { x, y } = tileOf(world.labelPoints.city, z);
      const band = districtBandForZoom(z) ?? 0;
      const tile = { z, x, y, level: 'local', band, issues, now: NOW, legend: MAP_LEGEND } as const;
      const features = districtTileFeatures(tile);
      const [row] = await db().execute<{ n: number }>(
        sql`select st_npoints(f.geom)::int as n from (${features}) f
            where f.tile_id = ${world.districts.city.tileId}`,
        'objects',
      );
      return row?.n ?? 0;
    };
    const thinned = await vertices(11);
    expect(thinned).toBeGreaterThanOrEqual(4);
    expect(thinned).toBeLessThan(20);
    expect(await vertices(12)).toBeGreaterThan(200);
  });

  it('the feature id is tile_id', async () => {
    const first = await districtRows('local', world.labelPoints.city, 8);
    const second = await districtRows('local', world.labelPoints.city, 8);
    expect(first.length).toBeGreaterThan(0);
    for (const row of first) {
      const key = Object.entries(world.districts).find(
        ([, district]) => district.id === row.props['district_id'],
      );
      expect(key?.[1].tileId).toBe(row.id);
    }
    expect(second.map((row) => row.id)).toEqual(first.map((row) => row.id));
    const federal = await districtRows('federal', world.labelPoints.federal, 3);
    expect(rowOf(federal, world.districts.federal.tileId)['district_id']).toBe(
      world.districts.federal.id,
    );
  });

  it('special districts are never a fill', async () => {
    for (const level of DISTRICT_LEVELS) {
      for (let z = 3; z <= 12; z += 1) {
        if (!layerShowsZoom(districtLayer(level), z)) {
          continue;
        }
        const rows = await districtRows(level, world.labelPoints.county, z);
        expect(rows.map((row) => row.props['district_id'])).not.toContain(
          world.districts.special.id,
        );
      }
    }
  });
});

describe('retired offices', () => {
  it('retired offices are in no tile', async () => {
    const seen: Props[] = [];
    for (const level of DISTRICT_LEVELS) {
      for (let z = 3; z <= 12; z += 1) {
        if (layerShowsZoom(districtLayer(level), z)) {
          seen.push(...(await districtRows(level, world.labelPoints.city, z)).map((r) => r.props));
        }
      }
    }
    for (let z = 3; z <= 14; z += 1) {
      seen.push(...(await officeRows(world.labelPoints.city, z)).map((row) => row.props));
    }
    expect(seen.length).toBeGreaterThan(0);
    for (const props of seen) {
      expect(Object.keys(props).filter((key) => key.endsWith(':schools'))).toEqual([]);
    }
    const city = rowOf(await officeRows(world.labelPoints.city, 13), world.districts.city.tileId);
    expect(city['count']).toBe(1);
  });
});

describe('L-tile-offices', () => {
  it('places at zoom 13', async () => {
    const county = rowOf(
      await officeRows(world.labelPoints.county, 13),
      world.districts.county.tileId,
    );
    expect(county).toEqual({
      cluster: false,
      st: 'ZZ',
      district_id: world.districts.county.id,
      level: 'county',
      count: 2,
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
    const city = rowOf(await officeRows(world.labelPoints.city, 13), world.districts.city.tileId);
    expect(city).toEqual({
      cluster: false,
      st: 'ZZ',
      district_id: world.districts.city.id,
      level: 'local',
      count: 1,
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
    const village = rowOf(
      await officeRows(world.labelPoints.village, 13),
      world.districts.village.tileId,
    );
    expect(village).toEqual({
      cluster: false,
      st: 'ZZ',
      district_id: world.districts.village.id,
      level: 'local',
      count: 1,
      top_type: world.offices.village.officeTypeId,
      office_id: world.offices.village.id,
      slug: world.offices.village.slug,
      title: 'Fixture village office',
    });
  });

  it('places at zoom 14 are the same features', async () => {
    const at13 = rowOf(await officeRows(world.labelPoints.city, 13), world.districts.city.tileId);
    const at14 = rowOf(await officeRows(world.labelPoints.city, 14), world.districts.city.tileId);
    expect(at14).toEqual(at13);
  });

  it('the special district counts at the county place', async () => {
    const county = rowOf(
      await officeRows(world.labelPoints.county, 13),
      world.districts.county.tileId,
    );
    expect(county['count']).toBe(2);
    expect(county['top_type']).toBe(world.offices.special.officeTypeId);
    expect(county).not.toHaveProperty('office_id');
  });

  it('every number below zoom 13 is one place with its own total', async () => {
    await keyTheWorld();
    await workOverlaps();
    const only = async (z: number): Promise<Props> => {
      const rows = await officeRows(world.labelPoints.county, z);
      expect(rows, `zoom ${String(z)}`).toHaveLength(1);
      return rows[0]?.props ?? {};
    };
    // The state's five offices: the village's seat still to be named is on no state list.
    for (const z of [3, 4]) {
      expect(await only(z)).toMatchObject({
        cluster: true,
        district_id: world.districts.state.id,
        name: 'Fixture State District',
        level: 'state',
        kind: 'state',
        st: 'ZZ',
        count: 5,
        places: 4,
        expand_zoom: 5,
      });
    }
    // Everything that covers some of the county, the special district it stands in for included.
    for (const z of [5, 6, 7]) {
      expect(await only(z)).toEqual({
        cluster: true,
        district_id: world.districts.county.id,
        name: 'Fixture County District',
        level: 'county',
        kind: 'county',
        st: 'ZZ',
        count: 6,
        places: 5,
        expand_zoom: 8,
        o: 3,
        e: 4,
        p: 4,
        d: TOWNSHIP_DAY,
        'n:rent-housing': 2,
        'o:rent-housing': 2,
        'e:rent-housing': 3,
        'p:rent-housing': 3,
        'd:rent-housing': CITY_DAY,
        'n:climate': 2,
        'o:climate': 2,
        'e:climate': 4,
        'p:climate': 4,
        'd:climate': FEDERAL_DAY,
        'n:wages-workers': 1,
        'o:wages-workers': 3,
        'e:wages-workers': 3,
        'p:wages-workers': 3,
        'd:wages-workers': CITY_DAY,
      });
    }
    for (let z = 8; z <= 12; z += 1) {
      const rows = await rowsAround(z);
      const named = rows.map((row) => [row.props['name'], row.props['kind']]);
      expect(named.sort(), `zoom ${String(z)}`).toEqual([
        ['Fixture City District', 'city'],
        ['Fixture Federal District', 'congress'],
        ['Fixture Township District', 'township'],
        ['Fixture Village District', 'city'],
      ]);
      expect(rows.every((row) => row.props['expand_zoom'] === 13)).toBe(true);
    }
    for (let z = 3; z <= 12; z += 1) {
      for (const { id, props } of await rowsAround(z)) {
        expect(props['count'], `zoom ${String(z)}`).toBe(await listTotal(props));
        expect(id).toBeGreaterThanOrEqual(NUMBER_ID_FLOOR);
        expect(Number.isSafeInteger(id)).toBe(true);
      }
    }
  });

  it('a number is in one tile, also on the edge between two', async () => {
    await keyTheWorld();
    await workOverlaps();
    // The corner of four tiles at every zoom from 3 on.
    await moveTo(world.districts.state.id, [-90, 0]);
    await moveTo(world.districts.county.id, [-90, 0]);
    await moveTo(world.districts.city.id, [-90, 0]);
    for (const [z, key] of [
      [4, 'state'],
      [6, 'county'],
      [9, 'city'],
    ] as const) {
      const at = tileOf([-90, 0], z);
      const around = [0, -1].flatMap((dx) =>
        [0, -1].map((dy) => officeRowsAt({ z, x: at.x + dx, y: at.y + dy })),
      );
      const rows = (await Promise.all(around)).flat();
      const found = rows.filter((row) => row.props['district_id'] === world.districts[key].id);
      expect(found, key).toHaveLength(1);
    }
  });

  it('of the places in one cell the largest has the number', async () => {
    await keyTheWorld();
    await workOverlaps();
    const { city, village } = world.districts;
    await moveTo(village.id, world.labelPoints.city);
    const shown = async (): Promise<unknown[]> =>
      (await officeRows(world.labelPoints.city, 12)).map((row) => row.props['district_id']);
    const more = async (districtId: string): Promise<void> => {
      for (let at = 0; at < 2; at += 1) {
        await insertOffice(db(), { districtId, state: 'ZZ' });
      }
    };
    await more(village.id);
    expect(await shown()).toEqual([village.id]);
    await more(city.id);
    await more(city.id);
    expect(await shown()).toEqual([city.id]);
    // A district that is no city, township or county never takes the cell from one.
    await moveTo(world.districts.federal.id, world.labelPoints.city);
    for (let at = 0; at < 4; at += 1) {
      await more(world.districts.federal.id);
    }
    expect(await shown()).toEqual([city.id]);
    await db().execute(
      sql`update offices set retired_at = now() where district_id in (${city.id}::uuid, ${village.id}::uuid)`,
    );
    expect(await shown()).toEqual([world.districts.federal.id]);
  });

  it('a city in no county has its number among the counties', async () => {
    await keyTheWorld();
    await moveTo(world.districts.village.id, [-90, 35]);
    const at: LngLat = [-90, 35];
    // Nothing is known of what overlaps it yet.
    expect(await officeRows(at, 6)).toEqual([]);
    await workOverlaps();
    expect(await officeRows(at, 6)).toEqual([]);
    // Without the county nothing takes its place.
    await db().execute(
      sql`update districts set retired_at = now() where id = ${world.districts.county.id}::uuid`,
    );
    for (const z of [5, 6, 7]) {
      const [row, ...others] = await officeRows(at, z);
      expect(others).toEqual([]);
      expect(row?.props).toMatchObject({
        district_id: world.districts.village.id,
        kind: 'city',
        expand_zoom: 13,
      });
      expect(row?.props['count']).toBe(await listTotal(row?.props ?? {}));
    }
    expect(await officeRows(at, 4)).toEqual([]);
  });

  it('a county with no city or township that holds offices keeps its number', async () => {
    await keyTheWorld();
    await workOverlaps();
    const at = world.labelPoints.county;
    const { city, township, village, county } = world.districts;
    await db().execute(
      sql`update offices set retired_at = now()
          where district_id in (${city.id}::uuid, ${township.id}::uuid, ${village.id}::uuid)`,
    );
    for (let z = 8; z <= 12; z += 1) {
      const rows = await officeRows(at, z);
      expect(rows.map((row) => row.props['district_id'])).toEqual([county.id]);
      expect(rows[0]?.props).toMatchObject({ count: 3, expand_zoom: 13 });
    }
  });

  it('deadlines are day numbers', async () => {
    const city = rowOf(await officeRows(world.labelPoints.city, 13), world.districts.city.tileId);
    expect(city['d']).toBe(CITY_DAY);
  });

  it('opportunity matches the legend', async () => {
    const city = rowOf(await officeRows(world.labelPoints.city, 13), world.districts.city.tileId);
    // least(100, 100 * (0.9 * 3 / 3) * 0.9) * 60 / 100 = 48.6, at or above 30 and below 50.
    expect(city['o:wages-workers']).toBe(3);
  });

  it('issue ids are checked', () => {
    const tile = tileOf(world.labelPoints.city, 13);
    expect(() =>
      officeTileFeatures({ ...tile, issues: ['Bad Id'], now: NOW, legend: MAP_LEGEND }),
    ).toThrow(RangeError);
    expect(() =>
      districtTileFeatures({
        ...tile,
        level: 'local',
        band: 3,
        issues: ['climate', 'x"; drop'],
        now: NOW,
        legend: MAP_LEGEND,
      }),
    ).toThrow(RangeError);
  });
});

describe('the legend in SQL', () => {
  it('pay band SQL matches the legend', async () => {
    const pairs: readonly [number | null, string | null][] = [
      [0, 'salary'],
      [999_999, 'salary'],
      [1_000_000, 'salary'],
      [4_000_000, 'salary'],
      [7_999_999, 'salary'],
      [8_000_000, 'salary'],
      [null, 'none'],
      [null, 'per_meeting'],
      [null, null],
    ];
    for (const [cents, kind] of pairs) {
      const [row] = await db().execute<{ band: number | null }>(
        sql`select ${payBandSql(sql`${cents}::bigint`, sql`${kind}::text`, MAP_LEGEND.payBandsCents)} as band`,
        'objects',
      );
      expect(row?.band, `${String(cents)} ${String(kind)}`).toBe(tilePayBand(cents, kind));
    }
  });

  it('bucket SQL matches the legend', async () => {
    const cases: readonly [number | null, 'opportunity' | 'ease'][] = [
      [4.999, 'opportunity'],
      [5, 'opportunity'],
      [15, 'opportunity'],
      [30, 'opportunity'],
      [50, 'opportunity'],
      [100, 'opportunity'],
      [null, 'opportunity'],
      [19.99, 'ease'],
      [20, 'ease'],
      [80, 'ease'],
    ];
    for (const [value, metric] of cases) {
      const thresholds = MAP_LEGEND[metric];
      const [row] = await db().execute<{ bucket: number | null }>(
        sql`select ${legendBucketSql(sql`${value}::float8`, thresholds)} as bucket`,
        'objects',
      );
      expect(row?.bucket, `${String(value)} ${metric}`).toBe(legendBucket(value, thresholds));
    }
  });
});

describe('L-tile-mask', () => {
  it('mask over land, open water and a coast', async () => {
    await insertLand();
    const land = await maskRows(world.labelPoints.county, 10, ['ZZ']);
    expect(land.filter((row) => row.area !== null)).toEqual([]);
    const water = await maskRows(WATER, 8, ['ZZ']);
    expect(water).toEqual([{ id: 1, props: {}, area: FULL_TILE_AREA }]);
    const coast = await maskRows(COAST, 8, ['ZZ']);
    expect(coast).toHaveLength(1);
    expect(coast[0]?.id).toBe(1);
    expect(coast[0]?.props).toEqual({});
    expect(coast[0]?.area).toBeGreaterThan(0);
    expect(coast[0]?.area).toBeLessThan(FULL_TILE_AREA);
  });

  it('the land of a state that is not covered is not cut out', async () => {
    await insertLand();
    const rows = await maskRows(world.labelPoints.county, 10, ['NC']);
    expect(rows).toEqual([{ id: 1, props: {}, area: FULL_TILE_AREA }]);
  });

  it('the mask with no covered state is the whole tile', async () => {
    await insertLand();
    const rows = await maskRows(world.labelPoints.county, 10, []);
    expect(rows).toEqual([{ id: 1, props: {}, area: FULL_TILE_AREA }]);
  });

  it('the union is stored per version at each mask band', async () => {
    await insertLand();
    const covered = await storedMaskVersion(['ZZ']);
    const none = await storedMaskVersion([]);
    const rows = await db().execute<{ version: string; band: number; kind: string | null }>(
      sql`select version, band, st_geometrytype(geom) as kind from tile_mask_unions
          where version in (${covered}::text, ${none}::text) order by version = ${none}::text, band`,
      'objects',
    );
    expect(rows).toEqual([
      { version: covered, band: 0, kind: 'ST_MultiPolygon' },
      { version: covered, band: 1, kind: 'ST_MultiPolygon' },
      { version: covered, band: 2, kind: 'ST_MultiPolygon' },
      { version: none, band: 0, kind: null },
      { version: none, band: 1, kind: null },
      { version: none, band: 2, kind: null },
    ]);
    // A second fill of the same version replaces its rows.
    await db().execute(maskUnionFillSql({ version: covered, states: [] }));
    const [after] = await db().execute<{ n: number }>(
      sql`select count(*)::int as n from tile_mask_unions where version = ${covered}::text and geom is null`,
      'objects',
    );
    expect(after?.n).toBe(3);
  });

  it('zooms 3 and 4 are cut from a thinner union that is still valid', async () => {
    await insertLand();
    // Teeth of 300 metres: under one unit of a zoom 4 tile (611).
    await db().execute(
      sql`update district_display dd
          set geom = st_setsrid(${zigzagSql(sql`dd.geom`, 500, 300)}, 3857)
          where dd.level = 'state' and dd.district_id in
            (select id from districts where source_key = 'tiger:state:99')`,
    );
    const version = await storedMaskVersion(['ZZ']);
    const [union] = await db().execute<{ thinner: boolean; valid: boolean; moved: number }>(
      sql`select st_npoints(a.geom) * 10 < st_npoints(b.geom) as thinner, st_isvalid(a.geom) as valid,
                 st_hausdorffdistance(a.geom, b.geom)::float8 as moved
          from tile_mask_unions a join tile_mask_unions b on b.version = a.version and b.band = 1
          where a.version = ${version}::text and a.band = 0`,
      'objects',
    );
    expect(union?.thinner).toBe(true);
    expect(union?.valid).toBe(true);
    expect(union?.moved).toBeLessThan(612);
    const [coast] = await maskRows(COAST, 4, ['ZZ'], version);
    expect(coast?.area).toBeGreaterThan(0);
    expect(coast?.area).toBeLessThan(FULL_TILE_AREA);
  });

  it('the mask is cut from the stored union, not from the land as it is now', async () => {
    await insertLand();
    const version = await storedMaskVersion(['ZZ']);
    await db().execute(sql`delete from district_display where level = 'state'`);
    expect(await maskRows(world.labelPoints.county, 10, ['ZZ'], version)).toEqual([
      { id: 1, props: {}, area: null },
    ]);
    // With no stored union the land is read as it is now: none is left.
    expect(await maskRows(world.labelPoints.county, 10, ['ZZ'], UNSTORED_VERSION)).toEqual([
      { id: 1, props: {}, area: FULL_TILE_AREA },
    ]);
  });

  it('a version with no stored union takes the union of the tile land', async () => {
    await insertLand();
    for (const [at, z] of [
      [world.labelPoints.county, 10],
      [WATER, 8],
      [COAST, 8],
      [COAST, 5],
      [COAST, 4],
    ] as const) {
      expect(await maskRows(at, z, ['ZZ'], UNSTORED_VERSION), String(z)).toEqual(
        await maskRows(at, z, ['ZZ']),
      );
    }
  });
});

describe('the nation', () => {
  it('no feature for nation:US, no US office in a pin, and each once in every number', async () => {
    const at: LngLat[] = [world.labelPoints.federal, world.labelPoints.county];
    await keyTheWorld();
    await workOverlaps();
    const pinsBefore: FeatureRow[][] = [];
    for (const point of at) {
      for (const z of [13, 14]) {
        pinsBefore.push(await officeRows(point, z));
      }
    }
    const stateBefore = (await officeRows(world.labelPoints.county, 4))[0]?.props['count'];
    const countyBefore = (await officeRows(world.labelPoints.county, 6))[0]?.props['count'];

    // The nation's district over the whole world, every band, with the two national offices on it,
    // and a third US office on a drawn district, so each of the two rules is tested alone.
    const nation = await insertJurisdiction(db(), {
      kind: 'nation',
      name: 'Fixture Nation',
      state: 'US',
      timezone: null,
    });
    const [w, s, e, n] = [-102.0, 38.0, -97.0, 42.0];
    const nationDistrict = await insertDistrict(db(), {
      level: 'federal',
      sourceKey: 'nation:US',
      jurisdictionId: nation.id,
      wkt: `POLYGON((${String(w)} ${String(s)},${String(e)} ${String(s)},${String(e)} ${String(n)},${String(w)} ${String(n)},${String(w)} ${String(s)}))`,
    });
    await db().execute(
      sql`insert into district_display (district_id, zoom_band, level, geom)
          select d.id, b.band, d.level, st_multi(st_transform(d.geom, 3857))
          from districts d cross join (values (0::smallint), (1::smallint), (2::smallint)) as b(band)
          where d.id = ${nationDistrict.id}::uuid`,
    );
    for (const officeTypeId of ['us-president', 'us-vice-president']) {
      await insertOffice(db(), {
        jurisdictionId: nation.id,
        districtId: nationDistrict.id,
        officeTypeId,
        state: 'US',
      });
    }
    await insertOffice(db(), {
      jurisdictionId: nation.id,
      districtId: world.districts.county.id,
      officeTypeId: 'us-president',
      state: 'US',
    });
    const [label] = await db().execute<{ lng: number; lat: number }>(
      sql`select st_x(label_point) as lng, st_y(label_point) as lat from districts
          where id = ${nationDistrict.id}::uuid`,
      'objects',
    );
    if (label === undefined) {
      throw new Error('No nation district.');
    }

    for (const level of DISTRICT_LEVELS) {
      for (let z = 3; z <= 12; z += 1) {
        if (!layerShowsZoom(districtLayer(level), z)) {
          continue;
        }
        for (const point of [...at, [label.lng, label.lat] as LngLat]) {
          const rows = await districtRows(level, point, z);
          expect(rows.map((row) => row.props['district_id'])).not.toContain(nationDistrict.id);
        }
      }
    }
    const pinsAfter: FeatureRow[][] = [];
    for (const point of at) {
      for (const z of [13, 14]) {
        pinsAfter.push(await officeRows(point, z));
      }
    }
    expect(pinsAfter).toEqual(pinsBefore);
    for (let z = 3; z <= 14; z += 1) {
      const rows = await officeRows([label.lng, label.lat], z);
      expect(rows.map((row) => row.props['district_id'])).not.toContain(nationDistrict.id);
    }
    const stateAfter = (await officeRows(world.labelPoints.county, 4))[0]?.props['count'];
    const countyAfter = (await officeRows(world.labelPoints.county, 6))[0]?.props['count'];
    expect([stateBefore, countyBefore]).toEqual([5, 6]);
    expect([stateAfter, countyAfter]).toEqual([8, 9]);
    for (let z = 3; z <= 12; z += 1) {
      for (const { props } of await rowsAround(z)) {
        expect(props['count'], `zoom ${String(z)}`).toBe(await listTotal(props));
      }
    }
    // The county district's own fill still counts only its own office.
    const county = await districtRows('county', world.labelPoints.county, 5);
    expect(rowOf(county, world.districts.county.tileId)['n']).toBe(1);
  });
});

describe('the builders', () => {
  it('the builders return bytes', async () => {
    await insertLand();
    const county = tileOf(world.labelPoints.county, 5);
    const away = tileOf([world.labelPoints.county[0] + 60, world.labelPoints.county[1]], 5);
    const districtAt = (tile: TileXY) =>
      districtTileSql({ ...tile, level: 'county', band: 1, issues, now: NOW, legend: MAP_LEGEND });
    const officeAt = (tile: TileXY) =>
      officeTileSql({ ...tile, issues, now: NOW, legend: MAP_LEGEND });
    expect(await mvtLength(districtAt(county))).toBeGreaterThan(0);
    expect(await mvtLength(districtAt(away))).toBe(0);
    expect(await mvtLength(officeAt(tileOf(world.labelPoints.county, 13)))).toBeGreaterThan(0);
    expect(await mvtLength(officeAt(away))).toBe(0);
    const water = tileOf(WATER, 8);
    const land = tileOf(world.labelPoints.county, 10);
    const version = await storedMaskVersion(['ZZ']);
    const maskAt = (tile: TileXY) => maskTileSql({ ...tile, band: 2, version, states: ['ZZ'] });
    expect(await mvtLength(maskAt(water))).toBeGreaterThan(0);
    expect(await mvtLength(maskAt(land))).toBe(0);
  });
});

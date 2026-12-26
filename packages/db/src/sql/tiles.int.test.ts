import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  MAP_LEGEND,
  cellOf,
  clusterExpandZoom,
  clusterFeatureId,
  legendBucket,
  tileOf,
  tilePayBand,
} from '@citizenrun/shared';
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
const CLUSTER_ID_FLOOR = 2 ** 50;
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

function children(parent: TileXY): TileXY[] {
  const z = parent.z + 1;
  return [
    { z, x: 2 * parent.x, y: 2 * parent.y },
    { z, x: 2 * parent.x + 1, y: 2 * parent.y },
    { z, x: 2 * parent.x, y: 2 * parent.y + 1 },
    { z, x: 2 * parent.x + 1, y: 2 * parent.y + 1 },
  ];
}

function sumOf(rows: readonly FeatureRow[], key: string): number {
  return rows.reduce((total, row) => {
    const value = row.props[key];
    return total + (typeof value === 'number' ? value : 0);
  }, 0);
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

  it('clusters below zoom 13', async () => {
    const z = 5;
    const points = Object.values(world.labelPoints);
    const tile = tileOf(world.labelPoints.county, z);
    for (const point of points) {
      expect(tileOf(point, z)).toEqual(tile);
    }
    // Offices at each place by hand: the county place holds its own and the special district's.
    const officesAt: readonly [LngLat, number][] = [
      [world.labelPoints.federal, 1],
      [world.labelPoints.county, 2],
      [world.labelPoints.township, 1],
      [world.labelPoints.city, 1],
      [world.labelPoints.village, 1],
    ];
    const expected = new Map<number, { count: number; places: number }>();
    for (const [point, offices] of officesAt) {
      const { cx, cy } = cellOf(point, z);
      const id = clusterFeatureId(z, cx, cy);
      const cell = expected.get(id) ?? { count: 0, places: 0 };
      expected.set(id, { count: cell.count + offices, places: cell.places + 1 });
    }
    const rows = await officeRowsAt(tile);
    expect(rows.map((row) => row.id).sort((a, b) => a - b)).toEqual(
      [...expected.keys()].sort((a, b) => a - b),
    );
    const tileIds = Object.values(world.districts).map((district) => district.tileId);
    for (const row of rows) {
      const cell = expected.get(row.id);
      expect(row.props['cluster']).toBe(true);
      expect(row.props['count']).toBe(cell?.count);
      expect(row.props['places']).toBe(cell?.places);
      expect(row.props['expand_zoom']).toBe(clusterExpandZoom(z, cell?.places ?? 0));
      expect(row.id).toBeGreaterThanOrEqual(CLUSTER_ID_FLOOR);
      expect(tileIds).not.toContain(row.id);
    }
  });

  it("a parent's counts are the sum of its children's", async () => {
    const parent = tileOf(world.labelPoints.city, 8);
    const parentRows = await officeRowsAt(parent);
    const childRows = (await Promise.all(children(parent).map(officeRowsAt))).flat();
    expect(sumOf(parentRows, 'count')).toBeGreaterThan(0);
    expect(sumOf(childRows, 'count')).toBe(sumOf(parentRows, 'count'));
    expect(sumOf(parentRows, 'n:rent-housing')).toBeGreaterThan(0);
    expect(sumOf(childRows, 'n:rent-housing')).toBe(sumOf(parentRows, 'n:rent-housing'));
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
  it('no feature for nation:US, and no US office in any place or cluster', async () => {
    const at: LngLat[] = [world.labelPoints.federal, world.labelPoints.county];
    const officesBefore: FeatureRow[][] = [];
    for (const point of at) {
      for (let z = 3; z <= 14; z += 1) {
        officesBefore.push(await officeRows(point, z));
      }
    }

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
    const officesAfter: FeatureRow[][] = [];
    for (const point of at) {
      for (let z = 3; z <= 14; z += 1) {
        officesAfter.push(await officeRows(point, z));
      }
    }
    expect(officesAfter).toEqual(officesBefore);
    for (let z = 13; z <= 14; z += 1) {
      const rows = await officeRows([label.lng, label.lat], z);
      expect(rows.map((row) => row.props['district_id'])).not.toContain(nationDistrict.id);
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
    expect(await mvtLength(officeAt(county))).toBeGreaterThan(0);
    expect(await mvtLength(officeAt(away))).toBe(0);
    const water = tileOf(WATER, 8);
    const land = tileOf(world.labelPoints.county, 10);
    const version = await storedMaskVersion(['ZZ']);
    const maskAt = (tile: TileXY) => maskTileSql({ ...tile, band: 2, version, states: ['ZZ'] });
    expect(await mvtLength(maskAt(water))).toBeGreaterThan(0);
    expect(await mvtLength(maskAt(land))).toBe(0);
  });
});

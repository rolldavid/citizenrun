import type { Db, Tx } from '@citizenrun/db';
import { roundHalfAwayFromZero } from '@citizenrun/shared';
import type { Level, LocationState, ViewerDistrict } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { certainSql } from '../geo/held-districts.ts';
import type { HeldDistrict } from '../geo/held-districts.ts';

// Coordinates leave the API at six decimals (about 0.1 metre).
const COORDINATE_DECIMALS = 6;

// The reveal's tie order (ViewerDistrict): local, county, special, state, federal.
const LEVEL_ORDER: Readonly<Record<Level, number>> = {
  local: 0,
  county: 1,
  special: 2,
  state: 3,
  federal: 4,
};

function sixDecimals(value: number): number {
  return roundHalfAwayFromZero(value, COORDINATE_DECIMALS);
}

/** How closely a place is known: the point of an address or of a device, or only its surroundings. */
export type Precision = 'exact' | 'approx' | null;

// The districts that hold every place in their state: the state's own, and the only seat in Congress
// of a state that has one (a GEOID ending in 00, or in 98 for a delegate).
const WHOLE_STATE = /^tiger:(state:[0-9]{2}|cd:[0-9]{2}(00|98))$/;

/**
 * Whether a district is certainly the person's own. Of a ZIP code that was measured, one that holds
 * all of it is (D-1233). Any other approximate point (the centre of a ZIP code, a device's rough
 * position) says only which districts are there: the person can live across any line inside the state
 * (D-1220).
 */
function isCertain(
  district: { sourceKey: string; geometryQuality: string; certain: boolean | null },
  precision: Precision,
): boolean {
  return (
    district.geometryQuality === 'exact' &&
    (precision !== 'approx' || (district.certain ?? WHOLE_STATE.test(district.sourceKey)))
  );
}

/**
 * The order in which a district `d` of jurisdiction `j` gives a place its name: the smallest local one,
 * else the county. Of a ZIP code the town or township with the largest part of it comes first.
 */
export function placeNameOrder(rank: SQL): SQL {
  return sql`(d.level = 'local') desc,
             (${rank} is null or d.source_key ~ '^tiger:(place|cousub|concity):') desc,
             ${rank} asc nulls last, st_area(d.geom) asc nulls last, d.id`;
}

/** Live, non-placeholder offices of the given exact districts (E-ME-13 step 7). */
export async function countOfficesInDistricts(
  db: Db | Tx,
  exactIds: readonly string[],
): Promise<number> {
  if (exactIds.length === 0) {
    return 0;
  }
  // index: offices_district
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from offices
        where district_id = any(${sql.param([...exactIds])}::uuid[])
          and retired_at is null and not placeholder`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

type ViewerDistrictRow = {
  id: string;
  source_key: string;
  tile_id: number | string;
  name: string;
  level: Level;
  geometry_quality: ViewerDistrict['district']['geometryQuality'];
  outline_svg: string | null;
  outline_bbox: number[] | null;
  label_x: number | null;
  label_y: number | null;
};

function outlineOf(row: ViewerDistrictRow): ViewerDistrict['outline'] {
  const bbox = row.outline_bbox;
  if (row.outline_svg === null || bbox === null) {
    return null;
  }
  const [minX, minY, maxX, maxY] = bbox;
  if (minX === undefined || minY === undefined || maxX === undefined || maxY === undefined) {
    return null;
  }
  return { svg: row.outline_svg, bbox: [minX, minY, maxX, maxY] };
}

function compareNames(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/**
 * ViewerDistrict of each district, `approximate` where it is not certainly the person's: the certain
 * ones first, then by level local, county, special, state, federal, then the largest part of a measured
 * ZIP code first, then name, then id.
 */
export async function viewerDistricts(
  db: Db | Tx,
  held: readonly HeldDistrict[],
  precision: Precision,
): Promise<ViewerDistrict[]> {
  if (held.length === 0) {
    return [];
  }
  // Geometry never leaves SQL beyond the label point's two numbers (D-235). index: districts_pkey
  const rows = await db.execute<ViewerDistrictRow>(
    sql`select d.id, d.source_key, d.tile_id, d.name, d.level, d.geometry_quality, d.outline_svg, d.outline_bbox,
               st_x(d.label_point) as label_x, st_y(d.label_point) as label_y
        from districts d
        where d.id = any(${sql.param(held.map((district) => district.id))}::uuid[])`,
    'objects',
  );
  const known = new Map(held.map((district) => [district.id, district]));
  const rankOf = (id: string): number => known.get(id)?.rank ?? Number.MAX_SAFE_INTEGER;
  const districts = rows.map((row): ViewerDistrict => {
    const approximate = !isCertain(
      {
        sourceKey: row.source_key,
        geometryQuality: row.geometry_quality,
        certain: known.get(row.id)?.certain ?? null,
      },
      precision,
    );
    return {
      district: {
        id: row.id,
        tileId: Number(row.tile_id),
        name: row.name,
        level: row.level,
        geometryQuality: row.geometry_quality,
      },
      approximate,
      outline: outlineOf(row),
      labelPoint:
        row.label_x === null || row.label_y === null
          ? null
          : [sixDecimals(row.label_x), sixDecimals(row.label_y)],
    };
  });
  return districts.sort(
    (a, b) =>
      Number(a.approximate) - Number(b.approximate) ||
      LEVEL_ORDER[a.district.level] - LEVEL_ORDER[b.district.level] ||
      rankOf(a.district.id) - rankOf(b.district.id) ||
      compareNames(a.district.name, b.district.name) ||
      compareNames(a.district.id, b.district.id),
  );
}

/** Me.location of one user (E-ME-01 step 3, D-529). */
export async function loadLocationState(
  db: Db | Tx,
  input: {
    userId: string;
    locationPrecision: 'exact' | 'approx' | null;
    districtsStaleAt: Date | null;
  },
): Promise<LocationState> {
  const { userId } = input;
  // index: user_districts_pkey
  const counted = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from user_districts where user_id = ${userId}`,
    'objects',
  );
  const districtCount = counted[0]?.n ?? 0;
  if (districtCount === 0) {
    return {
      isSet: false,
      precision: input.locationPrecision,
      districtCount: 0,
      bbox: null,
      placeName: null,
      officeCount: 0,
      needsConfirmation: input.districtsStaleAt !== null,
    };
  }
  // Geometry never leaves SQL beyond the four numbers of the extent (D-235). index: user_districts_pkey
  const extent = await db.execute<{
    west: number | null;
    south: number | null;
    east: number | null;
    north: number | null;
  }>(
    sql`select st_xmin(e) as west, st_ymin(e) as south, st_xmax(e) as east, st_ymax(e) as north
        from (select st_extent(d.geom) as e
              from user_districts ud
              join districts d on d.id = ud.district_id
              where ud.user_id = ${userId} and d.geom is not null) x`,
    'objects',
  );
  const box = extent[0];
  const bbox: LocationState['bbox'] =
    box === undefined ||
    box.west === null ||
    box.south === null ||
    box.east === null ||
    box.north === null
      ? null
      : [
          sixDecimals(box.west),
          sixDecimals(box.south),
          sixDecimals(box.east),
          sixDecimals(box.north),
        ];
  // index: user_districts_pkey
  const place = await db.execute<{ name: string }>(
    sql`select j.name
        from user_districts ud
        join districts d on d.id = ud.district_id
        join jurisdictions j on j.id = d.jurisdiction_id
        where ud.user_id = ${userId}
          and d.geometry_quality = 'exact'
          and d.retired_at is null
          and d.level in ('local', 'county')
        order by ${placeNameOrder(sql`ud.share_rank`)}
        limit 1`,
    'objects',
  );
  // index: user_districts_pkey
  const rows = await db.execute<{
    id: string;
    sourceKey: string;
    geometryQuality: string;
    certain: boolean | null;
  }>(
    sql`select d.id, d.source_key as "sourceKey", d.geometry_quality as "geometryQuality",
               ${certainSql} as certain
        from user_districts ud
        join districts d on d.id = ud.district_id
        where ud.user_id = ${userId}`,
    'objects',
  );
  return {
    isSet: true,
    precision: input.locationPrecision,
    districtCount,
    bbox,
    placeName: place[0]?.name ?? null,
    officeCount: await countOfficesInDistricts(
      db,
      rows.filter((row) => isCertain(row, input.locationPrecision)).map((row) => row.id),
    ),
    needsConfirmation: input.districtsStaleAt !== null,
  };
}

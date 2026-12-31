import { lookupDistrictsAtPoint } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { ZipPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { countOfficesInDistricts, placeNameOrder, viewerDistricts } from '../me/location-state.ts';
import { measuredDistricts, withCentre } from './held-districts.ts';
import type { HeldDistrict } from './held-districts.ts';

// A typed ZIP code as districts (D-1088), from our own ZIP centroids and boundaries, with no
// outbound call. The code is a bound parameter for one request: never stored, logged or answered.

const COORDINATE_DECIMALS = 6;

/**
 * The state of a ZIP code's centre, and its districts: the ones its area lies in, where it was measured
 * (D-1233), and the ones at its centre.
 */
export type ZipHome = { state: string; districtIds: string[] };
type MeasuredHome = { state: string; held: HeldDistrict[] };

/** The centre of a ZIP code and its state; null for one we hold none for. */
export async function zipCentre(
  db: Db,
  zip: string,
): Promise<{ state: string; lat: number; lng: number } | null> {
  // index: zip_centroids_pkey
  const rows = await db.execute<{ state: string; lat: number; lng: number }>(
    sql`select state::text as state, st_y(point) as lat, st_x(point) as lng
        from zip_centroids where zip = ${zip}`,
    'objects',
  );
  return rows[0] ?? null;
}

async function measuredHome(db: Db, zip: string): Promise<MeasuredHome> {
  const row = await zipCentre(db, zip);
  if (row === null) {
    throw new ApiError('invalid_request', { fields: { zip: 'invalid_value' } });
  }
  const districts = await lookupDistrictsAtPoint(db, { lng: row.lng, lat: row.lat });
  return {
    state: row.state,
    held: withCentre(
      await measuredDistricts(db, zip),
      districts.map((district) => district.id),
    ),
  };
}

/** The home of a ZIP code; one we hold no centre for is 400 on the field `zip`. */
export async function zipHome(db: Db, zip: string): Promise<ZipHome> {
  const { state, held } = await measuredHome(db, zip);
  return { state, districtIds: held.map((district) => district.id) };
}

function sixDecimals(value: number): number {
  return roundHalfAwayFromZero(value, COORDINATE_DECIMALS);
}

type AreaRow = {
  west: number | null;
  south: number | null;
  east: number | null;
  north: number | null;
  placeName: string | null;
};

/** The districts' extent and the name of the place, as Me.location has them. */
async function areaOf(db: Db, held: readonly HeldDistrict[]): Promise<AreaRow | undefined> {
  // Geometry never leaves SQL beyond the four numbers of the extent (D-235). index: districts_pkey
  const rows = await db.execute<AreaRow>(
    sql`with home as (
          select h.id, h.rank
          from unnest(${sql.param(held.map((district) => district.id))}::uuid[],
                      ${sql.param(held.map((district) => district.rank))}::int[]) as h (id, rank)
        ), box as (
          select st_extent(d.geom) as e
          from home h join districts d on d.id = h.id where d.geom is not null
        )
        select st_xmin(e) as west, st_ymin(e) as south, st_xmax(e) as east, st_ymax(e) as north,
               (select j.name
                from home h
                join districts d on d.id = h.id
                join jurisdictions j on j.id = d.jurisdiction_id
                where d.geometry_quality = 'exact' and d.level in ('local', 'county')
                order by ${placeNameOrder(sql`h.rank`)}
                limit 1) as "placeName"
        from box`,
    'objects',
  );
  return rows[0];
}

/** E-GEO-02: what the app shows of a ZIP code before it opens the list. */
export async function lookupZip(db: Db, zip: string): Promise<ZipPlace> {
  const home = await measuredHome(db, zip);
  const districts = await viewerDistricts(db, home.held, 'approx');
  const area = await areaOf(db, home.held);
  const certainIds = districts.filter((row) => !row.approximate).map((row) => row.district.id);
  const bbox: ZipPlace['bbox'] =
    area === undefined ||
    area.west === null ||
    area.south === null ||
    area.east === null ||
    area.north === null
      ? null
      : [
          sixDecimals(area.west),
          sixDecimals(area.south),
          sixDecimals(area.east),
          sixDecimals(area.north),
        ];
  return {
    state: home.state,
    placeName: area?.placeName ?? null,
    districts,
    bbox,
    officeCount: await countOfficesInDistricts(db, certainIds),
    precision: 'approx',
  };
}

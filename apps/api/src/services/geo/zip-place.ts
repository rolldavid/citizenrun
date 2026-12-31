import { lookupDistrictsAtPoint } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { ZipPlace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { countOfficesInDistricts, viewerDistricts } from '../me/location-state.ts';

// A typed ZIP code as districts (D-1088), from our own ZIP centroids and boundaries, with no
// outbound call. The code is a bound parameter for one request: never stored, logged or answered.

const COORDINATE_DECIMALS = 6;

/** The state and the districts at the centre of a ZIP code. */
export type ZipHome = { state: string; districtIds: string[] };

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

/** The home of a ZIP code; one we hold no centre for is 400 on the field `zip`. */
export async function zipHome(db: Db, zip: string): Promise<ZipHome> {
  const row = await zipCentre(db, zip);
  if (row === null) {
    throw new ApiError('invalid_request', { fields: { zip: 'invalid_value' } });
  }
  const districts = await lookupDistrictsAtPoint(db, { lng: row.lng, lat: row.lat });
  return { state: row.state, districtIds: districts.map((district) => district.id) };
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

/** The districts' extent and the smallest city, township or county among them, as Me.location names a place. */
async function areaOf(db: Db, ids: readonly string[]): Promise<AreaRow | undefined> {
  // Geometry never leaves SQL beyond the four numbers of the extent (D-235). index: districts_pkey
  const rows = await db.execute<AreaRow>(
    sql`with home as (
          select d.id, d.geom, d.level, d.geometry_quality, d.jurisdiction_id
          from districts d where d.id = any(${sql.param([...ids])}::uuid[])
        ), box as (
          select st_extent(geom) as e from home where geom is not null
        )
        select st_xmin(e) as west, st_ymin(e) as south, st_xmax(e) as east, st_ymax(e) as north,
               (select j.name from home h join jurisdictions j on j.id = h.jurisdiction_id
                where h.geometry_quality = 'exact' and h.level in ('local', 'county')
                order by (h.level = 'local') desc, st_area(h.geom) asc nulls last, h.id
                limit 1) as "placeName"
        from box`,
    'objects',
  );
  return rows[0];
}

/** E-GEO-02: what the app shows of a ZIP code before it opens the list. */
export async function lookupZip(db: Db, zip: string): Promise<ZipPlace> {
  const home = await zipHome(db, zip);
  // Every district at the centre: the map draws what a ZIP code stands for, and says that it is no more.
  const districts = await viewerDistricts(db, home.districtIds, 'exact');
  const area = await areaOf(db, home.districtIds);
  const exact = districts.filter((row) => !row.approximate).map((row) => row.district.id);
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
    officeCount: await countOfficesInDistricts(db, exact),
    precision: 'approx',
  };
}

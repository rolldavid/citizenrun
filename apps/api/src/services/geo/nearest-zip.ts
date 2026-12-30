import type { Db } from '@citizenrun/db';
import { NEAR_POSITION_DECIMALS, roundHalfAwayFromZero } from '@citizenrun/shared';
import type { FindNearestZipBody, NearestZip } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

/** How far from a position its nearest ZIP code may lie. */
const NEAREST_WITHIN_METRES = 100_000;

/**
 * The ZIP code whose centre lies nearest to a position. The position is rounded again here, is a
 * bound parameter of one query and is dropped with it: never stored, logged or answered.
 */
export async function nearestZip(db: Db, at: FindNearestZipBody): Promise<NearestZip> {
  const lat = roundHalfAwayFromZero(at.lat, NEAR_POSITION_DECIMALS);
  const lng = roundHalfAwayFromZero(at.lng, NEAR_POSITION_DECIMALS);
  // A table of thirty thousand small rows, read whole.
  const rows = await db.execute<{ zip: string }>(
    sql`select near.zip from (
          select z.zip::text as zip,
                 st_distancesphere(z.point, st_setsrid(st_makepoint(${lng}, ${lat}), 4326)) as metres
          from zip_centroids z
        ) near
        where near.metres <= ${NEAREST_WITHIN_METRES}
        order by near.metres, near.zip
        limit 1`,
    'objects',
  );
  return { zip: rows[0]?.zip ?? null };
}

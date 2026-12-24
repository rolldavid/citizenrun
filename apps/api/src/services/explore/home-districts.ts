import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * The districts Explore starts from: a user's own, or the ones given for a ZIP code (none for a
 * visitor who typed none). The ids of a ZIP code stay in memory for one request (D-1088).
 */
export type HomeDistricts = { userId: string } | { districtIds: readonly string[] };

export const NO_HOME: HomeDistricts = { districtIds: [] };

/** The home districts' ids as a subquery. */
export function homeDistrictIds(home: HomeDistricts): SQL {
  return 'userId' in home
    ? // index: user_districts_pkey
      sql`select ud.district_id from user_districts ud where ud.user_id = ${home.userId}::uuid`
    : sql`select unnest(${sql.param([...home.districtIds])}::uuid[])`;
}

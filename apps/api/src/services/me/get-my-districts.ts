import type { Db } from '@citizenrun/db';
import type { GetMyDistrictsResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { viewerDistricts } from './location-state.ts';
import type { Precision } from './location-state.ts';

/**
 * E-ME-18: the viewer's own districts as ViewerDistrict items, exact first; retired districts left
 * out. The ids are private to the viewer and never logged.
 */
export async function getMyDistricts(db: Db, viewerId: string): Promise<GetMyDistrictsResponse> {
  // index: user_districts_pkey, districts_pkey, users_pkey
  const rows = await db.execute<{ districtId: string; precision: Precision }>(
    sql`select ud.district_id as "districtId", u.location_precision as "precision"
        from user_districts ud
        join users u on u.id = ud.user_id
        join districts d on d.id = ud.district_id
        where ud.user_id = ${viewerId}::uuid and d.retired_at is null`,
    'objects',
  );
  return {
    districts: await viewerDistricts(
      db,
      rows.map((row) => row.districtId),
      rows[0]?.precision ?? null,
    ),
  };
}

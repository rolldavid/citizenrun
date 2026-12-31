import type { Db } from '@citizenrun/db';
import type { GetMyDistrictsResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { certainSql } from '../geo/held-districts.ts';
import type { HeldDistrict } from '../geo/held-districts.ts';
import { viewerDistricts } from './location-state.ts';
import type { Precision } from './location-state.ts';

/**
 * E-ME-18: the viewer's own districts as ViewerDistrict items, the certain ones first; retired districts left
 * out. The ids are private to the viewer and never logged.
 */
export async function getMyDistricts(db: Db, viewerId: string): Promise<GetMyDistrictsResponse> {
  // index: user_districts_pkey, districts_pkey, users_pkey
  const rows = await db.execute<HeldDistrict & { precision: Precision }>(
    sql`select d.id, ${certainSql} as certain, ud.share_rank as rank, u.location_precision as "precision"
        from user_districts ud
        join users u on u.id = ud.user_id
        join districts d on d.id = ud.district_id
        where ud.user_id = ${viewerId}::uuid and d.retired_at is null`,
    'objects',
  );
  return {
    districts: await viewerDistricts(db, rows, rows[0]?.precision ?? null),
  };
}

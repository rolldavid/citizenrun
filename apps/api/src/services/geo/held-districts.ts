import type { Db, Tx } from '@citizenrun/db';
import { ZIP_OUTLINE_CHARS, ZIP_WHOLE_SHARE } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * A district of a place. Of a ZIP code whose area was measured (D-1233), `certain` says whether the
 * district holds it whole, and `rank` orders its districts, 1 for the largest part of it. Both are
 * null for what was not measured: a point, or a district with a newer outline than its share.
 */
export type HeldDistrict = { id: string; certain: boolean | null; rank: number | null };

/** The outline of `districts` alias `d` as the shares name it. */
export const outlineSql: SQL = sql`left(d.geom_hash, ${ZIP_OUTLINE_CHARS}::int)`;

/**
 * HeldDistrict's `certain` for a row `ud` of user_districts and its district `d`. One that was certain
 * and has another outline by now is no longer known.
 */
export const certainSql: SQL = sql`case when ud.share_rank is null or ud.certain_outline <> ${outlineSql} then null
                                        else ud.certain_outline is not null end`;

/** The districts a ZIP code's area lies in, the one with the largest part first; empty for one not measured. */
export async function measuredDistricts(db: Db | Tx, zip: string): Promise<HeldDistrict[]> {
  // index: zip_districts_pkey, districts_pkey
  return db.execute<HeldDistrict>(
    sql`select d.id, z.share >= ${ZIP_WHOLE_SHARE} as certain,
               (dense_rank() over (order by least(z.share, ${ZIP_WHOLE_SHARE}) desc))::int as rank
        from zip_districts z
        join districts d on d.id = z.district_id
        where z.zip = ${zip} and d.retired_at is null and z.outline = ${outlineSql}
        order by rank, d.id`,
    'objects',
  );
}

/** The measured districts, and after them the ones found at the centre that have no share. */
export function withCentre(
  measured: readonly HeldDistrict[],
  centreIds: readonly string[],
): HeldDistrict[] {
  const known = new Set(measured.map((district) => district.id));
  return [
    ...measured,
    ...centreIds.filter((id) => !known.has(id)).map((id) => ({ id, certain: null, rank: null })),
  ];
}

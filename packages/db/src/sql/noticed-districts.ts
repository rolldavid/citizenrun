import { ZIP_OUTLINE_CHARS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/** SQL: the ZIP code of the row `<ud>` lies whole in its district `<d>`, by the outline of today. */
function holdsWhole(ud: SQL, d: SQL): SQL {
  return sql`(${ud}.certain_outline = left(${d}.geom_hash, ${ZIP_OUTLINE_CHARS}::int)) is true`;
}

/**
 * SQL: which house of a state legislature the district `<d>` elects; empty for every other one. A
 * person has one of each, so they are two levels though both are of the state.
 */
function houseOf(d: SQL): SQL {
  return sql`case
    when starts_with(${d}.source_key, 'tiger:sldu:') then 'upper'
    when starts_with(${d}.source_key, 'tiger:sldl:') or starts_with(${d}.source_key, 'sldl_union:')
      then 'lower'
    else '' end`;
}

/**
 * SQL: the row `ud` of user_districts may start a notice, a reminder or a suggestion (D-1233). Lists
 * and maps show every district of a ZIP code; what is sent to a person takes the ones that hold it
 * whole, of each level and of each house of the legislature the one with the largest part of it among
 * the others, and every district that was found by a point.
 */
export const noticedDistrictSql: SQL = sql`(ud.share_rank is null or exists (
  select 1 from districts ntc_d
  where ntc_d.id = ud.district_id
    and (${holdsWhole(sql`ud`, sql`ntc_d`)} or not exists (
      select 1 from user_districts ntc_l join districts ntc_ld on ntc_ld.id = ntc_l.district_id
      where ntc_l.user_id = ud.user_id and ntc_l.share_rank < ud.share_rank
        and ntc_ld.level = ntc_d.level and ntc_ld.retired_at is null
        and ${houseOf(sql`ntc_ld`)} = ${houseOf(sql`ntc_d`)}
        and not ${holdsWhole(sql`ntc_l`, sql`ntc_ld`)}))))`;

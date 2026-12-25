import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { HOLD_TODAY_ZONE } from './holds.ts';

/**
 * Retires the live offices of every government that has ended by `now` (D-1111) and returns how
 * many. A load retires those that have ended by its own day; this is for a last day that comes with
 * no load. Every list, search, map, ranking and alert leaves a retired office out, so none offers one
 * of these to run for, while its page and the rows that name it stay.
 *
 * The day is the loader's: Pacific/Pago_Pago's. Each office is recorded as a `retire` change of the
 * newest loaded full bundle, so a revert of that load gives it back; the scoring that follows a
 * revert decides again. With no loaded bundle nothing is recorded.
 */
export async function retireEndedOffices(db: Db, now: Date): Promise<number> {
  const today = localDateTimeIn(HOLD_TODAY_ZONE, now).date;
  const at = sql`${now.toISOString()}::timestamptz`;
  // index: offices_jurisdiction; data_bundles_loaded. The jurisdictions are read whole: a nightly read.
  const [row] = await db.execute<{ n: number }>(
    sql`with gone as (
          update offices o set retired_at = ${at}, updated_at = ${at}
          from jurisdictions j
          where j.id = o.jurisdiction_id and j.ended_on <= ${today}::date and o.retired_at is null
          returning o.id),
        latest as (
          select b.id from data_bundles b
          where b.kind = 'full' and b.status = 'loaded'
          order by b.loaded_at desc
          limit 1),
        recorded as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select latest.id, 'offices', jsonb_build_object('id', gone.id::text), 'retire',
                 jsonb_build_object('retired_at', null)
          from gone cross join latest
          returning id)
        select (select count(*)::int from gone) as n, (select count(*) from recorded) as recorded`,
    'objects',
  );
  return row?.n ?? 0;
}

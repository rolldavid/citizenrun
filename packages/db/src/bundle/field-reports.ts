import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// PIPE-loader-field-reports: the reports a full bundle resolves are marked `fixed`, at the end of the
// upsert transaction. Each report marked writes one bundle_changes row whose `before` holds only
// status and decided_at, so a revert reopens it; no user id is ever copied (T-bundle_changes).

/**
 * Marks `fixed` each report the bundle's staged field_report_resolutions rows list that is still
 * `open` on the office the row names; `decided_at` is the load's `now` and `decided_by` stays null.
 * A report already decided, an id with no report and a report on another office are left alone.
 * Full bundles only. Returns the file's row count and the reports marked.
 */
export async function markFieldReportsFixed(
  tx: Tx,
  bundleId: string,
  now: Date,
): Promise<{ rows: number; fixed: number }> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows_key
  const [counted] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows
        where bundle_id = ${b} and file = 'field_report_resolutions'`,
    'objects',
  );
  const rows = counted?.n ?? 0;
  if (rows === 0) {
    return { rows, fixed: 0 };
  }
  // index: bundle_rows_key; field_reports_pkey; offices_slug_key
  const marked = await tx.execute<{ n: number }>(
    sql`with r as (
          select (s.data ->> 'report_id')::uuid as report_id, s.data ->> 'office_key' as office_key
          from staging.bundle_rows s
          where s.bundle_id = ${b} and s.file = 'field_report_resolutions'
        ), upd as (
          update field_reports f
             set status = 'fixed', decided_at = ${now.toISOString()}::timestamptz
            from r join offices o on o.slug = r.office_key
           where f.id = r.report_id and f.status = 'open' and f.office_id = o.id
          returning f.id
        )
        insert into bundle_changes (bundle_id, table_name, row_key, op, before)
        select ${b}, 'field_reports', jsonb_build_object('id', upd.id::text), 'update',
               jsonb_build_object('status', 'open', 'decided_at', null)
        from upd
        returning 1 as n`,
    'objects',
  );
  return { rows, fixed: marked.length };
}

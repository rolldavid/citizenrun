import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { bodyOfficesSql } from './records.ts';

// The card path's one record read (L-office-summary): which offices sit in a body whose records
// are live. Its statement starts with the marker the SQL capture admits on the card path.

/** Offices whose body's records are live (shown listed or directed). Empty, with no statement, while records_on is off or the list is empty. */
export async function recordsLiveOfficeIds(
  db: Db | Tx,
  officeIds: readonly string[],
  ctx: { recordsOn: boolean },
): Promise<Set<string>> {
  if (!ctx.recordsOn || officeIds.length === 0) {
    return new Set();
  }
  // index: offices primary key, record_bodies_scope, record_scope_rules primary key
  const rows = await db.execute<{ id: string }>(
    sql`/* records-live-office-ids */
        select distinct o.id
        from offices o
        join record_bodies b on ${bodyOfficesSql('o', 'b')}
        join record_scope_rules r on r.scope = b.scope and r.lists = 'on'
        where o.id = any(${sql.param([...officeIds])}::uuid[])
          and b.stage in ('listed', 'directed') and b.coverage = 'votes'`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

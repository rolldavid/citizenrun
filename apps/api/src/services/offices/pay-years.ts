import type { Db } from '@citizenrun/db';
import { sendableAddress } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

type PayYear = NonNullable<OfficeDetail['payYears']>[number];

/** The most rows sent: 25 years in each of the four periods. */
const ROWS_MAX = 100;

/**
 * The office's pay in each year a source states, newest first. A year may have an amount a year and
 * one a meeting: each is a row of its own, and none is turned into another. The office's current pay
 * is its own pay fields.
 */
export async function loadPayYears(db: Db, officeId: string): Promise<PayYear[]> {
  // index: office_pay_years_pkey
  const rows = await db.execute<PayYear>(
    sql`select year, period, amount_cents::float8 as "amountCents", basis,
               source_url as "sourceUrl",
               to_char(checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt"
        from office_pay_years
        where office_id = ${officeId}::uuid
        order by year desc, period
        limit ${ROWS_MAX}`,
    'objects',
  );
  return rows.map((row) => ({ ...row, sourceUrl: sendableAddress(row.sourceUrl) }));
}

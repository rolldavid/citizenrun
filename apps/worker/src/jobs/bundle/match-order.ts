import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// The order of loads and filing matches (J-bundle.load step 3, J-filings.match step 1): a bundle's
// staged filings, results and filing sources stay in staging until its match has run, so no newer
// load starts, and no newer match runs, while an older bundle's match is pending.

/** The version time of a bundle version: its first 16 characters, `YYYYMMDDTHHMMSSZ` (B-manifest). */
export function versionTime(version: string): string {
  return version.slice(0, 16);
}

/**
 * Older loaded bundles whose filings match is still pending: matched_at null and an open
 * filings.match job. A bundle loaded before matches existed, or one whose match job reached the
 * dead letter, has no open job and never blocks. `sample-` versions are left out (D-458).
 */
export async function pendingMatchesBefore(
  db: Db,
  bundle: { id: string; version: string },
): Promise<readonly string[]> {
  // index: data_bundles_loaded
  const rows = await db.execute<{ id: string }>(
    sql`select b.id from data_bundles b
        where b.status = 'loaded' and b.id <> ${bundle.id}::uuid and b.version not like 'sample-%'
          and left(b.version, 16) < ${versionTime(bundle.version)}
          and (b.stats ->> 'matched_at') is null
          and exists (select 1 from pgboss.job j where j.name = 'filings.match'
                      and j.state in ('created', 'retry', 'active') and j.data ->> 'bundleId' = b.id::text)
        order by b.version`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** True when an older filings bundle is still loading. `sample-` versions are left out (D-458). */
export async function olderFilingsLoading(
  db: Db,
  bundle: { id: string; version: string },
): Promise<boolean> {
  // index: data_bundles_version_key
  const [row] = await db.execute<{ waiting: boolean }>(
    sql`select exists (
          select 1 from data_bundles b
          where b.kind = 'filings' and b.status = 'loading' and b.id <> ${bundle.id}::uuid
            and b.version not like 'sample-%'
            and left(b.version, 16) < ${versionTime(bundle.version)}) as waiting`,
    'objects',
  );
  return row?.waiting === true;
}

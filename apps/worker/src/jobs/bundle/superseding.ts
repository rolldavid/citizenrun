import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { versionTime } from './match-order.ts';

// The bundles that take another one's place: J-bundle.load rejects a bundle they supersede, and
// J-notify.event sends the waiting notices of one whose rows were in place (D-1115).

type BundleRef = { kind: string; version: string };

/**
 * Only a bundle whose load came after the row's own rows were last written, `loaded_at` of both; any
 * bundle when the row has none in place.
 */
function loadedAfter(rowId: string | undefined): SQL {
  return rowId === undefined
    ? sql``
    : sql`and loaded_at > (select coalesce(own.loaded_at, '-infinity') from data_bundles own
                           where own.id = ${rowId}::uuid)`;
}

/**
 * The greatest version of the row's kind that is loaded and newer than the row, sample- versions
 * left out (D-458); with `afterRowsOf`, only one that loaded after that bundle's rows were written.
 */
export async function newerLoaded(
  db: Db | Tx,
  row: BundleRef,
  afterRowsOf?: string,
): Promise<string | null> {
  // index: data_bundles_version_key
  const [found] = await db.execute<{ version: string }>(
    sql`select version from data_bundles
        where kind = ${row.kind} and status = 'loaded' and version > ${row.version}
          and version not like 'sample-%' ${loadedAfter(afterRowsOf)}
        order by version desc
        limit 1`,
    'objects',
  );
  return found?.version ?? null;
}

/**
 * The newest loaded full bundle whose version time is not earlier than a filings bundle's: the
 * nightly full bundle carries every source's latest snapshot (PC04-17). sample- versions are left out,
 * and `afterRowsOf` is as above.
 */
export async function fullCoversFilings(
  db: Db | Tx,
  row: BundleRef,
  afterRowsOf?: string,
): Promise<string | null> {
  if (row.kind !== 'filings') {
    return null;
  }
  // index: data_bundles_loaded
  const [found] = await db.execute<{ version: string }>(
    sql`select version from data_bundles
        where kind = 'full' and status = 'loaded' and version not like 'sample-%'
          and left(version, 16) >= ${versionTime(row.version)} ${loadedAfter(afterRowsOf)}
        order by version desc
        limit 1`,
    'objects',
  );
  return found?.version ?? null;
}

import { BFilingSchema, BundleManifestSchema, IncompleteReadsSchema } from '@citizenrun/shared';
import type { BFiling, IncompleteReads } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../client.ts';

// PIPE-filing-match: the bundle's staged filings rows, and the manifest's filing sources,
// which the loader stages as `file = 'filing_sources'` rows (PIPE-loader).

export type StagedFiling = BFiling;
export type FilingSourceEntry = {
  source: string;
  state: string;
  snapshot: 'full' | 'none';
  fetched_at: string | null;
  rows: number;
  /** Whether the read proves who is not on the list. */
  complete: boolean;
  /** Since when no read of the list was complete; absent when the last one was. */
  incomplete?: IncompleteReads | null;
  /** The filings that were read and no status is true of, as FILING_HASH (match.ts). */
  unstated?: readonly string[];
};

const FilingSourceEntrySchema = BundleManifestSchema.shape.filing_sources.element.extend({
  // Absent from a row the code before this one staged.
  complete: z.boolean().default(false),
  incomplete: IncompleteReadsSchema.nullable().default(null),
  unstated: z.array(z.string()).default([]),
});

/** The bundle's staged filings rows and its manifest's filing sources, as the loader staged them. */
export async function readStagedFilings(
  db: Db | Tx,
  bundleId: string,
): Promise<{ rows: readonly StagedFiling[]; sources: readonly FilingSourceEntry[] }> {
  // index: staging.bundle_rows primary key (bundle_id, file, line)
  const staged = await db.execute<{ file: string; data: unknown }>(
    sql`select file, data from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file in ('filings', 'filing_sources')
        order by file, line`,
    'objects',
  );
  const rows: StagedFiling[] = [];
  const sources: FilingSourceEntry[] = [];
  for (const row of staged) {
    if (row.file === 'filings') {
      rows.push(BFilingSchema.parse(row.data));
    } else {
      sources.push(FilingSourceEntrySchema.parse(row.data));
    }
  }
  return { rows, sources };
}

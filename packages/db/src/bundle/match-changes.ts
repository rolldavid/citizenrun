import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The bundle_changes rows of the match (T-bundle_changes, PC-70): row_key is the changed row's
// primary key, and `before` holds only the columns the match writes on that table; never
// `overrides`, a score column, a generated column or a user id.

/** The tables the match writes and records. */
export type MatchChangeTable =
  | 'candidacies'
  | 'candidacy_filings'
  | 'unmatched_filings'
  | 'people'
  | 'person_aliases'
  | 'declarations';

/** Writes one bundle_changes row for a write of the match, in the caller's transaction. */
export async function recordChange(
  tx: Db | Tx,
  input: {
    bundleId: string;
    table: MatchChangeTable;
    rowKey: Record<string, string>;
    op: 'insert' | 'update' | 'delete';
    before: Record<string, unknown> | null;
  },
): Promise<void> {
  const before = input.before === null ? null : JSON.stringify(input.before);
  // index: bundle_changes_bundle
  await tx.execute(
    sql`insert into bundle_changes (bundle_id, table_name, row_key, op, before)
        values (${input.bundleId}::uuid, ${input.table}, ${JSON.stringify(input.rowKey)}::jsonb,
                ${input.op}, ${before}::jsonb)`,
  );
}

/** recordChange with the bundle already bound: what a core that writes for one bundle receives. */
export type ChangeRecorder = (
  input: Omit<Parameters<typeof recordChange>[1], 'bundleId'>,
) => Promise<void>;

/** A ChangeRecorder that records every write for `bundleId`. */
export function changeRecorderFor(tx: Db | Tx, bundleId: string): ChangeRecorder {
  return (input) => recordChange(tx, { ...input, bundleId });
}

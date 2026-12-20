// A scoped replay can repair a reader change without changing the publisher's cursor.
// The regular weekly check still compares only the remote month and Last-Modified.
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { writeRecordsState } from './io.ts';
import { DumpCursorSchema } from './rows.ts';
import type { DumpCursor } from './rows.ts';

const readerRevisions = { CA: 2, IA: 1, MD: 2, MS: 1, NM: 1, OK: 1, VT: 1 } as const;
export type ReaderScope = keyof typeof readerRevisions;
export function isReaderScope(scope: string | undefined): scope is ReaderScope {
  return scope !== undefined && Object.hasOwn(readerRevisions, scope);
}
function receiptPath(state: ReaderScope): string {
  return `${RECORDS_PREFIXES.state}dump-reader/${state.toLowerCase()}.json`;
}
const Receipt = DumpCursorSchema.shape.states.valueType.extend({
  reader_revision: z.int().positive(),
  run_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
});
type Entry = DumpCursor['states'][string];

/** Only called for an explicit single-state repair of an otherwise unchanged remote dump. */
export async function needsReaderReplay(
  ctx: RunContext,
  state: ReaderScope,
  entry: Entry,
): Promise<boolean> {
  const receipt = await ctx.bucket.getJson(receiptPath(state), Receipt);
  if (
    receipt === null ||
    receipt.reader_revision < readerRevisions[state] ||
    receipt.dump_month !== entry.dump_month ||
    receipt.last_modified !== entry.last_modified ||
    receipt.finished_at !== entry.finished_at
  ) {
    return true;
  }
  const meta = await readStageMeta(ctx.bucket, 's13-records-openstates', state);
  return (
    meta?.stage !== 's13-records-openstates' ||
    meta.state !== state ||
    meta.run_id !== receipt.run_id ||
    meta.datasets['openstates-dump']?.edition !== entry.dump_month ||
    meta.datasets['openstates-dump'].source_url !== dumpUrl(entry.dump_month)
  );
}

/** Record a successful remote read only after the stage, maps and real cursor have committed. */
export async function recordReaderRevision(
  ctx: RunContext,
  state: ReaderScope,
  entry: Entry,
): Promise<void> {
  await writeRecordsState(
    ctx,
    receiptPath(state),
    [{ ...entry, reader_revision: readerRevisions[state], run_id: ctx.runId }],
    Receipt,
  );
}

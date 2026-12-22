// A scoped replay can repair a reader change without changing the publisher's cursor.
// The regular weekly check still compares only the remote month and Last-Modified.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { writeRecordsState } from './io.ts';
import { DumpCursorSchema } from './rows.ts';
import type { DumpCursor } from './rows.ts';

const aliasScopes = new Set(['GA', 'MA', 'NH']);
export const ALIAS_CHECK = 'voter_alias_inputs';

// Only committed alias files reach this path. Hash the same exact NFC keys
// the ingest uses. Reordering rows or changing whitespace is not a repair.
export function aliasDigest(
  state: string,
  rows: RecordsAliasesFile | undefined,
): string | undefined {
  if (!aliasScopes.has(state) || !rows?.length) return undefined;
  const entries = rows.map((r) => JSON.stringify([aliasNameKey(r.source_name), r.person])).sort();
  return createHash('sha256')
    .update(JSON.stringify([state, entries]))
    .digest('hex');
}

const readerRevisions = {
  CA: 2,
  CO: 1,
  FL: 1,
  GA: 1,
  IA: 1,
  MA: 2,
  MD: 2,
  MS: 1,
  NH: 1,
  NM: 1,
  OK: 1,
  VA: 1,
  VT: 1,
} as const;
export type ReaderScope = keyof typeof readerRevisions;
export function isReaderScope(scope: string | undefined): scope is ReaderScope {
  return scope !== undefined && Object.hasOwn(readerRevisions, scope);
}
function receiptPath(state: ReaderScope): string {
  return `${RECORDS_PREFIXES.state}dump-reader/${state.toLowerCase()}.json`;
}
const Receipt = DumpCursorSchema.shape.states.valueType.extend({
  reader_revision: z.int().positive(),
  alias_digest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  run_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
});
type Entry = DumpCursor['states'][string];

/** Each matrix shard evaluates one approved reader against an unchanged remote dump. */
export async function needsReaderReplay(
  ctx: RunContext,
  state: ReaderScope,
  entry: Entry,
  aliases: RecordsAliasesFile | undefined,
): Promise<boolean> {
  const receipt = await ctx.bucket.getJson(receiptPath(state), Receipt);
  const meta = await readStageMeta(ctx.bucket, 's13-records-openstates', state);
  if (aliasScopes.has(state)) {
    const expected = aliasDigest(state, aliases);
    const marks = meta?.checks.filter((c) => c.name === ALIAS_CHECK) ?? [];
    // A missing receipt alone cannot authorize an alias repair. A withdrawal
    // must also work if a previous run committed the rows but lost its receipt.
    if (!expected && !receipt?.alias_digest && !marks.length) {
      // MA also has an independent official roll reader revision.
      if (state !== 'MA') return false;
    } else if (
      !expected ||
      receipt?.alias_digest !== expected ||
      marks.length !== 1 ||
      !marks[0]?.passed ||
      marks[0].detail !== expected
    )
      return true;
  }
  if (
    receipt === null ||
    receipt.reader_revision < readerRevisions[state] ||
    receipt.dump_month !== entry.dump_month ||
    receipt.last_modified !== entry.last_modified ||
    receipt.finished_at !== entry.finished_at
  ) {
    return true;
  }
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
  digest: string | undefined,
): Promise<void> {
  await writeRecordsState(
    ctx,
    receiptPath(state),
    [
      {
        ...entry,
        ...(digest ? { alias_digest: digest } : {}),
        reader_revision: readerRevisions[state],
        run_id: ctx.runId,
      },
    ],
    Receipt,
  );
}

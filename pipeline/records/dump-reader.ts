// A scoped replay can repair a reader change without changing the publisher's cursor.
// The regular weekly check still compares only the remote month and Last-Modified.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile, RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import { writeRecordsState } from './io.ts';
import { DEFAULT_WINDOW_FROM } from './openstates-extract.ts';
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
  AR: 1,
  CA: 3,
  CO: 1,
  FL: 1,
  GA: 1,
  IA: 1,
  KY: 1,
  MA: 2,
  MD: 2,
  MS: 1,
  MT: 1,
  ND: 1,
  NH: 1,
  NM: 1,
  OH: 1,
  OK: 1,
  OR: 1,
  PA: 1,
  RI: 1,
  UT: 1,
  VA: 1,
  VT: 1,
  WY: 1,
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

/** The earliest configured `window_from` across a state's Open States bodies. */
export function stateWindowFrom(bodies: readonly RecordsBodyEntry[], state: string): string {
  const starts = bodies
    .filter((body) => body.source === 'openstates' && body.state === state)
    .map((body) => body.window_from ?? DEFAULT_WINDOW_FROM)
    .sort();
  return starts[0] ?? DEFAULT_WINDOW_FROM;
}

/**
 * True when the configured start date for a state is earlier than the window covered by its
 * dump cursor entry. Cursors written before `window_from` was stored are treated as covering
 * from `DEFAULT_WINDOW_FROM`.
 */
export function isWindowExpanded(
  entry: Pick<Entry, 'window_from'>,
  configuredFrom: string,
): boolean {
  return configuredFrom < (entry.window_from ?? DEFAULT_WINDOW_FROM);
}

/** Each matrix shard evaluates one approved reader against an unchanged remote dump. */
export async function needsReaderReplay(
  ctx: RunContext,
  state: ReaderScope,
  entry: Entry,
  aliases: RecordsAliasesFile | undefined,
  configuredWindowFrom?: string,
): Promise<boolean> {
  if (configuredWindowFrom !== undefined && isWindowExpanded(entry, configuredWindowFrom)) {
    return true;
  }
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
    receipt.finished_at !== entry.finished_at ||
    receipt.window_from !== entry.window_from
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

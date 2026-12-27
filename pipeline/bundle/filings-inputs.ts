// The full bundle's filings inputs (PIPE-bundle-writer step 3, B-filings): per state, each
// source's last `full` snapshot under `stage-out/s08-filings/<ST>/`, with its rows and facts, each
// file checked against its `_meta.json` entry, and the source's failure records for the coverage.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { BFiling, FilingsRead } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  FILINGS_STAGE,
  SourceFailureSchema,
  lastReadOf,
  metaFileName,
  provenBy,
  readFilingsMeta,
  readSourceRows,
  sourceFileKey,
} from '../filings/state-files.ts';
import type { SourceFailure, SourceSnapshot } from '../filings/state-files.ts';
import { appendAll } from '../lib/arrays.ts';

/** One source the full bundle carries: its last `full` snapshot record and rows. */
export type CarriedSource = {
  readonly snapshot: SourceSnapshot;
  readonly rows: readonly BFiling[];
  /** When its list was last read (lastReadOf): for the manifest's `filing_sources` alone. */
  readonly readAt: string;
  /** What that read proves: for the manifest's `checks` alone. */
  readonly proven: FilingsRead;
};

export type StateFilings = {
  /** The carried sources, by source id in byte order. */
  readonly sources: readonly CarriedSource[];
  /** Their facts (seats, term, partisan, not_running), merged by PIPE-confidence with every other stage's. */
  readonly facts: readonly Fact[];
  /** The state's failure records, every source's. */
  readonly failures: readonly SourceFailure[];
};

const SNAPSHOT_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.snapshot\.json$/;
const FAILURE_FILE = /^_failed-[A-Za-z0-9-]{1,64}\.json$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The source's facts when the file's sha256 is its `_meta.json` entry's; null otherwise. */
async function readFacts(
  ctx: RunContext,
  state: string,
  source: string,
  expected: string | undefined,
): Promise<Fact[] | null> {
  const bytes = await ctx.bucket.getBytes(sourceFileKey(state, source, 'facts'));
  if (bytes === null || expected === undefined || sha256(bytes) !== expected) return null;
  const facts: Fact[] = [];
  for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
    if (line === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return null;
    }
    const parsed = FactSchema.safeParse(value);
    if (!parsed.success) return null;
    facts.push(parsed.data);
  }
  return facts;
}

/**
 * The filings of `state`: every source with a snapshot record whose three files match their
 * `_meta.json` entries and whose rows match the record's `rows_sha256`. A source that fails a
 * check is left out and logged by id; a state with no `_meta.json` has none.
 */
export async function readStateFilings(ctx: RunContext, state: string): Promise<StateFilings> {
  const prefix = bucketKeys.stageMeta(FILINGS_STAGE, state).slice(0, -'_meta.json'.length);
  const sourceIds: string[] = [];
  const failureKeys: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const name = info.key.slice(prefix.length);
    const source = SNAPSHOT_FILE.exec(name)?.[1];
    if (source !== undefined) sourceIds.push(source);
    else if (FAILURE_FILE.test(name)) failureKeys.push(info.key);
  }
  const failures: SourceFailure[] = [];
  for (const key of failureKeys.sort(byteOrder)) {
    const failure = await ctx.bucket.readIndexFile(key, SourceFailureSchema);
    if (failure !== null) failures.push(failure);
  }
  const meta = await readFilingsMeta(ctx.bucket, state);
  if (meta === null) return { sources: [], facts: [], failures };

  const entry = (name: string) => meta.files.find((file) => file.name === name)?.sha256;
  const sources: CarriedSource[] = [];
  const facts: Fact[] = [];
  for (const source of sourceIds.sort(byteOrder)) {
    const snapshotBytes = await ctx.bucket.getBytes(sourceFileKey(state, source, 'snapshot'));
    const snapshotOk =
      snapshotBytes !== null && sha256(snapshotBytes) === entry(metaFileName(source, 'snapshot'));
    const read = snapshotOk ? await readSourceRows(ctx.bucket, state, source) : null;
    const sourceFacts =
      read === null
        ? null
        : await readFacts(ctx, state, source, entry(metaFileName(source, 'facts')));
    if (read === null || sourceFacts === null || read.snapshot.source !== source) {
      ctx.log.warn('bundle.filings_source_unreadable', { source, state });
      continue;
    }
    const lastRead = await lastReadOf(ctx.bucket, read.snapshot, ctx.now);
    sources.push({
      snapshot: read.snapshot,
      rows: read.rows,
      readAt: lastRead.at,
      proven: provenBy(read.snapshot, lastRead),
    });
    appendAll(facts, sourceFacts);
  }
  return { sources, facts, failures };
}

/**
 * The coverage `filing_adapter` of a state (PIPE-coverage-stats): its registered adapter, the
 * first by id, with the newest failure reason of that source when it is newer than the source's
 * snapshot record; `{ id: null, status: 'none', reason: null }` with no registered adapter.
 */
export function filingAdapterCoverage(
  state: string,
  adapters: readonly { readonly id: string; readonly state: string }[],
  filings: StateFilings | undefined,
): { id: string | null; status: 'adapter' | 'none'; reason: string | null } {
  const id = adapters
    .filter((adapter) => adapter.state === state)
    .map((adapter) => adapter.id)
    .sort(byteOrder)[0];
  if (id === undefined) return { id: null, status: 'none', reason: null };
  const snapshot = filings?.sources.find((source) => source.snapshot.source === id)?.snapshot;
  const newest = (filings?.failures ?? [])
    .filter((failure) => failure.source === id)
    .sort((a, b) => byteOrder(b.attempted_at, a.attempted_at))[0];
  const newer =
    newest !== undefined && (snapshot === undefined || newest.attempted_at > snapshot.fetched_at);
  return { id, status: 'adapter', reason: newer ? newest.reason : null };
}

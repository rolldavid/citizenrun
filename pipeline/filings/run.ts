// The filings runner (PIPE-filings, PIPE-runner): which sources are due, the fetch, the parse, the
// `full`/`none` rule, the stage outputs and change detection, one source at a time, then one
// filings-only bundle with every changed source. A failed source keeps its last good files and
// never stops another. No line logs a row value, a name, an office text, a raw key or a URL (D-116).
import { createHash } from 'node:crypto';
import { BFilingSchema, BUNDLE_SCHEMA_REVISION, filingRowLooksPersonal } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { publishFilingsBundle, revisionWritesFilings } from '../bundle/filings-bundle.ts';
import type { FilingsBundleSource, PublishResult } from '../bundle/filings-bundle.ts';
import { checkoutGitSha } from '../bundle/publish.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { Fact } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { addRunCounts } from '../lib/run-record.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import { hasOpenFilingWindow, loadNationalParseContext, loadParseContext } from './context.ts';
import { mergeFacts } from './cross-check.ts';
import { filingKey } from './filing-key.ts';
import {
  archivedBodyOfDay,
  indexRawFilings,
  newestArchivedDay,
  readRawBody,
} from './raw-snapshot.ts';
import type { ArchivedBody } from './raw-snapshot.ts';
import {
  FILINGS_STAGE,
  SourceFailureSchema,
  SourceSnapshotSchema,
  metaFileName,
  readAttempts,
  readFilingsMeta,
  readParts,
  readPublished,
  readSourceRows,
  readSourceSnapshot,
  rowsSha256,
  sortFilings,
  sourceFileName,
  writeAttempts,
} from './state-files.ts';
import type { AttemptsFile, SourceFailure, SourceFileKind, SourceSnapshot } from './state-files.ts';
import { FilingFetchError, FilingFormatError, isMultiPartSource } from './types.ts';
import type {
  FilingAdapter,
  NoneReason,
  ParseContext,
  ParseResult,
  PreviousSnapshot,
  RawSnapshot,
} from './types.ts';

export type FilingsRunOptions = {
  readonly sources: readonly string[] | null;
  readonly states: readonly string[] | null;
  readonly fromArchive: boolean;
  readonly dryRun: boolean;
  readonly adapters?: readonly FilingAdapter[];
  /** BUNDLE_SCHEMA_REVISION; only tests set it. */
  readonly writerRevision?: number;
};

export type SourceOutcome = {
  readonly source: string;
  readonly state: string;
  readonly outcome: 'skipped' | 'not_modified' | 'full' | 'none';
  readonly reason: NoneReason | null;
  readonly rows: number;
  readonly errors: number;
  readonly changed: boolean;
};

/**
 * What became of the changed sources: `none` when nothing was to publish (no change, or a dry
 * run), `deferred` below the revision that carries filings, `unreadable` when a changed source's
 * files did not read back, else the publication's result.
 */
export type Publication =
  | { readonly status: 'none' }
  | { readonly status: 'deferred' }
  | { readonly status: 'unreadable' }
  | PublishResult;

export type FilingsRunResult = {
  readonly outcomes: readonly SourceOutcome[];
  readonly changedSources: readonly string[];
  readonly publication: Publication;
  readonly exitCode: 0 | 1;
};

type FileEntry = { name: string; rows: number; sha256: string };
type Check = { name: string; passed: boolean; detail: string };

/** A run's result with the files written and the checks of each state, for the stage module. */
export type FilingsRunDetail = FilingsRunResult & {
  readonly states: ReadonlyMap<string, { files: FileEntry[]; checks: Check[] }>;
};

/** The hour (UTC) from which the daily and weekly runs are due (the 09:29 run, D-083). */
const DUE_HOUR_UTC = 9;
const MONDAY = 1;
/** The national FEC source, due once a week whatever the window (D-324). */
const FEC_SOURCE = 'fec';
/** At most 1% of a list's rows may fail to parse for a `full` snapshot (P8-47). */
const MAX_ERROR_PERCENT = 1;
const LABELS_MAX = 1000;
const LABEL_MAX_LENGTH = 200;
/** The `state` of an adapter whose list spans states: its rows carry their own state. */
export const NATIONAL_STATE = 'US';
/** The office types a national adapter reads (the FEC: House and Senate). */
export const NATIONAL_OFFICE_TYPES: readonly string[] = ['us-house', 'us-senate'];
/** The states a national source's rows are written to: the 50 states and DC, in byte order. */
export const NATIONAL_ROW_STATES: readonly string[] = PIPELINE_STATES.map(
  (state) => state.code,
).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
const ROW_STATES: ReadonlySet<string> = new Set(NATIONAL_ROW_STATES);
const STATE_CODE = /^[A-Z]{2}$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

export { checkoutGitSha } from '../bundle/publish.ts';

/**
 * Whether a source is due (D-083): `forced` when named in `--source`; with an open filing window a
 * conditional single-file source every run (`hourly`, D-083) and any other once a day on the first
 * run at or after 09:00 UTC with no attempt that UTC day (`daily`); with no window, and always for
 * the FEC, on the first Monday run at or after 09:00 UTC with no attempt since Monday 00:00 UTC
 * (`weekly`); else null.
 */
export function dueReason(input: {
  adapter: FilingAdapter;
  parse: ParseContext;
  now: Date;
  lastAttemptAt: string | null;
  forced: boolean;
}): 'forced' | 'hourly' | 'daily' | 'weekly' | null {
  if (input.forced) {
    return 'forced';
  }
  const today = input.now.toISOString().slice(0, 10);
  const startOfToday = `${today}T00:00:00.000Z`;
  const afterNine = input.now.getUTCHours() >= DUE_HOUR_UTC;
  const attemptedToday = input.lastAttemptAt !== null && input.lastAttemptAt >= startOfToday;
  const weekly = (): 'weekly' | null =>
    input.now.getUTCDay() === MONDAY && afterNine && !attemptedToday ? 'weekly' : null;
  if (input.adapter.id === FEC_SOURCE || !hasOpenFilingWindow(input.parse, today)) {
    return weekly();
  }
  if (input.adapter.class === 'single_file' && input.adapter.conditional) {
    return 'hourly';
  }
  return afterNine && !attemptedToday ? 'daily' : null;
}

/**
 * The rows of a parse (step 5): each keyed and checked with BFilingSchema; a row that fails, and
 * the second and later rows with an equal key, are dropped and counted. Facts of kept rows only.
 * A national adapter's row takes the state of its `jurisdiction_text`, which must be one of the 50
 * states or DC; any other row is dropped and counted.
 */
export function buildFilingRows(
  adapter: Pick<FilingAdapter, 'id' | 'state'>,
  result: ParseResult,
): { rows: BFiling[]; facts: Fact[]; dropped: number } {
  const rows: BFiling[] = [];
  const facts: Fact[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const parsed of result.rows) {
    let state = adapter.state;
    if (adapter.state === NATIONAL_STATE) {
      const text = parsed.row.jurisdiction_text ?? '';
      if (!STATE_CODE.test(text) || !ROW_STATES.has(text)) {
        dropped += 1;
        continue;
      }
      state = text;
    }
    let key: string;
    try {
      key = filingKey({
        state,
        source: adapter.id,
        electionDate: parsed.row.election_date,
        officeText: parsed.row.office_text,
        rawName: parsed.row.name,
      });
    } catch {
      dropped += 1;
      continue;
    }
    const checked = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: adapter.id,
      state,
      election_kind: parsed.electionKind,
      office_hint: parsed.officeHint,
      raw: parsed.row,
    });
    if (!checked.success || seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    rows.push(checked.data);
    facts.push(...parsed.facts);
  }
  return { rows, facts, dropped };
}

/**
 * The snapshot status (P8-47): `full` when errors are at most 1% of rows plus errors and there
 * is a row, or the previous published snapshot also had 0 rows; else `none` with its reason.
 */
export function snapshotStatus(input: {
  rows: number;
  errors: number;
  previousRows: number | null;
}): { snapshot: 'full' } | { snapshot: 'none'; reason: 'parse_errors' | 'empty' } {
  if (input.errors * 100 > MAX_ERROR_PERCENT * (input.rows + input.errors)) {
    return { snapshot: 'none', reason: 'parse_errors' };
  }
  if (input.rows === 0 && input.previousRows !== 0) {
    return { snapshot: 'none', reason: 'empty' };
  }
  return { snapshot: 'full' };
}

/** The rows that match a personal-data pattern (D-084); only the count is ever reported. */
export function personalRowCount(rows: readonly BFiling[]): number {
  return rows.filter(filingRowLooksPersonal).length;
}

function cleanLabels(labels: readonly string[]): string[] {
  return [...new Set(labels.filter((l) => l.length >= 1 && l.length <= LABEL_MAX_LENGTH))]
    .sort(byteOrder)
    .slice(0, LABELS_MAX);
}

function previousOf(snapshot: SourceSnapshot | null): PreviousSnapshot | null {
  if (snapshot === null) {
    return null;
  }
  return {
    url: snapshot.url,
    rawKey: snapshot.raw_key,
    sha256: snapshot.raw_sha256,
    etag: snapshot.etag,
    lastModified: snapshot.last_modified,
    fetchedAt: snapshot.fetched_at,
  };
}

/** The newest archived body of a source (`--from-archive`), its day combined as replay combines it. */
async function fromArchive(ctx: RunContext, adapter: FilingAdapter): Promise<ArchivedBody> {
  const index = await indexRawFilings(ctx.bucket, adapter.state, adapter.id);
  const day = await newestArchivedDay(ctx.bucket, index);
  if (day === null) {
    return { kind: 'none' };
  }
  const multi = isMultiPartSource(adapter);
  return archivedBodyOfDay(ctx.bucket, {
    index,
    day,
    combineParts: multi ? (parts) => adapter.combineParts(parts) : null,
    labels: multi ? await readParts(ctx.bucket, adapter.id) : {},
  });
}

type Fetched =
  | { kind: 'body'; body: Uint8Array; snapshot: RawSnapshot }
  | { kind: 'not_modified' }
  | { kind: 'none'; reason: NoneReason; detail: string };

async function fetchSource(
  ctx: RunContext,
  adapter: FilingAdapter,
  parse: ParseContext,
  previous: PreviousSnapshot | null,
  opts: FilingsRunOptions,
): Promise<Fetched> {
  if (opts.fromArchive) {
    const archived = await fromArchive(ctx, adapter);
    switch (archived.kind) {
      case 'body':
        return archived;
      case 'none':
        return { kind: 'none', reason: 'fetch_failed', detail: 'no archived body' };
      case 'format':
        return { kind: 'none', reason: 'format', detail: 'archived parts refused' };
    }
  }
  let snapshot: RawSnapshot | null;
  try {
    snapshot = await adapter.fetch({ run: ctx, parse, previous });
  } catch (error) {
    if (error instanceof FilingFetchError) {
      return { kind: 'none', reason: error.reason, detail: error.reason };
    }
    return { kind: 'none', reason: 'fetch_failed', detail: errorClass(error) };
  }
  if (snapshot === null) {
    return { kind: 'not_modified' };
  }
  if (ctx.bucket.dryRun) {
    // A dry run stores no body, so a fetched list cannot be read back and parsed.
    const stored = await ctx.bucket.getBytes(snapshot.bodyKey);
    if (stored === null) {
      ctx.log.warn('filings.dry_run_no_body', { source: adapter.id, state: adapter.state });
      return { kind: 'none', reason: 'fetch_failed', detail: 'dry run stores no body' };
    }
    return { kind: 'body', body: stored, snapshot };
  }
  return { kind: 'body', body: await readRawBody(ctx.bucket, snapshot.bodyKey), snapshot };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Writes a source's three files of one state through parts (PIPE-runner rule 1): each part, then
 * each final name; returns their `_meta.json` entries.
 */
async function writeSourceFiles(
  ctx: RunContext,
  input: {
    state: string;
    source: string;
    rows: readonly BFiling[];
    facts: readonly Fact[];
    record: SourceSnapshot;
  },
): Promise<FileEntry[]> {
  const { state, source } = input;
  const files: { kind: SourceFileKind; bytes: Uint8Array; type: string; rows: number }[] = [
    {
      kind: 'rows',
      bytes: encodeNdjsonGz(sortFilings(input.rows)),
      type: 'application/gzip',
      rows: input.rows.length,
    },
    {
      kind: 'facts',
      bytes: encodeNdjsonGz(input.facts),
      type: 'application/gzip',
      rows: input.facts.length,
    },
    {
      kind: 'snapshot',
      bytes: Buffer.from(JSON.stringify(SourceSnapshotSchema.parse(input.record))),
      type: 'application/json',
      rows: 1,
    },
  ];
  const partKey = (kind: SourceFileKind) =>
    bucketKeys.stagePart(FILINGS_STAGE, state, sourceFileName(source, kind), ctx.runId);
  for (const file of files) {
    await ctx.bucket.putBytes(partKey(file.kind), file.bytes, file.type);
  }
  const entries: FileEntry[] = [];
  for (const file of files) {
    const part = await ctx.bucket.getBytes(partKey(file.kind));
    if (part === null) {
      throw new Error('a stage part is missing before its copy');
    }
    await ctx.bucket.putBytes(
      bucketKeys.stageOut(FILINGS_STAGE, state, sourceFileName(source, file.kind)),
      part,
      file.type,
    );
    entries.push({ name: metaFileName(source, file.kind), rows: file.rows, sha256: sha256(part) });
  }
  await ctx.bucket.delete(files.map((file) => partKey(file.kind)));
  return entries;
}

/** Rewrites the state's `_meta.json` last, listing these entries and, unchanged, the other sources' files. */
async function writeStateMeta(
  ctx: RunContext,
  input: {
    state: string;
    entries: readonly FileEntry[];
    checks: readonly Check[];
    startedAt: string;
    /** The checkout's commit, read once by a caller that writes many states. */
    gitSha?: string | null;
  },
): Promise<void> {
  const { state, entries } = input;
  const previous = await readFilingsMeta(ctx.bucket, state);
  const own = new Set(entries.map((entry) => entry.name));
  const ownChecks = new Set(input.checks.map((check) => check.name));
  const meta: StageMeta = {
    stage: FILINGS_STAGE,
    state,
    run_id: ctx.runId,
    started_at: input.startedAt,
    finished_at: new Date().toISOString(),
    git_sha: input.gitSha === undefined ? checkoutGitSha() : input.gitSha,
    files: [...(previous?.files ?? []).filter((file) => !own.has(file.name)), ...entries].sort(
      (a, b) => byteOrder(a.name, b.name),
    ),
    checks: [
      ...(previous?.checks ?? []).filter((check) => !ownChecks.has(check.name)),
      ...input.checks,
    ].sort((a, b) => byteOrder(a.name, b.name)),
    datasets: {},
  };
  await ctx.bucket.putJson(bucketKeys.stageMeta(FILINGS_STAGE, state), meta, StageMetaSchema);
}

/**
 * Writes a `full` source's three files through parts (PIPE-runner rule 1), then `_meta.json` last
 * listing every source file of the state: these and, unchanged, the other sources' files.
 */
async function writeFullSource(
  ctx: RunContext,
  input: {
    state: string;
    source: string;
    rows: readonly BFiling[];
    facts: readonly Fact[];
    record: SourceSnapshot;
    checks: readonly Check[];
    startedAt: string;
  },
): Promise<FileEntry[]> {
  const entries = await writeSourceFiles(ctx, input);
  await writeStateMeta(ctx, {
    state: input.state,
    entries,
    checks: input.checks,
    startedAt: input.startedAt,
  });
  return entries;
}

/**
 * A national source's `full` snapshot, one per state of the 50 and DC: each state's rows (an empty
 * file for a state with none), an empty facts file and its own record; every state's files first,
 * then each state's `_meta.json`.
 */
async function writeNationalSource(
  ctx: RunContext,
  input: {
    source: string;
    rows: readonly BFiling[];
    record: Omit<SourceSnapshot, 'state' | 'rows' | 'rows_sha256'>;
    checks: readonly Check[];
    startedAt: string;
  },
): Promise<Map<string, FileEntry[]>> {
  const byState = new Map<string, BFiling[]>();
  for (const row of input.rows) {
    const list = byState.get(row.state) ?? [];
    list.push(row);
    byState.set(row.state, list);
  }
  const written = new Map<string, FileEntry[]>();
  for (const state of NATIONAL_ROW_STATES) {
    const rows = byState.get(state) ?? [];
    written.set(
      state,
      await writeSourceFiles(ctx, {
        state,
        source: input.source,
        rows,
        facts: [],
        record: { ...input.record, state, rows: rows.length, rows_sha256: rowsSha256(rows) },
      }),
    );
  }
  const gitSha = checkoutGitSha();
  for (const [state, entries] of written) {
    await writeStateMeta(ctx, {
      state,
      entries,
      checks: input.checks,
      startedAt: input.startedAt,
      gitSha,
    });
  }
  return written;
}

/** The previous snapshot of a national source: the record of the first state that has one. */
async function nationalSnapshot(ctx: RunContext, source: string): Promise<SourceSnapshot | null> {
  for (const state of NATIONAL_ROW_STATES) {
    const record = await readSourceSnapshot(ctx.bucket, state, source);
    if (record !== null) {
      return record;
    }
  }
  return null;
}

type SourceRun = {
  outcome: SourceOutcome;
  files: FileEntry[];
  checks: Check[];
  /** A national source's files and checks by the state they were written to. */
  byState?: Map<string, FileEntry[]>;
};

async function runSource(
  ctx: RunContext,
  adapter: FilingAdapter,
  input: {
    parse: ParseContext;
    attempts: AttemptsFile;
    published: Readonly<Record<string, { rows: number; rows_sha256: string }>>;
    opts: FilingsRunOptions;
  },
): Promise<SourceRun> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const { parse, attempts, published, opts } = input;
  const state = adapter.state;
  const source = adapter.id;
  const attempt = attempts[source];
  const outcomeOf = (
    outcome: SourceOutcome['outcome'],
    rest: Partial<Omit<SourceOutcome, 'source' | 'state' | 'outcome'>> = {},
  ): SourceOutcome => ({
    source,
    state,
    outcome,
    reason: rest.reason ?? null,
    rows: rest.rows ?? 0,
    errors: rest.errors ?? 0,
    changed: rest.changed ?? false,
  });
  const log = (outcome: SourceOutcome, extra: Record<string, string> = {}): void => {
    const fields = {
      source,
      state,
      outcome: outcome.outcome,
      reason: outcome.reason,
      rows: outcome.rows,
      errors: outcome.errors,
      changed: outcome.changed,
      durationMs: Date.now() - started,
      ...extra,
    };
    if (outcome.outcome === 'none') {
      ctx.log.warn('filings.source_failed', fields);
    } else {
      ctx.log.info('filings.source_done', fields);
    }
  };
  const recordAttempt = async (outcome: 'full' | 'none' | 'not_modified'): Promise<void> => {
    if (opts.dryRun) {
      return;
    }
    attempts[source] = { state, attempted_at: ctx.now.toISOString(), outcome };
    await writeAttempts(ctx.bucket, attempts);
  };
  const fail = async (
    reason: NoneReason,
    detail: string,
    counts: { rows: number; errors: number },
    checks: Check[] = [],
    extra: Record<string, string> = {},
  ): Promise<SourceRun> => {
    if (!opts.dryRun) {
      const failure: SourceFailure = {
        stage: FILINGS_STAGE,
        state,
        source,
        run_id: ctx.runId,
        attempted_at: ctx.now.toISOString(),
        reason,
        detail,
      };
      await ctx.bucket.putJson(
        bucketKeys.stageFailed(FILINGS_STAGE, state, ctx.runId),
        failure,
        SourceFailureSchema,
      );
    }
    await recordAttempt('none');
    const outcome = outcomeOf('none', { reason, ...counts });
    log(outcome, extra);
    return { outcome, files: [], checks };
  };

  const national = state === NATIONAL_STATE;
  const previous =
    attempt !== undefined && (attempt.outcome === 'full' || attempt.outcome === 'not_modified')
      ? previousOf(
          national
            ? await nationalSnapshot(ctx, source)
            : await readSourceSnapshot(ctx.bucket, state, source),
        )
      : null;
  const fetched = await fetchSource(ctx, adapter, parse, previous, opts);
  if (fetched.kind === 'not_modified') {
    await recordAttempt('not_modified');
    const outcome = outcomeOf('not_modified');
    log(outcome);
    return { outcome, files: [], checks: [] };
  }
  if (fetched.kind === 'none') {
    return fail(fetched.reason, fetched.detail, { rows: 0, errors: 0 });
  }

  let result: ParseResult;
  try {
    result = adapter.parse(fetched.body, parse);
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return fail('format', 'format', { rows: 0, errors: 0 });
    }
    return fail('parse_failed', errorClass(error), { rows: 0, errors: 0 }, [], {
      errorClass: errorClass(error),
    });
  }

  const built = buildFilingRows(adapter, result);
  const rows = built.rows.length;
  const errors = result.errors + built.dropped;
  const detail = `rows ${String(rows)}, errors ${String(errors)}`;
  const status = snapshotStatus({ rows, errors, previousRows: published[source]?.rows ?? null });
  const personal = personalRowCount(built.rows);
  const checks: Check[] = [
    { name: `filings_snapshot:${source}`, passed: status.snapshot === 'full', detail },
    { name: `personal_data:${source}`, passed: personal === 0, detail },
  ];
  if (status.snapshot === 'none') {
    return fail(status.reason, detail, { rows, errors }, checks);
  }
  if (personal > 0) {
    // The count only: a matched value is never logged (D-084).
    return fail('personal_data', detail, { rows, errors }, checks, {
      personalRows: String(personal),
    });
  }

  const digest = rowsSha256(built.rows);
  const changed = published[source]?.rows_sha256 !== digest;
  let files: FileEntry[] = [];
  let byState: Map<string, FileEntry[]> | undefined;
  const record = {
    source,
    snapshot: 'full' as const,
    url: fetched.snapshot.url,
    fetched_at: fetched.snapshot.fetchedAt,
    parse_errors: errors,
    raw_key: fetched.snapshot.bodyKey,
    raw_sha256: fetched.snapshot.sha256,
    etag: fetched.snapshot.etag,
    last_modified: fetched.snapshot.lastModified,
    party_labels: cleanLabels(result.partyLabels),
    status_labels: cleanLabels(result.statusLabels),
    run_id: ctx.runId,
  };
  if (!opts.dryRun && national) {
    byState = await writeNationalSource(ctx, {
      source,
      rows: built.rows,
      record,
      checks,
      startedAt,
    });
  } else if (!opts.dryRun) {
    files = await writeFullSource(ctx, {
      state,
      source,
      rows: built.rows,
      facts: mergeFacts(built.facts).facts,
      record: { ...record, state, rows, rows_sha256: digest },
      checks,
      startedAt,
    });
  }
  await recordAttempt('full');
  const outcome = outcomeOf('full', { rows, errors, changed });
  log(outcome);
  return byState === undefined ? { outcome, files, checks } : { outcome, files, checks, byState };
}

/** The adapters a run selects, in `id` order: by `--source` and by `--state`. */
export function selectAdapters(
  adapters: readonly FilingAdapter[],
  opts: Pick<FilingsRunOptions, 'sources' | 'states'>,
): FilingAdapter[] {
  return adapters
    .filter((adapter) => opts.sources === null || opts.sources.includes(adapter.id))
    .filter((adapter) => opts.states === null || opts.states.includes(adapter.state))
    .sort((a, b) => byteOrder(a.id, b.id));
}

/** runFilings with the files written and the checks of each state. */
export async function runFilingsDetailed(
  ctx: RunContext,
  opts: FilingsRunOptions,
): Promise<FilingsRunDetail> {
  const selected = selectAdapters(opts.adapters ?? FILING_ADAPTERS, opts);
  const states = new Map<string, { files: FileEntry[]; checks: Check[] }>();
  if (selected.length === 0) {
    return {
      outcomes: [],
      changedSources: [],
      publication: { status: 'none' },
      exitCode: 0,
      states,
    };
  }
  const attempts: AttemptsFile = { ...(await readAttempts(ctx.bucket)) };
  const published = await readPublished(ctx.bucket);
  const contexts = new Map<string, ParseContext>();
  const outcomes: SourceOutcome[] = [];
  let due = false;
  let failed = false;
  for (const adapter of selected) {
    let parse = contexts.get(adapter.state);
    if (parse === undefined) {
      parse =
        adapter.state === NATIONAL_STATE
          ? await loadNationalParseContext(ctx, ctx.today, NATIONAL_OFFICE_TYPES)
          : await loadParseContext(ctx, adapter.state, ctx.today);
      contexts.set(adapter.state, parse);
    }
    const reason = dueReason({
      adapter,
      parse,
      now: ctx.now,
      lastAttemptAt: attempts[adapter.id]?.attempted_at ?? null,
      forced: opts.sources?.includes(adapter.id) ?? false,
    });
    if (reason === null) {
      ctx.log.debug('filings.source_skipped', { source: adapter.id, state: adapter.state });
      outcomes.push({
        source: adapter.id,
        state: adapter.state,
        outcome: 'skipped',
        reason: null,
        rows: 0,
        errors: 0,
        changed: false,
      });
      continue;
    }
    due = true;
    let run: SourceRun;
    try {
      run = await runSource(ctx, adapter, { parse, attempts, published, opts });
    } catch (error) {
      // One source's failure never stops another; its class is logged, never its message.
      ctx.log.error('filings.source_failed', {
        source: adapter.id,
        state: adapter.state,
        outcome: 'none',
        reason: 'parse_failed',
        errorClass: errorClass(error),
      });
      run = {
        outcome: {
          source: adapter.id,
          state: adapter.state,
          outcome: 'none',
          reason: 'parse_failed',
          rows: 0,
          errors: 0,
          changed: false,
        },
        files: [],
        checks: [],
      };
    }
    outcomes.push(run.outcome);
    failed ||= run.outcome.outcome === 'none';
    const entry = states.get(adapter.state) ?? { files: [], checks: [] };
    entry.files.push(...run.files);
    entry.checks.push(...run.checks);
    states.set(adapter.state, entry);
    // A national source's files are each state's; its checks are in each state's `_meta.json`.
    for (const [state, files] of run.byState ?? []) {
      const into = states.get(state) ?? { files: [], checks: [] };
      into.files.push(...files);
      into.checks.push(...run.checks);
      states.set(state, into);
    }
  }
  const changed = outcomes.filter((outcome) => outcome.outcome === 'full' && outcome.changed);
  const publication = opts.dryRun ? { status: 'none' as const } : await publish(ctx, changed, opts);
  return {
    outcomes,
    changedSources: changed.map((outcome) => outcome.source),
    publication,
    exitCode:
      (due && failed) || publication.status === 'refused' || publication.status === 'unreadable'
        ? 1
        : 0,
    states,
  };
}

/**
 * One filings-only bundle with every changed source, its rows read back from its stage output and
 * checked against its record. Below the revision that carries filings nothing is published
 * and `published.json` stays as it is, so each changed source is published by the first run at
 * that revision.
 */
async function publish(
  ctx: RunContext,
  changed: readonly SourceOutcome[],
  opts: FilingsRunOptions,
): Promise<Publication> {
  if (changed.length === 0) {
    return { status: 'none' };
  }
  const writerRevision = opts.writerRevision ?? BUNDLE_SCHEMA_REVISION;
  if (!revisionWritesFilings(writerRevision)) {
    ctx.log.info('filings.publish_deferred', {
      revision: writerRevision,
      changedSources: changed.length,
    });
    return { status: 'deferred' };
  }
  const sources: FilingsBundleSource[] = [];
  for (const outcome of changed) {
    const national = outcome.state === NATIONAL_STATE;
    // A national source is one full source in every state (one `filing_sources` entry each).
    for (const state of national ? NATIONAL_ROW_STATES : [outcome.state]) {
      const read = await readSourceRows(ctx.bucket, state, outcome.source);
      if (read === null) {
        // The run just wrote these files; a mismatch is a defect, so nothing is published.
        ctx.log.error('filings.publish_unreadable', { source: outcome.source, state });
        return { status: 'unreadable' };
      }
      sources.push({
        source: outcome.source,
        state,
        fetchedAt: read.snapshot.fetched_at,
        rows: read.rows,
        ...(national ? { national: true } : {}),
      });
    }
  }
  return publishFilingsBundle(ctx, sources, { writerRevision });
}

/** Runs every selected adapter that is due, one at a time; exit code 1 when any due source ended `none` (PIPE-runner rule 4). */
export async function runFilings(
  ctx: RunContext,
  opts: FilingsRunOptions,
): Promise<FilingsRunResult> {
  const { outcomes, changedSources, publication, exitCode } = await runFilingsDetailed(ctx, opts);
  const due = outcomes.filter((outcome) => outcome.outcome !== 'skipped');
  // PIPE-run-records: the run's record counts the sources it ran and what they read.
  addRunCounts({
    sources_run: due.length,
    sources_failed: due.filter((outcome) => outcome.outcome === 'none').length,
    sources_not_modified: due.filter((outcome) => outcome.outcome === 'not_modified').length,
    sources_changed: changedSources.length,
    rows_read: due.reduce((sum, outcome) => sum + outcome.rows, 0),
    row_errors: due.reduce((sum, outcome) => sum + outcome.errors, 0),
  });
  return { outcomes, changedSources, publication, exitCode };
}

/** The StageResult of one state's run, for `s08Filings`. */
export function stageResultOf(detail: FilingsRunDetail, state: string): StageResult {
  const entry = detail.states.get(state);
  return { files: entry?.files ?? [], checks: entry?.checks ?? [], datasets: {} };
}

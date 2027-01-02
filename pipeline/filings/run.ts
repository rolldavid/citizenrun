// The filings runner (PIPE-filings, PIPE-runner): which sources are due, the fetch, the parse, the
// `full`/`none` rule, the stage outputs and change detection, one source at a time, then one
// filings-only bundle with every changed source. A failed source keeps its last good files and
// never stops another. No line logs a row value, a name, an office text, a raw key or a URL (D-116).
// Due rules (D-945): every adapter of a jurisdiction with an open filing window on every hourly
// run, every other adapter and every national source on the 09:29 UTC run (`dueThisRun`); a
// `<st>-notices` adapter (8.8) every hourly run while any window of its state is open, a county's
// or city's included, and once a day otherwise. A
// scheduled run is planned once (`planFilings`), each state's job runs its planned sources with
// `publish: false` and records them under `pipeline-state/filings/runs/<run id>/`, and
// `filings publish --run` publishes once for the whole run.
import { createHash } from 'node:crypto';
import {
  BFilingSchema,
  BUNDLE_SCHEMA_REVISION,
  IsoInstantSchema,
  SlugSchema,
  StateCodeSchema,
  filingRowLooksPersonal,
  looksPersonal,
} from '@citizenrun/shared';
import type { BFiling, FilingsRead } from '@citizenrun/shared';
import { z } from 'zod';
import { publishFilingsBundle, revisionWritesFilings } from '../bundle/filings-bundle.ts';
import type { FilingsBundleSource, PublishResult } from '../bundle/filings-bundle.ts';
import { checkoutGitSha } from '../bundle/publish.ts';
import { hourlyEntries, isDue as snapshotIsDue } from '../crawlers/archiver.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { Fact } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { addRunCounts } from '../lib/run-record.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import { fecRunChecks } from './adapters/fec/adapter.ts';
import { f2RunCheck } from './adapters/fec-f2/adapter.ts';
import { loadNationalParseContext, loadParseContext } from './context.ts';
import { applyMonotonicFilingLifecycle } from './candidate-enrichment.ts';
import { mergeFacts } from './cross-check.ts';
import { filingKey } from './filing-key.ts';
import { recordFirstSeen } from './first-seen.ts';
import {
  FilingSidecarSchema,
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
  isComplete,
  filingHash,
  incompleteSince,
  lastReadOf,
  provenBy,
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
  writeLastRead,
} from './state-files.ts';
import type { AttemptsFile, SourceFailure, SourceFileKind, SourceSnapshot } from './state-files.ts';
import { FilingFetchError, FilingFormatError, NONE_REASONS, isMultiPartSource } from './types.ts';
import type {
  FilingAdapter,
  NoneReason,
  ParseContext,
  ParseResult,
  PreviousSnapshot,
  RawSnapshot,
} from './types.ts';
import {
  DueSourceIdentitySchema,
  buildDueSourceIdentity,
  dailyDuePlanKey,
  dueSourceKey,
  isOverdueCarryoverEligible,
  overdueEligibleSources,
  persistDailyDuePlan,
  readDailyDuePlan,
  readIndividualAttempt,
  reconcileDailyDuePlan,
  recordIndividualAttempt,
  retireDueSource,
  runAttemptKey,
  writeDailyDuePlan,
} from './due-plan.ts';
import type {
  DailyDueEntry,
  DailyDuePlan,
  DueSourceIdentity,
  IndividualAttemptRecord,
  OverdueSourceAlert,
  ReceiptLike,
} from './due-plan.ts';
import {
  DAILY_HOUR_UTC,
  buildUncoveredOpenIssuersTelemetry,
  collectMissingVoteDayBodies,
  countMissingVoteDayBodiesByState,
  countUndatedSpringBodies,
  dueThisRun,
  findUncoveredOpenFilingIssuers,
  formatUncoveredOpenFilingSummary,
  openParallelTracksByState,
  resolveAuthorityZone,
  summarizeUncoveredOpenFilingIssuers,
} from './windows.ts';
import type {
  FilingDiscoveryTask,
  FilingWindow,
  MissingVoteDayBody,
  MissingVoteDayStateSummary,
  OpenWindows,
  OpenWindowsDeps,
  ParallelTrackOverlap,
  ParallelTrackWindow,
  UncoveredIssuerStateSummary,
  UncoveredOpenIssuersTelemetry,
  UndatedSpringBodiesCounter,
  ZoneResolver,
} from './windows.ts';
import {
  DEFAULT_READER_REVISION,
  buildSourceScopeObligation,
  readStoredBodyRecord,
  reconcileScopeReceipts,
  writeRunScopeReceipts,
  writeStoredBodyRecord,
} from './scope-receipts.ts';
import type { ScopeReceipt } from './scope-receipts.ts';
import { inventoryFromAdaptersAndSnapshots, tickSlotSeeder } from './slot-seeder.ts';
import { runFilingOfficeWatchStep } from './watched.ts';
import type { FilingOfficeWatchRunOptions, FilingOfficeWatchRunResult } from './watched.ts';
import { loadTimezoneRegister } from '../lib/timezones.ts';
import { appendAll } from '../lib/arrays.ts';

export {
  DueSourceIdentitySchema,
  buildDueSourceIdentity,
  dailyDuePlanKey,
  dueSourceKey,
  isOverdueCarryoverEligible,
  overdueEligibleSources,
  persistDailyDuePlan,
  readDailyDuePlan,
  readIndividualAttempt,
  reconcileDailyDuePlan,
  recordIndividualAttempt,
  retireDueSource,
  runAttemptKey,
  runFilingOfficeWatchStep,
  writeDailyDuePlan,
};
export type {
  DailyDueEntry,
  DailyDuePlan,
  DueSourceIdentity,
  FilingOfficeWatchRunOptions,
  FilingOfficeWatchRunResult,
  IndividualAttemptRecord,
  OverdueSourceAlert,
  ReceiptLike,
};

export type FilingsRunOptions = {
  readonly sources: readonly string[] | null;
  readonly states: readonly string[] | null;
  readonly fromArchive: boolean;
  readonly dryRun: boolean;
  readonly adapters?: readonly FilingAdapter[];
  /** The county and city adapters' jurisdictions (a registry's); none when not given. */
  readonly jurisdictions?: ReadonlyMap<string, string>;
  /** False for `--no-publish`: the stage outputs and records only, no bundle; default true. */
  readonly publish?: boolean;
  /** The run's plan (`planFilings`): when given, exactly its sources are due. */
  readonly plan?: RunPlan | null;
  /** The open windows; read from stage 5's outputs when not given. */
  readonly open?: OpenWindows;
  /**
   * The states with any open window, a county's or city's included, for the notice adapters;
   * read with `open` when neither is given, else only `open`'s statewide windows count.
   */
  readonly openStates?: ReadonlySet<string>;
  /** BUNDLE_SCHEMA_REVISION; only tests set it. */
  readonly writerRevision?: number;
  /** The folder a published bundle's promotion artifact is written to; default none. */
  readonly artifactDir?: string | null;
  /**
   * The sources the pipeline may never fetch (`localOnlySources`, D-1005): a `disallowed` outcome
   * of one is left for local collection and does not fail the run. None when not given.
   */
  readonly localOnly?: ReadonlySet<string>;
  /** Overdue eligible sources carried forward from an earlier incomplete daily check. */
  readonly overdue?: ReadonlySet<string>;
  /** Reader revision tag bound into scope receipts so 304 responses reparse on revision bumps. */
  readonly readerRevision?: string;
  /**
   * When true (hourly scheduled workflow), only a failing source whose filing window is currently
   * open and that has brought no data for at least `OPEN_WINDOW_STALE_HOURS` (24h) fails the run.
   * Closed-window failures are still logged by name and count and retried on the daily cadence.
   */
  readonly openWindowAlarm?: boolean;
};

/** Hours an open-window filing source may go without fresh data before alarming the job. */
export const OPEN_WINDOW_STALE_HOURS = 24;

/** Per-source failure record emitted in `filings.failed_sources_summary`. */
export type FailedSourceSummaryEntry = {
  readonly source: string;
  readonly state: string;
  readonly reason: NoneReason | null;
  readonly openWindow: boolean;
  readonly stale: boolean;
};

/**
 * True when an adapter's own filing window is open at the current run time (statewide window,
 * jurisdiction-scoped window for local adapters, or any open window in state for notice adapters).
 */
export function sourceHasOpenWindow(
  adapter: Pick<FilingAdapter, 'id' | 'state'>,
  jurisdictionKey: string | null,
  open: OpenWindows,
  openStates?: ReadonlySet<string>,
): boolean {
  if (adapter.state === NATIONAL_STATE) {
    return false;
  }
  if (isNoticeAdapter(adapter.id)) {
    return open.states.has(adapter.state) || (openStates?.has(adapter.state) ?? false);
  }
  return jurisdictionKey === null
    ? open.states.has(adapter.state)
    : open.jurisdictions.has(jurisdictionKey);
}

/**
 * True when a failing open-window source has no prior accepted data or its last accepted data is
 * at least `staleHours` old (default 24 hours).
 */
export function isOpenWindowStaleFailure(
  priorFetchedAt: string | null,
  now: Date,
  staleHours: number = OPEN_WINDOW_STALE_HOURS,
): boolean {
  if (priorFetchedAt === null) {
    return true;
  }
  const priorMs = Date.parse(priorFetchedAt);
  if (Number.isNaN(priorMs)) {
    return true;
  }
  return now.getTime() - priorMs >= staleHours * 3_600_000;
}

/**
 * Decides whether a source's outcome should fail the filings job (`exitCode = 1`).
 * - Under `'strict'` policy (direct runs), any unhandled `none` outcome fails the run.
 * - Under `'open_window_24h'` policy (hourly scheduled runs), closed-window failures are noted
 *   without failing the job, while open-window sources fail once they have gone 24+ hours (or
 *   never succeeded) without fresh data.
 */
export function shouldFailFilingsRunForSource(input: {
  readonly outcome: Pick<SourceOutcome, 'source' | 'outcome' | 'reason'>;
  readonly listedEmpty: boolean;
  readonly localOnly: ReadonlySet<string> | undefined;
  readonly hasOpenWindow: boolean;
  readonly priorFetchedAt: string | null;
  readonly now: Date;
  readonly policy: 'strict' | 'open_window_24h';
}): boolean {
  if (
    input.outcome.outcome !== 'none' ||
    leftForLocalCollection(input.outcome, input.localOnly) ||
    input.listedEmpty
  ) {
    return false;
  }
  if (input.policy === 'strict') {
    return true;
  }
  if (!input.hasOpenWindow) {
    return false;
  }
  return isOpenWindowStaleFailure(input.priorFetchedAt, input.now, OPEN_WINDOW_STALE_HOURS);
}

/** True when a source's `none` outcome is a refusal of a source left for local collection. */
export function leftForLocalCollection(
  outcome: Pick<SourceOutcome, 'source' | 'outcome' | 'reason'>,
  localOnly: ReadonlySet<string> | undefined,
): boolean {
  return (
    outcome.outcome === 'none' &&
    outcome.reason === 'disallowed' &&
    (localOnly?.has(outcome.source) ?? false)
  );
}

export type SourceOutcome = {
  readonly source: string;
  readonly state: string;
  readonly outcome: 'skipped' | 'not_modified' | 'full' | 'partial' | 'none';
  readonly reason: NoneReason | null;
  readonly rows: number;
  readonly errors: number;
  readonly changed: boolean;
  /** Keys of a stored snapshot not seen in an earlier one (`first-seen`); 0 otherwise. */
  readonly newKeys: number;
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

/** At most 1% of a list's rows may fail to parse for a `full` snapshot (P8-47). */
const MAX_ERROR_PERCENT = 1;
/**
 * A short list (under 100 rows total) with exactly one parse error publishes as a partial snapshot, a
 * read that is not complete, so valid candidates are still added/updated without marking anyone gone.
 */
const SHORT_LIST_MAX_TOTAL = 100;
const SHORT_LIST_MAX_ERRORS = 1;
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

const MAX_ERROR_MESSAGE_LENGTH = 200;
const URL_PATTERN = /\bhttps?:\/\/\S+/giu;
const BUCKET_KEY_PATTERN = /\b(?:raw|stage-out|pipeline-state)\/[^\s,;]+/giu;
const SECRET_PATTERN =
  /\b(?:api[_-]?key|token|secret|password|passwd|authorization|bearer|cookie|session)\s*[:=]\s*\S+/giu;
const BEARER_PATTERN = /\bbearer\s+[A-Za-z0-9._~+/-]+=*/giu;

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

function stripControlChars(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  return out;
}

/**
 * Sanitizes a fetch error message for structured operational logs: collapses whitespace/control
 * characters, redacts URLs, bucket keys, and secret/credential tokens, drops any text matching a
 * personal-data pattern, and truncates to 200 characters.
 */
export function sanitizeErrorMessage(message: string): string | null {
  const collapsed = stripControlChars(message).replace(/\s+/gu, ' ').trim();
  if (collapsed === '') {
    return null;
  }
  const redacted = collapsed
    .replace(URL_PATTERN, '[redacted-url]')
    .replace(BUCKET_KEY_PATTERN, '[redacted-key]')
    .replace(SECRET_PATTERN, '[redacted]')
    .replace(BEARER_PATTERN, '[redacted]');
  if (looksPersonal(redacted)) {
    return null;
  }
  const truncated =
    redacted.length > MAX_ERROR_MESSAGE_LENGTH
      ? `${redacted.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`
      : redacted;
  return truncated === '' ? null : truncated;
}

export { checkoutGitSha } from '../bundle/publish.ts';

/** Why a source is due on a run, or null when it is not. */
export type DueReason = 'forced' | 'planned' | 'window' | 'daily' | 'carryover';

/** The id suffix of the notice adapters (8.8 PIPE-crawl-candidates). */
const NOTICE_ADAPTER_SUFFIX = '-notices';

/** True for a `<st>-notices` adapter, whose body is built from stage 6's candidates, not fetched. */
export function isNoticeAdapter(id: string): boolean {
  return id.endsWith(NOTICE_ADAPTER_SUFFIX);
}

/**
 * Whether a source is due (D-945): `forced` when named in `--source`; with a plan, `planned` for
 * exactly its sources; else `carryover` when an eligible overdue source failed or had no receipt
 * earlier today; else by `dueThisRun`: `window` while its jurisdiction's filing window is open
 * (a county or city adapter by its jurisdiction, any other by its state), `daily` on the 09:29 UTC
 * run (a national source only then). A notice adapter (8.8) is `window` while its state has any
 * open window (`openStates`, or a statewide one in `open`), else `daily` on the 09:29 run.
 */
export function dueReason(input: {
  adapter: Pick<FilingAdapter, 'id' | 'state' | 'opensOn'>;
  jurisdictionKey: string | null;
  open: OpenWindows;
  now: Date;
  forced: boolean;
  planned: ReadonlySet<string> | null;
  openStates?: ReadonlySet<string>;
  overdue?: ReadonlySet<string>;
}): DueReason | null {
  if (input.forced) {
    return 'forced';
  }
  if (
    input.adapter.opensOn !== undefined &&
    input.adapter.opensOn !== null &&
    input.now.toISOString().slice(0, 10) < input.adapter.opensOn
  ) {
    return null;
  }
  if (input.planned !== null) {
    return input.planned.has(input.adapter.id) ? 'planned' : null;
  }
  if (isNoticeAdapter(input.adapter.id) && input.adapter.state !== NATIONAL_STATE) {
    if (sourceHasOpenWindow(input.adapter, input.jurisdictionKey, input.open, input.openStates)) {
      return 'window';
    }
    if (input.overdue?.has(input.adapter.id) ?? false) {
      return 'carryover';
    }
    return input.now.getUTCHours() === DAILY_HOUR_UTC ? 'daily' : null;
  }
  const subject = { state: input.adapter.state, jurisdictionKey: input.jurisdictionKey };
  const windowOpen = sourceHasOpenWindow(
    input.adapter,
    input.jurisdictionKey,
    input.open,
    input.openStates,
  );
  if (windowOpen) {
    return 'window';
  }
  if (input.overdue?.has(input.adapter.id) ?? false) {
    return 'carryover';
  }
  if (!dueThisRun(subject, input.open, input.now)) {
    return null;
  }
  return 'daily';
}

/**
 * The open windows at `now` (as `openWindows` reads them, from every state's latest stage 5
 * output) and the states with any open window, statewide or a county's or city's, plus active
 * parallel tracks and overlap diagnostics per state.
 */
export async function openWindowsByState(
  ctx: RunContext,
  now: Date,
  deps: OpenWindowsDeps = {},
): Promise<{
  open: OpenWindows;
  openStates: Set<string>;
  parallelTracks: Map<string, ParallelTrackWindow[]>;
  overlaps: Map<string, ParallelTrackOverlap[]>;
  openWindowList: FilingWindow[];
}> {
  return openParallelTracksByState(ctx, now, deps);
}

/**
 * The rows of a parse (step 5): each keyed and checked with BFilingSchema; a row that fails, and
 * the second and later rows with an equal key, are dropped and counted. Facts of kept rows only.
 * A national adapter's row takes the state of its `jurisdiction_text`, which must be one of the 50
 * states or DC; any other row is dropped and counted. `unstated` has the filings no status is
 * true of, by filingHash.
 */
export function buildFilingRows(
  adapter: Pick<FilingAdapter, 'id' | 'state'>,
  result: ParseResult,
): { rows: BFiling[]; facts: Fact[]; dropped: number; unstated: string[] } {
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
    appendAll(facts, parsed.facts);
  }
  const unstated: string[] = [];
  for (const parts of result.unstated ?? []) {
    try {
      unstated.push(filingHash(filingKey({ state: adapter.state, source: adapter.id, ...parts })));
    } catch {
      dropped += 1;
    }
  }
  return { rows, facts, dropped, unstated: unstated.sort(byteOrder) };
}

/**
 * The snapshot status: `full` when errors are at most 1% of rows plus errors and there is a row,
 * or the previous published snapshot also had 0 rows, or the adapter read records it withheld by
 * its own rules and none failed; `partial` when a short list (under 100 total rows) has at least
 * one valid row and exactly one parse error (valid rows are kept and published as a read that is not
 * complete, so no existing candidate is removed); else `none` with its reason.
 */
export function snapshotStatus(input: {
  rows: number;
  errors: number;
  previousRows: number | null;
  withheld?: number;
  /**
   * True for fragmented multi-notice sources where single-notice parsing errors must preserve all
   * other intact notices in the same run as a `partial` (incomplete) snapshot instead of dropping
   * the entire batch.
   */
  preserveIntactOnErrors?: boolean;
}):
  | { snapshot: 'full' }
  | { snapshot: 'partial' }
  | { snapshot: 'none'; reason: 'parse_errors' | 'empty' } {
  const total = input.rows + input.errors;
  if (input.errors * 100 > MAX_ERROR_PERCENT * total) {
    if (
      input.rows > 0 &&
      (input.preserveIntactOnErrors === true ||
        (input.errors <= SHORT_LIST_MAX_ERRORS && total < SHORT_LIST_MAX_TOTAL))
    ) {
      return { snapshot: 'partial' };
    }
    return { snapshot: 'none', reason: 'parse_errors' };
  }
  const readButWithheld = (input.withheld ?? 0) > 0 && input.errors === 0;
  if (input.rows === 0 && input.previousRows !== 0 && !readButWithheld) {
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
  | {
      kind: 'body';
      body: Uint8Array;
      snapshot: RawSnapshot;
      /** Of a body from the archive: the parts it was built from. */
      parts?: readonly string[];
    }
  | { kind: 'not_modified' }
  | { kind: 'none'; reason: NoneReason; detail: string; errorMessage?: string };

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
    if (error instanceof ForbiddenHostError) {
      return { kind: 'none', reason: 'disallowed', detail: 'forbidden_host' };
    }
    if (error instanceof FilingFetchError) {
      const errorMessage =
        error.message !== error.reason ? sanitizeErrorMessage(error.message) : null;
      return errorMessage !== null
        ? {
            kind: 'none',
            reason: error.reason,
            detail: `${error.reason}: ${errorMessage}`,
            errorMessage,
          }
        : { kind: 'none', reason: error.reason, detail: error.reason };
    }
    const cls = errorClass(error);
    const errorMessage = error instanceof Error ? sanitizeErrorMessage(error.message) : null;
    return errorMessage !== null
      ? { kind: 'none', reason: 'fetch_failed', detail: `${cls}: ${errorMessage}`, errorMessage }
      : { kind: 'none', reason: 'fetch_failed', detail: cls };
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

/**
 * D-945: a body whose SHA-256 equals the last `full` snapshot's is not modified. Its stored copy is
 * removed and its sidecar marked `unchanged`, as the archiver does, so an unchanged list costs one
 * fetch and one sidecar. The copy is kept when the earlier body it repeats is no longer stored.
 */
async function keptAsUnchanged(
  ctx: RunContext,
  snapshot: RawSnapshot,
  previous: PreviousSnapshot,
): Promise<boolean> {
  if (
    snapshot.sha256 !== previous.sha256 ||
    snapshot.bodyKey === previous.rawKey ||
    (await ctx.bucket.head(previous.rawKey)) === null
  ) {
    return false;
  }
  const sidecarKey = snapshot.bodyKey.replace(/\.[a-z0-9]+$/, '.json');
  const sidecar = await ctx.bucket.readIndexFile(sidecarKey, FilingSidecarSchema);
  if (sidecar === null) {
    return false;
  }
  await ctx.bucket.putJson(sidecarKey, { ...sidecar, unchanged: true }, FilingSidecarSchema);
  await ctx.bucket.delete([snapshot.bodyKey]);
  return true;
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
  /** A `full` snapshot's fetch time, `Last-Modified`, raw hash, and completeness, for run and scope records. */
  fetched?: {
    fetchedAt: string;
    lastModified: string | null;
    rawSha256: string;
    complete: boolean;
  };
  /** Prior stored raw body sha256 confirmed by a 304 `not_modified` response, if any. */
  priorRawSha256?: string | null;
  /** A national source's files and checks by the state they were written to. */
  byState?: Map<string, FileEntry[]>;
  /** True for a `none` (`empty`) snapshot of a list the source answered with no one on it. */
  listedEmpty?: boolean;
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
    newKeys: rest.newKeys ?? 0,
  });
  const log = (
    outcome: SourceOutcome,
    extra: Record<string, string> = {},
    listedEmpty = false,
  ): void => {
    const fields = {
      source,
      state,
      outcome: outcome.outcome,
      reason: outcome.reason,
      rows: outcome.rows,
      errors: outcome.errors,
      changed: outcome.changed,
      newKeys: outcome.newKeys,
      durationMs: Date.now() - started,
      ...extra,
    };
    if (leftForLocalCollection(outcome, opts.localOnly)) {
      ctx.log.info('filings.source_local_only', fields);
    } else if (listedEmpty) {
      ctx.log.info('filings.source_empty', fields);
    } else if (outcome.outcome === 'none') {
      ctx.log.warn('filings.source_failed', fields);
    } else {
      ctx.log.info('filings.source_done', fields);
    }
  };
  const recordAttempt = async (
    outcome: 'full' | 'partial' | 'none' | 'not_modified',
  ): Promise<void> => {
    if (opts.dryRun) {
      return;
    }
    const entry = { state, attempted_at: ctx.now.toISOString(), outcome };
    attempts[source] = entry;
    // Re-read just before the write: the jobs of one run write attempts.json side by side, and
    // `filings publish` puts back any entry a concurrent write lost (mergeRunAttempts).
    await writeAttempts(ctx.bucket, { ...(await readAttempts(ctx.bucket)), [source]: entry });
  };
  const fail = async (
    reason: NoneReason,
    detail: string,
    counts: { rows: number; errors: number },
    checks: Check[] = [],
    extra: Record<string, string> = {},
    listedEmpty = false,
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
    log(outcome, extra, listedEmpty);
    return listedEmpty
      ? { outcome, files: [], checks, listedEmpty }
      : { outcome, files: [], checks };
  };

  const national = state === NATIONAL_STATE;
  const last =
    attempt !== undefined &&
    (attempt.outcome === 'full' ||
      attempt.outcome === 'partial' ||
      attempt.outcome === 'not_modified')
      ? national
        ? await nationalSnapshot(ctx, source)
        : await readSourceSnapshot(ctx.bucket, state, source)
      : null;
  const previous = previousOf(last);
  /** The list's last record, also when a read since then failed. */
  const recorded =
    last ??
    (national
      ? await nationalSnapshot(ctx, source)
      : await readSourceSnapshot(ctx.bucket, state, source));
  const response = await fetchSource(ctx, adapter, parse, previous, opts);
  if (response.kind === 'none') {
    const extra: Record<string, string> =
      response.errorMessage !== undefined ? { errorMessage: response.errorMessage } : {};
    return fail(response.reason, response.detail, { rows: 0, errors: 0 }, [], extra);
  }
  /** The list was read and is as its last snapshot has it. A body built from the bucket is no read. */
  const recordUnchanged = async (): Promise<void> => {
    if (last !== null && !opts.dryRun && !isNoticeAdapter(source)) {
      const readAt = ctx.now.toISOString();
      const complete = await isComplete(ctx.bucket, source, {
        errors: last.parse_errors,
        startedAt: ctx.now,
      });
      await writeLastRead(ctx.bucket, source, {
        readAt,
        rawSha256: last.raw_sha256,
        complete,
        incompleteSince: await incompleteSince(
          ctx.bucket,
          source,
          { complete, at: readAt },
          last,
          ctx.now,
        ),
      });
    }
  };
  const notModified = async (): Promise<SourceRun> => {
    await recordUnchanged();
    await recordAttempt('not_modified');
    const outcome = outcomeOf('not_modified');
    log(outcome, { body: 'unchanged' });
    return { outcome, files: [], checks: [], priorRawSha256: previous?.sha256 ?? null };
  };
  let fetched: Extract<Fetched, { kind: 'body' }>;
  let original: BFiling[] | null = null;
  /** Whether the body is the stored one of an unchanged list that had rows no reader could read. */
  let reread = false;
  if (
    response.kind === 'not_modified' ||
    (!opts.fromArchive &&
      !ctx.bucket.dryRun &&
      previous !== null &&
      (await keptAsUnchanged(ctx, response.snapshot, previous)))
  ) {
    const unread = last !== null && last.parse_errors > 0;
    const rechecked =
      adapter.recheckPlacement === true && !national && adapter.class === 'single_file';
    const readerRevision = opts.readerRevision ?? DEFAULT_READER_REVISION;
    let revisionReparseRequired = false;
    if (previous !== null && !opts.dryRun && !opts.fromArchive) {
      const priorStoredBody = await readStoredBodyRecord(ctx.bucket, source);
      if (priorStoredBody !== null && priorStoredBody.bodySha256 === previous.sha256) {
        const priorObligation = priorStoredBody.coverageManifest[0]?.obligation;
        const obligationRecord =
          priorObligation !== undefined
            ? {
                source,
                obligation: { ...priorObligation, revision: readerRevision },
                requiredReaderRevision: readerRevision,
              }
            : buildSourceScopeObligation({
                state,
                source,
                jurisdictionKey: opts.jurisdictions?.get(source) ?? null,
                expectedPublicationDay: ctx.today,
                track: 'daily',
                revision: readerRevision,
              });
        const check = reconcileScopeReceipts({
          obligations: [obligationRecord],
          receipts: [
            {
              receiptId: `${ctx.runId}:${source}:304`,
              source,
              attemptedAt: ctx.now.toISOString(),
              outcome: 'not_modified',
              readerRevision,
              bodySha256: null,
              priorBodySha256: previous.sha256,
              coverageManifest: [],
            },
          ],
          storedBodies: new Map([[priorStoredBody.bodySha256, priorStoredBody]]),
        });
        revisionReparseRequired = check.reparseRequired.length > 0;
      }
    }
    if (
      previous === null ||
      opts.dryRun ||
      opts.fromArchive ||
      !(unread || rechecked || revisionReparseRequired)
    ) {
      return notModified();
    }
    const storedBody = (at: string, body: Uint8Array): typeof fetched => ({
      kind: 'body',
      body,
      snapshot: {
        bodyKey: previous.rawKey,
        sha256: previous.sha256,
        fetchedAt: at,
        url: previous.url,
        etag: previous.etag,
        lastModified: previous.lastModified,
      },
    });
    const body = await ctx.bucket.getBytes(previous.rawKey);
    const verified = body !== null && sha256(body) === previous.sha256 ? body : null;
    if ((unread || revisionReparseRequired) && verified !== null) {
      // The reader may know the rows now (parse errors or bumped reader revision).
      reread = true;
      fetched = storedBody(ctx.now.toISOString(), verified);
    } else if (!rechecked) {
      return notModified();
    } else {
      // A 304 confirms the list, not the mapping. Keep the original receipt and timestamp.
      // Never adopt a different archive, a mismatched digest or a failed source as current.
      const stored = await readSourceRows(ctx.bucket, state, source);
      if (
        !stored ||
        stored.snapshot.raw_key !== previous.rawKey ||
        stored.snapshot.raw_sha256 !== previous.sha256 ||
        verified === null
      ) {
        return fail('fetch_failed', 'unverified placement input', { rows: 0, errors: 0 });
      }
      original = stored.rows;
      fetched = storedBody(previous.fetchedAt, verified);
    }
  } else fetched = response;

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

  const builtRaw = buildFilingRows(adapter, result);
  const priorStored =
    !national && original === null && recorded !== null
      ? await readSourceRows(ctx.bucket, state, source)
      : null;
  const monotonic =
    priorStored !== null
      ? applyMonotonicFilingLifecycle(priorStored.rows, builtRaw.rows)
      : { rows: builtRaw.rows, downgradesPrevented: 0 };
  if (monotonic.downgradesPrevented > 0) {
    ctx.log.info('filings.lifecycle_monotonic_preserved', {
      state,
      source,
      downgradesPrevented: monotonic.downgradesPrevented,
    });
  }
  const built = { ...builtRaw, rows: monotonic.rows };
  const rows = built.rows.length;
  const errors = result.errors + built.dropped;
  const detail = `rows ${String(rows)}, errors ${String(errors)}`;
  const status = snapshotStatus({
    rows,
    errors,
    // A notice adapter's body is built from stage 6's file, so its first snapshot of 0 rows is a
    // read list with no candidate yet, not a missing one (8.8, D-416).
    previousRows: published[source]?.rows ?? (isNoticeAdapter(source) ? 0 : null),
    withheld: result.withheld ?? 0,
    preserveIntactOnErrors: isNoticeAdapter(source),
  });
  const personal = personalRowCount(built.rows);
  const checks: Check[] = [
    { name: `filings_snapshot:${source}`, passed: status.snapshot !== 'none', detail },
    { name: `personal_data:${source}`, passed: personal === 0, detail },
  ];
  if (status.snapshot === 'none') {
    // A list the source answered in its known shape with no one on it (between filing periods) is
    // recorded `none` (`empty`) like any other, so nothing is inferred from it (D-328), but it is
    // not a failure of the run. Zero rows the adapter did not vouch for as such still fail.
    const listedEmpty = status.reason === 'empty' && result.listedEmpty === true;
    return fail(status.reason, detail, { rows, errors }, checks, {}, listedEmpty);
  }
  if (personal > 0) {
    // The count only: a matched value is never logged (D-084).
    return fail('personal_data', detail, { rows, errors }, checks, {
      personalRows: String(personal),
    });
  }

  if (original) {
    // Only derived placement may change. Any source field or key drift needs a fresh parse.
    const evidence = (items: readonly BFiling[]) =>
      rowsSha256(
        items.map((r) => ({ ...r, office_hint: null, election_kind: 'general' as const })),
      );
    if (errors > 0 || evidence(original) !== evidence(built.rows)) {
      return fail('format', 'placement replay changed source rows', { rows, errors });
    }
    if (rowsSha256(original) === rowsSha256(built.rows)) return notModified();
    ctx.log.info('filings.placement_updated', { state, source, rows });
  }
  const digest = rowsSha256(built.rows);
  if (reread && errors === last?.parse_errors && digest === last.rows_sha256) {
    return notModified();
  }
  const changed = published[source]?.rows_sha256 !== digest;
  let files: FileEntry[] = [];
  let byState: Map<string, FileEntry[]> | undefined;
  const complete = await isComplete(
    ctx.bucket,
    source,
    fetched.parts === undefined
      ? { errors, startedAt: ctx.now }
      : { errors, startedAt: new Date(fetched.snapshot.fetchedAt), parts: fetched.parts },
  );
  const since = await incompleteSince(
    ctx.bucket,
    source,
    { complete, at: fetched.snapshot.fetchedAt },
    recorded,
    ctx.now,
  );
  const { unstated } = built;
  if (unstated.length > 0) {
    ctx.log.info('filings.rows_unstated', { state, source, rows: unstated.length });
  }
  const outcomeKind = status.snapshot === 'partial' ? 'partial' : 'full';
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
    complete,
    ...(since === undefined ? {} : { incomplete_since: since }),
    ...(unstated.length === 0 ? {} : { unstated }),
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
  if (original !== null) {
    await recordUnchanged();
  }
  // Each key of the snapshot not seen before is recorded with the snapshot's fetch time (D-945).
  const newKeys = opts.dryRun
    ? 0
    : (
        await recordFirstSeen(ctx.bucket, {
          source,
          keys: built.rows.map((row) => row.filing_key),
          fetchedAt: fetched.snapshot.fetchedAt,
        })
      ).added;
  await recordAttempt(outcomeKind);
  const outcome = outcomeOf(outcomeKind, { rows, errors, changed, newKeys });
  log(outcome);
  const snapshotInfo = {
    fetchedAt: fetched.snapshot.fetchedAt,
    lastModified: fetched.snapshot.lastModified,
    rawSha256: fetched.snapshot.sha256,
    complete,
  };
  return byState === undefined
    ? { outcome, files, checks, fetched: snapshotInfo }
    : { outcome, files, checks, byState, fetched: snapshotInfo };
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
  const records = new Map<string, RunSource[]>();
  const scopeReceiptsByState = new Map<string, ScopeReceipt[]>();
  const readerRevision = opts.readerRevision ?? DEFAULT_READER_REVISION;
  const jurisdictions = opts.jurisdictions ?? new Map<string, string>();
  const planned =
    opts.plan === undefined || opts.plan === null
      ? null
      : new Set(Object.values(opts.plan.sources).flat());
  let open = opts.open ?? null;
  let openStates = opts.openStates;
  const failurePolicy: 'strict' | 'open_window_24h' =
    opts.openWindowAlarm === true ? 'open_window_24h' : 'strict';
  const failedSources: FailedSourceSummaryEntry[] = [];
  let due = false;
  let failed = false;
  for (const adapter of selected) {
    const forced = opts.sources?.includes(adapter.id) ?? false;
    if (open === null && ((!forced && planned === null) || failurePolicy === 'open_window_24h')) {
      const read = await openWindowsByState(ctx, ctx.now);
      open = read.open;
      openStates ??= read.openStates;
    }
    const reason = dueReason({
      adapter,
      jurisdictionKey: jurisdictions.get(adapter.id) ?? null,
      open: open ?? { states: new Set(), jurisdictions: new Set() },
      now: ctx.now,
      forced,
      planned,
      ...(openStates === undefined ? {} : { openStates }),
      ...(opts.overdue === undefined ? {} : { overdue: opts.overdue }),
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
        newKeys: 0,
      });
      continue;
    }
    ctx.log.debug('filings.source_due', { source: adapter.id, state: adapter.state, reason });
    due = true;
    let parse = contexts.get(adapter.state);
    if (parse === undefined) {
      parse =
        adapter.state === NATIONAL_STATE
          ? await loadNationalParseContext(ctx, ctx.today, NATIONAL_OFFICE_TYPES)
          : await loadParseContext(ctx, adapter.state, ctx.today);
      contexts.set(adapter.state, parse);
    }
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
          newKeys: 0,
        },
        files: [],
        checks: [],
      };
    }
    outcomes.push(run.outcome);
    const priorSnap =
      !opts.dryRun || (failurePolicy === 'open_window_24h' && run.outcome.outcome === 'none')
        ? adapter.state === NATIONAL_STATE
          ? await nationalSnapshot(ctx, adapter.id)
          : await readSourceSnapshot(ctx.bucket, adapter.state, adapter.id)
        : null;
    const isUnhandledFailure =
      run.outcome.outcome === 'none' &&
      !leftForLocalCollection(run.outcome, opts.localOnly) &&
      run.listedEmpty !== true;
    const hasOpenWindow = sourceHasOpenWindow(
      adapter,
      jurisdictions.get(adapter.id) ?? null,
      open ?? { states: new Set(), jurisdictions: new Set() },
      openStates,
    );
    const priorFetchedAt = priorSnap?.fetched_at ?? null;
    const sourceShouldFail = shouldFailFilingsRunForSource({
      outcome: run.outcome,
      listedEmpty: run.listedEmpty === true,
      localOnly: opts.localOnly,
      hasOpenWindow,
      priorFetchedAt,
      now: ctx.now,
      policy: failurePolicy,
    });
    if (isUnhandledFailure) {
      failedSources.push({
        source: adapter.id,
        state: adapter.state,
        reason: run.outcome.reason,
        openWindow: hasOpenWindow,
        stale: hasOpenWindow && isOpenWindowStaleFailure(priorFetchedAt, ctx.now),
      });
    }
    failed ||= sourceShouldFail;
    const recorded = records.get(adapter.state) ?? [];
    const sourceRec = runSourceRecord(ctx, run);
    recorded.push(sourceRec);
    records.set(adapter.state, recorded);
    if (!opts.dryRun) {
      const identity = buildDueSourceIdentity({
        state: adapter.state,
        source: adapter.id,
        jurisdictionKey: jurisdictions.get(adapter.id) ?? null,
        expectedPublicationDay: ctx.today,
        track: reason,
        kind: 'adapter',
      });
      await recordIndividualAttempt(ctx.bucket, {
        run_id: ctx.runId,
        identity,
        state: adapter.state,
        attempted_at: sourceRec.attempted_at,
        outcome: sourceRec.outcome,
        reason: sourceRec.reason,
        rows: sourceRec.rows,
        errors: sourceRec.errors,
        preserved_evidence_at:
          sourceRec.outcome === 'full' || sourceRec.outcome === 'partial'
            ? (sourceRec.fetched_at ?? priorSnap?.fetched_at ?? null)
            : (priorSnap?.fetched_at ?? null),
      });
      const scopeObligation = buildSourceScopeObligation({
        state: adapter.state,
        source: adapter.id,
        jurisdictionKey: jurisdictions.get(adapter.id) ?? null,
        expectedPublicationDay: ctx.today,
        track: reason,
        revision: readerRevision,
      });
      const bodySha = run.fetched?.rawSha256 ?? null;
      const priorBodySha = run.priorRawSha256 ?? priorSnap?.raw_sha256 ?? null;
      const scopeManifest =
        sourceRec.outcome === 'full' && bodySha !== null
          ? [
              {
                obligation: scopeObligation.obligation,
                complete: run.fetched?.complete ?? true,
                rowCount: sourceRec.rows,
              },
            ]
          : [];
      const scopeReceipt: ScopeReceipt = {
        receiptId: `${ctx.runId}:${adapter.id}`,
        source: adapter.id,
        attemptedAt: sourceRec.attempted_at,
        outcome: sourceRec.outcome,
        readerRevision,
        bodySha256: bodySha,
        priorBodySha256: sourceRec.outcome === 'not_modified' ? priorBodySha : null,
        coverageManifest: scopeManifest,
        ...(sourceRec.reason !== null ? { reason: sourceRec.reason } : {}),
      };
      const stateReceipts = scopeReceiptsByState.get(adapter.state) ?? [];
      stateReceipts.push(scopeReceipt);
      scopeReceiptsByState.set(adapter.state, stateReceipts);
      if (sourceRec.outcome === 'full' && bodySha !== null) {
        await writeStoredBodyRecord(ctx.bucket, {
          bodySha256: bodySha,
          source: adapter.id,
          complete: run.fetched?.complete ?? true,
          readerRevision,
          fetchedAt: run.fetched?.fetchedAt ?? sourceRec.attempted_at,
          coverageManifest: scopeManifest,
        });
      }
    }
    const entry = states.get(adapter.state) ?? { files: [], checks: [] };
    appendAll(entry.files, run.files);
    appendAll(entry.checks, run.checks);
    states.set(adapter.state, entry);
    // A national source's files are each state's; its checks are in each state's `_meta.json`.
    for (const [state, files] of run.byState ?? []) {
      const into = states.get(state) ?? { files: [], checks: [] };
      appendAll(into.files, files);
      appendAll(into.checks, run.checks);
      states.set(state, into);
    }
  }
  if (!opts.dryRun) {
    for (const [state, sources] of records) {
      await mergeRunRecord(ctx.bucket, ctx.runId, state, {
        sources,
        ...(state === NATIONAL_STATE ? { checks: nationalChecks(ctx) } : {}),
      });
    }
    for (const [state, stateReceipts] of scopeReceiptsByState) {
      await writeRunScopeReceipts(
        ctx.bucket,
        ctx.runId,
        state,
        stateReceipts,
        ctx.now.toISOString(),
      );
    }
  }
  if (failedSources.length > 0) {
    const openWindowStale = failedSources.filter((entry) => entry.openWindow && entry.stale);
    const openWindowRecent = failedSources.filter((entry) => entry.openWindow && !entry.stale);
    const closedWindowNoted = failedSources.filter((entry) => !entry.openWindow);
    ctx.log.warn('filings.failed_sources_summary', {
      policy: failurePolicy,
      failed_count: failedSources.length,
      open_window_stale_count: openWindowStale.length,
      open_window_recent_count: openWindowRecent.length,
      closed_window_noted_count: closedWindowNoted.length,
      failed_sources: failedSources.map((entry) => entry.source),
      open_window_stale_sources: openWindowStale.map((entry) => entry.source),
      closed_window_noted_sources: closedWindowNoted.map((entry) => entry.source),
    });
  }
  const changed = outcomes.filter(
    (outcome) => (outcome.outcome === 'full' || outcome.outcome === 'partial') && outcome.changed,
  );
  const publication =
    opts.dryRun || opts.publish === false
      ? { status: 'none' as const }
      : await publish(ctx, outcomes, opts);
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

/** A source of a run whose stage outputs read back: its rows and its snapshot record, per state. */
export type ReadSource = {
  readonly source: string;
  readonly state: string;
  readonly national: boolean;
  readonly parts: readonly {
    state: string;
    rows: BFiling[];
    snapshot: SourceSnapshot;
    /** When the list was last read (lastReadOf), and what that read proves. */
    readAt: string;
    proven: FilingsRead;
  }[];
};

/** The rows of a source as its stage outputs hold them; null when a file is missing or differs. */
async function readSource(
  ctx: RunContext,
  source: string,
  state: string,
): Promise<ReadSource | null> {
  const national = state === NATIONAL_STATE;
  const parts: ReadSource['parts'][number][] = [];
  // A national source is one full source in every state (one `filing_sources` entry each).
  for (const each of national ? NATIONAL_ROW_STATES : [state]) {
    const read = await readSourceRows(ctx.bucket, each, source);
    if (read === null) {
      return null;
    }
    const lastRead = await lastReadOf(ctx.bucket, read.snapshot, ctx.now);
    parts.push({
      state: each,
      rows: read.rows,
      snapshot: read.snapshot,
      readAt: lastRead.at,
      proven: provenBy(read.snapshot, lastRead),
    });
  }
  return { source, state, national, parts };
}

/**
 * The attempted sources (`full` or not modified) whose stage-output rows differ from their last
 * published snapshot (PIPE-filings' change test against `published.json`), so a change a refused or
 * deferred publication left behind is published by a later run even when the list was not
 * modified since. A `full` source whose files do not read back is a defect (`unreadable`); a not
 * modified one with no stage output is skipped.
 */
export async function changedSincePublication(
  ctx: RunContext,
  attempted: readonly { source: string; state: string; outcome: string }[],
): Promise<{ toPublish: ReadSource[]; unreadable: boolean }> {
  const published = await readPublished(ctx.bucket);
  const toPublish: ReadSource[] = [];
  let unreadable = false;
  for (const entry of attempted) {
    if (
      entry.outcome !== 'full' &&
      entry.outcome !== 'partial' &&
      entry.outcome !== 'not_modified'
    ) {
      continue;
    }
    const read = await readSource(ctx, entry.source, entry.state);
    if (read === null) {
      if (entry.outcome === 'full' || entry.outcome === 'partial') {
        // The run wrote these files; a mismatch is a defect, so nothing is published.
        ctx.log.error('filings.publish_unreadable', { source: entry.source, state: entry.state });
        unreadable = true;
      } else {
        ctx.log.debug('filings.publish_no_snapshot', { source: entry.source, state: entry.state });
      }
      continue;
    }
    const digest = rowsSha256(read.parts.flatMap((part) => part.rows));
    if (published[entry.source]?.rows_sha256 !== digest) {
      toPublish.push(read);
    }
  }
  return { toPublish, unreadable };
}

/**
 * One filings-only bundle with every source given. Below the revision that carries filings
 * nothing is published and `published.json` stays as it is, so each changed source is published
 * by the first run at that revision.
 */
export async function publishSources(
  ctx: RunContext,
  toPublish: readonly ReadSource[],
  writerRevision: number,
  artifactDir: string | null = null,
): Promise<Publication> {
  if (toPublish.length === 0) {
    return { status: 'none' };
  }
  if (!revisionWritesFilings(writerRevision)) {
    ctx.log.info('filings.publish_deferred', {
      revision: writerRevision,
      changedSources: toPublish.length,
    });
    return { status: 'deferred' };
  }
  const sources: FilingsBundleSource[] = toPublish.flatMap((read) =>
    read.parts.map((part) => ({
      source: read.source,
      state: part.state,
      fetchedAt: part.readAt,
      proven: part.proven,
      rows: part.rows,
      ...(read.national ? { national: true } : {}),
    })),
  );
  return publishFilingsBundle(ctx, sources, { writerRevision, artifactDir });
}

/** The in-process publication of a run by hand: every attempted source changed since its last publication. */
async function publish(
  ctx: RunContext,
  outcomes: readonly SourceOutcome[],
  opts: FilingsRunOptions,
): Promise<Publication> {
  const { toPublish, unreadable } = await changedSincePublication(ctx, outcomes);
  if (unreadable) {
    return { status: 'unreadable' };
  }
  return publishSources(
    ctx,
    toPublish,
    opts.writerRevision ?? BUNDLE_SCHEMA_REVISION,
    opts.artifactDir ?? null,
  );
}

/**
 * Runs every selected adapter that is due, one at a time; exit code 1 when any due source ended
 * `none` (PIPE-runner rule 4), except a refused source the pipeline may never fetch, which is left
 * for local collection (D-1005).
 */
export async function runFilings(
  ctx: RunContext,
  opts: FilingsRunOptions,
): Promise<FilingsRunResult> {
  const { outcomes, changedSources, publication, exitCode } = await runFilingsDetailed(ctx, opts);
  const due = outcomes.filter((outcome) => outcome.outcome !== 'skipped');
  // PIPE-run-records: the run's record counts the sources it ran and what they read.
  addRunCounts({
    sources_run: due.length,
    sources_failed: due.filter(
      (outcome) => outcome.outcome === 'none' && !leftForLocalCollection(outcome, opts.localOnly),
    ).length,
    sources_local_only: due.filter((outcome) => leftForLocalCollection(outcome, opts.localOnly))
      .length,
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

// ---------------------------------------------------------------------------------------------
// The run's records (PIPE-bucket-layout, `pipeline-state/filings/runs/`): the plan, and one record
// per state job. Each job of a run writes only its own state's record, so the jobs of one run never
// write one object side by side; `filings publish --run` reads them all. Kept 30 days.

/** The prefix of every run's records. */
export const RUNS_PREFIX = 'pipeline-state/filings/runs/';

const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** `pipeline-state/filings/runs/<run id>/`. */
export function runRecordsPrefix(runId: string): string {
  return `${RUNS_PREFIX}${RunIdSchema.parse(runId)}/`;
}

/** `pipeline-state/filings/runs/<run id>/plan.json`. */
export function runPlanKey(runId: string): string {
  return `${runRecordsPrefix(runId)}plan.json`;
}

/** `pipeline-state/filings/runs/<run id>/<ST>.json` (`US` for the national sources). */
export function runStateKey(runId: string, state: string): string {
  return `${runRecordsPrefix(runId)}${StateCodeSchema.parse(state)}.json`;
}

/** The plan of a run: the states with a due source, and each state's due adapters and snapshot-only lists. */
export const RunPlanSchema = z.strictObject({
  run_id: RunIdSchema,
  planned_at: IsoInstantSchema,
  /** True for the schedule's plan (`--due`); false when every source of the named states runs. */
  due: z.boolean(),
  states: z.array(StateCodeSchema),
  sources: z.record(StateCodeSchema, z.array(SlugSchema)),
  snapshot_sources: z.record(StateCodeSchema, z.array(SlugSchema)),
  /** Stable identities for every planned due source, persisted before dispatch. */
  due_entries: z.array(DueSourceIdentitySchema).optional(),
});
export type RunPlan = z.infer<typeof RunPlanSchema>;

/** One attempted source of a run. */
export const RunSourceSchema = z.strictObject({
  source: SlugSchema,
  state: StateCodeSchema,
  outcome: z.enum(['full', 'partial', 'not_modified', 'none']),
  reason: z.enum(NONE_REASONS).nullable(),
  rows: z.int().min(0),
  errors: z.int().min(0),
  changed: z.boolean(),
  new_keys: z.int().min(0),
  attempted_at: IsoInstantSchema,
  /** A `full` snapshot's fetch time; null otherwise. */
  fetched_at: IsoInstantSchema.nullable(),
  /** The `Last-Modified` the source sent with a `full` snapshot; null otherwise or when it sent none. */
  last_modified: z.string().max(200).nullable(),
});
export type RunSource = z.infer<typeof RunSourceSchema>;

const count = z.int().min(0);

/** The national sources' checks beside their rows (PIPE-adapter-fec): counts only, no name or id. */
export const NationalChecksSchema = z.strictObject({
  openfec: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('skipped'),
      reason: z.enum(['no_key', 'rate_limited', 'failed']),
    }),
    z.strictObject({
      status: z.literal('checked'),
      since: z.string().max(40),
      api_candidates: count,
      in_api_not_in_file: count,
      in_file_not_in_api: count,
      disagreeing: count,
    }),
  ]),
  committees: z
    .discriminatedUnion('status', [
      z.strictObject({ status: z.literal('written'), committees: count, added: count }),
      z.strictObject({ status: z.literal('not_modified'), committees: count }),
      z.strictObject({ status: z.literal('failed'), reason: z.string().max(100) }),
    ])
    .nullable(),
  forms2: z
    .strictObject({
      forms: count,
      new_candidates: count,
      in_master: count,
      agreeing: count,
      conflicts: count,
      master_available: z.boolean(),
    })
    .nullable(),
});
export type NationalChecks = z.infer<typeof NationalChecksSchema>;

/** One state job's record of a run. */
export const RunStateRecordSchema = z.strictObject({
  run_id: RunIdSchema,
  state: StateCodeSchema,
  updated_at: IsoInstantSchema,
  sources: z.array(RunSourceSchema),
  /** The snapshot-only lists whose archived copy changed this run (PIPE-snapshot-archiver). */
  registration_list_changed: z.array(SlugSchema),
  checks: NationalChecksSchema.nullable(),
});
export type RunStateRecord = z.infer<typeof RunStateRecordSchema>;

function runSourceRecord(ctx: RunContext, run: SourceRun): RunSource {
  const { outcome } = run;
  return {
    source: outcome.source,
    state: outcome.state,
    // A source that is due is always attempted; `skipped` never reaches a record.
    outcome: outcome.outcome === 'skipped' ? 'none' : outcome.outcome,
    reason: outcome.reason,
    rows: outcome.rows,
    errors: outcome.errors,
    changed: outcome.changed,
    new_keys: outcome.newKeys,
    attempted_at: ctx.now.toISOString(),
    fetched_at:
      outcome.outcome === 'full' || outcome.outcome === 'partial'
        ? (run.fetched?.fetchedAt ?? null)
        : null,
    last_modified:
      outcome.outcome === 'full' || outcome.outcome === 'partial'
        ? (run.fetched?.lastModified ?? null)
        : null,
  };
}

/** The FEC and Forms 2 checks of this process's national run, or null when neither ran. */
function nationalChecks(ctx: RunContext): NationalChecks | null {
  const fec = fecRunChecks(ctx);
  const f2 = f2RunCheck(ctx);
  if (fec === null && f2 === null) {
    return null;
  }
  const openfec: NationalChecks['openfec'] =
    fec === null
      ? { status: 'skipped', reason: 'failed' }
      : fec.openfec.status === 'skipped'
        ? { status: 'skipped', reason: fec.openfec.reason }
        : {
            status: 'checked',
            since: fec.openfec.since,
            api_candidates: fec.openfec.apiCandidates,
            in_api_not_in_file: fec.openfec.inApiNotInFile,
            in_file_not_in_api: fec.openfec.inFileNotInApi,
            disagreeing: fec.openfec.disagreeing,
          };
  return {
    openfec,
    committees: fec === null ? null : { ...fec.committees },
    forms2:
      f2 === null
        ? null
        : {
            forms: f2.forms,
            new_candidates: f2.newCandidates,
            in_master: f2.inMaster,
            agreeing: f2.agreeing,
            conflicts: f2.conflicts,
            master_available: f2.masterAvailable,
          },
  };
}

/** The state's record of the run, or null when it has none or it does not read. */
export async function readRunRecord(
  bucket: DataBucket,
  runId: string,
  state: string,
): Promise<RunStateRecord | null> {
  return bucket.readIndexFile(runStateKey(runId, state), RunStateRecordSchema);
}

/**
 * Merges into the state's record of the run: each given source replaces the source's earlier
 * entry, the changed lists are added, and the checks replace the earlier ones when given.
 */
export async function mergeRunRecord(
  bucket: DataBucket,
  runId: string,
  state: string,
  patch: {
    sources?: readonly RunSource[];
    listChanged?: readonly string[];
    checks?: NationalChecks | null;
  },
): Promise<void> {
  const before = await readRunRecord(bucket, runId, state);
  const given = new Set((patch.sources ?? []).map((entry) => entry.source));
  const sources = [
    ...(before?.sources ?? []).filter((entry) => !given.has(entry.source)),
    ...(patch.sources ?? []),
  ].sort((a, b) => byteOrder(a.source, b.source));
  const changed = [
    ...new Set([...(before?.registration_list_changed ?? []), ...(patch.listChanged ?? [])]),
  ].sort(byteOrder);
  const record: RunStateRecord = {
    run_id: runId,
    state,
    updated_at: new Date().toISOString(),
    sources,
    registration_list_changed: changed,
    checks: patch.checks === undefined ? (before?.checks ?? null) : patch.checks,
  };
  await bucket.putJson(runStateKey(runId, state), record, RunStateRecordSchema);
}

/** Every state's record of the run, in state order; a record that does not read is left out. */
export async function readRunRecords(bucket: DataBucket, runId: string): Promise<RunStateRecord[]> {
  const prefix = runRecordsPrefix(runId);
  const states: string[] = [];
  for await (const info of bucket.list(prefix)) {
    const match = /^([A-Z]{2})\.json$/.exec(info.key.slice(prefix.length));
    if (match?.[1] !== undefined) states.push(match[1]);
  }
  const records: RunStateRecord[] = [];
  for (const state of states.sort(byteOrder)) {
    const record = await readRunRecord(bucket, runId, state);
    if (record !== null && record.run_id === runId) records.push(record);
  }
  return records;
}

/** The run's plan, or null when it has none or it does not read. */
export async function readRunPlan(bucket: DataBucket, runId: string): Promise<RunPlan | null> {
  const plan = await bucket.readIndexFile(runPlanKey(runId), RunPlanSchema);
  return plan !== null && plan.run_id === runId ? plan : null;
}

/** Writes the run's plan. */
export async function writeRunPlan(bucket: DataBucket, plan: RunPlan): Promise<void> {
  await bucket.putJson(runPlanKey(plan.run_id), plan, RunPlanSchema);
}

function resolveDueTrackLabel(
  state: string,
  reason: 'daily' | 'window' | 'carryover' | 'forced',
  parallelTracks?: ReadonlyMap<string, readonly ParallelTrackWindow[]>,
): string {
  const open = parallelTracks?.get(state);
  if (open !== undefined && open.length > 0) {
    const tracks = [...new Set(open.map((t) => t.track ?? t.contestKind ?? 'window'))].sort(
      byteOrder,
    );
    const label = tracks.join('+');
    if (label.length >= 1 && label.length <= 60) {
      return label;
    }
  }
  return reason;
}

/**
 * Pure: the run's plan (PIPE-wf-filings). With `due`, each adapter that `dueReason` makes due at `now`
 * (including eligible overdue sources carried forward after 09 UTC) and each snapshot-only list
 * `hourlyEntries` selects; without, every adapter and every snapshot-only list (not blocked, its
 * own windows allowing) of the selected states. Each planned source receives a stable identity in
 * `due_entries` (`issuer`, `source`, `scope`, `expected_publication_day`, `track`).
 */
export function planFilings(input: {
  readonly runId: string;
  readonly now: Date;
  readonly today: string;
  readonly adapters: readonly FilingAdapter[];
  readonly jurisdictions: ReadonlyMap<string, string>;
  readonly snapshots: readonly SnapshotSource[];
  readonly open: OpenWindows;
  /** The states with any open window, a county's or city's included (`openWindowsByState`), for the notice adapters. */
  readonly openStates?: ReadonlySet<string>;
  readonly states: readonly string[] | null;
  readonly due: boolean;
  /** Explicit overdue eligible source ids to carry forward into hourly plans after 09 UTC. */
  readonly overdue?: ReadonlySet<string>;
  /** Existing persisted daily due plan; eligible overdue entries are carried forward automatically. */
  readonly dailyPlan?: DailyDuePlan | null;
  /** Local-only sources excluded from automatic overdue retries. */
  readonly localOnly?: ReadonlySet<string>;
  /** Active parallel tracks per state from `openWindowsByState` / `openParallelTracksByState`. */
  readonly parallelTracks?: ReadonlyMap<string, readonly ParallelTrackWindow[]>;
  /**
   * When true (hourly scheduled workflow), overdue carryover only retries sources that currently
   * have an open filing window; closed-window failed sources wait for the next daily 09:29 UTC run.
   */
  readonly closedWindowDailyOnly?: boolean;
}): RunPlan {
  const inScope = (state: string): boolean => input.states === null || input.states.includes(state);
  const carryover = new Set<string>(input.overdue ?? []);
  for (const id of overdueEligibleSources(input.dailyPlan ?? null, {
    ...(input.localOnly === undefined ? {} : { localOnly: input.localOnly }),
  })) {
    carryover.add(id);
  }
  const sources: Record<string, string[]> = {};
  const dueEntries: DueSourceIdentity[] = [];
  for (const adapter of input.adapters) {
    if (!inScope(adapter.state)) continue;
    if (
      adapter.opensOn !== undefined &&
      adapter.opensOn !== null &&
      input.today < adapter.opensOn
    ) {
      continue;
    }
    const jurisdictionKey = input.jurisdictions.get(adapter.id) ?? null;
    const hasOpen = sourceHasOpenWindow(adapter, jurisdictionKey, input.open, input.openStates);
    const effectiveOverdue =
      input.closedWindowDailyOnly === true && !hasOpen ? undefined : carryover;
    const reason = input.due
      ? dueReason({
          adapter,
          jurisdictionKey,
          open: input.open,
          now: input.now,
          forced: false,
          planned: null,
          ...(input.openStates === undefined ? {} : { openStates: input.openStates }),
          ...(effectiveOverdue !== undefined && effectiveOverdue.size > 0
            ? { overdue: effectiveOverdue }
            : {}),
        })
      : 'forced';
    if (reason !== null && reason !== 'planned') {
      (sources[adapter.state] ??= []).push(adapter.id);
      dueEntries.push(
        buildDueSourceIdentity({
          state: adapter.state,
          source: adapter.id,
          jurisdictionKey,
          expectedPublicationDay: input.today,
          track: resolveDueTrackLabel(adapter.state, reason, input.parallelTracks),
          kind: 'adapter',
        }),
      );
    }
  }
  const adapterIds = new Set(input.adapters.map((adapter) => adapter.id));
  const candidates = input.snapshots.filter(
    (entry) => inScope(entry.state) && !adapterIds.has(entry.source) && entry.blocked !== true,
  );
  const listed = input.due
    ? hourlyEntries(candidates, {
        adapterIds,
        open: input.open,
        now: input.now,
        today: input.today,
      })
    : candidates.filter((entry) => snapshotIsDue(entry, input.today));
  const snapshotSources: Record<string, string[]> = {};
  for (const entry of listed) {
    (snapshotSources[entry.state] ??= []).push(entry.source);
    dueEntries.push(
      buildDueSourceIdentity({
        state: entry.state,
        source: entry.source,
        jurisdictionKey: input.jurisdictions.get(entry.source) ?? null,
        expectedPublicationDay: input.today,
        track: 'snapshot',
        kind: 'snapshot',
      }),
    );
  }
  const sortValues = (record: Record<string, string[]>): Record<string, string[]> =>
    Object.fromEntries(
      Object.entries(record)
        .sort(([a], [b]) => byteOrder(a, b))
        .map(([state, ids]) => [state, [...new Set(ids)].sort(byteOrder)]),
    );
  const sortedEntries = [...dueEntries].sort((a, b) => byteOrder(dueSourceKey(a), dueSourceKey(b)));
  return RunPlanSchema.parse({
    run_id: input.runId,
    planned_at: input.now.toISOString(),
    due: input.due,
    states: [...new Set([...Object.keys(sources), ...Object.keys(snapshotSources)])].sort(
      byteOrder,
    ),
    sources: sortValues(sources),
    snapshot_sources: sortValues(snapshotSources),
    ...(sortedEntries.length > 0 ? { due_entries: sortedEntries } : {}),
  });
}

/**
 * Plans the run, runs independent slot seeding to recover any skipped 09 UTC or interrupted prior
 * day slots directly from the active inventory, persists the daily list of due sources BEFORE
 * dispatch (preserving prior attempts, honest evidence timestamps, and closures), and writes the
 * run's `plan.json`.
 */
export async function planAndPersistFilings(
  bucket: DataBucket,
  input: Parameters<typeof planFilings>[0] & {
    readonly zoneOf?: ZoneResolver;
    readonly calendarVersion?: string;
  },
): Promise<{ readonly plan: RunPlan; readonly dailyPlan: DailyDuePlan }> {
  const existingDaily = input.dailyPlan ?? (await readDailyDuePlan(bucket, input.today));
  const mergedOverdue = new Set<string>(input.overdue ?? []);
  const slotSeededOverdue = new Set<string>();
  if (input.due) {
    let zoneOf = input.zoneOf;
    if (zoneOf === undefined) {
      const register = await loadTimezoneRegister();
      zoneOf = (state, jurisdictionKey = null) =>
        resolveAuthorityZone(register, state, jurisdictionKey);
    }
    const inventory = inventoryFromAdaptersAndSnapshots(
      input.adapters,
      input.jurisdictions,
      input.snapshots,
    );
    const tick = await tickSlotSeeder(bucket, {
      inventory,
      now: input.now,
      calendarVersion: input.calendarVersion ?? `${input.today.slice(0, 4)}-season-v1`,
      zoneOf,
      open: input.open,
      states: input.states,
      deliver: (slots) => Promise.resolve(slots.map((slot) => slot.slot_key)),
    });
    for (const slot of tick.deliverableSlots) {
      if (input.localOnly?.has(slot.source) === true) continue;
      if (
        input.now.getUTCHours() !== DAILY_HOUR_UTC ||
        slot.intended_slot_at.slice(0, 10) < input.today
      ) {
        mergedOverdue.add(slot.source);
        slotSeededOverdue.add(slot.source);
      }
    }
  }
  const plan = planFilings({
    ...input,
    dailyPlan: existingDaily,
    ...(mergedOverdue.size > 0 ? { overdue: mergedOverdue } : {}),
  });
  const adapterSet = new Set(Object.values(plan.sources).flat());
  const stateOfSource = new Map<string, string>();
  for (const [state, ids] of Object.entries(plan.sources)) {
    for (const id of ids) stateOfSource.set(id, state);
  }
  for (const [state, ids] of Object.entries(plan.snapshot_sources)) {
    for (const id of ids) stateOfSource.set(id, state);
  }
  const carryover = new Set<string>([
    ...overdueEligibleSources(existingDaily, {
      ...(input.localOnly === undefined ? {} : { localOnly: input.localOnly }),
    }),
    ...slotSeededOverdue,
  ]);
  const entries = (plan.due_entries ?? []).map((identity) => {
    const state = stateOfSource.get(identity.source) ?? 'US';
    const isAdapter = adapterSet.has(identity.source);
    const dueReasonKind: 'daily' | 'window' | 'carryover' | 'forced' = !input.due
      ? 'forced'
      : carryover.has(identity.source)
        ? 'carryover'
        : input.now.getUTCHours() === DAILY_HOUR_UTC
          ? 'daily'
          : 'window';
    const kind: 'adapter' | 'snapshot' = isAdapter ? 'adapter' : 'snapshot';
    return {
      identity,
      state,
      kind,
      dueReason: dueReasonKind,
    };
  });
  const dailyPlan = await persistDailyDuePlan(bucket, {
    expectedPublicationDay: input.today,
    plannedAt: plan.planned_at,
    entries,
  });
  await writeRunPlan(bucket, plan);
  return { plan, dailyPlan };
}

/**
 * Evaluates every open filing window against the registered adapters and active non-blocked
 * snapshot sources to surface issuers whose open window has no covering reader, alongside a
 * per-state count of local bodies lacking a known upcoming vote day.
 */
export async function evaluateUncoveredOpenFilingIssuers(input: {
  readonly windows: readonly FilingWindow[];
  readonly now: Date;
  readonly adapters: readonly FilingAdapter[];
  readonly jurisdictions: ReadonlyMap<string, string>;
  readonly snapshots: readonly SnapshotSource[];
  readonly zoneOf?: ZoneResolver;
  readonly missingVoteDayBodies?: readonly MissingVoteDayBody[];
  readonly ctx?: RunContext;
}): Promise<{
  readonly tasks: FilingDiscoveryTask[];
  readonly summary: UncoveredIssuerStateSummary[];
  readonly missingByState: MissingVoteDayStateSummary[];
  readonly missingVoteDayTotal: number;
  readonly undatedSpringBodies: UndatedSpringBodiesCounter;
  readonly telemetry: UncoveredOpenIssuersTelemetry;
  readonly lines: string[];
}> {
  let zoneOf = input.zoneOf;
  if (zoneOf === undefined) {
    const register = await loadTimezoneRegister();
    zoneOf = (state, jurisdictionKey = null) =>
      resolveAuthorityZone(register, state, jurisdictionKey);
  }
  const coveredStates = new Set<string>();
  const coveredJurisdictions = new Set<string>();
  for (const adapter of input.adapters) {
    if (adapter.state === NATIONAL_STATE) {
      continue;
    }
    const jurisdictionKey = input.jurisdictions.get(adapter.id) ?? null;
    if (jurisdictionKey !== null) {
      coveredJurisdictions.add(jurisdictionKey);
    } else if (!adapter.id.endsWith('-notices')) {
      coveredStates.add(adapter.state);
    }
  }
  for (const snapshot of input.snapshots) {
    if (snapshot.blocked === true || snapshot.state === NATIONAL_STATE) {
      continue;
    }
    const jurisdictionKey = input.jurisdictions.get(snapshot.source) ?? null;
    if (jurisdictionKey !== null) {
      coveredJurisdictions.add(jurisdictionKey);
    } else {
      coveredStates.add(snapshot.state);
    }
  }
  const tasks = findUncoveredOpenFilingIssuers({
    windows: input.windows,
    now: input.now,
    zoneOf,
    coveredStates,
    coveredJurisdictions,
  });
  const missingBodies =
    input.missingVoteDayBodies ??
    (input.ctx !== undefined
      ? await collectMissingVoteDayBodies(input.ctx, input.ctx.today)
      : undefined);
  const missingByState =
    missingBodies !== undefined ? countMissingVoteDayBodiesByState(missingBodies) : [];
  const missingVoteDayTotal = missingByState.reduce(
    (sum, item) => sum + item.bodiesWithoutVoteDay,
    0,
  );
  const undatedSpringBodies = countUndatedSpringBodies(
    (missingBodies ?? []).map((body) => ({
      state: body.state,
      jurisdictionKey: body.jurisdictionKey,
      next_election_date: null,
      ...(body.bodyKind !== undefined ? { bodyKind: body.bodyKind } : {}),
      ...(body.schedule !== undefined ? { schedule: body.schedule } : {}),
      ...(body.seats !== undefined ? { seats: body.seats } : {}),
    })),
  );
  const summary =
    missingBodies !== undefined
      ? summarizeUncoveredOpenFilingIssuers(tasks, missingByState)
      : summarizeUncoveredOpenFilingIssuers(tasks);
  const telemetry = buildUncoveredOpenIssuersTelemetry({
    summary,
    undatedSpringBodies,
  });
  if (input.ctx !== undefined && (tasks.length > 0 || undatedSpringBodies.total > 0)) {
    input.ctx.log.info('filings.uncovered_open_issuers', {
      uncovered_windows: telemetry.uncovered_windows,
      undated_spring_bodies: telemetry.undated_spring_bodies,
    });
  }
  return {
    tasks,
    summary,
    missingByState,
    missingVoteDayTotal,
    undatedSpringBodies,
    telemetry,
    lines: formatUncoveredOpenFilingSummary(summary),
  };
}

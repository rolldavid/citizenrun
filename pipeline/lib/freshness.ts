// PIPE-freshness (D-943 item 3, D-945): when each source was last read and whether that meets its
// cadence, and how many fields of each family are past their target. It reads the pipeline's home
// only: no fetch and no database.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import {
  CADENCE_WINDOW_HOURS,
  FRESHNESS_FAMILIES,
  IsoInstantSchema,
  fieldFamily,
  isPastTarget,
} from '@citizenrun/shared';
import type { FreshnessFamily, FreshnessTable } from '@citizenrun/shared';
import { z } from 'zod';
import { readAllIndexRows } from '../crawl/daily.ts';
import { readAttempts } from '../filings/state-files.ts';
import { PageIndexRowSchema } from '../extract/stage6-files.ts';
import { PAY_FILES, StatutePageRowSchema } from '../pay/schema.ts';
import { CAMPAIGN_LINKS_STAGE } from '../campaign/stage.ts';
import { FinancePageRowSchema, S05_FINANCE_FILES } from '../stages/s05-finance-reports.ts';
import { openWindowStateClock, openWindowStates } from '../filings/windows.ts';
import type { EvaluatedFilingWindows } from '../filings/windows.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from '../stages/shared/stage-io.ts';
import { QuoteRowSchema, S03_FILES } from '../templates/output.ts';
import { BucketJsonError, RECORDS_PREFIXES, bucketKeys } from './bucket.ts';
import { CronError, combinedCronsFireEvery, firesEvery, parseCron } from './cron.ts';
import type { Cron, CronPeriod } from './cron.ts';
import {
  CADENCES,
  ScheduleSchema,
  isReadSource,
  loadSnapshotSources,
  loadSources,
  sourceHosts,
} from './data-files.ts';
import type { Cadence, Schedule, SnapshotSource, SourceEntry } from './data-files.ts';
import { NdjsonLineError, readNdjsonGz } from './ndjson.ts';
import { repoRoot } from './paths.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from './runner.ts';
import type { RunContext, StageId } from './runner.ts';
import { PIPELINE_STATES } from './states.ts';

export { openWindowStates };

export const SOURCE_STATUSES = [
  'fresh',
  'stale',
  'never_fetched',
  'unscheduled',
  'schedule_below_target',
  'future_timestamp',
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

const count = z.int().min(0);
const ReportStateSchema = z.string().regex(/^[A-Z]{2}$/);

export const FreshnessReportSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  sources: z.array(
    z.strictObject({
      id: z.string().min(1).max(100),
      kind: z.enum(['dataset', 'adapter', 'crawl_host', 'photo_source']),
      cadence: z.enum(CADENCES),
      schedule: ScheduleSchema,
      last_fetch: IsoInstantSchema.nullable(),
      status: z.enum(SOURCE_STATUSES),
    }),
  ),
  families: z.array(
    z.strictObject({
      state: ReportStateSchema,
      family: z.enum(FRESHNESS_FAMILIES),
      fields: count,
      past_target: count,
      oldest_checked_at: IsoInstantSchema.nullable(),
    }),
  ),
  summary: z.strictObject({
    stale: count,
    never_fetched: count,
    unscheduled: count,
    schedule_below_target: count,
    past_target: count,
    future_timestamp: count.optional(),
  }),
});
export type FreshnessReport = z.infer<typeof FreshnessReportSchema>;
export type FamilyRow = FreshnessReport['families'][number];

/** A `--source` id that is not a read source of the register. */
export class FreshnessUsageError extends Error {
  override readonly name = 'FreshnessUsageError';
}

// ---------------------------------------------------------------------------------------------
// Sources

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** The register ids the local bodies stage reads its holders' photos through (D-942). */
const WIKIDATA_SOURCE = 'wikidata';
const COMMONS_SOURCE = 'wikimedia-commons';

/** The stages whose `_meta.json` can name a dataset's download (evidence a). */
const META_STAGES = [
  's01-base',
  's02-known',
  's02-coops',
  's03-templates',
  's03-pay',
  's04-expand',
  's05-deadlines',
  's06-crawl',
  's06-extract',
  's07-results',
  's07-money',
  's07-registration',
  's07-lobbying-state',
  's08-filings',
  's09-people',
  's09-local',
  's11-lean',
  's12-forms',
  's10-bundle',
  's13-records-documents',
] as const satisfies readonly StageId[];

/**
 * Jobs whose cron fires more often than the job reads its sources: the results job works on
 * Mondays only outside its election windows, the money job every day (D-945), and the crawl
 * reaches each state once a week (PIPE-wf-results, PIPE-wf-crawl).
 */
export const JOB_RUN_PERIOD: Readonly<Record<string, CronPeriod>> = Object.freeze({
  'pipeline-results.yml#results': 'week',
  'pipeline-results.yml#money': 'day',
  'pipeline-crawl.yml#crawl': 'week',
});

const PERIOD_ORDER: readonly CronPeriod[] = ['hour', 'day', 'week', 'month', 'year'];
/** The longest a period lasts, in days, for an `on_publication` source's gap. */
const PERIOD_DAYS: readonly [CronPeriod, number][] = [
  ['year', 366],
  ['month', 31],
  ['week', 7],
  ['day', 1],
];

/** An `intraday` source is fresh while its last fetch is at most this old (6h slot + 1h buffer). */
export const INTRADAY_WINDOW_HOURS = 7;

/** How often a schedule must fire for a cadence. */
function neededPeriod(cadence: Cadence, everyDays: number | null): CronPeriod {
  switch (cadence) {
    case 'intraday':
      return 'day';
    case 'hourly_in_filing_window':
      return 'hour';
    case 'nightly':
    case 'daily':
      return 'day';
    case 'weekly':
      return 'week';
    case 'monthly':
      return 'month';
    case 'yearly':
      return 'year';
    case 'on_publication':
      return PERIOD_DAYS.find(([, days]) => days <= (everyDays ?? 1))?.[0] ?? 'hour';
  }
}

/** The cadence's window, in milliseconds: a last fetch at most this old is fresh. */
function cadenceWindowMs(cadence: Cadence, everyDays: number | null, windowOpen: boolean): number {
  switch (cadence) {
    case 'intraday':
      return INTRADAY_WINDOW_HOURS * HOUR_MS;
    case 'nightly':
    case 'daily':
      return CADENCE_WINDOW_HOURS.daily * HOUR_MS;
    case 'hourly_in_filing_window':
      return (windowOpen ? 2 : CADENCE_WINDOW_HOURS.daily) * HOUR_MS;
    case 'weekly':
    case 'monthly':
    case 'yearly':
      return CADENCE_WINDOW_HOURS[cadence] * HOUR_MS;
    case 'on_publication':
      return ((everyDays ?? 0) + 30) * DAY_MS;
  }
}

/**
 * True when a cron leaves more than INTRADAY_WINDOW_HOURS between two firing hours of a day,
 * counted round midnight: an `intraday` source needs a poll inside each window.
 */
function intradayGapTooLong(cron: Cron): boolean {
  const hours = [...cron.hours].sort((a, b) => a - b);
  const first = hours[0];
  if (first === undefined) return true;
  let previous = first;
  for (const hour of hours.slice(1)) {
    if (hour - previous > INTRADAY_WINDOW_HOURS) return true;
    previous = hour;
  }
  return first + 24 - previous > INTRADAY_WINDOW_HOURS;
}

/** True when a combined set of crons leaves a gap > INTRADAY_WINDOW_HOURS between firing hours. */
function combinedIntradayGapTooLong(crons: readonly Cron[]): boolean {
  const hourSet = new Set<number>();
  for (const cron of crons) {
    for (const h of cron.hours) hourSet.add(h);
  }
  const hours = [...hourSet].sort((a, b) => a - b);
  const first = hours[0];
  if (first === undefined) return true;
  let previous = first;
  for (const hour of hours.slice(1)) {
    if (hour - previous > INTRADAY_WINDOW_HOURS) return true;
    previous = hour;
  }
  return first + 24 - previous > INTRADAY_WINDOW_HOURS;
}

/**
 * True when the schedule's job runs less often than the cadence needs.
 * When `effectiveCrons` is provided (e.g. a workflow split across multiple cron lines), evaluates
 * the combined effective firing slots rather than a single cron string.
 */
export function scheduleBelowTarget(
  entry: Pick<SourceEntry, 'cadence' | 'schedule' | 'publication'>,
  effectiveCrons?: readonly string[],
): boolean {
  const { cadence, schedule } = entry;
  if (cadence === undefined || schedule === undefined || !('cron' in schedule)) {
    return false;
  }
  const needed = neededPeriod(cadence, entry.publication?.every_days ?? null);
  let fires: boolean;
  try {
    if (effectiveCrons !== undefined && effectiveCrons.length > 0) {
      const parsed = effectiveCrons.map((text) => parseCron(text));
      fires =
        combinedCronsFireEvery(effectiveCrons, needed) &&
        (cadence !== 'intraday' || !combinedIntradayGapTooLong(parsed));
    } else {
      const cron = parseCron(schedule.cron);
      fires = firesEvery(cron, needed) && (cadence !== 'intraday' || !intradayGapTooLong(cron));
    }
  } catch (error) {
    if (error instanceof CronError) {
      return true;
    }
    throw error;
  }
  const gate = JOB_RUN_PERIOD[`${schedule.workflow}#${schedule.job}`];
  return (
    !fires || (gate !== undefined && PERIOD_ORDER.indexOf(gate) > PERIOD_ORDER.indexOf(needed))
  );
}

/**
 * A source's status at `now` from its last fetch. Rejects unparseable and future timestamps so an
 * implausible future observation can never report as `fresh`.
 */
export function sourceStatus(
  entry: Pick<SourceEntry, 'cadence' | 'schedule' | 'publication'>,
  lastFetch: string | null,
  now: Date,
  windowOpen: boolean,
): SourceStatus {
  const { cadence, schedule } = entry;
  if (cadence === undefined || schedule === undefined || !('cron' in schedule)) {
    return 'unscheduled';
  }
  if (scheduleBelowTarget(entry)) {
    return 'schedule_below_target';
  }
  if (lastFetch === null) {
    return 'never_fetched';
  }
  const parsed = Date.parse(lastFetch);
  if (Number.isNaN(parsed)) {
    return 'stale';
  }
  const age = now.getTime() - parsed;
  // Reject implausible future timestamps rather than treating them as fresh.
  if (age < 0) {
    return 'future_timestamp';
  }
  const window = cadenceWindowMs(cadence, entry.publication?.every_days ?? null, windowOpen);
  return age <= window ? 'fresh' : 'stale';
}

/**
 * `pipeline-state/records/polls.json`: the last poll of each records source read by the same-day
 * and daily runs (D-945), whose stage output is rewritten only when a run adds a row, so a poll that
 * found nothing new still counts as a fetch. Written by those commands after a run, never read
 * from a source.
 */
export const RECORDS_POLLS_KEY = `${RECORDS_PREFIXES.state}polls.json`;

export const RecordsPollsSchema = z.strictObject({
  sources: z.record(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/), IsoInstantSchema),
});
export type RecordsPolls = z.infer<typeof RecordsPollsSchema>;

/** The polls file, or an empty one when it is absent or unreadable (logged). */
export async function readRecordsPolls(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
): Promise<RecordsPolls> {
  try {
    return (await ctx.bucket.getJson(RECORDS_POLLS_KEY, RecordsPollsSchema)) ?? { sources: {} };
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('freshness.unreadable', { file: RECORDS_POLLS_KEY });
    return { sources: {} };
  }
}

/** Records `ctx.now` as the last poll of each source id (a read-modify-write of the polls file). */
export async function notePolls(ctx: RunContext, sourceIds: readonly string[]): Promise<void> {
  if (sourceIds.length === 0) return;
  const current = await readRecordsPolls(ctx);
  const sources = { ...current.sources };
  for (const id of sourceIds) sources[id] = ctx.now.toISOString();
  await ctx.bucket.putJson(RECORDS_POLLS_KEY, { sources }, RecordsPollsSchema);
}

/** What the home shows was fetched, newest instant per dataset id, source id, host and photo run. */
export type FetchEvidence = {
  readonly datasets: ReadonlyMap<string, string>;
  readonly snapshots: ReadonlyMap<string, string>;
  readonly hosts: ReadonlyMap<string, string>;
  readonly people: string | null;
  /** The newest local bodies run whose Wikidata step ran, so its holders' photos were checked. */
  readonly localPhotos: string | null;
  /** The newest `checked_at` of the daily crawl's page index: the last fetch of `crawl-daily`. */
  readonly crawl: string | null;
  /** The newest campaign links run, which read the Form 1 index and the campaigns' home pages. */
  readonly campaignLinks: string | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** `raw/filings/<ST>/<YYYY-MM-DD>/<source id>/<HHMMSS>Z...`. */
const RAW_FILING =
  /^raw\/filings\/[A-Z]{2}\/(\d{4}-\d{2}-\d{2})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(\d{2})(\d{2})(\d{2})Z/;

function newer(map: Map<string, string>, key: string, instant: string): void {
  const current = map.get(key);
  if (current === undefined || Date.parse(instant) > Date.parse(current)) {
    map.set(key, instant);
  }
}

/** A `downloaded_on` as an instant: a date at 00:00 UTC, or the instant it already is. */
function downloadedAt(value: string): string | null {
  if (DATE.test(value)) {
    return `${value}T00:00:00.000Z`;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Reads a stage file's rows, or none when it is missing or unreadable (logged, never thrown). */
async function readRowsQuietly<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  try {
    return (await loadStageRows(ctx, stage, state, name, schema)) ?? [];
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('freshness.unreadable', { stage, state, file: name });
      return [];
    }
    throw error;
  }
}

/** Every piece of fetch evidence in the home (PIPE-freshness "Last fetch of a source"). */
export async function collectFetchEvidence(ctx: RunContext): Promise<FetchEvidence> {
  const datasets = new Map<string, string>();
  const snapshots = new Map<string, string>();
  const hosts = new Map<string, string>();
  let people: string | null = null;
  let localPhotos: string | null = null;
  let campaignLinks: string | null = null;
  for (const stage of META_STAGES) {
    for (const state of await listStageStates(ctx, stage)) {
      const meta = await readStageMeta(ctx.bucket, stage, state);
      if (meta === null) continue;
      for (const [id, dataset] of Object.entries(meta.datasets)) {
        // The later of the download and a revalidation that found the edition unchanged (D-968).
        for (const day of [dataset.downloaded_on, dataset.confirmed_on]) {
          const at = day === undefined ? null : downloadedAt(day);
          if (at !== null) newer(datasets, id, at);
        }
      }
      if (stage === 's09-people' && (people === null || meta.finished_at > people)) {
        people = meta.finished_at;
      }
      if (
        stage === 's09-local' &&
        meta.datasets[WIKIDATA_SOURCE] !== undefined &&
        (localPhotos === null || meta.finished_at > localPhotos)
      ) {
        localPhotos = meta.finished_at;
      }
    }
  }
  // Only the key is read under raw/: never a body, and no key is logged (INV-86).
  for await (const info of ctx.bucket.list(bucketKeys.rawFilingsPrefix())) {
    const match = RAW_FILING.exec(info.key);
    if (match === null) continue;
    const [, date, source, hh, mm, ss] = match;
    if (date === undefined || source === undefined) continue;
    const at = `${date}T${hh ?? '00'}:${mm ?? '00'}:${ss ?? '00'}.000Z`;
    if (!Number.isNaN(Date.parse(at))) newer(snapshots, source, at);
  }
  // A conditional request the source answered "not modified" stores no body, so the runner's last
  // attempt is its proof: like a dataset's revalidation (D-968), it counts as a fetch.
  for (const [source, attempt] of Object.entries(await readAttempts(ctx.bucket))) {
    if (attempt.outcome === 'not_modified') newer(snapshots, source, attempt.attempted_at);
  }
  // The records sources polled by the same-day and daily runs (D-945).
  for (const [source, at] of Object.entries((await readRecordsPolls(ctx)).sources)) {
    newer(snapshots, source, at);
  }
  for (const state of await listStageStates(ctx, 's03-templates')) {
    for (const quote of await readRowsQuietly(
      ctx,
      's03-templates',
      state,
      S03_FILES.quotes,
      QuoteRowSchema,
    )) {
      const host = hostOf(quote.source_url);
      if (host !== null && quote.checked_at !== null) newer(hosts, host, quote.checked_at);
    }
  }
  // The pay stage's daily check of each statute page it grounds (PIPE-pay step 5, D-945).
  for (const state of await listStageStates(ctx, 's03-pay')) {
    for (const page of await readRowsQuietly(
      ctx,
      's03-pay',
      state,
      PAY_FILES.pages,
      StatutePageRowSchema,
    )) {
      const host = hostOf(page.url);
      if (host !== null) newer(hosts, host, page.checked_at);
    }
  }
  // The finance reports stage's daily conditional request of each statute and calendar page.
  for (const state of await listStageStates(ctx, 's05-finance-reports')) {
    for (const page of await readRowsQuietly(
      ctx,
      's05-finance-reports',
      state,
      S05_FINANCE_FILES.pages,
      FinancePageRowSchema,
    )) {
      const host = hostOf(page.url);
      if (host !== null) newer(hosts, host, page.checked_at);
    }
  }
  for (const state of await listStageStates(ctx, CAMPAIGN_LINKS_STAGE)) {
    const meta = await readStageMeta(ctx.bucket, CAMPAIGN_LINKS_STAGE, state);
    if (meta !== null && (campaignLinks === null || meta.finished_at > campaignLinks)) {
      campaignLinks = meta.finished_at;
    }
  }
  for await (const info of ctx.bucket.list(bucketKeys.pagesPrefix())) {
    const found = await ctx.bucket.getStream(info.key);
    if (found === null) continue;
    try {
      for await (const page of readNdjsonGz(found.body, PageIndexRowSchema)) {
        if (page.fetched_at !== null) newer(hosts, page.host.toLowerCase(), page.fetched_at);
      }
    } catch (error) {
      if (!(error instanceof NdjsonLineError)) throw error;
      ctx.log.warn('freshness.unreadable', { file: info.key });
    }
  }
  let crawl: string | null = null;
  for (const page of await readAllIndexRows(ctx.bucket)) {
    if (
      page.checked_at !== null &&
      (crawl === null || Date.parse(page.checked_at) > Date.parse(crawl))
    ) {
      crawl = page.checked_at;
    }
  }
  return { datasets, snapshots, hosts, people, localPhotos, crawl, campaignLinks };
}

/** The register id of the daily crawl, whose fetch evidence is its page index. */
const CRAWL_DAILY_SOURCE = 'crawl-daily';
/** The register id of the campaign links run, whose fetch evidence is its stage output. */
const CAMPAIGN_LINKS_SOURCE = 'campaign-links';

/** The newest fetch of a source the evidence shows, or null when it shows none. */
export async function lastFetch(
  ctx: RunContext,
  entry: SourceEntry,
  evidence?: FetchEvidence,
): Promise<string | null> {
  const seen = evidence ?? (await collectFetchEvidence(ctx));
  const candidates: string[] = [];
  const add = (value: string | null | undefined) => {
    if (value !== null && value !== undefined) candidates.push(value);
  };
  // Ids are unique across the register, so a dataset entry or a snapshot folder names it alone.
  add(seen.datasets.get(entry.id));
  add(seen.snapshots.get(entry.id));
  if (entry.kind === 'crawl_host') {
    for (const host of sourceHosts(entry)) add(seen.hosts.get(host));
  }
  if (entry.kind === 'photo_source') add(seen.people);
  if (entry.id === COMMONS_SOURCE) add(seen.localPhotos);
  if (entry.id === CRAWL_DAILY_SOURCE) add(seen.crawl);
  if (entry.id === CAMPAIGN_LINKS_SOURCE) add(seen.campaignLinks);
  if (candidates.length === 0) return null;
  return candidates.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

/**
 * Scope-separated freshness timestamps that keep host/people reachability diagnostics strictly
 * separate from exact document, complete scope, source effective date, comparable field evidence,
 * publication, and serving timestamps.
 */
export type SourceFreshnessTimestamps = {
  /** Reachability diagnostics only; never sufficient on their own to refresh a board or photo source. */
  readonly reachability: {
    readonly hostLastSeen: string | null;
    readonly peopleStageLastSeen: string | null;
    readonly localPhotosLastSeen: string | null;
    readonly crawlIndexLastSeen: string | null;
  };
  /** Exact document / source-specific fetch timestamp (dataset, snapshot, or per-source poll). */
  readonly exactDocumentAt: string | null;
  /** Oldest timestamp across every required item in the declared scope (null if any item is missing). */
  readonly completeScopeAt: string | null;
  /** Source's published effective / as-of date, when known. */
  readonly sourceEffectiveDate: string | null;
  /** Comparable field-level evidence timestamp for this scope. */
  readonly comparableFieldEvidenceAt: string | null;
  /** Bundle publication timestamp. */
  readonly publishedAt: string | null;
  /** Public serving / readback timestamp. */
  readonly servedAt: string | null;
};

export type ScopeCoverageInput = {
  /** Expected unit/page/item keys that must all be fresh for the scope to count as complete. */
  readonly requiredItems?: readonly string[];
  /** Observed per-item check instants keyed by item id. */
  readonly observedItems?: ReadonlyMap<string, string | null>;
  readonly sourceEffectiveDate?: string | null;
  readonly comparableFieldEvidenceAt?: string | null;
  readonly publishedAt?: string | null;
  readonly servedAt?: string | null;
};

function newestOf(values: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const ms = Date.parse(value);
    if (!Number.isNaN(ms) && ms > bestMs) {
      best = value;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * Resolves scope-separated freshness timestamps for `entry`.
 * - A `people` stage timestamp populates `reachability.peopleStageLastSeen`, NOT `exactDocumentAt`
 *   or `completeScopeAt` for a `photo_source` whose own dataset/snapshot map is empty.
 * - A single fresh page on a host populates `reachability.hostLastSeen`, NOT `completeScopeAt`
 *   when `requiredItems` contains unchecked or stale board pages.
 */
export function resolveSourceTimestamps(
  entry: Pick<SourceEntry, 'id' | 'kind' | 'url' | 'hosts'>,
  evidence: FetchEvidence,
  scope?: ScopeCoverageInput,
): SourceFreshnessTimestamps {
  const hostLastSeen =
    entry.kind === 'crawl_host'
      ? newestOf(sourceHosts(entry).map((host) => evidence.hosts.get(host)))
      : null;
  const peopleStageLastSeen = entry.kind === 'photo_source' ? evidence.people : null;
  const localPhotosLastSeen = entry.id === COMMONS_SOURCE ? evidence.localPhotos : null;
  const crawlIndexLastSeen = entry.id === CRAWL_DAILY_SOURCE ? evidence.crawl : null;

  const exactDocumentAt = newestOf([
    evidence.datasets.get(entry.id),
    evidence.snapshots.get(entry.id),
    entry.id === CAMPAIGN_LINKS_SOURCE ? evidence.campaignLinks : null,
  ]);

  let completeScopeAt: string | null = null;
  if (scope?.requiredItems !== undefined && scope.requiredItems.length > 0) {
    let oldestIso: string | null = null;
    let oldestMs = Number.POSITIVE_INFINITY;
    let allPresent = true;
    for (const item of scope.requiredItems) {
      const observed = scope.observedItems?.get(item) ?? null;
      if (observed === null) {
        allPresent = false;
        break;
      }
      const ms = Date.parse(observed);
      if (Number.isNaN(ms)) {
        allPresent = false;
        break;
      }
      if (ms < oldestMs) {
        oldestMs = ms;
        oldestIso = observed;
      }
    }
    completeScopeAt = allPresent ? oldestIso : null;
  } else {
    completeScopeAt = exactDocumentAt;
  }

  return {
    reachability: {
      hostLastSeen,
      peopleStageLastSeen,
      localPhotosLastSeen,
      crawlIndexLastSeen,
    },
    exactDocumentAt,
    completeScopeAt,
    sourceEffectiveDate: scope?.sourceEffectiveDate ?? null,
    comparableFieldEvidenceAt: scope?.comparableFieldEvidenceAt ?? null,
    publishedAt: scope?.publishedAt ?? null,
    servedAt: scope?.servedAt ?? null,
  };
}

export type ScopeFreshnessVerdict = {
  readonly status: SourceStatus | 'incomplete_scope';
  readonly timestamps: SourceFreshnessTimestamps;
  readonly diagnosticReachable: boolean;
};

/**
 * Evaluates source freshness strictly from `completeScopeAt` (never from host or people-stage
 * reachability alone), so a single fresh page or people heartbeat cannot falsely mark an entire
 * board or photo source fresh.
 */
export function evaluateScopeFreshness(input: {
  readonly entry: Pick<
    SourceEntry,
    'id' | 'kind' | 'url' | 'hosts' | 'cadence' | 'schedule' | 'publication'
  >;
  readonly evidence: FetchEvidence;
  readonly now: Date;
  readonly windowOpen: boolean;
  readonly scope?: ScopeCoverageInput;
}): ScopeFreshnessVerdict {
  const timestamps = resolveSourceTimestamps(input.entry, input.evidence, input.scope);
  const diagnosticReachable =
    timestamps.reachability.hostLastSeen !== null ||
    timestamps.reachability.peopleStageLastSeen !== null ||
    timestamps.reachability.localPhotosLastSeen !== null ||
    timestamps.reachability.crawlIndexLastSeen !== null;

  const hasPartialScope =
    input.scope?.requiredItems !== undefined &&
    input.scope.requiredItems.length > 0 &&
    timestamps.completeScopeAt === null &&
    (input.scope.observedItems?.size ?? 0) > 0;

  if (hasPartialScope) {
    return { status: 'incomplete_scope', timestamps, diagnosticReachable };
  }
  const status = sourceStatus(input.entry, timestamps.completeScopeAt, input.now, input.windowOpen);
  return { status, timestamps, diagnosticReachable };
}

const STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));

/**
 * The state a source serves: its explicit `state` field, else its snapshot entry's state, else its
 * id's `<st>-` prefix; null when national.
 */
function sourceState(entry: SourceEntry, snapshots: readonly SnapshotSource[]): string | null {
  if (entry.state !== undefined) {
    return entry.state === 'US' ? null : entry.state;
  }
  const snapshot = snapshots.find((row) => row.source === entry.id);
  if (snapshot !== undefined) return snapshot.state;
  const prefix = /^([a-z]{2})-/.exec(entry.id)?.[1]?.toUpperCase();
  return prefix !== undefined && STATE_CODES.has(prefix) ? prefix : null;
}

/**
 * Evaluates whether a source's filing window is open using the unified jurisdiction-aware filing
 * window clock: county-scoped sources match their county jurisdiction or statewide window;
 * statewide sources match their state's open filing windows.
 */
export function isSourceWindowOpen(
  entry: Pick<SourceEntry, 'id' | 'state' | 'county_geoid'>,
  snapshots: readonly SnapshotSource[],
  clock: Pick<EvaluatedFilingWindows, 'open' | 'openStates'>,
): boolean {
  if (entry.county_geoid !== undefined) {
    const countyKey = `county:${entry.county_geoid}`;
    if (clock.open.jurisdictions.has(countyKey)) {
      return true;
    }
    const state = sourceState(entry as SourceEntry, snapshots);
    return state !== null && clock.open.states.has(state);
  }
  const state = sourceState(entry as SourceEntry, snapshots);
  return state !== null && clock.openStates.has(state);
}

// ---------------------------------------------------------------------------------------------
// Field families

/** The proof of one field: when it was checked and where. */
type MetaEntry = { readonly checked_at: string; readonly source_url?: string | null | undefined };

/** A row of a stage output or a bundle, as far as freshness reads it. */
export type FreshnessSourceRow = {
  readonly field_meta?: Readonly<Record<string, MetaEntry>> | undefined;
  readonly checked_at?: string | null | undefined;
  readonly source_url?: string | null | undefined;
  readonly certified?: boolean | undefined;
  readonly election_date?: string | undefined;
  readonly origin?: { readonly datasets?: readonly string[] | undefined } | undefined;
  /** Every other column, which freshness does not read. */
  readonly [column: string]: unknown;
};

/** One row's fields as `staleFieldCounts` counts them. */
export type FreshnessRow = {
  readonly table: FreshnessTable;
  readonly state: string;
  readonly fieldMeta: Readonly<Record<string, MetaEntry>>;
  /** A result's own `checked_at`; set (or null) only on a `results` row. */
  readonly checkedAt?: string | null;
  readonly certified?: boolean;
  readonly electionDate?: string;
};

/** The core bundle tables whose stage files are read, by file name. */
export const FRESHNESS_TABLES = [
  'jurisdictions',
  'districts',
  'offices',
  'elections',
  'filing_tracks',
  'officeholders',
  'results',
  'people',
] as const satisfies readonly FreshnessTable[];

/** Additional domain tables covered by extended field-level readback freshness checks. */
export const EXTENDED_READBACK_TABLES: readonly FreshnessTable[] = [
  'candidates',
  'filings',
  'money',
  'disclosures',
  'votes',
  'meetings',
];

/** All 14 tables covered by core + extended field-level readback freshness checks. */
export const ALL_READBACK_TABLES: readonly FreshnessTable[] = [
  ...FRESHNESS_TABLES,
  ...EXTENDED_READBACK_TABLES,
];

/**
 * The fields of one row. A filing track's row-level proof stands for `closes_on` when its
 * `field_meta` has no entry of its own (the columns sharing the closing date's citation), and a
 * result counts once, by its `checked_at`. `keep` drops a field whose source is out of scope.
 */
export function freshnessRow(
  table: FreshnessTable,
  state: string,
  row: FreshnessSourceRow,
  keep: (sourceUrl: string | null) => boolean = () => true,
): FreshnessRow {
  const fieldMeta: Record<string, MetaEntry> = {};
  for (const [column, meta] of Object.entries(row.field_meta ?? {})) {
    if (keep(meta.source_url ?? null)) fieldMeta[column] = meta;
  }
  if (
    table === 'filing_tracks' &&
    typeof row.checked_at === 'string' &&
    fieldMeta.closes_on === undefined &&
    row.field_meta?.closes_on === undefined &&
    keep(row.source_url ?? null)
  ) {
    fieldMeta.closes_on = { checked_at: row.checked_at, source_url: row.source_url ?? null };
  }
  if (table !== 'results') {
    return { table, state, fieldMeta };
  }
  const inScope = keep(row.source_url ?? null);
  return {
    table,
    state,
    fieldMeta: {},
    ...(inScope ? { checkedAt: row.checked_at ?? null } : {}),
    ...(row.certified === undefined ? {} : { certified: row.certified }),
    ...(row.election_date === undefined ? {} : { electionDate: row.election_date }),
  };
}

export type StaleFieldContext = {
  /** The states with a filing window open today. */
  readonly windowOpenStates: ReadonlySet<string>;
  /** The states whose chambers are in session; null while no stage writes it. */
  readonly inSessionStates?: ReadonlySet<string> | null;
};

/** Per state and family, the fields counted, how many are past target and the oldest check. */
export function staleFieldCounts(
  rows: Iterable<FreshnessRow>,
  now: Date,
  ctx: StaleFieldContext,
): FamilyRow[] {
  const tally = new Map<
    string,
    { state: string; family: FreshnessFamily; fields: number; past: number; oldest: number | null }
  >();
  const add = (state: string, family: FreshnessFamily, checkedAt: string | null, past: boolean) => {
    const key = `${state}|${family}`;
    const entry = tally.get(key) ?? { state, family, fields: 0, past: 0, oldest: null };
    entry.fields += 1;
    if (past) entry.past += 1;
    const at = checkedAt === null ? Number.NaN : Date.parse(checkedAt);
    if (!Number.isNaN(at) && (entry.oldest === null || at < entry.oldest)) entry.oldest = at;
    tally.set(key, entry);
  };
  for (const row of rows) {
    const inSession = ctx.inSessionStates == null ? null : ctx.inSessionStates.has(row.state);
    const base = { windowOpen: ctx.windowOpenStates.has(row.state), inSession };
    for (const [column, meta] of Object.entries(row.fieldMeta)) {
      const family = fieldFamily(row.table, column);
      const checkedMs = Date.parse(meta.checked_at);
      const past =
        Number.isNaN(checkedMs) ||
        checkedMs > now.getTime() ||
        isPastTarget(family, meta.checked_at, now, base);
      add(row.state, family, meta.checked_at, past);
    }
    if (row.table === 'results' && row.checkedAt !== undefined) {
      const resultCtx = {
        ...base,
        ...(row.certified === undefined ? {} : { certified: row.certified }),
        ...(row.electionDate === undefined ? {} : { electionDate: row.electionDate }),
      };
      const checkedMs = row.checkedAt === null ? Number.NaN : Date.parse(row.checkedAt);
      const past =
        (!Number.isNaN(checkedMs) && checkedMs > now.getTime()) ||
        isPastTarget('results', row.checkedAt ?? '', now, resultCtx);
      // A result with no check date or a future timestamp is past target wherever a target applies.
      add(row.state, 'results', row.checkedAt, past);
    }
  }
  const out: FamilyRow[] = [];
  for (const entry of tally.values()) {
    out.push({
      state: entry.state,
      family: entry.family,
      fields: entry.fields,
      past_target: entry.past,
      oldest_checked_at: entry.oldest === null ? null : new Date(entry.oldest).toISOString(),
    });
  }
  return out.sort(
    (a, b) =>
      (a.state < b.state ? -1 : a.state > b.state ? 1 : 0) ||
      FRESHNESS_FAMILIES.indexOf(a.family) - FRESHNESS_FAMILIES.indexOf(b.family),
  );
}

/** The stages whose newest outputs hold the fields counted (PIPE-freshness "Field families"). */
const FIELD_STAGES = [
  's01-base',
  's02-known',
  's04-expand',
  's05-deadlines',
  's07-results',
  's09-people',
] as const satisfies readonly StageId[];

/** Extended stages contributing candidates, filings, money, disclosures, votes, and meetings readback. */
export const EXTENDED_FIELD_STAGES = [
  ...FIELD_STAGES,
  's08-filings',
  's07-money',
  's07-money-state',
  's09-local',
  's13-records-congress',
  's13-records-openstates',
  's13-records-local',
  's13-records-minutes',
  's13-records-documents',
] as const satisfies readonly StageId[];

const MetaEntrySchema = z.looseObject({
  checked_at: z.string(),
  source_url: z.string().nullable().optional(),
});
const LooseRowSchema = z.looseObject({
  field_meta: z.record(z.string(), MetaEntrySchema).optional(),
  checked_at: z.string().nullable().optional(),
  source_url: z.string().nullable().optional(),
  certified: z.boolean().optional(),
  election_date: z.string().optional(),
  origin: z.looseObject({ datasets: z.array(z.string()).optional() }).optional(),
});

/** The fields of one state's newest outputs, filtered to the named sources when there are any. */
async function stateRows(
  ctx: RunContext,
  state: string,
  scope: { hosts: ReadonlySet<string>; ids: ReadonlySet<string> } | null,
  tables: readonly FreshnessTable[] = ALL_READBACK_TABLES,
  stages: readonly StageId[] = EXTENDED_FIELD_STAGES,
): Promise<FreshnessRow[]> {
  const rows: FreshnessRow[] = [];
  for (const stage of stages) {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null) continue;
    for (const table of tables) {
      if (!meta.files.some((file) => file.name === table)) continue;
      try {
        for await (const row of readStageRows(ctx.bucket, stage, state, table, LooseRowSchema)) {
          const fromDataset =
            scope !== null && (row.origin?.datasets ?? []).some((id) => scope.ids.has(id));
          const keep =
            scope === null || fromDataset
              ? () => true
              : (url: string | null) => {
                  const host = url === null ? null : hostOf(url);
                  return host !== null && scope.hosts.has(host);
                };
          rows.push(freshnessRow(table, state, row, keep));
        }
      } catch (error) {
        if (
          error instanceof NdjsonLineError ||
          error instanceof StageOutputMismatchError ||
          error instanceof StageOutputMissingError
        ) {
          ctx.log.warn('freshness.unreadable', { stage, state, file: table });
          continue;
        }
        throw error;
      }
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// The command

export type FreshnessOptions = {
  readonly check: boolean;
  /** The `--source` ids, or null for every read source. */
  readonly sources: readonly string[] | null;
  /** The `--state` codes, or 'all'. */
  readonly states: readonly string[] | 'all';
  /** A local file the report is also written to; relative paths are under the repository root. */
  readonly out: string | null;
};

export type FreshnessResult = {
  readonly exitCode: 0 | 1;
  readonly report: FreshnessReport;
  /** One line per failing source and family row with `check`, and per unscheduled source. */
  readonly lines: readonly string[];
};

/** The register's read sources, each with a cadence and a schedule. */
export async function readSources(): Promise<
  readonly (SourceEntry & { cadence: Cadence; schedule: Schedule })[]
> {
  return (await loadSources()).filter(
    (entry): entry is SourceEntry & { cadence: Cadence; schedule: Schedule } =>
      isReadSource(entry) && entry.cadence !== undefined && entry.schedule !== undefined,
  );
}

/**
 * The register's entries recorded with no adapter (`adapter: none` and its reason): a `--source`
 * id naming one is checked for its record only, never for a fetch.
 */
export async function recordedOnlySources(): Promise<ReadonlyMap<string, string>> {
  return new Map(
    (await loadSources())
      .filter((entry) => entry.adapter === 'none')
      .map((entry) => [entry.id, entry.reason ?? 'no reason recorded']),
  );
}

/** Default number of largest stale state & office-family rows printed in daily ops summaries. */
export const TOP_STALE_FAMILIES_LIMIT = 20;

/**
 * Returns the `limit` largest stale (past_target > 0) state and office-family rows, sorted by
 * past-target count descending, then total fields descending, then state and family order.
 */
export function topStaleFamilies(
  families: readonly FamilyRow[],
  limit: number = TOP_STALE_FAMILIES_LIMIT,
): FamilyRow[] {
  const cap = Math.max(0, Math.floor(limit));
  if (cap === 0) return [];
  return families
    .filter((row) => row.past_target > 0)
    .sort(
      (a, b) =>
        b.past_target - a.past_target ||
        b.fields - a.fields ||
        (a.state < b.state ? -1 : a.state > b.state ? 1 : 0) ||
        FRESHNESS_FAMILIES.indexOf(a.family) - FRESHNESS_FAMILIES.indexOf(b.family),
    )
    .slice(0, cap);
}

/** Formats the top stale state and office-family rows as compact, scannable daily log lines. */
export function formatTopStaleFamilyLines(
  families: readonly FamilyRow[],
  limit: number = TOP_STALE_FAMILIES_LIMIT,
): string[] {
  const top = topStaleFamilies(families, limit);
  return top.map(
    (row, index) =>
      `top stale #${String(index + 1)}: ${row.state} ${row.family} ${String(row.past_target)}/${String(row.fields)} past target (oldest ${row.oldest_checked_at ?? 'not dated'})`,
  );
}

/** Builds the report, writes it to `reports/freshness/<today>.json` (and `out`), and decides the exit. */
export async function runFreshness(
  ctx: RunContext,
  opts: FreshnessOptions,
): Promise<FreshnessResult> {
  const register = await readSources();
  const known = new Set(register.map((entry) => entry.id));
  const recordedOnly = await recordedOnlySources();
  const unknown = (opts.sources ?? []).filter((id) => !known.has(id) && !recordedOnly.has(id));
  if (unknown.length > 0) {
    throw new FreshnessUsageError(`not a read source of data/sources.yaml: ${unknown.join(', ')}`);
  }
  const recorded = (opts.sources ?? []).filter((id) => !known.has(id));
  const named = opts.sources === null ? null : new Set(opts.sources.filter((id) => known.has(id)));
  const entries = register.filter((entry) => named === null || named.has(entry.id));
  const snapshots = await loadSnapshotSources();
  const evidence = await collectFetchEvidence(ctx);
  const windowClock = await openWindowStateClock(ctx, ctx.now);
  const windows = windowClock.openStates;
  if (windowClock.anomalies.length > 0 || windowClock.provisionalSearches.length > 0) {
    ctx.log.warn('freshness.window_anomalies', {
      anomalies: windowClock.anomalies.length,
      provisionalSearches: windowClock.provisionalSearches.length,
    });
  }

  const sources: FreshnessReport['sources'] = [];
  for (const entry of entries) {
    const fetched = await lastFetch(ctx, entry, evidence);
    sources.push({
      id: entry.id,
      kind: entry.kind,
      cadence: entry.cadence,
      schedule: entry.schedule,
      last_fetch: fetched,
      status: sourceStatus(
        entry,
        fetched,
        ctx.now,
        isSourceWindowOpen(entry, snapshots, windowClock),
      ),
    });
  }

  const scope =
    named === null
      ? null
      : { hosts: new Set(entries.flatMap((entry) => sourceHosts(entry))), ids: named };
  const outputStates = new Set<string>();
  for (const stage of EXTENDED_FIELD_STAGES) {
    for (const state of await listStageStates(ctx, stage)) outputStates.add(state);
  }
  const wanted = opts.states;
  const states = [...outputStates]
    .filter((state) => wanted === 'all' || wanted.includes(state))
    .sort();
  const families: FamilyRow[] = [];
  for (const state of states) {
    families.push(
      ...staleFieldCounts(await stateRows(ctx, state, scope), ctx.now, {
        windowOpenStates: windows,
      }),
    );
  }

  const tally = (status: SourceStatus) => sources.filter((row) => row.status === status).length;
  const futureTimestamps = tally('future_timestamp');
  const report = FreshnessReportSchema.parse({
    version: 1,
    generated_at: ctx.now.toISOString(),
    sources,
    families,
    summary: {
      stale: tally('stale'),
      never_fetched: tally('never_fetched'),
      unscheduled: tally('unscheduled'),
      schedule_below_target: tally('schedule_below_target'),
      past_target: families.reduce((sum, row) => sum + row.past_target, 0),
      ...(futureTimestamps > 0 ? { future_timestamp: futureTimestamps } : {}),
    },
  });
  await ctx.bucket.putJson(bucketKeys.freshnessReport(ctx.today), report, FreshnessReportSchema);
  if (opts.out !== null) {
    const path = isAbsolute(opts.out) ? opts.out : resolve(repoRoot(), opts.out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  }

  const lines: string[] = [];
  let failed = false;
  if (opts.check) {
    for (const id of recorded) {
      lines.push(`recorded only: ${id} (adapter none, ${recordedOnly.get(id) ?? ''})`);
    }
    for (const row of report.sources) {
      if (row.status === 'unscheduled') {
        lines.push(`unscheduled: ${row.id} (${row.cadence})`);
      } else if (row.status !== 'fresh') {
        failed = true;
        lines.push(
          `${row.status}: ${row.id} (${row.cadence}, last fetch ${row.last_fetch ?? 'none'})`,
        );
      }
    }
    for (const row of report.families) {
      if (row.past_target > 0) {
        failed = true;
        lines.push(
          `past target: ${row.state} ${row.family} ${String(row.past_target)} of ${String(row.fields)} fields (oldest ${row.oldest_checked_at ?? 'not dated'})`,
        );
      }
    }
  }
  const topStale = topStaleFamilies(report.families);
  ctx.log.info('freshness.top_stale_families', {
    limit: TOP_STALE_FAMILIES_LIMIT,
    count: topStale.length,
    totalPastTarget: report.summary.past_target,
    rows: topStale.map((row) => ({
      state: row.state,
      family: row.family,
      past_target: row.past_target,
      fields: row.fields,
      oldest_checked_at: row.oldest_checked_at,
    })),
  });
  ctx.log.info('freshness.done', {
    sources: report.sources.length,
    families: report.families.length,
    ...report.summary,
  });
  return { exitCode: failed ? 1 : 0, report, lines };
}

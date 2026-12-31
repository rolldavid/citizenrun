// Stage 6, the crawl (PIPE-crawl-extract, PIPE-page-selection, PIPE-text-extract; D-320): each
// validated website of a state in order of filing-window urgency and population, the template's
// calendar and statewide roster pages, the registered pages of the state's governing bodies
// (D-1017 B1), the page index, the state's current text units and the incoming queue entries the
// AI commands merge. It needs no AI key and never writes the queue.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { CONTEST_FIELDS, EXTRACTION_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { BFilingTrackSchema, effectiveOpeningDate } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { recentFailures, registeredRotation, saveFailures } from '../crawlers/body-rotation.ts';
import { handoverRefreshThresholds, loadHandoverMeetings } from '../crawlers/handover-queue.ts';
import type { HandoverMeeting } from '../crawlers/handover-queue.ts';
import {
  CRAWL_READER_VERSION,
  buildQuarantinedItem,
  isQuarantinedForReader,
  mergeQuarantineFile,
  readStateQuarantine,
  selectUnfinishedScopes,
  writeStateQuarantine,
} from '../crawlers/quarantine.ts';
import type { CrawlQuarantineFile, CrawlStep, QuarantinedItem } from '../crawlers/quarantine.ts';
import {
  discoverSite,
  fetchPage,
  refusalOf,
  refusalReason,
  registrableDomain,
} from '../crawlers/discover.ts';
import type { FetchedPage } from '../crawlers/discover.ts';
import { readCrawlInputs } from '../crawlers/inputs.ts';
import type { CrawlInputs } from '../crawlers/inputs.ts';
import {
  approvedSchoolPage,
  storedSchoolShell,
  renderedSchoolPage,
} from '../crawlers/school-shell.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { exceedsSkippedItemLimit } from '../crawl/change.ts';
import { indexRow, nonStandardStatusOf, writePageIndex } from '../crawlers/page-index.ts';
import { readBodyPage, readByCode } from '../crawlers/parsers/bodies/index.ts';
import { HOST_PARSERS } from '../crawlers/parsers/index.ts';
import type { HostParser } from '../crawlers/parsers/index.ts';
import type { GoverningBodyRole, GoverningBodyRow } from '../crawl/registry-schema.ts';
import {
  contestRefsFor,
  officeRefsBySlug,
  officeRefsFor,
  toQueueRefs,
  urgencyDays,
} from '../crawlers/refs.ts';
import type { ContestScope } from '../crawlers/refs.ts';
import { pageKindOf, selectPages, splitByParser } from '../crawlers/select.ts';
import { pageText, unitsForPage } from '../crawlers/units.ts';
import type { KeptPage, PageText } from '../crawlers/units.ts';
import { QueueEntrySchema, queueKey, unionEntries, writeIncoming } from '../extract/queue.ts';
import type { QueueEntry } from '../extract/queue.ts';
import { S06_CRAWL_FILES } from '../extract/stage6-files.ts';
import type { PageIndexRow, UnitRow } from '../extract/stage6-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { MAX_HOSTS_IN_FLIGHT } from '../lib/fetch/rate.ts';
import { SCHOOL_ASSETS } from '../lib/fetch/school-page.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { prioritizeBodies, readPriorities } from '../ops/office-priority.ts';
import { loadStateBodies, resolveBodyOffices } from './local/bodies.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';

/** Inside the job's 360-minute limit, leaving time to write the outputs. */
export const DEFAULT_CRAWL_BUDGET_MINUTES = 330;
/** Distinct hosts fetched concurrently in a state crawl; requests per host stay strictly serial. */
export const CRAWL_HOSTS_IN_FLIGHT = MAX_HOSTS_IN_FLIGHT;
export const CRAWL_CHECK = 'crawl';

export type S06CrawlDeps = {
  readonly budgetMs: number;
  /** A catch-up pass skips general discovery and rebuilds its previous selections. */
  readonly registeredOnly?: boolean;
  /** Distinct hosts fetched concurrently (bounded to 1..CRAWL_HOSTS_IN_FLIGHT; default 8). */
  readonly hostsInFlight?: number;
  readonly clock: { now(): number };
  readonly dryRun: boolean;
  /** The code parsers by host; the registered (empty) map unless a test gives one. */
  readonly parsers?: ReadonlyMap<string, HostParser>;
  /** The state's governing bodies; `loadStateBodies` unless a test gives them. */
  readonly bodies?: (ctx: RunContext, state: string) => Promise<readonly GoverningBodyRow[]>;
  /** Printed handover meetings; `loadHandoverMeetings` unless a test gives them. */
  readonly handoverMeetings?: () => Promise<readonly HandoverMeeting[]>;
  /** Reader version persisted on quarantined items; changing it retries quarantined items. */
  readonly readerVersion?: string;
  /** When true, skips authorities already completed in the last quarantine record. */
  readonly unfinishedOnly?: boolean;
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function siteHostKey(url: string): string {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return url;
  }
}

function pageHostKey(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
}

/**
 * Fetches `items` across up to `maxInFlight` distinct hosts concurrently while keeping requests to
 * any single host strictly serial, committing results in the original list order. Stops starting
 * new items once `isOverBudget()` is true and returns the unstarted items in order.
 */
async function runHostPool<T, R>(
  items: readonly T[],
  options: {
    readonly maxInFlight: number;
    readonly hostOf: (item: T) => string;
    readonly isOverBudget: () => boolean;
    readonly fetchItem: (item: T) => Promise<R>;
    readonly commit: (item: T, result: R, index: number) => Promise<void>;
    readonly onItemError?: (item: T, error: unknown, phase: 'fetch' | 'commit') => void;
  },
): Promise<{ readonly unstarted: readonly T[] }> {
  if (items.length === 0) return { unstarted: [] };
  const limit = Math.max(1, Math.min(CRAWL_HOSTS_IN_FLIGHT, Math.floor(options.maxInFlight)));
  const maxBuffer = Math.max(limit * 4, 8);
  const pending: number[] = items.map((_, index) => index);
  const busyHosts = new Set<string>();
  const ready = new Map<number, R>();
  const skipped = new Set<number>();
  const errored = new Set<number>();
  let inFlight = 0;
  let nextCommit = 0;
  let stopped = false;
  let firstError: Error | null = null;
  let hasError = false;
  let commitChain = Promise.resolve();
  const toError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error));

  const advanceCommit = () => {
    commitChain = commitChain.then(async () => {
      while (!hasError) {
        if (skipped.has(nextCommit)) {
          nextCommit += 1;
          continue;
        }
        if (!ready.has(nextCommit)) break;
        const idx = nextCommit;
        const result = ready.get(idx) as R;
        ready.delete(idx);
        nextCommit += 1;
        try {
          await options.commit(items[idx] as T, result, idx);
        } catch (error) {
          if (options.onItemError !== undefined) {
            options.onItemError(items[idx] as T, error, 'commit');
          } else {
            throw error;
          }
        }
      }
    });
    return commitChain;
  };

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const finishIfDone = () => {
      if (settled || inFlight > 0) return;
      if (hasError) {
        settled = true;
        reject(firstError ?? new Error('host pool failed'));
        return;
      }
      if (stopped || pending.length === 0) {
        settled = true;
        for (const idx of pending) skipped.add(idx);
        pending.length = 0;
        void advanceCommit().then(
          () => {
            if (hasError) reject(firstError ?? new Error('host pool failed'));
            else resolve();
          },
          (error: unknown) => {
            reject(toError(error));
          },
        );
      }
    };

    const schedule = () => {
      while (!hasError && !stopped && inFlight < limit && pending.length > 0) {
        if (options.isOverBudget()) {
          stopped = true;
          break;
        }
        let chosenPos = -1;
        if (ready.size >= maxBuffer) {
          const head = pending[0];
          if (head === nextCommit && !busyHosts.has(options.hostOf(items[head] as T))) {
            chosenPos = 0;
          }
        } else {
          for (let pos = 0; pos < pending.length; pos += 1) {
            const idx = pending[pos] as number;
            if (!busyHosts.has(options.hostOf(items[idx] as T))) {
              chosenPos = pos;
              break;
            }
          }
        }
        if (chosenPos === -1) break;
        const [idx] = pending.splice(chosenPos, 1) as [number];
        const item = items[idx] as T;
        const host = options.hostOf(item);
        busyHosts.add(host);
        inFlight += 1;
        void Promise.resolve()
          .then(() => options.fetchItem(item))
          .then(
            (result) => {
              ready.set(idx, result);
              busyHosts.delete(host);
              inFlight -= 1;
              return advanceCommit();
            },
            (error: unknown) => {
              if (options.onItemError !== undefined) {
                options.onItemError(item, error, 'fetch');
                errored.add(idx);
                skipped.add(idx);
                busyHosts.delete(host);
                inFlight -= 1;
                return advanceCommit();
              }
              if (!hasError) {
                hasError = true;
                firstError = toError(error);
              }
              busyHosts.delete(host);
              inFlight -= 1;
            },
          )
          .then(
            () => {
              schedule();
              finishIfDone();
            },
            (error: unknown) => {
              if (!hasError) {
                hasError = true;
                firstError = toError(error);
              }
              finishIfDone();
            },
          );
      }
      finishIfDone();
    };

    schedule();
  });

  const unstarted = [...skipped]
    .filter((idx) => !errored.has(idx))
    .sort((a, b) => a - b)
    .map((idx) => items[idx] as T);
  return { unstarted };
}

/** The 51 codes sorted by postal code: "the alphabetical list of the 51". */
export function sortedStateCodes(): readonly string[] {
  return PIPELINE_STATES.map((row) => row.code).sort(byString);
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * True when a state's last crawl should be retried on the next daily run: either its last finished
 * crawl is at least 7 days old (so a failed weekly run does not wait another full week) or its last
 * crawl hit the time limit (`over_budget > 0` or `over_budget_bodies > 0`).
 */
export function crawlNeedsRetry(meta: StageMeta | null, now: Date): boolean {
  if (meta === null) {
    return false;
  }
  const finishedMs = Date.parse(meta.finished_at);
  if (!Number.isFinite(finishedMs) || now.getTime() - finishedMs >= WEEK_MS) {
    return true;
  }
  const check = meta.checks.find((entry) => entry.name === CRAWL_CHECK);
  if (check === undefined) {
    return false;
  }
  const overSites = /\bover_budget=(\d+)\b/.exec(check.detail);
  const overBodies = /\bover_budget_bodies=(\d+)\b/.exec(check.detail);
  return Number(overSites?.[1] ?? '0') > 0 || Number(overBodies?.[1] ?? '0') > 0;
}

/**
 * States whose last `s06-crawl` output is stale (>= 7 days) or hit the time limit and should be
 * retried on the next daily run.
 */
export async function retryCrawlStates(
  ctx: RunContext,
  codes: readonly string[],
): Promise<ReadonlySet<string>> {
  const retry = new Set<string>();
  for (const state of codes) {
    const meta = await readStageMeta(ctx.bucket, 's06-crawl', state);
    if (crawlNeedsRetry(meta, ctx.now)) {
      retry.add(state);
    }
  }
  return retry;
}

/**
 * The states of `codes` due on `now`'s UTC day (PIPE-wf-crawl's plan rule, P8-59): a state whose
 * position in the alphabetical list, counted from 0, modulo 7 equals the UTC weekday with Monday 0,
 * a state with an open filing window, or a state needing a next-day retry after an incomplete or
 * cut-off crawl. In alphabetical order.
 */
export function dueStates(
  codes: readonly string[],
  openWindow: ReadonlySet<string>,
  now: Date,
  retryStates: ReadonlySet<string> = new Set(),
): readonly string[] {
  const weekday = (now.getUTCDay() + 6) % 7;
  const wanted = new Set(codes);
  return sortedStateCodes().filter(
    (code, position) =>
      wanted.has(code) &&
      (position % 7 === weekday || openWindow.has(code) || retryStates.has(code)),
  );
}

/**
 * Orders crawlable sites by filing-window urgency ascending (nulls last), then oldest `checked_at`
 * first (never-checked sites first, then ascending timestamp) so cut-off crawls resume where they
 * left off instead of restarting at the same top, then population descending, then key.
 */
export function orderCrawlSites(
  crawlable: readonly BJurisdiction[],
  urgency: ReadonlyMap<string, number | null>,
  previousIndex: ReadonlyMap<string, PageIndexRow>,
): BJurisdiction[] {
  const lastChecked = new Map<string, string>();
  for (const row of previousIndex.values()) {
    if (!row.checked_at) continue;
    const prev = lastChecked.get(row.jurisdiction_key);
    if (prev === undefined || row.checked_at > prev) {
      lastChecked.set(row.jurisdiction_key, row.checked_at);
    }
  }
  return [...crawlable].sort((a, b) => {
    const ua = urgency.get(a.source_key) ?? null;
    const ub = urgency.get(b.source_key) ?? null;
    if (ua !== ub) {
      if (ua === null) return 1;
      if (ub === null) return -1;
      return ua - ub;
    }
    const ca = lastChecked.get(a.source_key) ?? null;
    const cb = lastChecked.get(b.source_key) ?? null;
    if (ca !== cb) {
      if (ca === null) return -1;
      if (cb === null) return 1;
      return byString(ca, cb);
    }
    if (a.population !== b.population) {
      if (a.population === null) return 1;
      if (b.population === null) return -1;
      return b.population - a.population;
    }
    return byString(a.source_key, b.source_key);
  });
}

/** States with a stage 5 track whose `opens_on <= today <= closes_on` (a comparison of dates). */
export async function openWindowStates(ctx: RunContext): Promise<ReadonlySet<string>> {
  const open = new Set<string>();
  for (const state of await listStageStates(ctx, 's05-deadlines')) {
    if (state === 'US') {
      continue;
    }
    const tracks =
      (await loadStageRows(ctx, 's05-deadlines', state, 'filing_tracks', BFilingTrackSchema)) ?? [];
    if (
      tracks.some((track) => {
        const opensOn = effectiveOpeningDate(track);
        return (
          opensOn !== null &&
          track.closes_on !== null &&
          opensOn <= ctx.today &&
          ctx.today <= track.closes_on
        );
      })
    ) {
      open.add(state);
    }
  }
  return open;
}

type Counts = {
  jurisdictions: number;
  crawled: number;
  pages_fetched: number;
  selected: number;
  calendar: number;
  roster: number;
  units: number;
  entries: number;
  rechecked: number;
  no_offices: number;
  over_budget: number;
  blocked: number;
  deferred: number;
  unreachable: number;
  scanned_too_long: number;
  unreadable_pdfs: number;
  non_standard_status: number;
  skipped_items: number;
  quarantined_items: number;
  window_empty: number;
  body_pages: number;
  body_code: number;
  body_ai: number;
  body_refused: number;
  body_no_offices: number;
  over_budget_bodies: number;
  body_recent: number;
  body_cooling: number;
  body_unseen: number;
  school_shell_attempted: number;
  school_shell_read: number;
};

const ALL_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS;
const DATE_FIELDS: readonly ExtractionField[] = EXTRACTION_FIELDS.filter((field) =>
  CONTEST_FIELDS.has(field),
);
const STATE_LIST_REASONS: ReadonlySet<string> = new Set(['calendar_page', 'roster_url']);
/** `body:<role>`: a registered body page no code parser read, extracted by the AI passes. */
const BODY_AI_REASON = 'body:';
/** `body_code:<role>`: a registered body page a code parser read; it goes to no model. */
const BODY_CODE_REASON = 'body_code:';

function isBodyReason(reason: string): boolean {
  return reason.startsWith(BODY_AI_REASON) || reason.startsWith(BODY_CODE_REASON);
}

/** A registered page and the body it belongs to. */
type BodyPageEntry = { readonly body: GoverningBodyRow; readonly role: GoverningBodyRole };

/** Result of fetching one registered body page before ordered state commit. */
type BodyPageFetch =
  | { readonly kind: 'skip' }
  | {
      readonly kind: 'fetched';
      readonly url: string;
      readonly entry: BodyPageEntry;
      readonly prior: PageIndexRow | undefined;
      readonly schoolShell: boolean;
      readonly attemptedSchoolShell: boolean;
      readonly fetched: Awaited<ReturnType<typeof fetchPage>>;
    };

/** The state's crawl run: every step of PIPE-crawl-extract after the inputs are read. */
class CrawlRun {
  readonly rows: Map<string, PageIndexRow>;
  readonly units: UnitRow[] = [];
  readonly entries = new Map<string, QueueEntry>();
  readonly built = new Set<string>();
  readonly refused = new Set<string>();
  readonly counts: Counts;
  readonly stateKey: string;
  readonly ctx: RunContext;
  readonly state: string;
  readonly inputs: CrawlInputs;
  readonly parsers: ReadonlyMap<string, HostParser>;
  /** Every registered body page of the state, by URL; the first body to list a URL keeps it. */
  readonly bodyPages = new Map<string, BodyPageEntry>();
  readonly quarantined: QuarantinedItem[] = [];
  readonly completedScopes = new Set<string>();
  readonly unfinishedScopes = new Set<string>();
  readonly readerVersion: string;
  readonly previousQuarantine: CrawlQuarantineFile | null;
  #browserGate: Promise<void> = Promise.resolve();

  constructor(
    ctx: RunContext,
    state: string,
    inputs: CrawlInputs,
    parsers: ReadonlyMap<string, HostParser>,
    opts: {
      readonly readerVersion?: string;
      readonly previousQuarantine?: CrawlQuarantineFile | null;
    } = {},
  ) {
    this.ctx = ctx;
    this.state = state;
    this.inputs = inputs;
    this.parsers = parsers;
    this.readerVersion = opts.readerVersion ?? CRAWL_READER_VERSION;
    this.previousQuarantine = opts.previousQuarantine ?? null;
    this.rows = new Map(inputs.previousIndex);
    this.stateKey = `state:${state}`;
    this.counts = {
      jurisdictions: inputs.jurisdictions.size,
      crawled: 0,
      pages_fetched: 0,
      selected: 0,
      calendar: 0,
      roster: 0,
      units: 0,
      entries: 0,
      rechecked: 0,
      no_offices: 0,
      over_budget: 0,
      blocked: 0,
      deferred: 0,
      unreachable: 0,
      scanned_too_long: 0,
      unreadable_pdfs: 0,
      non_standard_status: 0,
      skipped_items: 0,
      quarantined_items: 0,
      window_empty: 0,
      body_pages: 0,
      body_code: 0,
      body_ai: 0,
      body_refused: 0,
      body_no_offices: 0,
      over_budget_bodies: 0,
      body_recent: 0,
      body_cooling: 0,
      body_unseen: 0,
      school_shell_attempted: 0,
      school_shell_read: 0,
    };
  }

  quarantine(input: {
    readonly scopeKind: 'site' | 'body_page' | 'listed_page';
    readonly authorityKey: string;
    readonly itemKey: string;
    readonly failedStep: CrawlStep;
    readonly lastSuccessfulStep: CrawlStep;
    readonly error: unknown;
  }): void {
    const previous =
      this.previousQuarantine?.items.find((item) => item.authority_key === input.authorityKey) ??
      null;
    const record = buildQuarantinedItem({
      scopeKind: input.scopeKind,
      state: this.state,
      authorityKey: input.authorityKey,
      itemKey: input.itemKey,
      failedStep: input.failedStep,
      lastSuccessfulStep: input.lastSuccessfulStep,
      error: input.error,
      readerVersion: this.readerVersion,
      now: this.ctx.now,
      previous,
    });
    this.quarantined.push(record);
    this.unfinishedScopes.add(record.authority_key);
    this.counts.quarantined_items += 1;
    this.ctx.log.warn('crawl.item_quarantined', {
      state: this.state,
      scopeKind: record.scope_kind,
      authorityKey: record.authority_key,
      fingerprint: record.fingerprint,
      itemHash: record.item_hash,
      errorClass: record.error_class,
      failedStep: record.failed_step,
      lastSuccessfulStep: record.last_successful_step,
      readerVersion: record.reader_version,
    });
  }

  /** The previous text hash, when the body is the one that text came from. */
  previousText(page: FetchedPage): string | null {
    const previous = this.inputs.previousIndex.get(page.url);
    return previous !== undefined && previous.raw_sha256 === page.rawSha256
      ? previous.text_sha256
      : null;
  }

  setRow(
    page: FetchedPage,
    jurisdictionKey: string,
    selected: boolean,
    reason: string,
    text: string | null,
  ) {
    const nonStandardStatus = nonStandardStatusOf(page);
    if (nonStandardStatus !== null) {
      const itemHash = createHash('sha256').update(page.url, 'utf8').digest('hex').slice(0, 16);
      this.counts.non_standard_status += 1;
      this.counts.skipped_items += 1;
      this.ctx.log.warn('crawl.item_skipped', {
        state: this.state,
        reason: 'non_standard_status',
        status: nonStandardStatus,
        item_hash: itemHash,
      });
    }
    this.rows.set(
      page.url,
      indexRow(
        page,
        this.inputs.previousIndex.get(page.url),
        jurisdictionKey,
        selected,
        reason,
        text,
        this.ctx.now,
      ),
    );
  }

  addEntries(entries: readonly QueueEntry[]) {
    for (const entry of entries) {
      const key = queueKey(entry);
      const existing = this.entries.get(key);
      if (existing === undefined) {
        this.entries.set(key, entry);
        continue;
      }
      // A text shared by several bodies is extracted once for all of them; a union that would
      // pass the entry's limits keeps the earlier entry.
      const union = QueueEntrySchema.safeParse(unionEntries(existing, entry));
      if (union.success) {
        this.entries.set(key, union.data);
      }
    }
  }

  async addUnits(page: KeptPage, text: PageText) {
    const result = await unitsForPage(this.ctx, page, text);
    this.units.push(...result.units);
    this.addEntries(result.entries);
    this.counts.rechecked += result.rechecked;
    this.built.add(page.url);
    return result;
  }

  /** Text and units of a page fetched in this run, and its index row. */
  async keep(page: FetchedPage, kept: Omit<KeptPage, 'rawSha256' | 'kind'>, reason: string) {
    if (splitByParser([page], this.parsers).parsed.length > 0) {
      this.setRow(page, kept.jurisdictionKey, true, 'host_parser', this.previousText(page));
      this.built.add(page.url);
      return;
    }
    if (page.rawSha256 === null || page.bodyKey === null) {
      this.setRow(page, kept.jurisdictionKey, false, 'body_missing', null);
      return;
    }
    const full: KeptPage = { ...kept, rawSha256: page.rawSha256, kind: page.kind };
    const text = await pageText(this.ctx.bucket, full);
    if (text.kind === 'skip') {
      if (text.reason === 'scanned_too_long') this.counts.scanned_too_long += 1;
      if (text.reason === 'pdf_unreadable') {
        this.counts.unreadable_pdfs += 1;
        this.counts.skipped_items += 1;
        this.ctx.log.warn('crawl.item_skipped', {
          state: this.state,
          reason: 'pdf_unreadable',
          item_hash: page.rawSha256.slice(0, 16),
        });
      }
      this.setRow(page, kept.jurisdictionKey, false, text.reason, null);
      return;
    }
    const textSha = text.kind === 'text' ? text.textSha256 : text.rawSha256;
    const result = await this.addUnits(full, text);
    if (result.windowEmpty) {
      this.counts.window_empty += 1;
      this.setRow(page, kept.jurisdictionKey, false, 'window_empty', textSha);
      return;
    }
    this.counts.selected += 1;
    this.setRow(page, kept.jurisdictionKey, true, reason, textSha);
  }

  jurisdictionPopulation(key: string): number | null {
    return this.inputs.jurisdictions.get(key)?.population ?? null;
  }

  siteKept(
    key: string,
    kind: 'site' | 'notice' | 'roster',
  ): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const notice = kind === 'notice';
    return {
      state: this.state,
      jurisdictionKey: key,
      pageKind: kind,
      refs: toQueueRefs(
        officeRefsFor([key], this.inputs),
        notice ? contestRefsFor({ kind: 'jurisdiction', key }, this.inputs, this.ctx.now) : [],
      ),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([key], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(key),
    };
  }

  calendarScope(url: string): ContestScope | null {
    const entry = this.inputs.template?.template.calendar_pages.find((page) => page.url === url);
    if (entry === undefined) {
      return null;
    }
    return entry.scope === 'state'
      ? { kind: 'state' }
      : { kind: 'jurisdiction_kind', value: entry.scope };
  }

  calendarKept(scope: ContestScope): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const keys =
      scope.kind === 'jurisdiction_kind'
        ? [...this.inputs.jurisdictions.values()]
            .filter((j) => j.kind === scope.value)
            .map((j) => j.source_key)
        : [this.stateKey];
    return {
      state: this.state,
      jurisdictionKey: this.stateKey,
      pageKind: 'calendar',
      refs: toQueueRefs([], contestRefsFor(scope, this.inputs, this.ctx.now)),
      fields: DATE_FIELDS,
      urgencyDays: urgencyDays(keys, this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(this.stateKey),
    };
  }

  rosterUrls(): readonly string[] {
    const urls = (this.inputs.template?.template.statewide ?? [])
      .map((entry) => entry.roster_url)
      .filter((url): url is string => url !== null);
    return [...new Set(urls)];
  }

  rosterKept(url: string): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const keys = new Set(
      (this.inputs.template?.template.statewide ?? [])
        .filter((entry) => entry.roster_url === url)
        .map((entry) => entry.key),
    );
    const slugs = this.inputs.officeRefs
      .filter(
        (ref) =>
          ref.jurisdiction_key === this.stateKey &&
          ref.template_key !== null &&
          keys.has(ref.template_key),
      )
      .map((ref) => ref.slug);
    return {
      state: this.state,
      jurisdictionKey: this.stateKey,
      pageKind: 'roster',
      refs: toQueueRefs(officeRefsBySlug(slugs, this.inputs), []),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([this.stateKey], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(this.stateKey),
    };
  }

  /** A site's pages: its previous rows unselected, then the run's rows and kept pages. */
  async site(jurisdiction: BJurisdiction, pages: readonly FetchedPage[]) {
    const key = jurisdiction.source_key;
    for (const row of this.rows.values()) {
      if (
        row.jurisdiction_key === key &&
        !STATE_LIST_REASONS.has(row.reason) &&
        !isBodyReason(row.reason)
      ) {
        this.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
      }
    }
    const selected = new Map(selectPages(pages).map((entry) => [entry.page.url, entry]));
    for (const page of pages) {
      const prior = this.inputs.previousIndex.get(page.url);
      if (
        prior &&
        isBodyReason(prior.reason) &&
        (refusalOf(page.result) !== null || prior.reason.endsWith(':rendered'))
      )
        continue;
      const chosen = selected.get(page.url);
      if (chosen !== undefined) {
        await this.keep(page, { url: page.url, ...this.siteKept(key, chosen.kind) }, chosen.reason);
      } else if (refusalOf(page.result) === null) {
        this.setRow(page, key, false, 'not_selected', this.previousText(page));
      } else {
        this.setRow(page, key, false, refusalReason(page.result), null);
      }
    }
  }

  /** A calendar or roster page, fetched each run; a refusal keeps its previous row. */
  async listed(
    url: string,
    kept: Omit<KeptPage, 'rawSha256' | 'kind' | 'url'>,
    reason: 'calendar_page' | 'roster_url',
  ) {
    const previous = this.inputs.previousIndex.get(url);
    const fetched = await fetchPage(
      this.ctx,
      { url, state: this.state, depth: 0, anchor: '' },
      previous,
    );
    this.counts.pages_fetched += 1;
    const page = fetched.page;
    if (page === null) {
      return;
    }
    if (refusalOf(page.result) !== null) {
      if (previous === undefined) {
        this.setRow(page, this.stateKey, false, refusalReason(page.result), null);
      }
      return;
    }
    if (reason === 'calendar_page') this.counts.calendar += 1;
    else this.counts.roster += 1;
    if (kept.refs.length === 0) {
      this.setRow(page, this.stateKey, false, 'not_selected', this.previousText(page));
      return;
    }
    await this.keep(page, { url, ...kept }, reason);
  }

  /** The kept-page values of a body's page: the body's offices of its unit as refs. */
  bodyKept(entry: BodyPageEntry): Omit<KeptPage, 'rawSha256' | 'kind' | 'url'> {
    const unit = entry.body.unit_key;
    const unitOffices = this.inputs.offices
      .filter((office) => office.jurisdiction_key === unit)
      .map((office) => ({ slug: office.slug, officeTypeId: office.office_type_id }));
    const slugs = resolveBodyOffices(entry.body, unitOffices).offices.map((office) => office.slug);
    return {
      state: this.state,
      jurisdictionKey: unit,
      pageKind: entry.role === 'members' ? 'roster' : 'site',
      refs: toQueueRefs(officeRefsBySlug(slugs, this.inputs), []),
      fields: ALL_FIELDS,
      urgencyDays: urgencyDays([unit], this.inputs, this.ctx.now),
      population: this.jurisdictionPopulation(unit),
    };
  }

  async #withBrowserSlot<T>(work: () => Promise<T>): Promise<T> {
    const prev = this.#browserGate;
    let release: () => void = () => undefined;
    this.#browserGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await work();
    } finally {
      release();
    }
  }

  /** Fetches one registered body page without mutating run state so callers can pool across hosts. */
  async fetchBodyPage(
    url: string,
    entry: BodyPageEntry,
    schoolShell = false,
  ): Promise<BodyPageFetch> {
    const prior = this.inputs.previousIndex.get(url);
    const previous = this.rows.get(url) ?? prior;
    let attemptedSchoolShell = false;
    if (schoolShell) {
      if (!prior || !(await storedSchoolShell(this.ctx.bucket, prior))) {
        if (
          prior?.checked_at &&
          this.ctx.now.getTime() - Date.parse(prior.checked_at) < 7 * 86400000
        ) {
          return { kind: 'skip' };
        }
        schoolShell = false;
      } else {
        attemptedSchoolShell = true;
      }
    }
    const req = {
      url,
      state: this.state,
      depth: 0 as const,
      anchor: '',
      ...(schoolShell ? { schoolShell: true as const } : {}),
    };
    const fetched = schoolShell
      ? await this.#withBrowserSlot(() => fetchPage(this.ctx, req, previous))
      : await fetchPage(this.ctx, req, previous);
    return { kind: 'fetched', url, entry, prior, schoolShell, attemptedSchoolShell, fetched };
  }

  /** Commits one fetched body page in deterministic order. */
  async commitBodyPage(outcome: BodyPageFetch) {
    if (outcome.kind === 'skip') return;
    const { url, entry, prior, schoolShell, attemptedSchoolShell, fetched } = outcome;
    const unit = entry.body.unit_key;
    if (attemptedSchoolShell) this.counts.school_shell_attempted++;
    this.counts.pages_fetched += 1;
    this.counts.body_pages += 1;
    if (prior === undefined) this.counts.body_unseen++;
    const page = fetched.page;
    if (schoolShell) {
      if (!renderedSchoolPage(url, page, fetched.html)) {
        // Do not replace the previous receipt, refresh its date or retry
        // the same failed render on the next registered catch-up.
        this.refused.add(url);
        this.counts.body_refused++;
        return;
      }
      this.counts.school_shell_read++;
    }
    if (page === null || refusalOf(page.result) !== null) this.refused.add(url);
    if (page === null) {
      return;
    }
    if (refusalOf(page.result) !== null) {
      this.counts.body_refused += 1;
      if (prior !== undefined && isBodyReason(prior.reason)) {
        this.rows.set(url, prior);
      } else if (!this.rows.has(url)) {
        this.setRow(page, unit, false, refusalReason(page.result), null);
      }
      return;
    }
    if (page.kind === 'html' && fetched.html !== null) {
      // A later HTTP-only pass sees the same empty shell. Keep the actual
      // browser receipt at its original date until a registered refresh.
      if (
        !schoolShell &&
        prior?.reason.endsWith(':rendered') &&
        prior.jurisdiction_key === unit &&
        fetched.html.includes('window.clientWorkStateTemp') &&
        extractHtmlText(fetched.html) === ''
      ) {
        this.rows.set(url, prior);
        return;
      }
      const read = readBodyPage({
        url,
        html: fetched.html,
        role: entry.role,
        today: this.ctx.today,
      });
      if (readByCode(read)) {
        this.counts.body_code += 1;
        this.setRow(
          page,
          unit,
          true,
          `${BODY_CODE_REASON}${entry.role}${schoolShell ? ':rendered' : ''}`,
          this.previousText(page),
        );
        this.built.add(url);
        return;
      }
    }
    const kept = this.bodyKept(entry);
    if (kept.refs.length === 0) {
      this.counts.body_no_offices += 1;
      this.setRow(page, unit, false, 'not_selected', this.previousText(page));
      return;
    }
    const selectedBefore = this.counts.selected;
    await this.keep(
      page,
      { url, ...kept },
      `${BODY_AI_REASON}${entry.role}${schoolShell ? ':rendered' : ''}`,
    );
    this.counts.body_ai += this.counts.selected - selectedBefore;
  }

  /** Units of pages still selected but not fetched in this run, from their stored text. */
  async rebuild() {
    for (const row of [...this.rows.values()]) {
      if (row.reason.startsWith(BODY_AI_REASON)) {
        const entry = this.bodyPages.get(row.url);
        if (
          !row.selected ||
          entry === undefined ||
          this.built.has(row.url) ||
          row.raw_sha256 === null
        ) {
          continue;
        }
        const kept = this.bodyKept(entry);
        if (kept.refs.length === 0) {
          continue;
        }
        const page: KeptPage = { ...kept, url: row.url, rawSha256: row.raw_sha256, kind: row.kind };
        await this.addUnits(page, await this.storedText(row, page));
        continue;
      }
      const pageKind = pageKindOf(row.reason);
      if (
        !row.selected ||
        pageKind === null ||
        this.built.has(row.url) ||
        row.raw_sha256 === null
      ) {
        continue;
      }
      let kept: Omit<KeptPage, 'rawSha256' | 'kind' | 'url'>;
      if (pageKind === 'site' || pageKind === 'notice') {
        kept = this.siteKept(row.jurisdiction_key, pageKind);
      } else if (pageKind === 'roster' && row.reason !== 'roster_url') {
        // A site's own roster page (`roster:<score>`); `roster_url` is the template's statewide one.
        kept = this.siteKept(row.jurisdiction_key, 'roster');
      } else if (pageKind === 'calendar') {
        const scope = this.calendarScope(row.url);
        if (scope === null) continue;
        kept = this.calendarKept(scope);
      } else {
        kept = this.rosterKept(row.url);
      }
      const page: KeptPage = { ...kept, url: row.url, rawSha256: row.raw_sha256, kind: row.kind };
      await this.addUnits(page, await this.storedText(row, page));
    }
  }

  /** The stored page text of a row; a native PDF, or a text no longer stored, from the raw body. */
  async storedText(row: PageIndexRow, page: KeptPage): Promise<PageText> {
    const native = row.kind === 'pdf' && row.text_sha256 === row.raw_sha256;
    if (row.text_sha256 !== null && !native) {
      const bytes = await this.ctx.bucket.getBytes(bucketKeys.textCache(row.text_sha256));
      if (bytes !== null) {
        return {
          kind: 'text',
          text: gunzipSync(bytes).toString('utf8'),
          textSha256: row.text_sha256,
        };
      }
    }
    return pageText(this.ctx.bucket, page);
  }

  detail(): string {
    return Object.entries(this.counts)
      .map(([name, value]) => `${name}=${String(value)}`)
      .join(' ');
  }
}

/** Stage 6's crawl over the given clock, time budget and parsers. */
export function makeS06Crawl(deps: S06CrawlDeps): StageModule {
  const parsers = deps.parsers ?? HOST_PARSERS;
  return {
    id: 's06-crawl',
    milestone: 3,
    blockingChecks: [],
    states() {
      return Promise.resolve(sortedStateCodes());
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const started = deps.clock.now();
      const inputs = await readCrawlInputs(ctx, state);
      const officeJurisdictions = new Set(inputs.offices.map((office) => office.jurisdiction_key));
      const withSite = [...inputs.jurisdictions.values()].filter((j) => j.website !== null);
      const crawlable = withSite.filter((j) => officeJurisdictions.has(j.source_key));
      const template = inputs.template?.template ?? null;
      const readerVersion = deps.readerVersion ?? CRAWL_READER_VERSION;
      const previousQuarantine = await readStateQuarantine(ctx.bucket, state);
      const run = new CrawlRun(ctx, state, inputs, parsers, {
        readerVersion,
        previousQuarantine,
      });
      run.counts.no_offices = withSite.length - crawlable.length;
      const rosterUrls = run.rosterUrls();
      const bodies = await (deps.bodies ?? loadStateBodies)(ctx, state);
      const ambiguousPages = new Set<string>();
      for (const body of bodies) {
        for (const page of body.pages) {
          if (run.bodyPages.has(page.url)) {
            ambiguousPages.add(page.url);
          } else {
            run.bodyPages.set(page.url, { body, role: page.role });
          }
        }
      }

      if (deps.dryRun) {
        const calendarPages = template?.calendar_pages.length ?? 0;
        ctx.log.info('crawl.dry_run', {
          state,
          jurisdictions: inputs.jurisdictions.size,
          crawlable: crawlable.length,
          noOffices: run.counts.no_offices,
          calendarPages,
          rosterPages: rosterUrls.length,
          bodyPages: run.bodyPages.size,
        });
        return {
          files: [],
          checks: [
            {
              name: CRAWL_CHECK,
              passed: true,
              detail: `dry_run=1 jurisdictions=${String(inputs.jurisdictions.size)} crawlable=${String(crawlable.length)} no_offices=${String(run.counts.no_offices)} calendar=${String(calendarPages)} roster=${String(rosterUrls.length)} body_pages=${String(run.bodyPages.size)}`,
            },
          ],
          datasets: {},
        };
      }

      // Urgency ascending, then oldest checked_at first (never-checked first), then population descending.
      const urgency = new Map(
        crawlable.map((j) => [j.source_key, urgencyDays([j.source_key], inputs, ctx.now)]),
      );
      const allOrdered = deps.registeredOnly
        ? []
        : orderCrawlSites(crawlable, urgency, inputs.previousIndex);
      const ordered =
        deps.unfinishedOnly === true
          ? selectUnfinishedScopes(
              allOrdered,
              (j) => j.source_key,
              previousQuarantine,
              readerVersion,
            )
          : allOrdered;

      // Long site walks can otherwise consume every run before the first registered
      // roster. Reserve at most a fifth for actionable pages, one per body. Prefer
      // unseen pages, then those at least a week old. A refusal is not an unseen URL.
      const listedUrls = new Set([
        ...(template?.calendar_pages ?? []).map((page) => page.url),
        ...rosterUrls,
      ]);
      const refs = new Map(inputs.officeRefs.map((ref) => [ref.slug, ref]));
      const activeOfficesByUnit = new Map<
        string,
        { readonly slug: string; readonly officeTypeId: string }[]
      >();
      for (const office of inputs.offices) {
        const ref = refs.get(office.slug);
        if (
          office.placeholder ||
          !ref ||
          ref.origin === 's02-coops' ||
          ref.jurisdiction_key !== office.jurisdiction_key ||
          ref.office_type_id !== office.office_type_id
        )
          continue;
        const list = activeOfficesByUnit.get(office.jurisdiction_key) ?? [];
        list.push({ slug: office.slug, officeTypeId: office.office_type_id });
        activeOfficesByUnit.set(office.jurisdiction_key, list);
      }
      const eligible = new Set(
        bodies.filter(
          (body) =>
            resolveBodyOffices(body, activeOfficesByUnit.get(body.unit_key) ?? []).offices.length >
            0,
        ),
      );
      const first = new Map<GoverningBodyRow, { url: string; role: number; checked: string }>();
      const priority = ['members', 'compensation', 'home', 'meetings'];
      const rank = (role: number, checked: string) => role + (checked ? priority.length : 0);
      for (const [url, entry] of run.bodyPages) {
        const role = priority.indexOf(entry.role);
        const body = entry.body;
        if (role < 0 || listedUrls.has(url) || !eligible.has(body)) continue;
        const prior = inputs.previousIndex.get(url);
        if (
          prior &&
          (!prior.checked_at || ctx.now.getTime() - Date.parse(prior.checked_at) < 7 * 86400000)
        )
          continue;
        const checked = prior?.checked_at ?? '';
        const earlier = first.get(body);
        if (
          !earlier ||
          rank(role, checked) < rank(earlier.role, earlier.checked) ||
          (role === earlier.role && checked < earlier.checked)
        )
          first.set(body, { url, role, checked });
      }
      const reserveMs = Math.min(Math.floor(deps.budgetMs / 5), first.size * 15000);
      const refused = run.refused;
      const siteBudgetExpired = () => deps.clock.now() >= started + deps.budgetMs - reserveMs;
      // A single browser walk can outlast the entire margin for writing the state's output.
      const overBudget = () => deps.clock.now() >= started + deps.budgetMs;
      const hostsInFlight = Math.max(
        1,
        Math.min(CRAWL_HOSTS_IN_FLIGHT, Math.floor(deps.hostsInFlight ?? CRAWL_HOSTS_IN_FLIGHT)),
      );
      const siteTargets = ordered.flatMap((jurisdiction) => {
        if (jurisdiction.website === null) return [];
        if (isQuarantinedForReader(previousQuarantine, jurisdiction.website, readerVersion)) {
          run.unfinishedScopes.add(jurisdiction.source_key);
          return [];
        }
        return [{ jurisdiction, website: jurisdiction.website }];
      });
      const { unstarted: unstartedSites } = await runHostPool(siteTargets, {
        maxInFlight: hostsInFlight,
        hostOf: (target) => siteHostKey(target.website),
        isOverBudget: siteBudgetExpired,
        fetchItem: (target) =>
          discoverSite(
            ctx,
            { jurisdictionKey: target.jurisdiction.source_key, website: target.website, state },
            inputs.previousIndex,
            siteBudgetExpired,
          ),
        commit: async (target, found) => {
          for (const page of found.pages)
            if (run.bodyPages.has(page.url) && refusalOf(page.result) !== null)
              refused.add(page.url);
          run.counts.pages_fetched += found.requests;
          const stopped = found.stopped;
          if (stopped === 'over_budget') {
            run.counts.over_budget += 1;
            run.unfinishedScopes.add(target.jurisdiction.source_key);
            return;
          }
          const selectedBefore = run.counts.selected;
          if (stopped === null) {
            run.counts.crawled += 1;
            await run.site(target.jurisdiction, found.pages);
            run.completedScopes.add(target.jurisdiction.source_key);
          } else {
            run.counts[stopped] += 1;
            run.completedScopes.add(target.jurisdiction.source_key);
          }
          ctx.log.debug('crawl.jurisdiction', {
            jurisdictionKey: target.jurisdiction.source_key,
            fetched: found.requests,
            selected: run.counts.selected - selectedBefore,
            stopped,
          });
        },
        onItemError: (target, error, phase) => {
          run.quarantine({
            scopeKind: 'site',
            authorityKey: target.jurisdiction.source_key,
            itemKey: target.website,
            failedStep: phase === 'fetch' ? 'discover' : 'commit',
            lastSuccessfulStep: phase === 'fetch' ? 'select' : 'discover',
            error,
          });
        },
      });
      for (const unstarted of unstartedSites) {
        run.unfinishedScopes.add(unstarted.jurisdiction.source_key);
      }
      run.counts.over_budget += unstartedSites.length;

      const calendarUrls = new Set<string>();
      for (const entry of template?.calendar_pages ?? []) {
        if (calendarUrls.has(entry.url)) {
          continue;
        }
        calendarUrls.add(entry.url);
        const scope: ContestScope =
          entry.scope === 'state'
            ? { kind: 'state' }
            : { kind: 'jurisdiction_kind', value: entry.scope };
        try {
          await run.listed(entry.url, run.calendarKept(scope), 'calendar_page');
        } catch (error) {
          run.quarantine({
            scopeKind: 'listed_page',
            authorityKey: run.stateKey,
            itemKey: entry.url,
            failedStep: 'parse',
            lastSuccessfulStep: 'fetch',
            error,
          });
        }
      }
      for (const url of rosterUrls) {
        try {
          await run.listed(url, run.rosterKept(url), 'roster_url');
        } catch (error) {
          run.quarantine({
            scopeKind: 'listed_page',
            authorityKey: run.stateKey,
            itemKey: url,
            failedStep: 'parse',
            lastSuccessfulStep: 'fetch',
            error,
          });
        }
      }
      for (const row of [...run.rows.values()]) {
        if (STATE_LIST_REASONS.has(row.reason) && !listedUrls.has(row.url)) {
          run.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
        }
      }

      // Keep every existing host and budget restriction. Alternate urgent evidence gaps
      // with the population-ordered queue, retaining that order if the report is unavailable.
      let ranks = new Map<string, number>();
      if (bodies.length) {
        try {
          ranks = await readPriorities(ctx.bucket, state, ctx.today);
        } catch {
          ctx.log.warn('crawl.priority_unavailable', { state });
        }
      }
      const bodyOrder = [...bodies].sort((a, b) => {
        const pa = run.jurisdictionPopulation(a.unit_key);
        const pb = run.jurisdictionPopulation(b.unit_key);
        if (pa !== pb) {
          if (pa === null) return 1;
          if (pb === null) return -1;
          return pb - pa;
        }
        return byString(a.unit_key, b.unit_key);
      });
      const scheduled = prioritizeBodies(bodyOrder, ranks);
      ctx.log.info('crawl.priority', {
        state,
        requested: ranks.size,
        available: scheduled.filter((b) => ranks.has(b.unit_key)).length,
      });
      const attempted = new Set<string>();
      const failures = bodies.length ? await recentFailures(ctx, state) : new Map<string, string>();
      if (deps.registeredOnly) {
        const render = new Set<string>();
        if (ctx.env.PIPELINE_BROWSER === true) {
          const candidates = [...run.bodyPages].filter(
            ([url, entry]) =>
              !ambiguousPages.has(url) &&
              eligible.has(entry.body) &&
              approvedSchoolPage(
                entry.body,
                entry.role,
                url,
                inputs.previousIndex.get(url),
                ctx.today,
              ),
          );
          if (candidates.length) {
            const { loadBodiesRegisters } = await import('../crawl/bodies-discover.ts');
            const rules = await loadBodiesRegisters();
            for (const [url] of candidates) {
              const host = new URL(url).hostname,
                base = host.replace(/^www\./, '');
              if (
                [host, base, 'www.' + base, ...SCHOOL_ASSETS].every(
                  (h) => !rules.excludedHosts.has(h) && rules.termsDecisions.get(h) !== 'refuse',
                )
              )
                render.add(url);
            }
          }
        }
        let handoverRefreshSince: ReadonlyMap<string, number> = new Map();
        if (bodies.length) {
          try {
            const meetings = await (deps.handoverMeetings ?? loadHandoverMeetings)();
            handoverRefreshSince = handoverRefreshThresholds(
              meetings,
              ctx.today,
              state,
            ).refreshSince;
          } catch {
            ctx.log.warn('crawl.handover_meetings_unavailable', { state });
          }
        }
        const { due, fresh, cooling } = registeredRotation({
          render,
          scheduled,
          owners: run.bodyPages,
          listed: listedUrls,
          eligible,
          index: inputs.previousIndex,
          failures,
          handoverRefreshSince,
          now: ctx.now.getTime(),
        });
        run.counts.body_recent = fresh;
        run.counts.body_cooling = cooling;
        const dueTasks: {
          readonly url: string;
          readonly unitKey: string;
          readonly entry: BodyPageEntry;
          readonly schoolShell: boolean;
        }[] = [];
        for (const page of due) {
          const entry = run.bodyPages.get(page.url);
          if (!entry || run.built.has(page.url) || attempted.has(page.url)) continue;
          attempted.add(page.url);
          dueTasks.push({
            url: page.url,
            unitKey: page.body.unit_key,
            entry,
            schoolShell: render.has(page.url),
          });
        }
        const { unstarted } = await runHostPool(dueTasks, {
          maxInFlight: hostsInFlight,
          hostOf: (task) => pageHostKey(task.url),
          isOverBudget: overBudget,
          fetchItem: (task) => run.fetchBodyPage(task.url, task.entry, task.schoolShell),
          commit: async (task, outcome) => {
            await run.commitBodyPage(outcome);
            run.completedScopes.add(task.unitKey);
          },
          onItemError: (task, error, phase) => {
            run.quarantine({
              scopeKind: 'body_page',
              authorityKey: task.unitKey,
              itemKey: task.url,
              failedStep: phase === 'fetch' ? 'fetch' : 'parse',
              lastSuccessfulStep: phase === 'fetch' ? 'select' : 'fetch',
              error,
            });
          },
        });
        if (unstarted.length > 0) {
          for (const task of unstarted) run.unfinishedScopes.add(task.unitKey);
          run.counts.over_budget_bodies = new Set(unstarted.map((task) => task.unitKey)).size;
        }
      } else {
        if (run.counts.over_budget > 0 && reserveMs > 0) {
          // Stable ties preserve the same urgency / population interleave. Never
          // attempt a reserved URL again in this run, even on a failed response.
          const due = scheduled
            .flatMap((body) => first.get(body) ?? [])
            .sort(
              (a, b) =>
                rank(a.role, a.checked) - rank(b.role, b.checked) || byString(a.checked, b.checked),
            );
          const reserveTasks: { readonly url: string; readonly entry: BodyPageEntry }[] = [];
          const queuedReserve = new Set<string>();
          for (const page of due) {
            const entry = run.bodyPages.get(page.url);
            if (
              !entry ||
              refused.has(page.url) ||
              run.built.has(page.url) ||
              attempted.has(page.url) ||
              queuedReserve.has(page.url)
            )
              continue;
            queuedReserve.add(page.url);
            reserveTasks.push({ url: page.url, entry });
          }
          await runHostPool(reserveTasks, {
            maxInFlight: hostsInFlight,
            hostOf: (task) => pageHostKey(task.url),
            isOverBudget: overBudget,
            fetchItem: (task) => {
              attempted.add(task.url);
              return run.fetchBodyPage(task.url, task.entry);
            },
            commit: async (task, outcome) => {
              await run.commitBodyPage(outcome);
              run.completedScopes.add(task.entry.body.unit_key);
            },
            onItemError: (task, error, phase) => {
              run.quarantine({
                scopeKind: 'body_page',
                authorityKey: task.entry.body.unit_key,
                itemKey: task.url,
                failedStep: phase === 'fetch' ? 'fetch' : 'parse',
                lastSuccessfulStep: phase === 'fetch' ? 'select' : 'fetch',
                error,
              });
            },
          });
          ctx.log.info('crawl.body_reserve', {
            state,
            reserveMs,
            due: due.length,
            attempted: attempted.size,
          });
        }
        const ordinaryTasks: {
          readonly body: GoverningBodyRow;
          readonly url: string;
          readonly entry: BodyPageEntry;
        }[] = [];
        const queuedOrdinary = new Set<string>();
        for (const body of scheduled) {
          for (const page of body.pages) {
            if (attempted.has(page.url) || refused.has(page.url) || queuedOrdinary.has(page.url))
              continue;
            const entry = run.bodyPages.get(page.url);
            if (entry?.body !== body || listedUrls.has(page.url) || run.built.has(page.url)) {
              continue;
            }
            queuedOrdinary.add(page.url);
            ordinaryTasks.push({ body, url: page.url, entry });
          }
        }
        const { unstarted: unstartedOrdinary } = await runHostPool(ordinaryTasks, {
          maxInFlight: hostsInFlight,
          hostOf: (task) => pageHostKey(task.url),
          isOverBudget: overBudget,
          fetchItem: (task) => run.fetchBodyPage(task.url, task.entry),
          commit: async (task, outcome) => {
            await run.commitBodyPage(outcome);
            run.completedScopes.add(task.body.unit_key);
          },
          onItemError: (task, error, phase) => {
            run.quarantine({
              scopeKind: 'body_page',
              authorityKey: task.body.unit_key,
              itemKey: task.url,
              failedStep: phase === 'fetch' ? 'fetch' : 'parse',
              lastSuccessfulStep: phase === 'fetch' ? 'select' : 'fetch',
              error,
            });
          },
        });
        if (unstartedOrdinary.length > 0) {
          for (const task of unstartedOrdinary) run.unfinishedScopes.add(task.body.unit_key);
          run.counts.over_budget_bodies += new Set(unstartedOrdinary.map((task) => task.body)).size;
        }
      }
      for (const row of [...run.rows.values()]) {
        if (isBodyReason(row.reason) && !run.bodyPages.has(row.url)) {
          run.rows.set(row.url, { ...row, selected: false, reason: 'not_selected' });
        }
      }

      await run.rebuild();

      const unitRows = [...run.units].sort((a, b) => byString(a.url, b.url) || a.part - b.part);
      const entries = [...run.entries.values()];
      run.counts.units = unitRows.length;
      run.counts.entries = entries.length;

      await writePageIndex(ctx.bucket, state, [...run.rows.values()]);
      await writeIncoming(ctx.bucket, state, ctx.runId, entries);
      await saveFailures(ctx, state, failures, run.bodyPages.keys(), refused);
      if (
        run.quarantined.length > 0 ||
        run.unfinishedScopes.size > 0 ||
        previousQuarantine !== null
      ) {
        const mergedQuarantine = mergeQuarantineFile({
          scopeId: state,
          previous: previousQuarantine,
          newItems: run.quarantined,
          completedScopes: run.completedScopes,
          unfinishedScopes: run.unfinishedScopes,
          readerVersion,
          now: ctx.now,
        });
        await writeStateQuarantine(ctx.bucket, state, mergedQuarantine);
      }
      const unitsFile = await opts.out.writeRows(S06_CRAWL_FILES.units, unitRows);
      const totalChecked = Math.max(run.counts.pages_fetched, run.counts.skipped_items);
      const passed = !exceedsSkippedItemLimit(run.counts.skipped_items, totalChecked);
      return {
        files: [unitsFile],
        checks: [{ name: CRAWL_CHECK, passed, detail: run.detail() }],
        datasets: {},
      };
    },
  };
}

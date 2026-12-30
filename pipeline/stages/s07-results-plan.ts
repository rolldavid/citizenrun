// The results workflow's plan: which states each run reads and how.
// - Election night: only allowed, unblocked export sources after their applicable local poll close
//   and minimum interval (30 minutes), enqueueing the next due time instead of sleeping a runner,
//   staggered by publisher and time zone while preserving host budgets.
// - Canvass (--part state): daily from 06:00 local onward while any (election, issuer,
//   reportingUnit) scope within 1..120 days (or past 120 days under an explicit unresolved policy)
//   lacks verified official certification evidence.
// - Weekly (--part all): Mondays from 11:00 UTC onward, carrying a missed Monday across Tuesday
//   until a weekly (--part all) run finishes on or after Monday 11:00 UTC. A state-only canvass
//   finish never suppresses the weekly (--part all) run.
import { gunzipSync } from 'node:zlib';
import { toDayNumber } from '@citizenrun/rules';
import { BResultSchema, IsoInstantSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { z } from 'zod';
import { missedSince } from '../env.ts';
import { BucketJsonError, BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  FetcherUnavailableError,
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../lib/timezones.ts';
import {
  DARK_LOOKBACK_DAYS,
  classifyVoteDay,
  dispatchDarkStatesAlert,
} from '../ops/dark-states.ts';
import type {
  DarkStateAlertDecision,
  DarkStateAlertPayload,
  DarkStateSilence,
  VoteDayReason,
  VoteDayStatus,
} from '../ops/dark-states.ts';
import { UNCERTIFIED_DUE_DAYS, localDateTime } from '../sources/state-results/due.ts';
import { STATE_RESULTS_SOURCES } from '../sources/state-results/index.ts';
import { decodeText, withZip } from '../sources/state-results/read.ts';
import {
  TalliesFileSchema,
  carriesCertifiedLabel,
  listStoredExports,
  readListing,
} from '../sources/state-results/store.ts';
import type { StateResultsSource, StoredExport } from '../sources/state-results/types.ts';
import { ResultsFetchError, ResultsFormatError } from '../sources/state-results/types.ts';
import { termStartDate } from '../templates/term-start.ts';
import { CERTIFICATION_FILE, CertificationRowSchema } from './deadlines/certification.ts';
import { loadStateElections } from './shared/elections-io.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';

export type ResultsMode = 'election_night' | 'canvass' | 'weekly';

export type ResultsCompletionPart = 'state' | 'all' | 'medsl' | 'election_night';

export type ResultsPartCompletion = Readonly<Partial<Record<ResultsCompletionPart, string | null>>>;

export type UnresolvedCanvassPolicy = 'unresolved_canvass' | 'recount_pending' | 'litigation_hold';

export type ResultsCertificationScope = {
  readonly electionDate: string;
  readonly issuer: string;
  readonly reportingUnit: string;
  readonly certified: boolean;
  /** Explicit named policy keeping an unresolved race due past the 120-day canvass horizon. */
  readonly unresolvedPolicy?: UnresolvedCanvassPolicy | null;
};

export type UnresolvedPolicyEntry = {
  readonly electionDate: string;
  readonly issuer?: string;
  readonly reportingUnit?: string;
  readonly policy: UnresolvedCanvassPolicy;
  readonly resolved?: boolean;
};

export type SplitZonePollClose = {
  readonly zone: string;
  readonly pollsCloseLocal: string;
};

export type ResultsPlanState = {
  readonly state: string;
  readonly electionDates: readonly string[];
  readonly zone: string;
  /** `HH:MM` local, from the state's results source with `election_night_reads`; null without one. */
  readonly pollsCloseLocal: string | null;
  readonly electionNightReads: boolean;
  /** Optional zone-specific poll close times for split-zone states. */
  readonly splitZones?: readonly SplitZonePollClose[];
  /** Per election date fallback certification map (retained for backward compatibility). */
  readonly certifiedSeen: ReadonlyMap<string, boolean>;
  /** Granular certification state keyed by (electionDate, issuer, reportingUnit). */
  readonly certificationScopes?: readonly ResultsCertificationScope[];
  /** Explicit unresolved policies (canvass, recount, litigation) keeping races due past 120 days. */
  readonly unresolvedPolicies?: readonly UnresolvedPolicyEntry[];
  /** Legacy combined ISO instant of the newest finished `s07-results` run. */
  readonly lastFinishedAt?: string | null;
  /** Part-separated completion timestamps so `--part state` never suppresses `--part all`. */
  readonly lastFinishedByPart?: ResultsPartCompletion;
  /** Minimum minutes between successive election-night reads (default 30). */
  readonly electionNightMinIntervalMinutes?: number;
};

export type ResultsPlanEntry = {
  readonly state: string;
  readonly mode: ResultsMode;
  /** For election-night reads, the next enqueued due instant (replacing runner sleep). */
  readonly nextDueAt?: string;
};

/** The local hour whose run is the day's canvass run: the first run after 06:00 local. */
export const CANVASS_HOUR = 6;
/** The Monday run anchor (`37 11 * * 1`, UTC). */
export const WEEKLY_UTC_DAY = 1;
/** Tuesday UTC day, on which a missed Monday weekly run carries over. */
export const WEEKLY_CARRYOVER_UTC_DAY = 2;
export const WEEKLY_UTC_HOUR = 11;
/** Minimum interval between election-night reads per jurisdiction/publisher (minutes). */
export const ELECTION_NIGHT_MIN_INTERVAL_MINUTES = 30;
/** Default max parallel jobs per election-night wave. */
export const ELECTION_NIGHT_MAX_PARALLEL = 20;
/** Default max simultaneous dispatches sharing one publisher host in a single wave. */
export const ELECTION_NIGHT_MAX_PER_PUBLISHER = 2;
/** Default per-host hourly request budget on election night. */
export const ELECTION_NIGHT_DEFAULT_HOST_BUDGET = 12;

/** The zone of a state with no data/timezones.yaml entry. */
const FALLBACK_ZONE = 'America/New_York';
const STATE_CODE = /^[A-Z]{2}$/u;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export const ResultsPartCompletionSchema = z.strictObject({
  version: z.literal(1),
  state: IsoInstantSchema.nullable().optional(),
  all: IsoInstantSchema.nullable().optional(),
  medsl: IsoInstantSchema.nullable().optional(),
  election_night: IsoInstantSchema.nullable().optional(),
});

export const ElectionNightQueueEntrySchema = z.strictObject({
  id: z.string().min(1).max(120),
  state: z.string().min(2).max(10),
  publisher: z.string().min(1).max(253),
  zone: z.string().min(1).max(80),
  next_due_at: IsoInstantSchema,
  reason: z.string().min(1).max(100),
});
export const ElectionNightQueueFileSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  entries: z.array(ElectionNightQueueEntrySchema).max(500),
});
export type ElectionNightQueueEntry = z.infer<typeof ElectionNightQueueEntrySchema>;

/** `HH:MM` as minutes since midnight; null when invalid. */
function parseLocalTimeMinutes(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(value.trim());
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

function parseFinishedAt(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * True when `now` in `zone` is strictly at or after `pollsCloseLocal` on an election date, or
 * before 06:00 local the following morning. Never returns true before polls close.
 */
function zoneAfterPollClose(
  dates: readonly string[],
  now: Date,
  zone: string,
  pollsCloseLocal: string | null,
): boolean {
  const closeMinutes = parseLocalTimeMinutes(pollsCloseLocal);
  if (closeMinutes === null) return false;
  const local = localDateTime(now, zone);
  const today = toDayNumber(local.date);
  return dates.some((date) => {
    const age = today - toDayNumber(date);
    if (age === 0) return local.minutes >= closeMinutes;
    if (age === 1) return local.minutes < CANVASS_HOUR * 60;
    return false;
  });
}

/**
 * True only after the applicable local poll close on an election date through 06:00 local the
 * next morning. For split-zone states, every configured zone must have reached its local close
 * before a statewide read is eligible.
 */
export function insideElectionNight(
  dates: readonly string[],
  now: Date,
  zone: string,
  pollsCloseLocal: string | null,
  splitZones?: readonly SplitZonePollClose[],
): boolean {
  if (splitZones !== undefined && splitZones.length > 0) {
    return splitZones.every((entry) =>
      zoneAfterPollClose(dates, now, entry.zone, entry.pollsCloseLocal),
    );
  }
  return zoneAfterPollClose(dates, now, zone, pollsCloseLocal);
}

/** True when the state already finished a canvass-compatible run today at or after 06:00 local. */
function finishedCanvassToday(
  finishedAt: string | null | undefined,
  localDate: string,
  zone: string,
): boolean {
  const last = parseFinishedAt(finishedAt);
  if (last === null) return false;
  const lastLocal = localDateTime(last, zone);
  return (
    lastLocal.date > localDate ||
    (lastLocal.date === localDate && lastLocal.minutes >= CANVASS_HOUR * 60)
  );
}

function latestInstant(a: string | null | undefined, b: string | null | undefined): string | null {
  const da = parseFinishedAt(a);
  const db = parseFinishedAt(b);
  if (da === null) return db === null ? null : (b ?? null);
  if (db === null) return a ?? null;
  return da.getTime() >= db.getTime() ? (a ?? null) : (b ?? null);
}

/** Completion timestamp governing daily canvass (`--part state` or `--part all`). */
function canvassFinishedAt(state: ResultsPlanState): string | null {
  if (state.lastFinishedByPart !== undefined) {
    return latestInstant(state.lastFinishedByPart.state, state.lastFinishedByPart.all);
  }
  return state.lastFinishedAt ?? null;
}

/** Completion timestamp governing weekly full runs (`--part all` only; never `--part state`). */
function weeklyFinishedAt(state: ResultsPlanState): string | null {
  if (state.lastFinishedByPart !== undefined) {
    return state.lastFinishedByPart.all ?? null;
  }
  return state.lastFinishedAt ?? null;
}

/** Completion timestamp governing election-night minimum-interval pacing. */
function electionNightFinishedAt(state: ResultsPlanState): string | null {
  if (state.lastFinishedByPart !== undefined) {
    return state.lastFinishedByPart.election_night ?? null;
  }
  return null;
}

/**
 * True only when every known `(issuer, reportingUnit)` scope on `date` is verified certified.
 * One certified county on a date never marks a second county certified.
 */
export function isDateFullyCertified(state: ResultsPlanState, date: string): boolean {
  if (state.certificationScopes !== undefined) {
    const matching = state.certificationScopes.filter((scope) => scope.electionDate === date);
    if (matching.length > 0) {
      return matching.every((scope) => scope.certified);
    }
  }
  return state.certifiedSeen.get(date) === true;
}

/**
 * True when an explicit unresolved policy (`unresolved_canvass`, `recount_pending`, or
 * `litigation_hold`) keeps `date` active past the 120-day canvass horizon.
 */
export function hasActiveUnresolvedPolicy(state: ResultsPlanState, date: string): boolean {
  if (
    state.certificationScopes?.some(
      (scope) =>
        scope.electionDate === date &&
        !scope.certified &&
        scope.unresolvedPolicy !== undefined &&
        scope.unresolvedPolicy !== null,
    ) === true
  ) {
    return true;
  }
  if (state.unresolvedPolicies === undefined) return false;
  return state.unresolvedPolicies.some((policy) => {
    if (policy.electionDate !== date || policy.resolved === true) return false;
    if (
      state.certificationScopes !== undefined &&
      (policy.issuer !== undefined || policy.reportingUnit !== undefined)
    ) {
      const matchingScope = state.certificationScopes.find(
        (scope) =>
          scope.electionDate === date &&
          (policy.issuer === undefined || scope.issuer === policy.issuer) &&
          (policy.reportingUnit === undefined || scope.reportingUnit === policy.reportingUnit),
      );
      if (matchingScope?.certified === true) return false;
    }
    return true;
  });
}

/**
 * True from 06:00 local onward while any election 1..120 days past (or past 120 days under an
 * active unresolved policy) has at least one uncertified `(issuer, reportingUnit)` scope and no
 * canvass-compatible run has finished today at or after 06:00 local.
 */
function canvassRun(state: ResultsPlanState, now: Date): boolean {
  const local = localDateTime(now, state.zone);
  if (local.minutes < CANVASS_HOUR * 60) return false;
  if (finishedCanvassToday(canvassFinishedAt(state), local.date, state.zone)) return false;
  const today = toDayNumber(local.date);
  return state.electionDates.some((date) => {
    const age = today - toDayNumber(date);
    if (age < 1) return false;
    if (isDateFullyCertified(state, date)) return false;
    if (age <= UNCERTIFIED_DUE_DAYS) return true;
    return hasActiveUnresolvedPolicy(state, date);
  });
}

/**
 * True on Mondays from 11:00 UTC onward, and across Tuesday UTC if Monday's weekly (`--part all`)
 * run was missed, until a weekly (`--part all`) finish occurs on or after that Monday's 11:00 UTC
 * anchor. A canvass-only (`--part state`) finish never suppresses the weekly run. On a run that
 * catches up, a Monday anchor that was missed carries over to any later day.
 */
function weeklyRun(state: ResultsPlanState, now: Date, missedSince: Date | null): boolean {
  const utcDay = now.getUTCDay();
  let windowStartMs: number;
  if (utcDay === WEEKLY_UTC_DAY) {
    if (now.getUTCHours() < WEEKLY_UTC_HOUR) return false;
    windowStartMs = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      WEEKLY_UTC_HOUR,
    );
  } else if (utcDay === WEEKLY_CARRYOVER_UTC_DAY) {
    const monday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - DAY_MS,
    );
    windowStartMs = Date.UTC(
      monday.getUTCFullYear(),
      monday.getUTCMonth(),
      monday.getUTCDate(),
      WEEKLY_UTC_HOUR,
    );
  } else {
    windowStartMs = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - ((utcDay - WEEKLY_UTC_DAY + 7) % 7),
      WEEKLY_UTC_HOUR,
    );
    if (missedSince === null || missedSince.getTime() >= windowStartMs) return false;
  }
  const last = parseFinishedAt(weeklyFinishedAt(state));
  if (last === null) return true;
  return last.getTime() < windowStartMs;
}

function electionNightIntervalSatisfied(state: ResultsPlanState, now: Date): boolean {
  const last = parseFinishedAt(electionNightFinishedAt(state));
  if (last === null) return true;
  const minMinutes = state.electionNightMinIntervalMinutes ?? ELECTION_NIGHT_MIN_INTERVAL_MINUTES;
  return now.getTime() - last.getTime() >= minMinutes * MINUTE_MS;
}

const MODE_PRIORITY: Readonly<Record<ResultsMode, number>> = {
  election_night: 0,
  canvass: 1,
  weekly: 2,
};

/**
 * Each state's mode for the run at `now`; a state selected for nothing is left out. Prioritises
 * post-close election-night and uncertified canvass states ahead of weekly states, while keeping
 * weekly (`--part all`) due whenever only a canvass (`--part state`) finished. Pure.
 */
export function resultsDue(input: {
  readonly states: readonly ResultsPlanState[];
  readonly now: Date;
  /** When the plan last ran, on a run that catches up. */
  readonly missedSince?: Date | null;
}): readonly ResultsPlanEntry[] {
  const out: ResultsPlanEntry[] = [];
  for (const state of input.states) {
    if (
      state.electionNightReads &&
      state.pollsCloseLocal !== null &&
      insideElectionNight(
        state.electionDates,
        input.now,
        state.zone,
        state.pollsCloseLocal,
        state.splitZones,
      ) &&
      electionNightIntervalSatisfied(state, input.now)
    ) {
      const minMinutes =
        state.electionNightMinIntervalMinutes ?? ELECTION_NIGHT_MIN_INTERVAL_MINUTES;
      out.push({
        state: state.state,
        mode: 'election_night',
        nextDueAt: new Date(input.now.getTime() + minMinutes * MINUTE_MS).toISOString(),
      });
    } else if (canvassRun(state, input.now)) {
      out.push({ state: state.state, mode: 'canvass' });
    } else if (weeklyRun(state, input.now, input.missedSince ?? null)) {
      out.push({ state: state.state, mode: 'weekly' });
    }
  }
  return out.sort((a, b) => MODE_PRIORITY[a.mode] - MODE_PRIORITY[b.mode]);
}

// ---------------------------------------------------------------------------------------------
// Official certification evidence check (rejects unrelated notes and disclaimers)

const PROVISIONAL_OR_NOTE_PATTERNS: readonly RegExp[] = [
  /^\s*(?:note|footnote|disclaimer|notice|reminder|comment|memo)\s*:/iu,
  /\b(?:unofficial|preliminary|not\s+yet\s+certified|pending\s+[\w\s]{0,24}certif|prior\s+to\s+certif|before\s+certif|subject\s+to\s+certif|awaiting\s+certif|scheduled\s+for\s+certif|certification\s+(?:is|will\s+be|occurs|scheduled|expected|date|deadline|due|pending)|for\s+certification\s+rules|see\s+certification)\b/iu,
];

function stripTagsAndEntities(text: string): string {
  return text
    .replace(/<[^>]*>/gu, ' ')
    .replace(/&(?:nbsp|#160);/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&quot;/gu, '"')
    .replace(/&(?:#39|apos);/gu, "'");
}

function segmentHasOfficialLabel(segment: string, label: string): boolean {
  const cleaned = stripTagsAndEntities(segment).replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  if (!carriesCertifiedLabel(Buffer.from(cleaned, 'utf8'), label)) return false;
  return !PROVISIONAL_OR_NOTE_PATTERNS.some((pattern) => pattern.test(cleaned));
}

function textHasOfficialCertificationEvidence(rawText: string, label: string): boolean {
  const trimmedLabel = label.trim();
  if (trimmedLabel === '') return false;
  const lines = rawText.split(/\r?\n/u);
  for (const line of lines) {
    // Split long prose paragraphs on sentence boundaries while keeping header lines intact.
    const clauses = line.split(/(?<=[.!?;])\s+/u);
    for (const clause of clauses) {
      if (segmentHasOfficialLabel(clause, trimmedLabel)) return true;
    }
  }
  return false;
}

/**
 * True when the export bytes (or a file inside a ZIP archive) carry `label` as an official
 * certification status marker rather than an unrelated note, footnote, disclaimer, or provisional
 * statement mentioning certification.
 */
export async function hasOfficialCertificationEvidence(
  raw: Uint8Array,
  label: string,
  sourceId = 'results',
): Promise<boolean> {
  if (label.trim() === '') return false;
  const zip = raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04;
  if (!zip) {
    return textHasOfficialCertificationEvidence(decodeText(raw), label);
  }
  try {
    return await withZip(sourceId, raw, async (archive) => {
      for (const name of archive.names) {
        if (textHasOfficialCertificationEvidence(decodeText(await archive.read(name)), label)) {
          return true;
        }
      }
      return false;
    });
  } catch (error) {
    if (error instanceof ResultsFormatError) return false;
    throw error;
  }
}

async function carriesLabel(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
  label: string,
): Promise<boolean> {
  const raw = await ctx.bucket.getBytes(stored.objectKey);
  if (raw === null) return false;
  return hasOfficialCertificationEvidence(raw, label, source.id);
}

/** Derives a stable reporting-unit key from a stored export when a source stores several per date. */
function reportingUnitOf(source: StateResultsSource, stored: StoredExport): string {
  if (source.severalPerDate !== true) return 'statewide';
  const file = stored.objectKey.split('/').at(-1) ?? stored.objectKey;
  return file.replace(/\.[^.]+$/u, '') || stored.objectKey;
}

// ---------------------------------------------------------------------------------------------
// Election-night wave scheduler (no sleeping runners, staggered by publisher & zone)

export type ElectionNightJurisdiction = {
  readonly id: string;
  readonly state: string;
  readonly electionDates: readonly string[];
  readonly zone: string;
  readonly pollsCloseLocal: string | null;
  /** Optional multi-zone poll closes for a split-zone state. */
  readonly splitZones?: readonly SplitZonePollClose[];
  /** Publisher / host grouping key for staggering and budget limits. */
  readonly publisher: string;
  readonly electionNightReads: boolean;
  readonly sourceStatus?: 'export' | 'robots' | 'terms';
  /** Deliberately blocked or embargoed publisher: must receive zero requests. */
  readonly blocked?: boolean;
  readonly embargoed?: boolean;
  readonly lastReadAt?: string | null;
  readonly minIntervalMinutes?: number;
  readonly hostBudgetPerHour?: number;
  readonly hostRequestsUsedInHour?: number;
};

export type ScheduledElectionNightRead = {
  readonly id: string;
  readonly state: string;
  readonly publisher: string;
  readonly zone: string;
  readonly waveIndex: number;
  readonly staggerOffsetSeconds: number;
  readonly scheduledAt: string;
  /** Next due time enqueued for the follow-up tick instead of sleeping a runner. */
  readonly nextDueAt: string;
  /** Shared concurrency write-lock key used by scheduled, history, and manual runs. */
  readonly writeLockKey: string;
};

export type DeferredElectionNightRead = {
  readonly id: string;
  readonly state: string;
  readonly publisher: string;
  readonly zone: string;
  readonly nextDueAt: string;
  readonly reason:
    | 'before_poll_close'
    | 'min_interval_not_elapsed'
    | 'wave_capacity'
    | 'publisher_concurrency'
    | 'host_budget_exhausted';
};

export type BlockedElectionNightRead = {
  readonly id: string;
  readonly state: string;
  readonly publisher: string;
  readonly reason:
    'blocked' | 'embargoed' | 'restricted_source' | 'election_night_disabled' | 'no_poll_close';
};

export type ElectionNightWavePlan = {
  readonly now: string;
  readonly scheduled: readonly ScheduledElectionNightRead[];
  readonly enqueuedNext: readonly DeferredElectionNightRead[];
  readonly blocked: readonly BlockedElectionNightRead[];
  readonly publisherRequestCounts: Readonly<Record<string, number>>;
};

/** Shared state write-lock group name used across scheduled, history, and manual results runs. */
export function resultsWriteLockGroup(state: string): string {
  return `pipeline-results-state-${state}`;
}

/**
 * Deterministic election-night wave planner that never sleeps a runner:
 * - Blocks embargoed, blocked, robots/terms, and non-opted-in publishers (0 requests).
 * - Requires local time >= applicable poll close (for split-zone states, all zones closed).
 * - Enforces minimum interval since `lastReadAt`, enqueueing the next due instant.
 * - Staggers eligible jurisdictions across time zones and publishers while enforcing per-publisher
 *   concurrency caps, per-host hourly budgets, and the wave parallelism cap.
 */
export function planElectionNightWave(input: {
  readonly now: Date;
  readonly jurisdictions: readonly ElectionNightJurisdiction[];
  readonly maxParallel?: number;
  readonly maxConcurrentPerPublisher?: number;
  readonly staggerSecondsPerSlot?: number;
}): ElectionNightWavePlan {
  const maxParallel = input.maxParallel ?? ELECTION_NIGHT_MAX_PARALLEL;
  const maxPerPublisher = input.maxConcurrentPerPublisher ?? ELECTION_NIGHT_MAX_PER_PUBLISHER;
  const staggerSeconds = input.staggerSecondsPerSlot ?? 15;
  const nowMs = input.now.getTime();
  const nowIso = input.now.toISOString();

  const blocked: BlockedElectionNightRead[] = [];
  const enqueuedNext: DeferredElectionNightRead[] = [];
  const eligible: ElectionNightJurisdiction[] = [];
  const publisherRequestCounts: Record<string, number> = {};

  for (const j of input.jurisdictions) {
    publisherRequestCounts[j.publisher] ??= 0;
    if (j.blocked === true) {
      blocked.push({ id: j.id, state: j.state, publisher: j.publisher, reason: 'blocked' });
      continue;
    }
    if (j.embargoed === true) {
      blocked.push({ id: j.id, state: j.state, publisher: j.publisher, reason: 'embargoed' });
      continue;
    }
    if (j.sourceStatus !== undefined && j.sourceStatus !== 'export') {
      blocked.push({
        id: j.id,
        state: j.state,
        publisher: j.publisher,
        reason: 'restricted_source',
      });
      continue;
    }
    if (!j.electionNightReads) {
      blocked.push({
        id: j.id,
        state: j.state,
        publisher: j.publisher,
        reason: 'election_night_disabled',
      });
      continue;
    }
    if (j.pollsCloseLocal === null && (j.splitZones === undefined || j.splitZones.length === 0)) {
      blocked.push({ id: j.id, state: j.state, publisher: j.publisher, reason: 'no_poll_close' });
      continue;
    }
    const minMinutes = j.minIntervalMinutes ?? ELECTION_NIGHT_MIN_INTERVAL_MINUTES;
    if (!insideElectionNight(j.electionDates, input.now, j.zone, j.pollsCloseLocal, j.splitZones)) {
      enqueuedNext.push({
        id: j.id,
        state: j.state,
        publisher: j.publisher,
        zone: j.zone,
        nextDueAt: new Date(nowMs + minMinutes * MINUTE_MS).toISOString(),
        reason: 'before_poll_close',
      });
      continue;
    }
    const lastRead = parseFinishedAt(j.lastReadAt);
    if (lastRead !== null && nowMs - lastRead.getTime() < minMinutes * MINUTE_MS) {
      enqueuedNext.push({
        id: j.id,
        state: j.state,
        publisher: j.publisher,
        zone: j.zone,
        nextDueAt: new Date(lastRead.getTime() + minMinutes * MINUTE_MS).toISOString(),
        reason: 'min_interval_not_elapsed',
      });
      continue;
    }
    eligible.push(j);
  }

  // Group eligible items by zone first and interleave publishers within each zone, then
  // round-robin across zones so every wave staggers across both time zones and publishers.
  const byZone = new Map<string, Map<string, ElectionNightJurisdiction[]>>();
  for (const item of [...eligible].sort(
    (a, b) =>
      a.zone.localeCompare(b.zone) ||
      a.publisher.localeCompare(b.publisher) ||
      a.id.localeCompare(b.id),
  )) {
    const pubMap = byZone.get(item.zone) ?? new Map<string, ElectionNightJurisdiction[]>();
    const list = pubMap.get(item.publisher) ?? [];
    list.push(item);
    pubMap.set(item.publisher, list);
    byZone.set(item.zone, pubMap);
  }
  const zoneQueues = new Map<string, ElectionNightJurisdiction[]>();
  const sortedZones = [...byZone.keys()].sort();
  for (const zone of sortedZones) {
    const pubMap = byZone.get(zone);
    if (pubMap === undefined) continue;
    const pubs = [...pubMap.keys()].sort();
    const queue: ElectionNightJurisdiction[] = [];
    let added = true;
    while (added) {
      added = false;
      for (const pub of pubs) {
        const next = pubMap.get(pub)?.shift();
        if (next !== undefined) {
          queue.push(next);
          added = true;
        }
      }
    }
    zoneQueues.set(zone, queue);
  }
  const scheduled: ScheduledElectionNightRead[] = [];
  const publisherWaveCounts = new Map<string, number>();
  const publisherHourUsed = new Map<string, number>();
  for (const item of eligible) {
    const prior = publisherHourUsed.get(item.publisher) ?? 0;
    const reported = item.hostRequestsUsedInHour ?? 0;
    if (reported > prior) publisherHourUsed.set(item.publisher, reported);
  }

  // Round-robin across zones, picking the first item in each zone whose publisher still has
  // available wave concurrency and hourly budget so shared publishers never starve later zones.
  const canSchedule = (item: ElectionNightJurisdiction): boolean => {
    const budget = item.hostBudgetPerHour ?? ELECTION_NIGHT_DEFAULT_HOST_BUDGET;
    const usedInHour = publisherHourUsed.get(item.publisher) ?? 0;
    const inWave = publisherWaveCounts.get(item.publisher) ?? 0;
    return usedInHour < budget && inWave < maxPerPublisher;
  };

  let progressed = true;
  while (scheduled.length < maxParallel && progressed) {
    progressed = false;
    for (const zone of sortedZones) {
      if (scheduled.length >= maxParallel) break;
      const queue = zoneQueues.get(zone);
      if (queue === undefined || queue.length === 0) continue;
      const pickIdx = queue.findIndex(canSchedule);
      if (pickIdx === -1) continue;
      const [item] = queue.splice(pickIdx, 1);
      if (item === undefined) continue;
      const minMinutes = item.minIntervalMinutes ?? ELECTION_NIGHT_MIN_INTERVAL_MINUTES;
      const slotIndex = scheduled.length;
      const staggerOffsetSeconds = slotIndex * staggerSeconds;
      const nextDueAt = new Date(nowMs + minMinutes * MINUTE_MS).toISOString();
      scheduled.push({
        id: item.id,
        state: item.state,
        publisher: item.publisher,
        zone: item.zone,
        waveIndex: 0,
        staggerOffsetSeconds,
        scheduledAt: new Date(nowMs + staggerOffsetSeconds * 1000).toISOString(),
        nextDueAt,
        writeLockKey: resultsWriteLockGroup(item.state),
      });
      publisherWaveCounts.set(item.publisher, (publisherWaveCounts.get(item.publisher) ?? 0) + 1);
      publisherHourUsed.set(item.publisher, (publisherHourUsed.get(item.publisher) ?? 0) + 1);
      publisherRequestCounts[item.publisher] = (publisherRequestCounts[item.publisher] ?? 0) + 1;
      progressed = true;
    }
  }

  // Enqueue every remaining eligible item with its exact deferral reason.
  for (const zone of sortedZones) {
    for (const item of zoneQueues.get(zone) ?? []) {
      const minMinutes = item.minIntervalMinutes ?? ELECTION_NIGHT_MIN_INTERVAL_MINUTES;
      const budget = item.hostBudgetPerHour ?? ELECTION_NIGHT_DEFAULT_HOST_BUDGET;
      const usedInHour = publisherHourUsed.get(item.publisher) ?? 0;
      const inWave = publisherWaveCounts.get(item.publisher) ?? 0;
      const reason =
        usedInHour >= budget
          ? 'host_budget_exhausted'
          : inWave >= maxPerPublisher
            ? 'publisher_concurrency'
            : 'wave_capacity';
      enqueuedNext.push({
        id: item.id,
        state: item.state,
        publisher: item.publisher,
        zone: item.zone,
        nextDueAt: new Date(
          nowMs + (reason === 'host_budget_exhausted' ? 60 : minMinutes) * MINUTE_MS,
        ).toISOString(),
        reason,
      });
    }
  }

  return {
    now: nowIso,
    scheduled,
    enqueuedNext,
    blocked,
    publisherRequestCounts,
  };
}

// ---------------------------------------------------------------------------------------------
// Bucket persistence for part completion & election-night queue

function partCompletionKey(state: string): string {
  if (!STATE_CODE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/results/${state}/part-completion.json`;
}

const ELECTION_NIGHT_QUEUE_KEY = 'pipeline-state/results/election-night-queue.json';

/** Reads per-part completion timestamps for a state, or null when not yet recorded. */
export async function readResultsPartCompletion(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
): Promise<ResultsPartCompletion | null> {
  if (!STATE_CODE.test(state)) return null;
  try {
    const file = await ctx.bucket.getJson(partCompletionKey(state), ResultsPartCompletionSchema);
    if (file === null) return null;
    return {
      ...(file.state !== undefined ? { state: file.state } : {}),
      ...(file.all !== undefined ? { all: file.all } : {}),
      ...(file.medsl !== undefined ? { medsl: file.medsl } : {}),
      ...(file.election_night !== undefined ? { election_night: file.election_night } : {}),
    };
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('results_plan.part_completion_unreadable', { state });
      return null;
    }
    throw error;
  }
}

/**
 * Records a finished timestamp for a specific results part without overwriting unrelated parts.
 * A `--part all` finish updates both `all` and `state` (since `--part all` runs both parts),
 * whereas `--part state` updates `state` only and leaves `all` intact.
 */
export async function writeResultsPartCompletion(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
  part: ResultsCompletionPart,
  finishedAt: string,
): Promise<void> {
  if (!STATE_CODE.test(state)) return;
  const current = (await readResultsPartCompletion(ctx, state)) ?? {};
  const next = {
    version: 1 as const,
    state: part === 'state' || part === 'all' ? finishedAt : (current.state ?? null),
    all: part === 'all' ? finishedAt : (current.all ?? null),
    medsl: part === 'medsl' || part === 'all' ? finishedAt : (current.medsl ?? null),
    election_night: part === 'election_night' ? finishedAt : (current.election_night ?? null),
  };
  await ctx.bucket.putJson(partCompletionKey(state), next, ResultsPartCompletionSchema);
}

/** Reads the persisted election-night follow-up queue, or an empty array when absent. */
export async function readElectionNightQueue(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
): Promise<readonly ElectionNightQueueEntry[]> {
  try {
    const file = await ctx.bucket.getJson(ELECTION_NIGHT_QUEUE_KEY, ElectionNightQueueFileSchema);
    return file?.entries ?? [];
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('results_plan.election_night_queue_unreadable', {});
      return [];
    }
    throw error;
  }
}

/** Writes the next due election-night follow-up entries into durable bucket state. */
export async function writeElectionNightQueue(
  ctx: Pick<RunContext, 'bucket' | 'now'>,
  entries: readonly ElectionNightQueueEntry[],
): Promise<void> {
  await ctx.bucket.putJson(
    ELECTION_NIGHT_QUEUE_KEY,
    { version: 1, updated_at: ctx.now.toISOString(), entries: [...entries] },
    ElectionNightQueueFileSchema,
  );
}

/**
 * The plan's inputs of each state from the home and the registers: its election dates (its
 * elections, its sources' own listings), zone, election-night reading, granular per-scope
 * certification evidence, and part-separated completion timestamps.
 */
export async function resultsPlanStates(
  ctx: RunContext,
  states: readonly string[],
): Promise<readonly ResultsPlanState[]> {
  const register = await loadTimezoneRegister();
  const entries = new Map((await loadSources()).map((entry) => [entry.id, entry]));
  const out: ResultsPlanState[] = [];
  for (const state of states) {
    const sources = STATE_RESULTS_SOURCES[state as StateCode] ?? [];
    const dates = new Set((await loadStateElections(ctx, state)).map((row) => row.election_date));
    if (state === 'NC') {
      for (const date of (await readListing(ctx, state))?.dates ?? []) dates.add(date);
    } else {
      // Every source but North Carolina's lists its dates without a request (the Clarity sites
      // of data/clarity-elections.yaml) or not at all. If a live-listing source still tries to
      // fetch under the no-outside-requests planner stub, skip its dates rather than aborting
      // the 50-state plan.
      for (const source of sources) {
        try {
          for (const date of (await source.listDates(ctx)) ?? []) dates.add(date);
        } catch (error) {
          if (
            !(error instanceof ResultsFetchError) &&
            !(error instanceof FetcherUnavailableError) &&
            !(error instanceof Error && error.message.includes('makes no outside request'))
          ) {
            throw error;
          }
          ctx.log.warn('results_plan.list_dates_skipped', {
            state,
            source: source.id,
            error: error instanceof Error ? error.name : 'unknown',
          });
        }
      }
    }
    const reader = sources
      .map((source) => entries.get(source.id))
      .find(
        (entry) =>
          entry?.results_host === true &&
          entry.election_night_reads &&
          entry.polls_close_local !== undefined,
      );
    const certificationScopes: ResultsCertificationScope[] = [];
    for (const source of sources) {
      const label = source.certifiedLabel ?? null;
      if (source.status !== 'export' || label === null || label === '') continue;
      for (const stored of await listStoredExports(ctx, source)) {
        const certified = await carriesLabel(ctx, source, stored, label);
        certificationScopes.push({
          electionDate: stored.date,
          issuer: source.id,
          reportingUnit: reportingUnitOf(source, stored),
          certified,
        });
      }
    }
    // Derive per-date aggregate strictly as true only when every scope on that date is certified.
    const certifiedSeen = new Map<string, boolean>();
    const scopesByDate = new Map<string, ResultsCertificationScope[]>();
    for (const scope of certificationScopes) {
      const list = scopesByDate.get(scope.electionDate) ?? [];
      list.push(scope);
      scopesByDate.set(scope.electionDate, list);
    }
    for (const [date, list] of scopesByDate) {
      certifiedSeen.set(date, list.length > 0 && list.every((scope) => scope.certified));
    }
    const stageMeta = await readStageMeta(ctx.bucket, 's07-results', state);
    const partCompletion = await readResultsPartCompletion(ctx, state);
    out.push({
      state,
      electionDates: [...dates].sort(),
      zone: zoneForState(register, state) ?? FALLBACK_ZONE,
      pollsCloseLocal: reader?.polls_close_local ?? null,
      electionNightReads: reader !== undefined,
      certifiedSeen,
      ...(certificationScopes.length > 0 ? { certificationScopes } : {}),
      lastFinishedAt: stageMeta?.finished_at ?? null,
      ...(partCompletion !== null ? { lastFinishedByPart: partCompletion } : {}),
    });
  }
  return out;
}

async function safeStageRows<T>(
  ctx: RunContext,
  stage: 's02-known' | 's04-expand' | 's05-deadlines' | 's07-results',
  state: string,
  name: string,
  schema: Parameters<typeof readStageRows<T>>[4],
): Promise<T[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null || !meta.files.some((file) => file.name === name)) return [];
    const rows: T[] = [];
    for await (const row of readStageRows(ctx.bucket, stage, state, name, schema)) {
      rows.push(row);
    }
    return rows;
  } catch (error) {
    if (
      error instanceof BucketJsonError ||
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      return [];
    }
    throw error;
  }
}

async function cachedContestCountForDate(
  ctx: RunContext,
  state: string,
  electionDate: string,
): Promise<number> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.resultsState(state, electionDate));
  if (bytes === null) return 0;
  try {
    const parsed = TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
    return parsed.exports.reduce((sum, entry) => sum + entry.tallies.length, 0);
  } catch {
    return 0;
  }
}

function primaryHostForSources(
  sources: readonly StateResultsSource[],
  sourceEntries: ReadonlyMap<
    string,
    { readonly url: string; readonly hosts?: readonly string[] | undefined }
  >,
): string | null {
  for (const source of sources) {
    const entry = sourceEntries.get(source.id);
    if (entry === undefined) continue;
    const firstHost = entry.hosts?.[0];
    if (firstHost !== undefined && firstHost !== '') return firstHost;
    try {
      return new URL(entry.url).hostname.toLowerCase();
    } catch {
      continue;
    }
  }
  return null;
}

function parseResultsCheckSummary(
  meta: StageMeta | null,
  state: string,
): {
  readonly anyFailed: boolean;
  readonly status: string | null;
} {
  if (meta === null) return { anyFailed: false, status: null };
  const exportChecks = meta.checks.filter(
    (c) => c.name === `results_export:${state}` || c.name.startsWith(`results_export:${state}:`),
  );
  const anyFailed = exportChecks.some((c) => !c.passed);
  const stateCheck = exportChecks.find((c) => c.name === `results_export:${state}`);
  if (stateCheck === undefined) return { anyFailed, status: null };
  try {
    const detail = JSON.parse(stateCheck.detail) as { readonly status?: unknown };
    return {
      anyFailed,
      status: typeof detail.status === 'string' ? detail.status : null,
    };
  } catch {
    return { anyFailed, status: null };
  }
}

function inferVoteDayReason(input: {
  readonly sources: readonly StateResultsSource[];
  readonly filesStored: number;
  readonly contests: number;
  readonly placed: number;
  readonly lastGoodRead: string | null;
  readonly checkSummary: { readonly anyFailed: boolean; readonly status: string | null };
  readonly status: VoteDayStatus['status'];
  readonly needsBrowserOnly: boolean;
}): VoteDayReason | null {
  if (input.status === 'fine' && input.contests > 0) return null;
  if (input.sources.length === 0) return 'no_address';
  if (input.sources.every((s) => s.status === 'terms')) return 'terms';
  if (input.sources.every((s) => s.status === 'robots') || input.checkSummary.status === 'robots') {
    return 'refused';
  }
  if (input.checkSummary.status === 'terms') return 'terms';
  if (input.lastGoodRead === null) return 'not_run';
  if (input.checkSummary.anyFailed) return 'failed';
  if (input.filesStored === 0 && input.needsBrowserOnly) return 'no_browser';
  if (input.filesStored === 0 || input.contests === 0) return 'not_posted';
  if (input.status === 'half_dark') return 'failed';
  return null;
}

export type VoteDayAuditOptions = {
  readonly silences?: readonly DarkStateSilence[];
  readonly sendAlert?: (payload: DarkStateAlertPayload) => Promise<void>;
};

/**
 * Evaluates every state's vote days over the last 120 days strictly from the store (so Monday-only
 * states count too), logs one `results_state.vote_day` line per state and vote day, and dispatches
 * at most one daily `ops.alert` listing all dark and half-dark states.
 */
export async function auditVoteDayResults(
  ctx: RunContext,
  planStates: readonly ResultsPlanState[],
  opts: VoteDayAuditOptions = {},
): Promise<{
  readonly statuses: readonly VoteDayStatus[];
  readonly alert: DarkStateAlertDecision;
}> {
  const sourceEntries = new Map((await loadSources()).map((entry) => [entry.id, entry]));
  const statuses: VoteDayStatus[] = [];

  for (const planState of planStates) {
    const { state } = planState;
    if (state === 'US') continue;
    const sources = STATE_RESULTS_SOURCES[state as StateCode] ?? [];
    const localToday = localDateTime(ctx.now, planState.zone).date;
    const todayNum = toDayNumber(localToday);

    const elections = await loadStateElections(ctx, state);
    const officeRefs = [
      ...(await safeStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)),
      ...(await safeStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)),
    ];
    const termRuleBySlug = new Map(
      officeRefs.flatMap((ref) =>
        ref.term_start !== null && ref.term_start !== undefined
          ? [[ref.slug, ref.term_start] as const]
          : [],
      ),
    );
    const certRows = await safeStageRows(
      ctx,
      's05-deadlines',
      state,
      CERTIFICATION_FILE,
      CertificationRowSchema,
    );
    const certByElectionKey = new Map(certRows.map((row) => [row.election_key, row.date] as const));

    // Group voted offices, earliest term start, and latest certification date strictly by vote day.
    const officesByDate = new Map<string, Set<string>>();
    const firstTermStartByDate = new Map<string, string>();
    const certDateByDate = new Map<string, string>();
    for (const election of elections) {
      const date = election.election_date;
      const age = todayNum - toDayNumber(date);
      if (age < 0 || age > DARK_LOOKBACK_DAYS) continue;
      let officeSet = officesByDate.get(date);
      if (officeSet === undefined) {
        officeSet = new Set();
        officesByDate.set(date, officeSet);
      }
      officeSet.add(election.office_key);

      const termRule = termRuleBySlug.get(election.office_key);
      if (termRule !== undefined) {
        try {
          const start = termStartDate(termRule, Number(date.slice(0, 4)), { electionDate: date });
          const existing = firstTermStartByDate.get(date);
          if (existing === undefined || start < existing) {
            firstTermStartByDate.set(date, start);
          }
        } catch {
          // Skip uncomputable rule variants without failing the plan step.
        }
      }

      const cert = certByElectionKey.get(election.source_key);
      if (cert !== undefined) {
        const existingCert = certDateByDate.get(date);
        if (existingCert === undefined || cert > existingCert) {
          certDateByDate.set(date, cert);
        }
      }
    }

    // Count stored exports strictly by election_date.
    const storedCountByDate = new Map<string, number>();
    for (const source of sources) {
      if (source.status !== 'export') continue;
      for (const stored of await listStoredExports(ctx, source)) {
        const age = todayNum - toDayNumber(stored.date);
        if (age < 0 || age > DARK_LOOKBACK_DAYS) continue;
        storedCountByDate.set(stored.date, (storedCountByDate.get(stored.date) ?? 0) + 1);
      }
    }

    // Count placed results from the store strictly by election_date (never aggregated by year!).
    const placedByDate = new Map<string, number>();
    const resultsRows = await safeStageRows(ctx, 's07-results', state, 'results', BResultSchema);
    for (const row of resultsRows) {
      const age = todayNum - toDayNumber(row.election_date);
      if (age < 0 || age > DARK_LOOKBACK_DAYS) continue;
      placedByDate.set(row.election_date, (placedByDate.get(row.election_date) ?? 0) + 1);
    }

    const stageMeta = await readStageMeta(ctx.bucket, 's07-results', state);
    const checkSummary = parseResultsCheckSummary(stageMeta, state);
    const lastGoodRead = stageMeta?.finished_at ?? planState.lastFinishedAt ?? null;
    const host = primaryHostForSources(sources, sourceEntries);
    const sourceIds = sources.map((s) => s.id);
    const needsBrowserOnly = sources.length > 0 && sources.every((s) => s.id === 'nd-results');

    const voteDays = [...new Set([...officesByDate.keys(), ...storedCountByDate.keys()])].sort();

    for (const electionDate of voteDays) {
      const daysSince = todayNum - toDayNumber(electionDate);
      if (daysSince < 0 || daysSince > DARK_LOOKBACK_DAYS) continue;
      const officesVoted = officesByDate.get(electionDate)?.size ?? 0;
      const filesStored = storedCountByDate.get(electionDate) ?? 0;
      const contests = await cachedContestCountForDate(ctx, state, electionDate);
      const placed = placedByDate.get(electionDate) ?? 0;
      const firstTermStart = firstTermStartByDate.get(electionDate) ?? null;
      const certificationDate = certDateByDate.get(electionDate) ?? null;

      const status = classifyVoteDay(
        {
          offices_voted: officesVoted,
          contests,
          placed,
          days_since: daysSince,
          first_term_start: firstTermStart,
          certification_date: certificationDate,
        },
        localToday,
      );
      const reason = inferVoteDayReason({
        sources,
        filesStored,
        contests,
        placed,
        lastGoodRead,
        checkSummary,
        status,
        needsBrowserOnly,
      });

      const entry: VoteDayStatus = {
        state,
        election_date: electionDate,
        days_since: daysSince,
        offices_voted: officesVoted,
        first_term_start: firstTermStart,
        certification_date: certificationDate,
        sources: sourceIds,
        files_stored: filesStored,
        contests,
        placed,
        last_good_read: lastGoodRead,
        reason,
        host,
        status,
      };
      statuses.push(entry);

      ctx.log.info('results_state.vote_day', {
        state: entry.state,
        election_date: entry.election_date,
        days_since: entry.days_since,
        offices_voted: entry.offices_voted,
        first_term_start: entry.first_term_start,
        sources: entry.sources,
        files_stored: entry.files_stored,
        contests: entry.contests,
        placed: entry.placed,
        last_good_read: entry.last_good_read,
        reason: entry.reason,
        host: entry.host,
      });
    }
  }

  const alert = await dispatchDarkStatesAlert(ctx, statuses, opts);
  return { statuses, alert };
}

/** The plan of the run at `ctx.now` over `states`. */
export async function planResults(
  ctx: RunContext,
  states: readonly string[],
  opts: VoteDayAuditOptions = {},
): Promise<readonly ResultsPlanEntry[]> {
  const planStates = await resultsPlanStates(ctx, states);
  await auditVoteDayResults(ctx, planStates, opts);
  return resultsDue({
    states: planStates,
    now: ctx.now,
    missedSince: missedSince({ MISSED_SINCE: ctx.env.MISSED_SINCE }),
  });
}

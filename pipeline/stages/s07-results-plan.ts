// The results workflow's plan (PIPE-wf-results, D-945): which states its hourly run reads and how.
// A state inside an election night whose results host allows reading live returns runs every hour
// (twice, 30 minutes apart, in the job); a state with an election 1 to 120 days past whose newest
// export lacks its certified label runs once a day from 06:00 local onward (retrying on later
// hours if missed) until finished for that day; every state runs once on Monday from 11:00 UTC
// onward (retrying on later Monday hours if started late) until finished for that Monday; any
// other state is skipped.
import { gunzipSync } from 'node:zlib';
import { toDayNumber } from '@citizenrun/rules';
import { BResultSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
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
import { decodeText, withZip } from '../sources/state-results/read.ts';
import { UNCERTIFIED_DUE_DAYS, localDateTime } from '../sources/state-results/due.ts';
import { STATE_RESULTS_SOURCES } from '../sources/state-results/index.ts';
import {
  TalliesFileSchema,
  listStoredExports,
  readListing,
} from '../sources/state-results/store.ts';
import type { StateResultsSource, StoredExport } from '../sources/state-results/types.ts';
import { ResultsFormatError } from '../sources/state-results/types.ts';
import { termStartDate } from '../templates/term-start.ts';
import { CERTIFICATION_FILE, CertificationRowSchema } from './deadlines/certification.ts';
import { loadStateElections } from './shared/elections-io.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';

export type ResultsMode = 'election_night' | 'canvass' | 'weekly';

export type ResultsPlanState = {
  readonly state: string;
  readonly electionDates: readonly string[];
  readonly zone: string;
  /** `HH:MM` local, from the state's results source with `election_night_reads`; null without one. */
  readonly pollsCloseLocal: string | null;
  readonly electionNightReads: boolean;
  /** Per election date: whether the newest stored export carries its source's certified label. */
  readonly certifiedSeen: ReadonlyMap<string, boolean>;
  /** ISO instant of the state's newest finished `s07-results` run, or null when none is recorded. */
  readonly lastFinishedAt?: string | null;
};

export type ResultsPlanEntry = { readonly state: string; readonly mode: ResultsMode };

/** The local hour whose run is the day's canvass run: the first run after 06:00 local. */
export const CANVASS_HOUR = 6;
/** The Monday run, as the weekly job ran before (`37 11 * * 1`, UTC). */
export const WEEKLY_UTC_DAY = 1;
export const WEEKLY_UTC_HOUR = 11;
/** The zone of a state with no data/timezones.yaml entry (00 section 4.4). */
const FALLBACK_ZONE = 'America/New_York';

/**
 * True from 00:00 local on an election date until 06:00 local the next day: the window in which
 * the hourly run reads a state whose host allows election-night reading.
 */
function insideElectionNight(dates: readonly string[], now: Date, zone: string): boolean {
  const local = localDateTime(now, zone);
  const today = toDayNumber(local.date);
  return dates.some((date) => {
    const age = today - toDayNumber(date);
    return age === 0 || (age === 1 && local.minutes < CANVASS_HOUR * 60);
  });
}

function parseFinishedAt(value: string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** True when the state already finished a results run today at or after 06:00 local. */
function finishedCanvassToday(
  lastFinishedAt: string | null | undefined,
  localDate: string,
  zone: string,
): boolean {
  const last = parseFinishedAt(lastFinishedAt);
  if (last === null) return false;
  const lastLocal = localDateTime(last, zone);
  return (
    lastLocal.date > localDate ||
    (lastLocal.date === localDate && lastLocal.minutes >= CANVASS_HOUR * 60)
  );
}

/**
 * True from 06:00 local onward while an election 1 to 120 days past lacks the certified label and
 * no run has finished yet today at or after 06:00 local.
 */
function canvassRun(state: ResultsPlanState, now: Date): boolean {
  const local = localDateTime(now, state.zone);
  if (local.minutes < CANVASS_HOUR * 60) return false;
  if (finishedCanvassToday(state.lastFinishedAt, local.date, state.zone)) return false;
  const today = toDayNumber(local.date);
  return state.electionDates.some((date) => {
    const age = today - toDayNumber(date);
    return age >= 1 && age <= UNCERTIFIED_DUE_DAYS && state.certifiedSeen.get(date) !== true;
  });
}

/**
 * True on Mondays from 11:00 UTC onward until the state has a finished run on or after that
 * Monday's 11:00 UTC mark, so a late-starting Monday run still reads every state.
 */
function weeklyRun(state: ResultsPlanState, now: Date): boolean {
  if (now.getUTCDay() !== WEEKLY_UTC_DAY || now.getUTCHours() < WEEKLY_UTC_HOUR) return false;
  const last = parseFinishedAt(state.lastFinishedAt);
  if (last === null) return true;
  const windowStartMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    WEEKLY_UTC_HOUR,
  );
  return last.getTime() < windowStartMs;
}

const MODE_PRIORITY: Readonly<Record<ResultsMode, number>> = {
  election_night: 0,
  canvass: 1,
  weekly: 2,
};

/**
 * Each state's mode for the run at `now`; a state selected for nothing is left out. Prioritises
 * election-night and uncertified canvass states ahead of routine weekly states. Pure.
 */
export function resultsDue(input: {
  readonly states: readonly ResultsPlanState[];
  readonly now: Date;
}): readonly ResultsPlanEntry[] {
  const out: ResultsPlanEntry[] = [];
  for (const state of input.states) {
    if (
      state.electionNightReads &&
      state.pollsCloseLocal !== null &&
      insideElectionNight(state.electionDates, input.now, state.zone)
    ) {
      out.push({ state: state.state, mode: 'election_night' });
    } else if (canvassRun(state, input.now)) {
      out.push({ state: state.state, mode: 'canvass' });
    } else if (weeklyRun(state, input.now)) {
      out.push({ state: state.state, mode: 'weekly' });
    }
  }
  return out.sort((a, b) => MODE_PRIORITY[a.mode] - MODE_PRIORITY[b.mode]);
}

/** True when the stored export's bytes, or a file of its archive, carry `label` as written. */
async function carriesLabel(
  ctx: RunContext,
  source: StateResultsSource,
  stored: StoredExport,
  label: string,
): Promise<boolean> {
  const raw = await ctx.bucket.getBytes(stored.objectKey);
  if (raw === null) return false;
  const zip = raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04;
  if (!zip) return decodeText(raw).includes(label);
  try {
    return await withZip(source.id, raw, async (archive) => {
      for (const name of archive.names) {
        if (decodeText(await archive.read(name)).includes(label)) return true;
      }
      return false;
    });
  } catch (error) {
    if (error instanceof ResultsFormatError) return false;
    throw error;
  }
}

/**
 * The plan's inputs of each state from the home and the registers: its election dates (its
 * elections, its sources' own listings), zone, election-night reading and certified labels seen.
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
      // of data/clarity-elections.yaml) or not at all.
      for (const source of sources) {
        for (const date of (await source.listDates(ctx)) ?? []) dates.add(date);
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
    const certifiedSeen = new Map<string, boolean>();
    for (const source of sources) {
      const label = source.certifiedLabel ?? null;
      if (source.status !== 'export' || label === null || label === '') continue;
      for (const stored of await listStoredExports(ctx, source)) {
        if (certifiedSeen.get(stored.date) === true) continue;
        certifiedSeen.set(stored.date, await carriesLabel(ctx, source, stored, label));
      }
    }
    const stageMeta = await readStageMeta(ctx.bucket, 's07-results', state);
    out.push({
      state,
      electionDates: [...dates].sort(),
      zone: zoneForState(register, state) ?? FALLBACK_ZONE,
      pollsCloseLocal: reader?.polls_close_local ?? null,
      electionNightReads: reader !== undefined,
      certifiedSeen,
      lastFinishedAt: stageMeta?.finished_at ?? null,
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
  return resultsDue({ states: planStates, now: ctx.now });
}

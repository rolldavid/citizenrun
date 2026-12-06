// The results workflow's plan (PIPE-wf-results, D-945): which states its hourly run reads and how.
// A state inside an election night whose results host allows reading live returns runs every hour
// (twice, 30 minutes apart, in the job); a state with an election 1 to 45 days past whose newest
// export lacks its certified label runs once a day, at the first run after 06:00 local; every state
// runs on the Monday run, as the weekly job did; any other state is skipped.
import { toDayNumber } from '@citizenrun/rules';
import { loadSources } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../lib/timezones.ts';
import { decodeText, withZip } from '../sources/state-results/read.ts';
import { DUE_DAYS, localDateTime } from '../sources/state-results/due.ts';
import { STATE_RESULTS_SOURCES } from '../sources/state-results/index.ts';
import { listStoredExports, readListing } from '../sources/state-results/store.ts';
import type { StateResultsSource, StoredExport } from '../sources/state-results/types.ts';
import { ResultsFormatError } from '../sources/state-results/types.ts';
import type { StateCode } from '@citizenrun/shared';
import { loadStateElections } from './shared/elections-io.ts';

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

/** True at the day's canvass run while an election 1 to 45 days past lacks the certified label. */
function canvassRun(state: ResultsPlanState, now: Date): boolean {
  const local = localDateTime(now, state.zone);
  if (Math.floor(local.minutes / 60) !== CANVASS_HOUR) return false;
  const today = toDayNumber(local.date);
  return state.electionDates.some((date) => {
    const age = today - toDayNumber(date);
    return age >= 1 && age <= DUE_DAYS && state.certifiedSeen.get(date) !== true;
  });
}

function weeklyRun(now: Date): boolean {
  return now.getUTCDay() === WEEKLY_UTC_DAY && now.getUTCHours() === WEEKLY_UTC_HOUR;
}

/** Each state's mode for the run at `now`; a state selected for nothing is left out. Pure. */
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
    } else if (weeklyRun(input.now)) {
      out.push({ state: state.state, mode: 'weekly' });
    }
  }
  return out;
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
    out.push({
      state,
      electionDates: [...dates].sort(),
      zone: zoneForState(register, state) ?? FALLBACK_ZONE,
      pollsCloseLocal: reader?.polls_close_local ?? null,
      electionNightReads: reader !== undefined,
      certifiedSeen,
    });
  }
  return out;
}

/** The plan of the run at `ctx.now` over `states`. */
export async function planResults(
  ctx: RunContext,
  states: readonly string[],
): Promise<readonly ResultsPlanEntry[]> {
  return resultsDue({ states: await resultsPlanStates(ctx, states), now: ctx.now });
}

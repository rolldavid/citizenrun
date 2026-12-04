// PIPE-results-state: the official results of North Carolina, Washington, Louisiana and Virginia as
// B-results rows, mapped to offices through each state's filing contest map, certified only after
// the state's certification date, and never asked for on election night.
import { classifyTurnout, novemberElectionDay } from '@citizenrun/rules';
import { TurnoutClassSchema } from '@citizenrun/shared';
import type { BResult, TurnoutClass } from '@citizenrun/shared';
import { z } from 'zod';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import { NdjsonLineError } from '../../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../../lib/timezones.ts';
import { concurrentTopOffice, emptyDateOffices } from '../../stages/s07-results-map.ts';
import type { DateOffices } from '../../stages/s07-results-map.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveResultContest } from './contest.ts';
import type { ResolvedResultContest } from './contest.ts';
import { dueElectionDates, isElectionNight, localDateTime } from './due.ts';
import { laResults } from './la.ts';
import { ncEnrs } from './nc.ts';
import { listStoredExports, readListing, readTallies, writeListing } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';
import { vaResults } from './va.ts';
import { waResults } from './wa.ts';

export type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';
export { ResultsFetchError, ResultsFormatError } from './types.ts';
export { isStateExportRow, mergeResultRows } from './merge.ts';

export const STATE_RESULTS_SOURCES: Readonly<Record<ResultsState, StateResultsSource>> =
  Object.freeze({ NC: ncEnrs, WA: waResults, LA: laResults, VA: vaResults });

/** The states with a results export. */
export const RESULTS_STATES: readonly ResultsState[] = ['NC', 'WA', 'LA', 'VA'];

export type StateResultsOutcome = {
  readonly rows: readonly BResult[];
  readonly datasets: Readonly<
    Record<string, { edition: string; downloaded_on: string; source_url: string }>
  >;
  readonly check: { readonly name: string; readonly passed: boolean; readonly detail: string };
  readonly coverage: {
    readonly status: 'loaded' | 'robots' | 'none';
    readonly dates: number;
    readonly contests: number;
    readonly mapped: number;
    readonly unmapped: number;
    readonly skipped: number;
  };
};

/** A listing older than this is read again. */
const LISTING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** The zone of a state with no data/timezones.yaml entry. */
const FALLBACK_ZONE = 'America/New_York';

let zones: Promise<ReadonlyMap<string, string | null>> | null = null;

async function stateZone(state: ResultsState): Promise<string> {
  zones ??= loadTimezoneRegister().then(
    (register) => new Map(RESULTS_STATES.map((st) => [st, zoneForState(register, st)])),
  );
  return (await zones).get(state) ?? FALLBACK_ZONE;
}

const OfficeSeatsFields = z.object({ slug: z.string(), seats_up_next: z.int().nullable() });
const ElectionClassFields = z.object({ source_key: z.string(), turnout_class: TurnoutClassSchema });

/** Rows of one s04-expand file of the state, or none when its output is absent or incomplete. */
async function expandRows<T>(
  ctx: RunContext,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, 's04-expand', state);
    if (meta === null || !meta.files.some((file) => file.name === name)) return [];
    const rows: T[] = [];
    for await (const row of readStageRows(ctx.bucket, 's04-expand', state, name, schema)) {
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
      ctx.log.warn('results_export.expand_incomplete', { state, file: name });
      return [];
    }
    throw error;
  }
}

/** The offices' seats up next and the elections' turnout classes, which the parse context does not carry. */
async function expandFacts(
  ctx: RunContext,
  state: string,
): Promise<{
  readonly seatsUpNext: ReadonlyMap<string, number | null>;
  readonly turnout: ReadonlyMap<string, TurnoutClass>;
}> {
  const offices = await expandRows(ctx, state, 'offices', OfficeSeatsFields);
  const elections = await expandRows(ctx, state, 'elections', ElectionClassFields);
  return {
    seatsUpNext: new Map(offices.map((row) => [row.slug, row.seats_up_next])),
    turnout: new Map(elections.map((row) => [row.source_key, row.turnout_class])),
  };
}

const NOT_STATEWIDE: ReadonlySet<string> = new Set([
  'state-senate',
  'state-house',
  'state-appellate-judge',
  'us-senate',
  'us-house',
  'governor',
]);

/** Marks what one mapped office says about its date's ballot (PIPE-turnout-class's union). */
function noteOffice(seen: DateOffices, office: ContestOffice | undefined, state: string): void {
  if (office === undefined) return;
  if (office.officeTypeId === 'governor') seen.governor = true;
  else if (office.officeTypeId === 'us-senate' || office.officeTypeId === 'us-house')
    seen.federal = true;
  else if (office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house')
    seen.legislature = true;
  else if (office.jurisdictionKey === `state:${state}` && !NOT_STATEWIDE.has(office.officeTypeId)) {
    seen.statewide = true;
  }
}

function isPresidentialDate(date: string): boolean {
  const year = Number(date.slice(0, 4));
  return year % 4 === 0 && novemberElectionDay(year) === date;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * True while a stored, due date should be asked again: until today is after the date's
 * certification date, the latest one known among its elections; with none known, while it is due.
 */
function stillUncertified(
  date: string,
  today: string,
  parse: ParseContext,
  certification: ReadonlyMap<string, string>,
): boolean {
  const known = parse.elections
    .filter((election) => election.date === date)
    .map((election) => certification.get(election.key))
    .filter((certifiedOn): certifiedOn is string => certifiedOn !== undefined)
    .sort();
  const latest = known.at(-1);
  return latest === undefined || today <= latest;
}

type Counts = { contests: number; mapped: number; unmapped: number; tooMany: number; tie: number };

/** Rows of one stored date's tallies. */
function rowsOfDate(input: {
  readonly ctx: RunContext;
  readonly state: ResultsState;
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly parse: ParseContext;
  readonly certification: ReadonlyMap<string, string>;
  readonly facts: Awaited<ReturnType<typeof expandFacts>>;
  readonly offices: ReadonlyMap<string, ContestOffice>;
  readonly counts: Counts;
}): BResult[] {
  const { ctx, state, stored, parse, counts } = input;
  const resolved: { tally: ContestTally; contest: ResolvedResultContest }[] = [];
  const seen = emptyDateOffices();
  seen.president = isPresidentialDate(stored.date);
  for (const tally of input.tallies) {
    counts.contests += 1;
    const contest = resolveResultContest(state, tally, stored.date, stored.url, parse);
    if (contest === null) {
      counts.unmapped += 1;
      continue;
    }
    resolved.push({ tally, contest });
    noteOffice(seen, input.offices.get(contest.officeSlug), state);
  }
  const top = concurrentTopOffice(seen);
  const rows: BResult[] = [];
  for (const { tally, contest } of resolved) {
    const office = input.offices.get(contest.officeSlug);
    const magnitude =
      tally.magnitude ?? input.facts.seatsUpNext.get(contest.officeSlug) ?? office?.seats ?? null;
    let turnoutClass: TurnoutClass | null =
      contest.electionKey === null ? null : (input.facts.turnout.get(contest.electionKey) ?? null);
    if (turnoutClass === null) {
      try {
        turnoutClass = classifyTurnout({
          date: stored.date,
          state,
          kind: contest.kind,
          party: contest.party,
          concurrentTopOffice: top,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    if (magnitude === null || magnitude < 1 || turnoutClass === null) {
      counts.unmapped += 1;
      continue;
    }
    counts.mapped += 1;
    const certifiedOn =
      contest.electionKey === null ? undefined : input.certification.get(contest.electionKey);
    const built = tallyToResult({
      tally,
      officeSlug: contest.officeSlug,
      electionDate: stored.date,
      kind: contest.kind,
      party: contest.party,
      magnitude,
      electionKey: contest.electionKey,
      turnoutClass,
      certified: certifiedOn !== undefined && ctx.today > certifiedOn,
      sourceUrl: stored.url,
      checkedAt: ctx.now.toISOString(),
    });
    if ('skipped' in built) {
      if (built.skipped === 'tie') counts.tie += 1;
      else counts.tooMany += 1;
      continue;
    }
    rows.push(built);
  }
  return rows;
}

/** Rows that share a source key cannot be told apart (an unexpired term beside the regular seat): none of them is kept. */
function dropSharedKeys(rows: readonly BResult[], counts: Counts): BResult[] {
  const byKey = new Map<string, BResult[]>();
  for (const row of rows) {
    const list = byKey.get(row.source_key) ?? [];
    list.push(row);
    byKey.set(row.source_key, list);
  }
  const kept: BResult[] = [];
  for (const list of byKey.values()) {
    const [only] = list;
    if (list.length === 1 && only !== undefined) {
      kept.push(only);
    } else {
      counts.mapped -= list.length;
      counts.unmapped += list.length;
    }
  }
  return kept.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

export async function runStateResults(
  ctx: RunContext,
  state: ResultsState,
  input: {
    readonly parseContext: ParseContext; // loadParseContext(ctx, state, ctx.today)
    readonly certificationByElectionKey: ReadonlyMap<string, string>; // from stage-out/s05-deadlines/<ST>/certification.ndjson.gz
  },
): Promise<StateResultsOutcome> {
  const started = Date.now();
  const source = STATE_RESULTS_SOURCES[state];
  const counts: Counts = { contests: 0, mapped: 0, unmapped: 0, tooMany: 0, tie: 0 };
  const outcome = (
    status: 'loaded' | 'robots' | 'none',
    rows: readonly BResult[],
    dates: number,
    failures: number,
    datasets: StateResultsOutcome['datasets'],
    fetched: number,
  ): StateResultsOutcome => {
    const skipped = counts.tooMany + counts.tie;
    ctx.log.info('results_export.done', {
      state,
      source: source.id,
      dates,
      fetched,
      contests: counts.contests,
      mapped: counts.mapped,
      unmapped: counts.unmapped,
      skipped,
      durationMs: Date.now() - started,
    });
    return {
      rows,
      datasets,
      check: {
        name: `results_export:${state}`,
        passed: failures === 0,
        detail: JSON.stringify({
          source: source.id,
          status,
          dates,
          contests: counts.contests,
          mapped: counts.mapped,
          unmapped: counts.unmapped,
          skipped: { too_many_candidates: counts.tooMany, tie: counts.tie },
        }),
      },
      coverage: {
        status,
        dates,
        contests: counts.contests,
        mapped: counts.mapped,
        unmapped: counts.unmapped,
        skipped,
      },
    };
  };

  // No allowed machine-readable path: no request.
  if (source.status === 'robots') {
    return outcome('robots', [], 0, 0, {}, 0);
  }

  const zone = await stateZone(state);
  const parse = input.parseContext;
  const localToday = localDateTime(ctx.now, zone).date;
  const stored = new Map((await listStoredExports(ctx, source)).map((s) => [s.date, s]));
  const stateDates = [...new Set(parse.elections.map((election) => election.date))].sort();
  const knownDates = new Set([...stateDates.filter((date) => date < localToday), ...stored.keys()]);
  let fetched = 0;
  let failures = 0;

  // No request on election night (D-331).
  const night = isElectionNight({
    electionDates: [...knownDates, ...stateDates],
    now: ctx.now,
    zone,
  });
  if (night) {
    ctx.log.info('results_export.election_night', { state, source: source.id });
  } else {
    const due = dueElectionDates({ electionDates: stateDates, now: ctx.now, zone });
    let backfill: readonly string[];
    if (state === 'NC') {
      const listing = await readListing(ctx, state);
      let listed = listing?.dates ?? [];
      if (
        listing === null ||
        ctx.now.getTime() - Date.parse(listing.listed_at) > LISTING_MAX_AGE_MS
      ) {
        try {
          const dates = await source.listDates(ctx);
          if (dates !== null) {
            await writeListing(ctx, state, dates);
            listed = dates;
          }
        } catch (error) {
          if (!(error instanceof ResultsFetchError || error instanceof ResultsFormatError))
            throw error;
          failures += 1;
          ctx.log.warn('results_export.listing_failed', {
            state,
            source: source.id,
            error: error.name,
          });
        }
      }
      backfill = listed.filter((date) => date < localToday && !stored.has(date));
    } else {
      backfill = stateDates.filter((date) => date < localToday && !stored.has(date));
    }
    const dueSet = new Set(due);
    // Due dates and back-filled history, ascending, one at a time.
    for (const date of [...new Set([...due, ...backfill])].sort()) {
      const previous = stored.get(date) ?? null;
      if (
        previous !== null &&
        (!dueSet.has(date) ||
          !stillUncertified(date, ctx.today, parse, input.certificationByElectionKey))
      ) {
        continue;
      }
      try {
        const result = await source.fetchDate(ctx, date, previous);
        if (result !== null) {
          stored.set(date, result);
          fetched += 1;
        }
      } catch (error) {
        if (!(error instanceof ResultsFetchError || error instanceof ResultsFormatError))
          throw error;
        failures += 1;
        ctx.log.warn('results_export.fetch_failed', {
          state,
          source: source.id,
          error: error.name,
        });
      }
    }
  }

  // Every stored date's tallies to rows.
  const facts = await expandFacts(ctx, state);
  const offices = new Map(parse.offices.map((office) => [office.slug, office]));
  const all: BResult[] = [];
  let read = 0;
  for (const date of [...stored.keys()].sort()) {
    const export_ = stored.get(date);
    if (export_ === undefined) continue;
    let tallies: readonly ContestTally[];
    try {
      tallies = await readTallies(ctx, source, export_);
    } catch (error) {
      if (!(error instanceof ResultsFormatError)) throw error;
      failures += 1;
      ctx.log.warn('results_export.parse_failed', { state, source: source.id, error: error.name });
      continue;
    }
    read += 1;
    all.push(
      ...rowsOfDate({
        ctx,
        state,
        stored: export_,
        tallies,
        parse,
        certification: input.certificationByElectionKey,
        facts,
        offices,
        counts,
      }),
    );
  }
  const rows = dropSharedKeys(all, counts);

  const newest = [...stored.values()].sort((a, b) => byteOrder(b.date, a.date))[0];
  const datasets =
    newest === undefined
      ? {}
      : {
          [source.id]: {
            edition: newest.date,
            downloaded_on: newest.fetchedAt.slice(0, 10),
            source_url: newest.url,
          },
        };
  return outcome(read > 0 ? 'loaded' : 'none', rows, read, failures, datasets, fetched);
}

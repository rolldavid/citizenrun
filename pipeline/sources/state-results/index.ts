// PIPE-results-state: the official results of the states' results sources as B-results rows,
// mapped to offices through each state's filing contest map or the contest inventory, certified only
// after the state's certification date, and asked for on election night only where the host's
// terms allow it (D-945).
import { classifyTurnout, novemberElectionDay, rulesFor, toDayNumber } from '@citizenrun/rules';
import { STATE_CODES, TurnoutClassSchema } from '@citizenrun/shared';
import type { StateCode } from '@citizenrun/shared';
import type { BResult, TurnoutClass } from '@citizenrun/shared';
import { z } from 'zod';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { electionNightAllowed } from '../../lib/fetch/hours.ts';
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
import { SOURCE as arResults } from './ar.ts';
import { claritySource } from './clarity.ts';
import { SOURCE as coSosResults } from './co.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import { DUE_DAYS, dueElectionDates, isElectionNight, localDateTime } from './due.ts';
import { SOURCE as flDosResults } from './fl.ts';
import { SOURCE as idResults } from './id.ts';
import { laResults } from './la.ts';
import { mdResults } from './md.ts';
import { SOURCE as mnSosResults } from './mn.ts';
import { ncEnrs } from './nc.ts';
import { ndResults } from './nd.ts';
import { SOURCE as neSosResults } from './ne.ts';
import { SOURCE as ohSosResults } from './oh.ts';
import { SOURCE as paDosResults } from './pa.ts';
import { scResults } from './sc.ts';
import { listStoredExports, readListing, readTallies, writeListing } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';
import { vaResults } from './va.ts';
import { waResults } from './wa.ts';
import { SOURCE as wiWecResults } from './wi.ts';
import { appendAll } from '../../lib/arrays.ts';

export type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';
export { ResultsFetchError, ResultsFormatError } from './types.ts';
export { isStateExportRow, mergeResultRows } from './merge.ts';

export type { InventoryResolveContext } from './contest.ts';

/** The states whose county Clarity sites data/clarity-elections.yaml lists (`clarity-enr`). */
export const CLARITY_COUNTY_STATES = ['MI', 'PA', 'TX'] as const satisfies readonly StateCode[];

const clarityCounty: Readonly<Partial<Record<StateCode, StateResultsSource>>> = Object.freeze(
  Object.fromEntries(CLARITY_COUNTY_STATES.map((state) => [state, claritySource(state, 'county')])),
);

/** The November general election of `today`'s year when the year is even, else null. */
function generalOf(today: string): string | null {
  const year = Number(today.slice(0, 4));
  return year % 2 === 0 ? novemberElectionDay(year) : null;
}

/**
 * A statewide source of a state with no rules module, whose elections stage 4 cannot list: it also
 * lists the year's November general, so the general is due from the morning after and, with no
 * certification date known, for 45 days (PIPE-results-state rules 3 and 8).
 */
export function withGeneralDate(source: StateResultsSource): StateResultsSource {
  if (rulesFor(source.state) !== null) return source;
  return {
    ...source,
    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      const own = await source.listDates(ctx);
      const general = generalOf(ctx.today);
      return general === null ? own : [...new Set([...(own ?? []), general])].sort();
    },
  };
}

/** A state's statewide source (if any), then its county Clarity source (if any). */
function sourcesOf(state: StateCode, statewide: StateResultsSource | null) {
  const county = clarityCounty[state];
  return Object.freeze([
    ...(statewide === null ? [] : [withGeneralDate(statewide)]),
    ...(county === undefined ? [] : [county]),
  ]);
}

/** Each state's results sources, run in list order: a statewide source first, then county ones. */
export const STATE_RESULTS_SOURCES: Readonly<
  Partial<Record<StateCode, readonly StateResultsSource[]>>
> = Object.freeze({
  AR: sourcesOf('AR', arResults),
  CO: sourcesOf('CO', coSosResults),
  FL: sourcesOf('FL', flDosResults),
  ID: sourcesOf('ID', idResults),
  LA: sourcesOf('LA', laResults),
  MD: sourcesOf('MD', mdResults),
  MI: sourcesOf('MI', null),
  MN: sourcesOf('MN', mnSosResults),
  NC: sourcesOf('NC', ncEnrs),
  ND: sourcesOf('ND', ndResults),
  NE: sourcesOf('NE', neSosResults),
  OH: sourcesOf('OH', ohSosResults),
  PA: sourcesOf('PA', paDosResults),
  SC: sourcesOf('SC', scResults),
  TX: sourcesOf('TX', null),
  VA: sourcesOf('VA', vaResults),
  WA: sourcesOf('WA', waResults),
  WI: sourcesOf('WI', wiWecResults),
});

/** The states with a results source. */
export const RESULTS_STATES: readonly ResultsState[] = STATE_CODES.filter(
  (code) => (STATE_RESULTS_SOURCES[code]?.length ?? 0) > 0,
);

type Check = { readonly name: string; readonly passed: boolean; readonly detail: string };
type Coverage = {
  readonly status: 'loaded' | 'robots' | 'none';
  readonly dates: number;
  readonly contests: number;
  readonly mapped: number;
  readonly unmapped: number;
  readonly skipped: number;
};

export type StateResultsOutcome = {
  readonly rows: readonly BResult[];
  readonly datasets: Readonly<
    Record<string, { edition: string; downloaded_on: string; source_url: string }>
  >;
  /** `results_export:<ST>`: the state's one source, or every source of the state summed. */
  readonly check: Check;
  /** One `results_export:<ST>:<source id>` check per source, in list order. */
  readonly checks?: readonly Check[];
  readonly coverage: Coverage;
};

/** A source's election-night reading (data/sources.yaml `election_night_reads`, D-945): its poll-closing hour, or null. */
let electionNightReads: Promise<ReadonlyMap<string, string>> | null = null;

async function pollsCloseOf(source: StateResultsSource): Promise<string | null> {
  electionNightReads ??= loadSources().then(
    (entries) =>
      new Map(
        entries.flatMap((entry) =>
          entry.results_host && entry.election_night_reads && entry.polls_close_local !== undefined
            ? [[entry.id, entry.polls_close_local] as const]
            : [],
        ),
      ),
  );
  return (await electionNightReads).get(source.id) ?? null;
}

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

/**
 * The dates more than 45 days past whose latest known certification date is today or later: they
 * stay due daily until certification and on that date (PIPE-results-state rule 8). A date with no
 * certification date known is due for 45 days only (dueElectionDates).
 */
export function dueUntilCertified(input: {
  readonly electionDates: readonly string[];
  readonly localToday: string;
  readonly parse: Pick<ParseContext, 'elections'>;
  readonly certification: ReadonlyMap<string, string>;
}): readonly string[] {
  const today = toDayNumber(input.localToday);
  const out = new Set<string>();
  for (const date of input.electionDates) {
    if (today - toDayNumber(date) <= DUE_DAYS) continue;
    const latest = input.parse.elections
      .filter((election) => election.date === date)
      .map((election) => input.certification.get(election.key))
      .filter((certifiedOn): certifiedOn is string => certifiedOn !== undefined)
      .sort()
      .at(-1);
    if (latest !== undefined && input.localToday <= latest) out.add(date);
  }
  return [...out].sort();
}

type Counts = { contests: number; mapped: number; unmapped: number; tooMany: number; tie: number };

/** Rows of one stored date's tallies. */
function rowsOfDate(input: {
  readonly ctx: RunContext;
  readonly state: ResultsState;
  readonly source: StateResultsSource;
  readonly stored: StoredExport;
  readonly tallies: readonly ContestTally[];
  readonly parse: ParseContext;
  readonly certification: ReadonlyMap<string, string>;
  readonly facts: Awaited<ReturnType<typeof expandFacts>>;
  readonly offices: ReadonlyMap<string, ContestOffice>;
  readonly inventory: InventoryResolveContext | null;
  readonly counts: Counts;
}): BResult[] {
  const { ctx, state, stored, parse, counts } = input;
  const resolved: { tally: ContestTally; contest: ResolvedResultContest }[] = [];
  const seen = emptyDateOffices();
  seen.president = isPresidentialDate(stored.date);
  for (const tally of input.tallies) {
    counts.contests += 1;
    const contest = resolveResultContest(
      state,
      tally,
      stored.date,
      stored.url,
      parse,
      input.source,
      input.inventory,
    );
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

type SourceRun = {
  readonly source: StateResultsSource;
  readonly rows: readonly BResult[];
  readonly datasets: StateResultsOutcome['datasets'];
  readonly failures: number;
  readonly status: 'loaded' | 'robots' | 'terms' | 'none';
  readonly dates: number;
  readonly counts: Counts;
};

type StateInput = {
  readonly parseContext: ParseContext; // loadParseContext(ctx, state, ctx.today)
  readonly certificationByElectionKey: ReadonlyMap<string, string>; // from stage-out/s05-deadlines/<ST>/certification.ndjson.gz
  /** The contest inventory's rules, units and offices, for a source whose resolver is `inventory`. */
  readonly inventory?: InventoryResolveContext;
};

/** One source of the state: its requests (none on election night) and every stored date's rows. */
async function runSource(
  ctx: RunContext,
  state: ResultsState,
  source: StateResultsSource,
  input: StateInput,
  shared: {
    readonly zone: string;
    readonly facts: Awaited<ReturnType<typeof expandFacts>>;
    readonly offices: ReadonlyMap<string, ContestOffice>;
  },
): Promise<SourceRun> {
  const started = Date.now();
  const counts: Counts = { contests: 0, mapped: 0, unmapped: 0, tooMany: 0, tie: 0 };
  const done = (
    status: SourceRun['status'],
    rows: readonly BResult[],
    dates: number,
    failures: number,
    datasets: StateResultsOutcome['datasets'],
    fetched: number,
  ): SourceRun => {
    ctx.log.info('results_export.done', {
      state,
      source: source.id,
      dates,
      fetched,
      contests: counts.contests,
      mapped: counts.mapped,
      unmapped: counts.unmapped,
      skipped: counts.tooMany + counts.tie,
      durationMs: Date.now() - started,
    });
    return { source, rows, datasets, failures, status, dates, counts };
  };

  // No allowed machine-readable path: no request.
  if (source.status !== 'export') {
    return done(source.status, [], 0, 0, {}, 0);
  }

  const { zone } = shared;
  const parse = input.parseContext;
  const localToday = localDateTime(ctx.now, zone).date;
  const stored = new Map((await listStoredExports(ctx, source)).map((s) => [s.date, s]));
  // A source that lists its elections without a request (the Clarity sites of
  // data/clarity-elections.yaml) adds them to the state's own; North Carolina's listing is read below.
  const ownList = state === 'NC' ? null : await source.listDates(ctx);
  const stateDates = [
    ...new Set([...parse.elections.map((election) => election.date), ...(ownList ?? [])]),
  ].sort();
  const knownDates = new Set([...stateDates.filter((date) => date < localToday), ...stored.keys()]);
  let fetched = 0;
  let failures = 0;

  // No request on election night (D-331), except to a host whose terms allow reading live returns,
  // from the state's poll-closing hour (D-945).
  const nightDates = [...knownDates, ...stateDates];
  const pollsClose = await pollsCloseOf(source);
  const night = isElectionNight({ electionDates: nightDates, now: ctx.now, zone });
  const readsTonight =
    pollsClose !== null &&
    electionNightAllowed({
      electionDates: nightDates,
      now: ctx.now.getTime(),
      zone,
      pollsCloseLocal: pollsClose,
    });
  if (night && !readsTonight) {
    ctx.log.info('results_export.election_night', { state, source: source.id });
  } else {
    const due = [
      ...new Set([
        ...dueElectionDates({
          electionDates: stateDates,
          now: ctx.now,
          zone,
          electionNight: pollsClose !== null,
          pollsCloseLocal: pollsClose,
        }),
        ...dueUntilCertified({
          electionDates: stateDates,
          localToday,
          parse,
          certification: input.certificationByElectionKey,
        }),
      ]),
    ].sort();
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
    appendAll(
      all,
      rowsOfDate({
        ctx,
        state,
        source,
        stored: export_,
        tallies,
        parse,
        certification: input.certificationByElectionKey,
        facts: shared.facts,
        offices: shared.offices,
        inventory: input.inventory ?? null,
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
  return done(read > 0 ? 'loaded' : 'none', rows, read, failures, datasets, fetched);
}

/** The check detail of one source, or of several summed (their ids joined by `,`). */
function checkOf(name: string, runs: readonly SourceRun[]): { check: Check; coverage: Coverage } {
  const sum = (pick: (run: SourceRun) => number): number =>
    runs.reduce((total, run) => total + pick(run), 0);
  // A host refused by its robots file or its terms made no request: the coverage report's `robots`.
  const status: Coverage['status'] = runs.some((run) => run.status === 'loaded')
    ? 'loaded'
    : runs.some((run) => run.status === 'none')
      ? 'none'
      : 'robots';
  const dates = sum((run) => run.dates);
  const contests = sum((run) => run.counts.contests);
  const mapped = sum((run) => run.counts.mapped);
  const unmapped = sum((run) => run.counts.unmapped);
  const tooMany = sum((run) => run.counts.tooMany);
  const tie = sum((run) => run.counts.tie);
  return {
    check: {
      name,
      passed: runs.every((run) => run.failures === 0),
      detail: JSON.stringify({
        source: runs.map((run) => run.source.id).join(','),
        status,
        dates,
        contests,
        mapped,
        unmapped,
        skipped: { too_many_candidates: tooMany, tie },
      }),
    },
    coverage: { status, dates, contests, mapped, unmapped, skipped: tooMany + tie },
  };
}

/**
 * Runs every source of the state in list order (PIPE-results-state). A key two sources both give
 * keeps the row of the source listed first.
 */
export async function runStateResults(
  ctx: RunContext,
  state: ResultsState,
  input: StateInput,
): Promise<StateResultsOutcome> {
  const sources = STATE_RESULTS_SOURCES[state] ?? [];
  const live = sources.some((source) => source.status === 'export');
  const shared = {
    zone: live ? await stateZone(state) : FALLBACK_ZONE,
    facts: live
      ? await expandFacts(ctx, state)
      : { seatsUpNext: new Map<string, number | null>(), turnout: new Map<string, TurnoutClass>() },
    offices: new Map(input.parseContext.offices.map((office) => [office.slug, office])),
  };
  const runs: SourceRun[] = [];
  for (const source of sources) {
    runs.push(await runSource(ctx, state, source, input, shared));
  }
  const rows = new Map<string, BResult>();
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  for (const run of runs) {
    for (const row of run.rows) {
      if (!rows.has(row.source_key)) rows.set(row.source_key, row);
    }
    Object.assign(datasets, run.datasets);
  }
  const total = checkOf(`results_export:${state}`, runs);
  return {
    rows: [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    datasets,
    check: total.check,
    checks: runs.map((run) => checkOf(`results_export:${state}:${run.source.id}`, [run]).check),
    coverage: total.coverage,
  };
}

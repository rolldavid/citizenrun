// The election cycle a certified anchoring result gives an office (PIPE-expand before step 8, D-923
// as amended by D-942 O-A and D-1016 A2). Pure: stage 4 reads every result of stage 7's newest
// output, of every year, and sets each office reference's `derived_cycle` from it before its
// elections are made.
import { novemberElectionDay } from '@citizenrun/rules';
import type { Citation, ContestOut, DerivedCycle, OfficeRef, StateRules } from '@citizenrun/rules';
import type { BResult } from '@citizenrun/shared';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';

/** The longest quote a citation holds (DerivedCycleRowSchema). */
const QUOTE_MAX = 2000;
/** The longest spacing a cycle holds: the longest term an office reference holds. */
const EVERY_MAX = 15;
/** A template key no module's table holds (template keys are kebab-case words). */
const NO_TEMPLATE_KEY = '';

/**
 * The kinds that anchor only when the rules give a contest of that date and kind that elects
 * outright and the result names a winner with more than half the votes cast (A2).
 */
const OUTRIGHT_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'primary',
  'primary_runoff',
  'general_runoff',
]);

/**
 * The citation of a probe cycle. A probe cycle only makes a module that elects an office in its
 * cycle's years answer for the year asked; a probe's contests give dates, kinds and
 * `electsOutright`, and nothing of it is ever written.
 */
const PROBE_CITATION: Citation = {
  citation: 'probe',
  sourceUrl: 'https://probe.invalid/',
  quote: 'probe',
  validFrom: '1789-01-01',
  validTo: null,
};

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A cycle that elects in every year from `year`: the module answers for that year. */
function probeCycle(year: number): DerivedCycle {
  return { first: year, every: 1, citation: PROBE_CITATION };
}

/** A certified regular general: kind `general` (not special, not a runoff) with no party. */
function isRegularGeneral(result: BResult): boolean {
  return result.certified && result.kind === 'general' && result.party === null;
}

/** A certified retention question (O-E): kind `retention` with no party, retained or not. */
function isRetention(result: BResult): boolean {
  return result.certified && result.kind === 'retention' && result.party === null;
}

/** A winner with more than half the votes cast (the row's total, else the candidates' sum). */
export function hasMajorityWinner(result: BResult): boolean {
  const candidates = result.candidates ?? [];
  const cast = result.total_votes ?? candidates.reduce((sum, c) => sum + c.votes, 0);
  return cast > 0 && candidates.some((c) => c.winner && c.votes * 2 > cast);
}

/** A certified primary or runoff with a majority winner: it anchors when the rules say it elects. */
function isOutrightCandidate(result: BResult): boolean {
  return result.certified && OUTRIGHT_KINDS.has(result.kind) && hasMajorityWinner(result);
}

/** The rules' contest is the result's: the same date, kind and party. */
function sameContest(contest: ContestOut, result: BResult): boolean {
  return (
    contest.date === result.election_date &&
    contest.kind === result.kind &&
    (contest.party ?? null) === result.party
  );
}

/** Newest first, ties by source key. */
function newestFirst(results: readonly BResult[]): BResult[] {
  return [...results].sort((a, b) =>
    a.election_date !== b.election_date
      ? a.election_date < b.election_date
        ? 1
        : -1
      : byteOrder(a.source_key, b.source_key),
  );
}

/**
 * The rules' contests of `office` in `year`. A module that refuses the question (any error: a year
 * it does not serve, or a probe office it was never written for) gives none.
 */
export function probeContests(
  rules: StateRules,
  office: OfficeRef,
  year: number,
): readonly ContestOut[] {
  try {
    return rules.contests({ office, year });
  } catch {
    // A refused probe is a schedule that gives no date in that year; nothing is guessed.
    return [];
  }
}

/**
 * The rules' office for an office reference with no schedule of its own, asked about `schedule`:
 * its type, kind, county, partisanship, term and population, no template key and the given cycle.
 */
export function probeOffice(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  schedule: string,
  cycle: DerivedCycle,
): OfficeRef {
  return {
    state,
    templateKey: NO_TEMPLATE_KEY,
    officeTypeId: ref.office_type_id,
    jurisdictionKind: ref.jurisdiction_kind,
    countyGeoid: ref.county_geoid,
    partisan: ref.partisan,
    schedule,
    trackSet: rules.trackSets[0] ?? schedule,
    staggerGroup: null,
    termYears: ref.term_years,
    payAnnualCents: null,
    population: ref.population,
    derivedCycle: cycle,
  };
}

export type ScheduleContest = { readonly schedule: string; readonly contest: ContestOut };

/** Every schedule's contests of a year for an office like a reference, each question asked once. */
export type ScheduleProber = (ref: OfficeRefRow, year: number) => readonly ScheduleContest[];

/**
 * The prober of a state's module: for an office with no schedule, every contest any schedule of
 * the module gives an office of its type, kind, county, partisanship, term and population in a
 * year (A2: "a date the rules module gives for any contest of their year"). With no module, none.
 */
export function scheduleProber(rules: StateRules | null, state: string): ScheduleProber {
  const cache = new Map<string, readonly ScheduleContest[]>();
  return (ref, year) => {
    if (rules === null) {
      return [];
    }
    const key = JSON.stringify([
      year,
      ref.office_type_id,
      ref.jurisdiction_kind,
      ref.county_geoid,
      ref.partisan,
      ref.term_years,
      ref.population,
    ]);
    let found = cache.get(key);
    if (found === undefined) {
      const list: ScheduleContest[] = [];
      for (const schedule of rules.schedules) {
        const office = probeOffice(ref, state, rules, schedule, probeCycle(year));
        for (const contest of probeContests(rules, office, year)) {
          list.push({ schedule, contest });
        }
      }
      found = list;
      cache.set(key, found);
    }
    return found;
  };
}

/**
 * Each winner's name and votes as the result row writes them, `<name> <votes>`, joined by `; `,
 * as many as the quote holds; null when the row names no winner.
 */
function winnersQuote(result: BResult): string | null {
  const parts: string[] = [];
  let length = 0;
  for (const candidate of result.candidates ?? []) {
    if (!candidate.winner) {
      continue;
    }
    const part = `${candidate.name} ${String(candidate.votes)}`;
    const added = parts.length === 0 ? part.length : part.length + 2;
    if (length + added > QUOTE_MAX) {
      break;
    }
    parts.push(part);
    length += added;
  }
  return parts.length === 0 ? null : parts.join('; ');
}

/** A retained judge's question as the result row writes it, `retained: yes <votes>; no <votes>`. */
function retainedQuote(result: BResult): string | null {
  if (result.retained !== true) {
    return null;
  }
  return result.yes_votes === null || result.no_votes === null
    ? 'retained'
    : `retained: yes ${String(result.yes_votes)}; no ${String(result.no_votes)}`;
}

/**
 * The cycle row anchored on `result`; null when the result has no source URL, or a contest names no
 * winner, or a retention question did not retain its judge. `dateSchedule` is written only for an
 * office with no schedule (undefined leaves it out).
 */
function cycleRow(
  result: BResult,
  first: number,
  every: number,
  dateSchedule?: string | null,
): DerivedCycleRow | null {
  const quote = result.kind === 'retention' ? retainedQuote(result) : winnersQuote(result);
  if (result.source_url === null || quote === null) {
    return null;
  }
  return {
    first,
    every,
    citation: {
      citation: `Certified results, ${result.election_date} ${result.kind}`,
      sourceUrl: result.source_url,
      quote,
      validFrom: result.election_date,
      validTo: null,
    },
    result_key: result.source_key,
    checked_at: result.checked_at,
    basis: 'result',
    ...(dateSchedule === undefined ? {} : { date_schedule: dateSchedule }),
  };
}

/**
 * A2's rule for an office with no schedule, over one office's anchoring results: the newest
 * anchoring result of each year, and of those the two newest each fall on a date the rules give
 * for a contest of their year (November's election day included); the newer one's year is `first`
 * and the spacing of their years is `every`. Otherwise null.
 */
export function ruleDateCycle(
  anchors: readonly BResult[],
  onRuleDate: (date: string) => boolean,
): { readonly first: number; readonly every: number; readonly newest: BResult } | null {
  const byYear: BResult[] = [];
  for (const result of newestFirst(anchors)) {
    if (byYear.every((kept) => yearOf(kept.election_date) !== yearOf(result.election_date))) {
      byYear.push(result);
    }
  }
  const [newest, previous] = byYear;
  if (newest === undefined || previous === undefined) {
    return null;
  }
  if (!onRuleDate(newest.election_date) || !onRuleDate(previous.election_date)) {
    return null;
  }
  const first = yearOf(newest.election_date);
  const every = first - yearOf(previous.election_date);
  return every >= 1 && every <= EVERY_MAX ? { first, every, newest } : null;
}

/** Whether the scheduled office's rules give the result's contest as one that elects outright. */
function electsOutrightScheduled(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules | null,
  result: BResult,
): boolean {
  if (rules === null || ref.schedule === null || ref.track_set === null) {
    return false;
  }
  const year = yearOf(result.election_date);
  const office = {
    ...toRulesOfficeRef({ ...ref, derived_cycle: null }, state),
    derivedCycle: probeCycle(year),
  };
  return probeContests(rules, office, year).some(
    (contest) => contest.electsOutright && sameContest(contest, result),
  );
}

/** The year's schedule contests the result's contest is, electing outright. */
function electsOutrightAnySchedule(
  probe: ScheduleProber,
  ref: OfficeRefRow,
  result: BResult,
): boolean {
  return probe(ref, yearOf(result.election_date)).some(
    ({ contest }) => contest.electsOutright && sameContest(contest, result),
  );
}

/**
 * The derived cycle of each office reference, by slug (D-923, D-942 O-A, D-1016 A2), from every
 * result of every year. The anchoring results are a certified regular general, a certified
 * retention question, and a certified primary or runoff whose contest the rules give, on that date
 * and of that kind, as one that elects outright and whose result names a majority winner.
 *
 * A reference with a schedule and a `term_years` that is a whole number is elected every
 * `term_years` from the year of its newest anchoring result: a judge retained for a term stands
 * again when it ends, and a newest question that did not retain its judge anchors nothing (the
 * next judge's year follows an appointment). A reference with no schedule takes `ruleDateCycle` of
 * its anchoring results (a primary or runoff anchors when any schedule of the module gives its
 * contest as one that elects outright), kept only when its spacing equals `term_years` or
 * `term_years` is unknown; its `date_schedule` is null when the newest anchoring result fell on
 * November's election day, else the first schedule of the module that gives its date. A reference
 * with neither, or whose anchoring result has no source URL or names no winner, has none. With no
 * rules module (`rules` absent or null) no primary or runoff anchors and November's election day
 * is the only rule date.
 */
export function derivedCycles(input: {
  readonly refs: readonly OfficeRefRow[];
  readonly results: readonly BResult[];
  readonly rules?: StateRules | null;
  readonly state?: string;
}): ReadonlyMap<string, DerivedCycleRow> {
  const rules = input.rules ?? null;
  const state = input.state ?? '';
  const byOffice = new Map<string, BResult[]>();
  for (const result of input.results) {
    if (!isRegularGeneral(result) && !isRetention(result) && !isOutrightCandidate(result)) {
      continue;
    }
    const list = byOffice.get(result.office_key) ?? [];
    list.push(result);
    byOffice.set(result.office_key, list);
  }
  const probe = scheduleProber(rules, state);
  const cycles = new Map<string, DerivedCycleRow>();
  for (const ref of input.refs) {
    const results = byOffice.get(ref.slug);
    if (results === undefined) {
      continue;
    }
    const row =
      ref.schedule === null
        ? unscheduledCycle(ref, results, probe)
        : scheduledCycle(ref, results, rules, state);
    if (row !== null) {
      cycles.set(ref.slug, row);
    }
  }
  return cycles;
}

/** Whether the scheduled office's rules give a contest on `date` in that year. */
function isScheduledRuleDate(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules | null,
  date: string,
): boolean {
  const year = yearOf(date);
  if (date === novemberElectionDay(year)) {
    return true;
  }
  if (rules === null || ref.schedule === null || ref.track_set === null) {
    return false;
  }
  const office = {
    ...toRulesOfficeRef({ ...ref, derived_cycle: null }, state),
    derivedCycle: probeCycle(year),
  };
  return probeContests(rules, office, year).some((contest) => contest.date === date);
}

/**
 * Single-seat scheduled office with unknown `term_years`: derives a four-year cycle when the two
 * newest regular anchoring results on rule dates are four years apart and no earlier anchoring
 * result breaks that four-year rhythm (holding seats with off-cycle vacancy votes).
 */
function unknownTermSingleSeatCycle(
  ref: OfficeRefRow,
  anchors: readonly BResult[],
  rules: StateRules | null,
  state: string,
): DerivedCycleRow | null {
  if (ref.seats !== 1) {
    return null;
  }
  const onRuleDate = (date: string): boolean => isScheduledRuleDate(ref, state, rules, date);
  const cycle = ruleDateCycle(anchors, onRuleDate);
  if (cycle === null || cycle.every !== 4) {
    return null;
  }
  // Hold when any anchoring result falls on the opposite odd/even half of the four-year rhythm
  // (e.g. a vacancy vote two years after a regular election).
  const consistent = anchors.every((anchor) => {
    if (!onRuleDate(anchor.election_date)) {
      return true;
    }
    return Math.abs(yearOf(anchor.election_date) - cycle.first) % 4 === 0;
  });
  if (!consistent) {
    return null;
  }
  return cycleRow(cycle.newest, cycle.first, cycle.every);
}

function scheduledCycle(
  ref: OfficeRefRow,
  results: readonly BResult[],
  rules: StateRules | null,
  state: string,
): DerivedCycleRow | null {
  const anchors = results.filter(
    (result) =>
      isRegularGeneral(result) ||
      isRetention(result) ||
      electsOutrightScheduled(ref, state, rules, result),
  );
  const term = ref.term_years;
  if (term === null) {
    return unknownTermSingleSeatCycle(ref, anchors, rules, state);
  }
  if (!Number.isInteger(term) || term < 1 || term > EVERY_MAX) {
    return null;
  }
  const newest = newestFirst(anchors)[0];
  return newest === undefined ? null : cycleRow(newest, yearOf(newest.election_date), term);
}

function unscheduledCycle(
  ref: OfficeRefRow,
  results: readonly BResult[],
  probe: ScheduleProber,
): DerivedCycleRow | null {
  const anchors = results.filter(
    (result) =>
      isRegularGeneral(result) ||
      isRetention(result) ||
      electsOutrightAnySchedule(probe, ref, result),
  );
  const onRuleDate = (date: string): boolean =>
    date === novemberElectionDay(yearOf(date)) ||
    probe(ref, yearOf(date)).some(({ contest }) => contest.date === date);
  const cycle = ruleDateCycle(anchors, onRuleDate);
  if (cycle === null || (ref.term_years !== null && ref.term_years !== cycle.every)) {
    return null;
  }
  const date = cycle.newest.election_date;
  const dateSchedule =
    date === novemberElectionDay(cycle.first)
      ? null
      : (probe(ref, cycle.first).find(({ contest }) => contest.date === date)?.schedule ?? null);
  return cycleRow(cycle.newest, cycle.first, cycle.every, dateSchedule);
}

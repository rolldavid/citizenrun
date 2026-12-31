// The election window, the stagger filter, the check that a cited source gives an office's election
// years, and the next electing contest (PIPE-expand steps 8 and 10, P8-20, D-923).
import { addDays, daysBefore, inCycle } from '@citizenrun/rules';
import type { ContestOut, OfficeRef, StateRules } from '@citizenrun/rules';
import { toRulesOfficeRef } from './office-ref.ts';
import type { OfficeRefRow } from './office-ref.ts';
import { appendAll } from '../../lib/arrays.ts';

/** Days before today the window starts: results and certification still arrive (P8-20). */
const WINDOW_BACK_DAYS = 400;
/** Days after today the window ends: the next full cycle (P8-20). */
const WINDOW_AHEAD_DAYS = 1095;
const PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

export type ElectionWindow = {
  readonly from: string;
  readonly to: string;
  readonly years: readonly number[];
};

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** From 400 days before `today` to 1,095 days after it, with every calendar year it touches. */
export function electionWindow(today: string): ElectionWindow {
  const from = daysBefore(today, WINDOW_BACK_DAYS);
  const to = addDays(today, WINDOW_AHEAD_DAYS);
  const years: number[] = [];
  for (let year = yearOf(from); year <= yearOf(to); year += 1) {
    years.push(year);
  }
  return { from, to, years };
}

export type WindowContest = ContestOut & { readonly seatsUp: number | null };

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

function compareContests(a: WindowContest, b: WindowContest): number {
  if (a.date !== b.date) {
    return a.date < b.date ? -1 : 1;
  }
  if (a.kind !== b.kind) {
    return a.kind < b.kind ? -1 : 1;
  }
  if (a.party === b.party) {
    return 0;
  }
  if (a.party === null) {
    return -1;
  }
  if (b.party === null) {
    return 1;
  }
  return a.party < b.party ? -1 : 1;
}

/**
 * Years before and after the window in which the rules are asked whether an office is ever elected:
 * more than the longest term an office row holds (OfficeRefRowSchema's `term_years`) and the longest
 * cycle a stagger group names.
 */
const PROBE_YEARS = 15;

export type OfficeContests = {
  readonly contests: readonly WindowContest[];
  /**
   * No cited source gives the office's election years (D-923): the rules give it no contest in any
   * year around the window, or give it one more often than its term with no stagger group to say
   * which. Its contests are then none, and its next election and deadlines read "not known yet".
   */
  readonly yearsUnknown: boolean;
};

const NO_CONTESTS: OfficeContests = { contests: [], yearsUnknown: false };
const YEARS_UNKNOWN: OfficeContests = { contests: [], yearsUnknown: true };

/** The years of `contests` that elect (a general, or a contest that elects outright), else of any. */
function electingYears(contests: readonly ContestOut[]): number[] {
  const electing = contests.filter((c) => c.kind === 'general' || c.electsOutright);
  const years = (electing.length > 0 ? electing : contests).map((c) => yearOf(c.date));
  return [...new Set(years)].sort((a, b) => a - b);
}

type YearContests = (year: number) => readonly ContestOut[];

/**
 * The rules' contests of `office` by year, each year asked once. A year outside the window that
 * the module does not serve (a RangeError) has none; inside the window the error stands.
 */
function rulesByYear(
  rules: StateRules,
  office: OfficeRef,
  firstYear: number,
  lastYear: number,
  primaryParty?: string,
): YearContests {
  const byYear = new Map<number, readonly ContestOut[]>();
  return (year) => {
    let contests = byYear.get(year);
    if (contests === undefined) {
      try {
        contests = rules.contests({ office, year });
        if (primaryParty !== undefined) {
          contests = contests.filter(
            (contest) => contest.kind !== 'primary' || contest.party === primaryParty,
          );
        }
      } catch (error) {
        if ((year >= firstYear && year <= lastYear) || !(error instanceof RangeError)) {
          throw error;
        }
        contests = [];
      }
      byYear.set(year, contests);
    }
    return contests;
  };
}

function contestsFrom(contestsOf: YearContests, from: number, to: number): ContestOut[] {
  const all: ContestOut[] = [];
  for (let year = from; year <= to; year += 1) {
    appendAll(all, contestsOf(year));
  }
  return all;
}

/** A template key no module's table holds (template keys are kebab-case words). */
const NO_TEMPLATE_KEY = '';

/**
 * What decides an office's election years in a year's contests: each contest's date, kind, party
 * and whether it elects outright, never the citation that dates it.
 */
function yearShape(contests: readonly ContestOut[]): string {
  return JSON.stringify(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright]));
}

/**
 * Whether the rules give the office years of its own through its template key: between its first
 * and last contest from `from` to `to`, its contests differ from those of the same office under a
 * key no table holds. A module's key table cites the years it gives (D-894), a change of term
 * included, so the term check does not second-guess them. Only what decides the years is compared
 * (yearShape): a key that dates the same contests with its own section gives no years of its own,
 * nor does that section's coming into force (or its end) on a year before (or after) them.
 */
function keyedYears(
  contestsOf: YearContests,
  unkeyedOf: YearContests,
  from: number,
  to: number,
): boolean {
  let first = to + 1;
  let last = from - 1;
  for (let year = from; year <= to; year += 1) {
    if (contestsOf(year).length > 0) {
      first = Math.min(first, year);
      last = year;
    }
  }
  for (let year = first; year <= last; year += 1) {
    if (yearShape(contestsOf(year)) !== yearShape(unkeyedOf(year))) {
      return true;
    }
  }
  return false;
}

/** Whether two electing years less than `term` apart have one of them in the window. */
function electedMoreOftenThanTerm(
  years: readonly number[],
  term: number,
  firstYear: number,
  lastYear: number,
): boolean {
  const inWindow = (year: number) => year >= firstYear && year <= lastYear;
  for (let i = 1; i < years.length; i += 1) {
    const before = years[i - 1] ?? 0;
    const after = years[i] ?? 0;
    if (after - before < term && (inWindow(before) || inWindow(after))) {
      return true;
    }
  }
  return false;
}

/**
 * The stagger groups that anchor an office's election years. A group elected at least as seldom as
 * the term anchors its years. A group elected more often than the term anchors them only when its
 * cycle divides the term and the seats every group elects over one term fit the office's seats: a
 * Senate district of two seats with one seat up every two years of a four-year term elects each seat
 * once a term. Any other group would elect a seat more often than its term, and anchors nothing.
 */
function staggerGroupsOf(ref: OfficeRefRow): OfficeRefRow['stagger'] {
  const defaultTerm = ref.term_years;
  if (defaultTerm === null && ref.stagger.every((g) => g.term_years === undefined)) {
    return ref.stagger;
  }
  const termOf = (g: OfficeRefRow['stagger'][number]): number | null =>
    g.term_years?.value ?? defaultTerm;
  const whole = ref.stagger.filter((g) => {
    const t = termOf(g);
    return t === null || g.every >= t;
  });
  const dividing = ref.stagger.filter((g) => {
    const t = termOf(g);
    return t !== null && g.every < t && t % g.every === 0;
  });
  if (dividing.length === 0) {
    return whole;
  }
  const seatsOverTerm =
    whole.reduce((sum, g) => sum + g.seats, 0) +
    dividing.reduce((sum, g) => {
      const t = termOf(g) ?? g.every;
      return sum + g.seats * (t / g.every);
    }, 0);
  if (seatsOverTerm > ref.seats) {
    return whole;
  }
  return ref.stagger.filter((g) => whole.includes(g) || dividing.includes(g));
}

/**
 * The office's contests whose date lies in the window of `today`, with the seats up at each, and
 * whether its election years are unknown (D-923).
 *
 * A staggered office keeps a contest only in a year one of its groups is elected, and its seats up
 * are those groups' seats; a group that would elect a seat more often than its term anchors
 * nothing (staggerGroupsOf). An unstaggered office keeps its contests when its template key gives it years of its
 * own, or when the rules elect it no more often than its term: a schedule's cycle shorter than the
 * term does not say which of its years are the office's, and no year is guessed. A body the law
 * elects in part at each regular election with no stated split (`elected_in_part`, D-993 item 1)
 * keeps every contest of its schedule, with its seats up null. An office with no
 * schedule, and a party committee not chosen on the primary ballot (D-318), has none, and its years
 * are not counted unknown. A party committee's contests carry the office's party. An unstaggered
 * office the rules elect more often than its term, with no years of its own, keeps the contests of
 * its result-derived cycle's years when it has one (D-942 O-A); its years are unknown otherwise.
 */
type ResolvedSchedule = {
  readonly isPartyOffice: boolean;
  readonly window: ElectionWindow;
  readonly firstYear: number;
  readonly lastYear: number;
  readonly contestsOf: YearContests;
  readonly groups: OfficeRefRow['stagger'];
  readonly inGroups: (date: string) => OfficeRefRow['stagger'];
  readonly inPart: boolean;
  readonly inYears: (date: string) => boolean;
};

type ScheduleResolution =
  | { readonly kind: 'none' }
  | { readonly kind: 'years_unknown' }
  | { readonly kind: 'ready'; readonly resolved: ResolvedSchedule };

function resolveSchedule(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): ScheduleResolution {
  const isPartyOffice = PARTY_OFFICE_TYPES.has(ref.office_type_id);
  if (ref.schedule === null || (isPartyOffice && ref.party_selection !== 'primary_ballot')) {
    return { kind: 'none' };
  }
  const office =
    ref.track_set === null
      ? toRulesOfficeRef({ ...ref, track_set: rules.trackSets[0] ?? ref.schedule }, state)
      : toRulesOfficeRef(ref, state);
  const window = electionWindow(today);
  const firstYear = window.years[0] ?? yearOf(window.from);
  const lastYear = window.years[window.years.length - 1] ?? yearOf(window.to);
  const term = ref.term_years;
  // Wyoming enumerates eligible parties by primary year. Filter before probing cycles
  // or replacing the contest party, so a new major party cannot inherit earlier primaries.
  const primaryParty =
    state === 'WY' && isPartyOffice && ref.schedule === 'wy_party_primary'
      ? (ref.party ?? undefined)
      : undefined;
  const baseContestsOf = rulesByYear(rules, office, firstYear, lastYear, primaryParty);

  const groups = staggerGroupsOf(ref);
  if (ref.stagger.length > 0 && groups.length === 0) {
    return { kind: 'years_unknown' };
  }
  const inGroups = (date: string) =>
    groups.filter((g) => mod(yearOf(date) - g.first, g.every) === 0);

  // When an at-large office carries explicit verified stagger groups (e.g. from board-size rules
  // or official state election schedules) and the state rules module withholds contests for
  // unkeyed offices lacking a stagger group, pass the matching group label so the module dates
  // each scheduled stagger year without requiring a separate derived cycle.
  const contestsOf: YearContests =
    groups.length > 0 && office.staggerGroup === null && office.derivedCycle === null
      ? (() => {
          const fallbackByGroup = new Map<string, YearContests>();
          return (year: number): readonly ContestOut[] => {
            const direct = baseContestsOf(year);
            if (direct.length > 0) return direct;
            const matched = groups.find((g) => mod(year - g.first, g.every) === 0);
            if (matched === undefined) return direct;
            let probe = fallbackByGroup.get(matched.group);
            if (probe === undefined) {
              probe = rulesByYear(
                rules,
                { ...office, staggerGroup: matched.group },
                firstYear,
                lastYear,
                primaryParty,
              );
              fallbackByGroup.set(matched.group, probe);
            }
            return probe(year);
          };
        })()
      : baseContestsOf;

  // A body elected in part at each regular election with no stated split, or an unsized statutory
  // board (`seat_count_known: false`), keeps each regular election of its schedule with seatsUp null.
  const inPart =
    (ref.elected_in_part === true || ref.seat_count_known === false) && groups.length === 0;
  // The years of the office's result-derived cycle, when the rules elect it more often
  // than its term and cite no years of their own; null when the rules' years stand.
  let cycleYear: ((year: number) => boolean) | null = null;
  if (groups.length === 0 && term !== null && !inPart) {
    const from = firstYear - term;
    const to = lastYear + term;
    const unkeyedOf = rulesByYear(
      rules,
      { ...office, templateKey: NO_TEMPLATE_KEY },
      firstYear,
      lastYear,
      primaryParty,
    );
    if (
      electedMoreOftenThanTerm(
        electingYears(contestsFrom(contestsOf, from, to)),
        term,
        firstYear,
        lastYear,
      ) &&
      !keyedYears(contestsOf, unkeyedOf, from, to)
    ) {
      const cycle = ref.derived_cycle ?? null;
      if (cycle === null) {
        return { kind: 'years_unknown' };
      }
      // A module that dates the schedule's every contest leaves the office's own years to its
      // cycle, as a module reading the cycle itself (cycleOf) would keep them.
      cycleYear = (year) => inCycle(cycle, year);
    }
  }
  const inYears = (date: string) => cycleYear === null || cycleYear(yearOf(date));
  return {
    kind: 'ready',
    resolved: {
      isPartyOffice,
      window,
      firstYear,
      lastYear,
      contestsOf,
      groups,
      inGroups,
      inPart,
      inYears,
    },
  };
}

function windowContestsForYear(
  ref: OfficeRefRow,
  resolved: ResolvedSchedule,
  year: number,
  filterDate: (date: string) => boolean,
): WindowContest[] {
  const kept: WindowContest[] = [];
  for (const contest of resolved.contestsOf(year)) {
    if (!filterDate(contest.date) || !resolved.inYears(contest.date)) {
      continue;
    }
    let seatsUp: number | null = resolved.inPart ? null : ref.seats;
    if (resolved.groups.length > 0) {
      const elected = resolved.inGroups(contest.date);
      if (elected.length === 0) {
        continue;
      }
      seatsUp = elected.reduce((sum, g) => sum + g.seats, 0);
    }
    kept.push({ ...contest, party: resolved.isPartyOffice ? ref.party : contest.party, seatsUp });
  }
  return kept;
}

function dedupeSortedContests(contests: WindowContest[]): WindowContest[] {
  contests.sort(compareContests);
  const seen = new Set<string>();
  return contests.filter((contest) => {
    const key = JSON.stringify(contest);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function officeContests(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): OfficeContests {
  const resolution = resolveSchedule(ref, state, rules, today);
  if (resolution.kind === 'none') {
    return NO_CONTESTS;
  }
  if (resolution.kind === 'years_unknown') {
    return YEARS_UNKNOWN;
  }
  const { resolved } = resolution;
  const kept: WindowContest[] = [];
  for (const year of resolved.window.years) {
    appendAll(
      kept,
      windowContestsForYear(
        ref,
        resolved,
        year,
        (date) => date >= resolved.window.from && date <= resolved.window.to,
      ),
    );
  }
  const contests = dedupeSortedContests(kept);
  if (contests.length > 0) {
    return { contests, yearsUnknown: false };
  }
  // None in the window: the years are unknown when no year around it holds a contest either.
  const ever = contestsFrom(
    resolved.contestsOf,
    resolved.firstYear - PROBE_YEARS,
    resolved.lastYear + PROBE_YEARS,
  ).some(
    (contest) =>
      resolved.inYears(contest.date) &&
      (resolved.groups.length === 0 || resolved.inGroups(contest.date).length > 0),
  );
  return ever ? NO_CONTESTS : YEARS_UNKNOWN;
}

/**
 * All contests of the first upcoming election year after the 1,095-day window that holds an
 * electing contest (general, retention, or outright-electing primary) for a scheduled office whose
 * known cycle places its next vote past `window.to`. Returning the full year's contests preserves
 * primary and runoff contests alongside the general election so primary-anchored filing tracks are
 * not dropped.
 */
export function nextScheduledContests(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): readonly WindowContest[] {
  const resolution = resolveSchedule(ref, state, rules, today);
  if (resolution.kind !== 'ready') {
    return [];
  }
  const { resolved } = resolution;
  for (let year = resolved.lastYear; year <= resolved.lastYear + PROBE_YEARS; year += 1) {
    const yearContests = dedupeSortedContests(
      windowContestsForYear(
        ref,
        resolved,
        year,
        (date) => date > resolved.window.to && date > today,
      ),
    );
    if (
      yearContests.some((c) => c.kind === 'general' || c.kind === 'retention' || c.electsOutright)
    ) {
      return yearContests;
    }
  }
  return [];
}

/**
 * The first upcoming electing contest (general, retention, or outright-electing primary) after the
 * 1,095-day window for a scheduled office whose known cycle places its next vote past `window.to`.
 */
export function nextScheduledContest(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): WindowContest | null {
  return (
    nextScheduledContests(ref, state, rules, today).find(
      (c) => c.kind === 'general' || c.kind === 'retention' || c.electsOutright,
    ) ?? null
  );
}

/**
 * The first regular electing contest (general, retention, or outright-electing primary) strictly
 * after `afterDate` from the state's rules module, probing forward up to `PROBE_YEARS` years.
 */
export function nextRegularContestAfter(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  afterDate: string,
): WindowContest | null {
  const resolution = resolveSchedule(ref, state, rules, afterDate);
  if (resolution.kind !== 'ready') {
    return null;
  }
  const { resolved } = resolution;
  const startYear = yearOf(afterDate);
  for (let year = startYear; year <= startYear + PROBE_YEARS; year += 1) {
    const yearContests = dedupeSortedContests(
      windowContestsForYear(ref, resolved, year, (date) => date > afterDate),
    );
    const electing = yearContests.find(
      (c) => c.kind === 'general' || c.kind === 'retention' || c.electsOutright,
    );
    if (electing !== undefined) {
      return electing;
    }
  }
  return null;
}

/** The office's contests in the window of `today` (officeContests without the reason). */
export function contestsInWindow(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): readonly WindowContest[] {
  return officeContests(ref, state, rules, today).contests;
}

/** The earliest contest on or after `today` that is a general or elects outright (D-329), or null. */
export function nextElecting(
  contests: readonly WindowContest[],
  today: string,
): WindowContest | null {
  let next: WindowContest | null = null;
  for (const contest of contests) {
    if (contest.date < today || !(contest.kind === 'general' || contest.electsOutright)) {
      continue;
    }
    if (next === null || contest.date < next.date) {
      next = contest;
    }
  }
  return next;
}

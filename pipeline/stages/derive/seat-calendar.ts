// Office-level seat calendar derivation: computes the single statutory day an office's seats are
// next filled (`seat_term_ends_on`) when every seat shares one exact calendar end day.
// Never writes to person-level `term_end`, never fabricates an exact day from a start window,
// and withholds an end day for staggered boards, local-option defaults, or multi-cohort schedules.
import type { BElection, BOffice } from '@citizenrun/shared';
import type { TermStartRule } from '../../templates/schema.ts';
import { evaluateTermStart } from '../../templates/term-start.ts';
import { addDays, addYears } from './output.ts';

export type SeatCalendarResult =
  | {
      readonly kind: 'exact';
      readonly seatTermEndsOn: string;
      readonly nextElectionDate: string;
    }
  | {
      readonly kind: 'window';
      readonly earliest: string;
      readonly latest: string;
      readonly nextElectionDate: string;
    }
  | {
      readonly kind: 'none';
      readonly reason:
        | 'no_rule'
        | 'no_term_years'
        | 'staggered'
        | 'local_option'
        | 'multiple_cohorts'
        | 'no_schedule';
    };

export type SeatCalendarInput = {
  readonly office: Pick<BOffice, 'slug' | 'seats' | 'term_years'>;
  readonly rule: TermStartRule | null;
  readonly elections: readonly Pick<
    BElection,
    'office_key' | 'election_date' | 'kind' | 'elects_outright'
  >[];
  readonly today: string;
  /** True when template stagger groups or district_groups split seats across distinct cycles. */
  readonly isStaggered?: boolean;
  /** True when the state statute sets only a local-option default term length (e.g., charter/city choice). */
  readonly localOption?: boolean;
};

function safeEvalStart(
  rule: TermStartRule,
  electionDate: string,
): ReturnType<typeof evaluateTermStart> | null {
  try {
    return evaluateTermStart(rule, Number(electionDate.slice(0, 4)), { electionDate });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * Computes the next statutory seat handover day for `office` when all seats share a single exact
 * term end. Guards against:
 * - window / unmatched per-seat start rules (returns `{ kind: 'window' }`, never an exact day),
 * - staggered boards and local-option default lengths,
 * - multi-seat offices whose schedule contains another regular contest strictly before
 *   `start + term_years` (indicating staggered cohorts whose per-seat cycle is unknown).
 */
export function computeSeatTermEnd(input: SeatCalendarInput): SeatCalendarResult {
  const { office, rule, today } = input;
  if (rule === null) {
    return { kind: 'none', reason: 'no_rule' };
  }
  if (office.term_years === null) {
    return { kind: 'none', reason: 'no_term_years' };
  }
  if (input.isStaggered === true) {
    return { kind: 'none', reason: 'staggered' };
  }
  if (input.localOption === true) {
    return { kind: 'none', reason: 'local_option' };
  }

  const regularDates = [
    ...new Set(
      input.elections
        .filter(
          (e) =>
            e.office_key === office.slug && (e.kind === 'general' || e.elects_outright === true),
        )
        .map((e) => e.election_date),
    ),
  ].sort();

  if (regularDates.length === 0) {
    return { kind: 'none', reason: 'no_schedule' };
  }

  // Evaluate each scheduled regular contest's statutory term start.
  const evaluated = regularDates
    .map((electionDate) => ({ electionDate, start: safeEvalStart(rule, electionDate) }))
    .filter(
      (
        item,
      ): item is {
        readonly electionDate: string;
        readonly start: NonNullable<ReturnType<typeof evaluateTermStart>>;
      } => item.start !== null,
    );

  if (evaluated.length === 0) {
    return { kind: 'none', reason: 'no_schedule' };
  }

  // Find the earliest upcoming handover strictly after `today`.
  const upcomingIdx = evaluated.findIndex((item) => {
    const startDate = item.start.kind === 'exact' ? item.start.date : item.start.latest;
    return startDate > today;
  });
  if (upcomingIdx === -1) {
    return { kind: 'none', reason: 'no_schedule' };
  }
  const upcoming = evaluated[upcomingIdx];
  if (upcoming === undefined) {
    return { kind: 'none', reason: 'no_schedule' };
  }

  // Multi-seat cohort guard: if another regular contest is scheduled strictly before
  // `upcomingStart + term_years` on a multi-seat office (or if the immediately preceding contest
  // plus `term_years` does not match `upcoming`), the seats do not share a single end day.
  if (office.seats > 1) {
    const upcomingStart =
      upcoming.start.kind === 'exact' ? upcoming.start.date : upcoming.start.latest;
    const expectedNext = addYears(upcomingStart, office.term_years);
    const hasEarlierFollowingContest = evaluated.slice(upcomingIdx + 1).some((later) => {
      const laterStart = later.start.kind === 'exact' ? later.start.date : later.start.latest;
      return laterStart > upcomingStart && laterStart < expectedNext;
    });
    if (hasEarlierFollowingContest) {
      return { kind: 'none', reason: 'multiple_cohorts' };
    }
  } else {
    // Even for a single-seat office where rules only start mid-cycle (e.g., staggered school
    // zones modeled as 1 seat whose schedule lists contests every 2 years for a 4-year term),
    // verify whether a subsequent regular contest sits strictly between `upcomingStart` and
    // `upcomingStart + term_years` unless this is a one-time transition (next gap matches term_years).
    const upcomingStart =
      upcoming.start.kind === 'exact' ? upcoming.start.date : upcoming.start.latest;
    const expectedAfterUpcoming = addYears(upcomingStart, office.term_years);
    const nextAfterUpcoming = evaluated[upcomingIdx + 1];
    const nextAfterNext = evaluated[upcomingIdx + 2];
    if (nextAfterUpcoming !== undefined && nextAfterNext !== undefined) {
      const s1 =
        nextAfterUpcoming.start.kind === 'exact'
          ? nextAfterUpcoming.start.date
          : nextAfterUpcoming.start.latest;
      const s2 =
        nextAfterNext.start.kind === 'exact'
          ? nextAfterNext.start.date
          : nextAfterNext.start.latest;
      const s1ExpectedEnd = addYears(s1, office.term_years);
      // Repeated shorter cadence (e.g. every 2 years for a 4-year term) indicates staggered zones.
      if (s1 < expectedAfterUpcoming && s2 < s1ExpectedEnd) {
        return { kind: 'none', reason: 'multiple_cohorts' };
      }
    }
  }

  if (upcoming.start.kind !== 'exact') {
    return {
      kind: 'window',
      earliest: upcoming.start.earliest,
      latest: upcoming.start.latest,
      nextElectionDate: upcoming.electionDate,
    };
  }

  return {
    kind: 'exact',
    seatTermEndsOn: upcoming.start.date,
    nextElectionDate: upcoming.electionDate,
  };
}

export type SeatHandoverForYearInput = {
  readonly office: Pick<BOffice, 'slug'>;
  readonly rule: TermStartRule | null;
  readonly elections: readonly Pick<
    BElection,
    'office_key' | 'election_date' | 'kind' | 'elects_outright'
  >[];
  readonly year: number;
};

export type SeatHandoverForYearResult =
  | {
      readonly kind: 'exact';
      readonly handoverDate: string;
      readonly electionDate: string;
    }
  | {
      readonly kind: 'window';
      readonly earliest: string;
      readonly latest: string;
      readonly electionDate: string;
    }
  | {
      readonly kind: 'none';
      readonly reason: 'no_rule' | 'no_schedule' | 'ambiguous';
    };

/**
 * Resolves the statutory handover day (or window) for `office` that falls in `year`, even for
 * staggered boards whose cohorts hand over on one shared statutory month/day in their election
 * year. Used to decide when a bare printed term-end year (e.g. `"2027"`) has expired.
 */
export function resolveSeatHandoverForYear(
  input: SeatHandoverForYearInput,
): SeatHandoverForYearResult {
  const { office, rule, year } = input;
  if (rule === null) {
    return { kind: 'none', reason: 'no_rule' };
  }
  const yearPrefix = `${String(year)}-`;
  const regularDates = [
    ...new Set(
      input.elections
        .filter(
          (e) =>
            e.office_key === office.slug && (e.kind === 'general' || e.elects_outright === true),
        )
        .map((e) => e.election_date),
    ),
  ].sort();

  const exactHits: { readonly handoverDate: string; readonly electionDate: string }[] = [];
  const windowHits: {
    readonly earliest: string;
    readonly latest: string;
    readonly electionDate: string;
  }[] = [];

  for (const electionDate of regularDates) {
    const start = safeEvalStart(rule, electionDate);
    if (start === null) continue;
    if (start.kind === 'exact') {
      if (start.date.startsWith(yearPrefix)) {
        exactHits.push({ handoverDate: start.date, electionDate });
      }
    } else if (start.earliest.startsWith(yearPrefix) || start.latest.startsWith(yearPrefix)) {
      windowHits.push({ earliest: start.earliest, latest: start.latest, electionDate });
    }
  }

  const uniqueExactDates = [...new Set(exactHits.map((h) => h.handoverDate))];
  if (uniqueExactDates.length === 1 && windowHits.length === 0) {
    const hit = exactHits[0];
    if (hit !== undefined) {
      return {
        kind: 'exact',
        handoverDate: hit.handoverDate,
        electionDate: hit.electionDate,
      };
    }
  }
  if (exactHits.length === 0 && windowHits.length === 1) {
    const hit = windowHits[0];
    if (hit !== undefined) {
      return {
        kind: 'window',
        earliest: hit.earliest,
        latest: hit.latest,
        electionDate: hit.electionDate,
      };
    }
  }
  if (exactHits.length === 0 && windowHits.length === 0) {
    return { kind: 'none', reason: 'no_schedule' };
  }
  return { kind: 'none', reason: 'ambiguous' };
}

/** Default lookback window (days) for matching a recent regular election before `today`. */
export const DEFAULT_RECENT_ELECTION_LOOKBACK_DAYS = 180;

export type RecentTermStartInput = {
  readonly office: Pick<BOffice, 'slug'>;
  readonly rule: TermStartRule | null;
  readonly elections: readonly Pick<
    BElection,
    'office_key' | 'election_date' | 'kind' | 'elects_outright'
  >[];
  readonly today: string;
  /** Maximum days before `today` to treat a regular election as recent. Defaults to 180. */
  readonly lookbackDays?: number;
};

export type RecentTermStartResult =
  | {
      readonly kind: 'started';
      readonly electionDate: string;
      readonly termStartsOn: string;
      readonly enforcedOn: string;
    }
  | {
      readonly kind: 'pending';
      readonly electionDate: string;
      readonly termStartsOn: string;
      readonly enforcedOn: string;
    }
  | {
      readonly kind: 'none';
      readonly reason: 'no_recent_election' | 'no_rule' | 'no_schedule';
    };

/**
 * Checks whether `office` had a recent regular election (within `lookbackDays` of `today`) and
 * evaluates when its new term starts. Returns `{ kind: 'none', reason: 'no_recent_election' }`
 * when the office had no recent vote so post-election undated-page guards never touch offices
 * that were not on a recent ballot. Works for both single-end and staggered boards.
 */
export function computeRecentTermStart(input: RecentTermStartInput): RecentTermStartResult {
  const { office, rule, today } = input;
  const lookbackDays = input.lookbackDays ?? DEFAULT_RECENT_ELECTION_LOOKBACK_DAYS;
  const cutoff = addDays(today, -lookbackDays);

  const recentDates = [
    ...new Set(
      input.elections
        .filter(
          (e) =>
            e.office_key === office.slug &&
            (e.kind === 'general' || e.elects_outright === true) &&
            e.election_date >= cutoff &&
            e.election_date <= today,
        )
        .map((e) => e.election_date),
    ),
  ].sort();

  if (recentDates.length === 0) {
    return { kind: 'none', reason: 'no_recent_election' };
  }
  if (rule === null) {
    return { kind: 'none', reason: 'no_rule' };
  }

  // Evaluate from the most recent election backwards so the latest valid contest governs.
  for (let i = recentDates.length - 1; i >= 0; i--) {
    const electionDate = recentDates[i];
    if (electionDate === undefined) continue;
    const start = safeEvalStart(rule, electionDate);
    if (start === null) continue;
    if (start.kind === 'exact') {
      return today >= start.date
        ? { kind: 'started', electionDate, termStartsOn: start.date, enforcedOn: start.date }
        : { kind: 'pending', electionDate, termStartsOn: start.date, enforcedOn: start.date };
    }
    return today >= start.latest
      ? { kind: 'started', electionDate, termStartsOn: start.earliest, enforcedOn: start.latest }
      : { kind: 'pending', electionDate, termStartsOn: start.earliest, enforcedOn: start.latest };
  }

  return { kind: 'none', reason: 'no_schedule' };
}

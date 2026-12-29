// Statutory next-vote guards for local government body kinds whose regular election is not in
// spring 2027 (January 1 to June 30, 2027).
//
// Each entry documents the statutory regular cycle and why those seats stay out of the spring 2027
// queue unless an official special/vacancy election order schedules a specific seat. A board-level
// share of seats up is an estimate, never a fact about an individual seat: `resolveLocalNextVote`
// delegates directly to the state rules and `officeContests` / `nextScheduledContests` and never
// fabricates seat counts or per-seat vote years from averages.
import type { StateRules } from '@citizenrun/rules';
import { nextElecting, nextScheduledContests, officeContests } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

export type NonSpring2027CycleRule = {
  readonly state: 'TX' | 'KS' | 'ID' | 'IL' | 'WI' | 'ND' | 'NY';
  readonly bodyKind: string;
  readonly schedules: readonly string[];
  /** Regular next election date after 2026-12-27, or null when each district sets its own day. */
  readonly nextRegularVote: string | null;
  readonly dateStatus: 'scheduled' | 'day_not_known';
  readonly inSpring2027Queue: false;
  /** Vacancies can be filled at a special election regardless of the regular cycle. */
  readonly vacancyOverrideAllowed: true;
  readonly citation: string;
  readonly notes: string;
};

/** Body kinds verified as not holding regular elections in January–June 2027. */
export const NON_SPRING_2027_LOCAL_CYCLES: readonly NonSpring2027CycleRule[] = Object.freeze([
  {
    state: 'TX',
    bodyKind: 'water district',
    schedules: ['tx_district_may_even'],
    nextRegularVote: '2028-05-06',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'Tex. Water Code § 49.103(b)',
    notes:
      'General water district director elections occur in May of even-numbered years (or November of even years where moved under Tex. Elec. Code § 41.001(a)(3)).',
  },
  {
    state: 'KS',
    bodyKind: 'cemetery district',
    schedules: ['ks_district_cemetery_meeting'],
    nextRegularVote: null,
    dateStatus: 'day_not_known',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'K.S.A. 17-1333',
    notes:
      'Each cemetery district sets its own annual meeting day; no statewide list of meeting dates exists, so the next vote day is not known yet.',
  },
  {
    state: 'ID',
    bodyKind: 'fire, cemetery, recreation, soil district; school board',
    schedules: ['id_district_november_odd', 'id_school_trustee'],
    nextRegularVote: '2027-11-02',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'Idaho Code §§ 34-106(1)(b), 34-1404, 33-503(1)',
    notes:
      'Fire protection, cemetery maintenance, recreation, soil and water conservation, and school district trustee elections occur on the first Tuesday after the first Monday in November of odd years, not in May.',
  },
  {
    state: 'IL',
    bodyKind: 'township board, clerk, supervisor, highway commissioner, assessor',
    schedules: ['il_township'],
    nextRegularVote: '2029-04-03',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: '10 ILCS 5/2A-33; 60 ILCS 1/50-5, 50-15; 605 ILCS 5/6-116',
    notes:
      'Regular Illinois township offices were elected at the April 2025 consolidated election for 4-year terms; the next regular election is April 3, 2029.',
  },
  {
    state: 'IL',
    bodyKind: 'county board',
    schedules: ['il_general', 'il_county_cook_general'],
    nextRegularVote: '2028-11-07',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: '10 ILCS 5/2A-1.1(a), 2A-22; 55 ILCS 5/2-3009',
    notes:
      'Illinois county boards are elected at the November general election of even-numbered years (Cook County Board every 4 years from 1978: 2026, 2030).',
  },
  {
    state: 'WI',
    bodyKind: 'county board',
    schedules: ['wi_county_board'],
    nextRegularVote: '2028-04-04',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'Wis. Stat. 59.10(3)(d), 59.10(2)(b)',
    notes:
      'Wisconsin county board supervisors are elected for 2-year terms at the spring election in even-numbered years.',
  },
  {
    state: 'ND',
    bodyKind: 'park district and city',
    schedules: ['nd_district_city', 'nd_muni_city'],
    nextRegularVote: '2028-06-13',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'N.D.C.C. §§ 40-21-02, 40-49-07',
    notes:
      'North Dakota municipal and park district regular elections are held on the second Tuesday in June of even-numbered years.',
  },
  {
    state: 'NY',
    bodyKind: 'fire district',
    schedules: ['ny_district_fire'],
    nextRegularVote: '2027-12-14',
    dateStatus: 'scheduled',
    inSpring2027Queue: false,
    vacancyOverrideAllowed: true,
    citation: 'N.Y. Town Law § 175',
    notes:
      'New York fire district annual elections are held on the second Tuesday in December, not in spring.',
  },
]);

/** True when `isoDate` falls inside the January–June 2027 spring election window. */
export function isSpring2027Date(isoDate: string): boolean {
  return isoDate >= '2027-01-01' && isoDate <= '2027-06-30';
}

/** Finds the non-spring-2027 statutory rule matching `(state, schedule)`, if any. */
export function nonSpring2027RuleFor(
  state: string,
  schedule: string | null,
): NonSpring2027CycleRule | null {
  if (schedule === null) return null;
  const upper = state.toUpperCase();
  return (
    NON_SPRING_2027_LOCAL_CYCLES.find(
      (rule) => rule.state === upper && rule.schedules.includes(schedule),
    ) ?? null
  );
}

export type ResolvedLocalNextVote = {
  readonly nextVoteDate: string | null;
  readonly dateStatus: 'scheduled' | 'day_not_known';
  readonly inSpring2027Queue: boolean;
  /**
   * Concrete seats up from statutory stagger or whole-board rules; always `null` when a board is
   * elected in part without a statutory seat-level split (never fabricated from an average share).
   */
  readonly seatsUp: number | null;
  readonly source: 'regular_schedule' | 'vacancy_special_election' | 'day_not_known';
};

/**
 * Resolves an office's next vote after `today` from its state rules and template metadata.
 * - Uses `officeContests` and `nextScheduledContests` directly so no seat count or vote year is
 *   ever guessed from a board-level average.
 * - Allows a verified vacancy/special election date to place the office on the calendar for that
 *   vacancy vote without altering the regular cycle.
 */
export function resolveLocalNextVote(input: {
  readonly ref: OfficeRefRow;
  readonly state: string;
  readonly rules: StateRules;
  readonly today: string;
  /** Verified special/vacancy election date from an official order, if one exists. */
  readonly specialElectionDate?: string | null;
}): ResolvedLocalNextVote {
  const { ref, state, rules, today, specialElectionDate } = input;

  if (specialElectionDate != null && specialElectionDate >= today) {
    return {
      nextVoteDate: specialElectionDate,
      dateStatus: 'scheduled',
      inSpring2027Queue: isSpring2027Date(specialElectionDate),
      seatsUp: ref.seats === 1 ? 1 : null,
      source: 'vacancy_special_election',
    };
  }

  const windowResult = officeContests(ref, state, rules, today);
  let next = nextElecting(windowResult.contests, today);
  if (next === null && !windowResult.yearsUnknown && ref.schedule !== null) {
    const beyond = nextScheduledContests(ref, state, rules, today);
    next = nextElecting(beyond, today);
  }

  if (next === null) {
    return {
      nextVoteDate: null,
      dateStatus: 'day_not_known',
      inSpring2027Queue: false,
      seatsUp: null,
      source: 'day_not_known',
    };
  }

  // Enforce the seat-level fact rule: a board elected in part without seat-level stagger groups
  // must keep seatsUp as null rather than fabricating a count from an average.
  const seatsUp = ref.elected_in_part === true && ref.stagger.length === 0 ? null : next.seatsUp;

  return {
    nextVoteDate: next.date,
    dateStatus: 'scheduled',
    inSpring2027Queue: isSpring2027Date(next.date),
    seatsUp,
    source: 'regular_schedule',
  };
}

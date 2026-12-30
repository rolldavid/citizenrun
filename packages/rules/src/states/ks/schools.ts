// Kansas's school and education boards (D-950, D-951). The board of education of a unified school
// district and the board of trustees of a community college are elected at nonpartisan elections in
// November of odd-numbered years, with a primary on the first Tuesday in August where more than three
// candidates file for a position (K.S.A. 25-2010, 25-2021, 71-1413, 71-1415). Candidates file with the
// county election officer by 12 noon on June 1, moved to the next day that is not a Saturday, Sunday
// or holiday (K.S.A. 25-21a03(b)). The ten members of the State Board of Education are elected by
// member district at the partisan state elections of even-numbered years, the odd-numbered positions
// in the years after 1970 that are a multiple of four from it and the even-numbered positions in the
// others (K.S.A. 25-1906(b)); candidates file with the Secretary of State (K.S.A. 25-1903).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { ksCountyCertification } from '../statutory-certification.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayOnOrAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { affidavitPlan } from './write-in-plan.ts';

const STATE = 'KS';

/** Unified school district boards of education: the odd-year August primary and November general. */
export const KS_SCHOOL_BOARD = 'ks_school_board';
/** Community college boards of trustees: the same odd-year elections under the community college election act. */
export const KS_SCHOOL_COLLEGE = 'ks_school_college';
/** The State Board of Education's member districts: the even-year party primaries and general election. */
export const KS_SCHOOL_STATE_BOARD = 'ks_school_state_board';
/** A school board or trustee candidate's declaration with its fee, or a nomination petition. */
export const KS_SCHOOL_NONPARTISAN = 'ks_school_nonpartisan';
/** A State Board of Education candidate: a party's primary candidate, an independent or a write-in. */
export const KS_SCHOOL_STATE_PARTISAN = 'ks_school_state_partisan';

const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters';
const S25_101 = `${REVISOR}/ch25/025_001_0001.html`;
const S25_203 = `${REVISOR}/ch25/025_002_0003.html`;
const S25_205 = `${REVISOR}/ch25/025_002_0005.html`;
const S25_303 = `${REVISOR}/ch25/025_003_0003.html`;
const S25_305 = `${REVISOR}/ch25/025_003_0005.html`;
const S25_306A = `${REVISOR}/ch25/025_003_0006a.html`;
const S25_1903 = `${REVISOR}/ch25/025_019_0003.html`;
const S25_1906 = `${REVISOR}/ch25/025_019_0006.html`;
const S25_2007 = `${REVISOR}/ch25/025_020_0007.html`;
const S25_2010 = `${REVISOR}/ch25/025_020_0010.html`;
const S25_2020 = `${REVISOR}/ch25/025_020_0020.html`;
const S25_21A03 = `${REVISOR}/ch25/025_021a_0003.html`;
const S25_3205 = `${REVISOR}/ch25/025_032_0005.html`;
const S25_3206 = `${REVISOR}/ch25/025_032_0006.html`;
const S25_4144 = `${REVISOR}/ch25/025_041_0044.html`;
const S71_1413 = `${REVISOR}/ch71/071_014_0013.html`;
const S71_1414 = `${REVISOR}/ch71/071_014_0014.html`;
const GUIDE_2022 = 'https://sos.ks.gov/Pubs/Elections/Guides/Become-Candidate.pdf';
const RELEASE_2022 =
  'https://sos.ks.gov/media/press-releases/2022/05-16-22-new-candidate-filing-deadline-for-the-2022-elections.html';

/**
 * The first year of the odd-year November school and community college elections: the help Kansas
 * vote act (L. 2015, ch. 88) moved them from the spring from 2017 on (K.S.A. 25-21a01(a)).
 */
const LOCAL_FROM: IsoDate = '2017-01-01';
const LOCAL_FIRST_YEAR = 2017;
/** The first year this part's State Board of Education rules are fixtured and its parties read. */
const STATE_FROM: IsoDate = '2022-01-01';
const STATE_FIRST_YEAR = 2022;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's holidays of `year` and the next, as one calendar of `year`. */
function calendarFor(year: number, holidays: StateHolidays): HolidayCalendar {
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** A June day of `year`, moved to the next day that is not a Saturday, Sunday or holiday. */
function juneDeadline(year: number, day: number, holidays: StateHolidays): IsoDate {
  const date = `${String(year)}-06-${String(day).padStart(2, '0')}`;
  return roll(date, 'next_business_day', calendarFor(year, holidays));
}

/** The first Tuesday in August. */
function augustPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 1);
}

/** The fourth Monday preceding an election day. */
function fourthMondayBefore(election: IsoDate): IsoDate {
  return daysBefore(firstWeekdayOnOrAfter(daysBefore(election, 6), MONDAY), 21);
}

// ---------------------------------------------------------------------------------------------
// The odd-year school and community college elections.

const BOARD_GENERAL = cite(
  'K.S.A. 25-2010',
  S25_2010,
  'Board member general elections shall be held on the Tuesday following the first Monday in November of odd-numbered years. A primary election shall be held on the first Tuesday in August of odd-numbered years.',
  LOCAL_FROM,
);
const BOARD_PRIMARY = cite(
  'K.S.A. 25-2010; 25-2021',
  S25_2010,
  'A primary election shall be held on the first Tuesday in August of odd-numbered years.',
  LOCAL_FROM,
);
const COLLEGE_GENERAL = cite(
  'K.S.A. 71-1413(a)',
  S71_1413,
  'General community college elections shall be held on the Tuesday following the first Monday in November of each odd-numbered year.',
  LOCAL_FROM,
);
const COLLEGE_PRIMARY = cite(
  'K.S.A. 71-1413(b); 71-1415',
  S71_1413,
  'Any primary community college election shall be held on the first Tuesday of August of each odd-numbered year in accordance with K.S.A. 25-205',
  LOCAL_FROM,
);

function localContests(year: number, primary: Citation, general: Citation): readonly ContestOut[] {
  if (year < LOCAL_FIRST_YEAR || year % 2 === 0) {
    return [];
  }
  // The primary narrows the field to two candidates a position and elects no one (§ 25-2021).
  return [
    {
      date: augustPrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: primary,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

const LOCAL_DEADLINE = cite(
  'K.S.A. 25-21a03(b)',
  S25_21A03,
  'The declarations for any municipality shall be filed with the county election officer not later than 12 noon, June 1, prior to the primary election in both even-numbered and odd-numbered years, or if such date falls on a Saturday, Sunday or holiday, then before 12 noon of the next day that is not a Saturday, Sunday or holiday.',
  LOCAL_FROM,
);

type LocalFiling = {
  readonly fee: Citation;
  readonly petition: Citation;
  readonly where: Computed<string>;
  readonly withdrawal: Citation;
};

const BOARD_FILING: LocalFiling = {
  fee: cite(
    'K.S.A. 25-2020(b)(1)(B)',
    S25_2020,
    'Any person who is an elector in the unified school district may become a candidate for board member by filing with the county election officer a declaration of intention to become such a candidate, and payment therewith of a filing fee in the amount of $20.',
    LOCAL_FROM,
  ),
  petition: cite(
    'K.S.A. 25-2020(b)(1)(A)',
    S25_2020,
    'Any person who is an elector of the school district may petition to be a candidate for board member. Any such person shall file with the county election officer a petition for such candidacy signed by not fewer than 50 electors residing in the school district.',
    LOCAL_FROM,
  ),
  where: computed(
    'the county election officer of the home county of the school district',
    cite(
      'K.S.A. 25-2010; 25-2007(b)',
      S25_2007,
      'The election commissioner of the home county of the school district if such county has an election commissioner;',
      LOCAL_FROM,
    ),
  ),
  withdrawal: cite(
    'K.S.A. 25-2020(c)(1)',
    S25_2020,
    'No candidate shall be permitted to withdraw from candidacy after the filing deadline',
    LOCAL_FROM,
  ),
};

const COLLEGE_FILING: LocalFiling = {
  fee: cite(
    'K.S.A. 71-1414(b)(2)',
    S71_1414,
    'Any person who is an elector of the college district may become a candidate for trustee by filing with the election officer a declaration of intent to be such a candidate, and payment therewith of a filing fee in the amount of $20.',
    LOCAL_FROM,
  ),
  petition: cite(
    'K.S.A. 71-1414(b)(1)',
    S71_1414,
    "Any person who is an elector of the college district may petition to be a candidate for trustee. Any such person shall file with the election officer a petition for such person's candidacy signed by not fewer than 50 electors residing in the college district.",
    LOCAL_FROM,
  ),
  where: computed(
    'the county election officer of the county in which the main campus of the college is located',
    cite(
      'K.S.A. 71-1413(a)',
      S71_1413,
      'Elections of trustees of community colleges shall be conducted by the county election officer of the county in which the main campus of the college is located.',
      LOCAL_FROM,
    ),
  ),
  withdrawal: cite(
    'K.S.A. 71-1414(c)(1)',
    S71_1414,
    'No candidate shall be permitted to withdraw from candidacy after the filing deadline',
    LOCAL_FROM,
  ),
};

/**
 * One filing puts a candidate on the August primary or, with three or fewer candidates for a
 * position, straight on the November ballot; the track is the primary's, as the county calendars
 * date it. The general takes no second filing, and the code asks no filing of a write-in candidate.
 */
function localTracks(
  contest: ContestRef,
  filing: LocalFiling,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    year < LOCAL_FIRST_YEAR ||
    year % 2 === 0 ||
    contest.kind !== 'primary' ||
    contest.date !== augustPrimary(year)
  ) {
    return [];
  }
  const closes = juneDeadline(year, 1, holidays);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(LOCAL_DEADLINE, '2026-12-24', [LOCAL_DEADLINE.citation]),
      closesOn: computed(closes, LOCAL_DEADLINE),
      closesTime: computed('12:00', LOCAL_DEADLINE),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'fixed', cents: 2_000 }, filing.fee),
      signatures: computed({ kind: 'none' }, filing.fee),
      alternatives: [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed({ kind: 'fixed', count: 50 }, filing.petition),
        },
      ],
      whereToFile: filing.where,
      withdrawalDeadline: computed(closes, filing.withdrawal),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The State Board of Education.

/** Each member's term, and so the years each position is elected (K.S.A. 25-1906). */
export const KS_SCHOOL_STATE_BOARD_TERMS = cite(
  'K.S.A. 25-1906(b), (c)',
  S25_1906,
  'Of the members of the state board elected in the year 1968, five (5) shall have terms ending on the second Monday in January in 1971, and five (5) shall have terms ending on the second Monday in January in 1973. Members elected to board member positions 1, 3, 5, 7 and 9 shall have the shorter terms and members elected to board member positions 2, 4, 6, 8 and 10 shall have the longer terms.',
  STATE_FROM,
);
/** The general elections that elect the odd-numbered positions: 1970 and every fourth year after. */
const ODD_POSITIONS_ANCHOR = 1970;
const STATE_BOARD_EVERY = 4;
const STATE_BOARD_KEY = /^state-board-of-education-district-(\d+)$/;

const STATE_GENERAL = cite(
  'K.S.A. 25-101(a)(5); 25-1902',
  S25_101,
  'On the Tuesday succeeding the first Monday in November of each even-numbered year, there shall be held a general election to elect officers as follows:',
  STATE_FROM,
);
const STATE_PRIMARY = cite(
  'K.S.A. 25-203; 25-1902',
  S25_203,
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  STATE_FROM,
);
/** The parties that nominate at the primary (K.S.A. 25-202): the Democratic and Republican parties. */
export const KS_SCHOOL_PRIMARY_PARTIES = cite(
  'K.S.A. 25-202; Kansas Secretary of State, How to Become a Candidate (2022)',
  GUIDE_2022,
  'Democratic and Republican candidates must run in the primary election to secure their party’s nomination. Candidates of other recognized Kansas political parties (currently Libertarian) do not run in the primary and are nominated for the general election by party caucus or convention.',
  STATE_FROM,
);
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function positionOf(templateKey: string): number | null {
  const match = STATE_BOARD_KEY.exec(templateKey);
  return match === null ? null : Number(match[1]);
}

/** Whether the position's member is elected in `year`: odd positions in 1970 + 4k, even in 1972 + 4k. */
function stateBoardYear(position: number, year: number): boolean {
  const anchor = position % 2 === 1 ? ODD_POSITIONS_ANCHOR : ODD_POSITIONS_ANCHOR + 2;
  return year >= STATE_FIRST_YEAR && (year - anchor) % STATE_BOARD_EVERY === 0;
}

function stateBoardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const position = positionOf(office.templateKey);
  // A key that names no position has no cited years (D-923).
  if (position === null || position < 1 || position > 10 || !stateBoardYear(position, year)) {
    return [];
  }
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: augustPrimary(year),
      kind: 'primary',
      party,
      dateCitation: STATE_PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: STATE_GENERAL,
      electsOutright: false,
    },
  ];
}

const STATE_DEADLINE = cite(
  'K.S.A. 25-1903(b)',
  S25_1903,
  'Any such petition or declaration of intention filed by a candidate to run in the primary election held in accordance with K.S.A. 25-203 , and amendments thereto, shall be filed no later than 12:00 p.m., June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12:00 p.m. of the next following day that is not a Saturday, Sunday or a holiday.',
  STATE_FROM,
);
const LATE_REAPPORTIONMENT_DEADLINE = cite(
  'K.S.A. 25-205(h)(2); Kansas Secretary of State, press release of May 16, 2022',
  RELEASE_2022,
  'Because new boundary lines were not defined and districts were not established by May 10, 2022, in the manner prescribed by state law, the filing deadline for the following races will be noon on June 10, 2022, pursuant to state law: United States House of Representatives, Kansas House of Representatives, and State Board of Education.',
  STATE_FROM,
  '2022-12-31',
);
const LATE_REAPPORTIONMENT_PETITION = cite(
  'K.S.A. 25-205(g)(2)(B)',
  S25_205,
  'If new boundary lines are defined and districts established in the manner prescribed by law on or after May 11, nomination petitions for nomination to the following offices shall be signed by registered voters of the party designated in the district equal in number to not less than the following: … (B) for the office of member of the state board of education 300 registered voters;',
  STATE_FROM,
  '2022-12-31',
);
/**
 * The reapportionment years whose member districts were established after May 10, which move the
 * deadline to 12 noon on June 10 (K.S.A. 25-205(h)(2)). 2022 is the only one in reach; a later
 * reapportionment year enters here only from the Secretary of State's notice of it.
 */
const LATE_REAPPORTIONMENT_YEARS: ReadonlySet<number> = new Set([2022]);

const STATE_FEE = cite(
  'K.S.A. 25-1903(a)(2)',
  S25_1903,
  'Any person who is an elector of any board member district may become a candidate for member of the state board from the board member district in which such candidate resides by filing in the office of the secretary of state a declaration of intent to be such a candidate and payment of a filing fee in the amount of $25.',
  STATE_FROM,
);
const STATE_PETITION = cite(
  'K.S.A. 25-1903(a)(1)',
  S25_1903,
  'Any such person shall file with the secretary of state a petition for the candidacy of such person signed by not fewer than 200 electors residing in such board member district.',
  STATE_FROM,
);
const STATE_WHERE = computed(
  'the Secretary of State',
  cite(
    'K.S.A. 25-1903(a)',
    S25_1903,
    'by filing in the office of the secretary of state a declaration of intent to be such a candidate',
    STATE_FROM,
  ),
);
const STATE_WITHDRAWAL = cite(
  'K.S.A. 25-306a',
  S25_306A,
  'filed with the secretary of state in the case of national and state offices or with the county election officer in the case of county and township offices not later than 12:00 noon, on the day fixed for the deadline for filing of a petition for nomination or the declaration of intent to become a candidate in accordance with K.S.A. 25-205',
  STATE_FROM,
);
const INDEPENDENT_DEADLINE = cite(
  'K.S.A. 25-1903(b)',
  S25_1903,
  'Any such petition or declaration of intention filed by an independent candidate for the office of state board member shall be filed no later than 12:00 p.m. on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203',
  STATE_FROM,
);
const INDEPENDENT_SIGNATURES = cite(
  'K.S.A. 25-303(d)',
  S25_303,
  'Independent nominations of candidates for offices to be filled by the voters of a county, district or other division less than a state may be made by nomination petitions signed by voters equal in number to not less than 4% of the current total of qualified voters of such county, district or other division',
  STATE_FROM,
);
const INDEPENDENT_WHERE = computed(
  'the Secretary of State',
  cite(
    'K.S.A. 25-305(b)',
    S25_305,
    'Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer',
    STATE_FROM,
  ),
);
const WRITE_IN_DEADLINE = cite(
  'K.S.A. 25-305(g)',
  S25_305,
  'An affidavit of write-in candidacy for members of the state house of representatives, state senate or members of the state board of education shall be filed with the secretary of state not later than 12:00 noon on the fourth Monday preceding the election at which the write-in candidate seeks nomination or election.',
  STATE_FROM,
);
const WRITE_IN_WHERE = computed('the Secretary of State', WRITE_IN_DEADLINE);

function emptyTrack(
  track: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

const STATE_NOMINATION_WITHDRAWAL = cite(
  'K.S.A. 25-306b(a)',
  `${REVISOR}/ch25/025_003_0006b.html`,
  'Except as provided by this section, no person who has been nominated by any means for any national, state, county or township office may be withdrawn from nomination after the day of the primary election.',
  STATE_FROM,
);

function partyPrimaryTrack(year: number, holidays: StateHolidays): TrackOut {
  const late = LATE_REAPPORTIONMENT_YEARS.has(year);
  const deadline = late ? LATE_REAPPORTIONMENT_DEADLINE : STATE_DEADLINE;
  const closes = juneDeadline(year, late ? 10 : 1, holidays);
  return {
    ...emptyTrack('party_primary', computed(closes, deadline)),
    closesTime: computed('12:00', deadline),
    fee: computed({ kind: 'fixed', cents: 2_500 }, STATE_FEE),
    signatures: computed({ kind: 'none' }, STATE_FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: late
          ? computed({ kind: 'fixed', count: 300 }, LATE_REAPPORTIONMENT_PETITION)
          : computed({ kind: 'fixed', count: 200 }, STATE_PETITION),
      },
    ],
    whereToFile: STATE_WHERE,
    withdrawalDeadline: computed(closes, STATE_WITHDRAWAL),
  };
}

function independentTrack(year: number): TrackOut {
  // The Monday preceding the first Tuesday of August: always a Monday from July 31 to August 6.
  const closes = addDays(augustPrimary(year), -1);
  return {
    ...emptyTrack('independent', computed(closes, INDEPENDENT_DEADLINE)),
    closesTime: computed('12:00', INDEPENDENT_DEADLINE),
    fee: computed({ kind: 'none' }, INDEPENDENT_DEADLINE),
    // A district's 4% is capped at 5,000 and floored at 25 signers (§ 25-303(d)).
    signatures: computed({ kind: 'percent_of_registered', percent: 4 }, INDEPENDENT_SIGNATURES),
    whereToFile: INDEPENDENT_WHERE,
    withdrawalDeadline: computed(augustPrimary(year), STATE_NOMINATION_WITHDRAWAL),
  };
}

function writeInTrack(election: IsoDate): TrackOut {
  return {
    ...emptyTrack('write_in', computed(fourthMondayBefore(election), WRITE_IN_DEADLINE)),
    closesTime: computed('12:00', WRITE_IN_DEADLINE),
    fee: computed({ kind: 'none' }, WRITE_IN_DEADLINE),
    signatures: computed({ kind: 'none' }, WRITE_IN_DEADLINE),
    whereToFile: WRITE_IN_WHERE,
  };
}

function stateBoardTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  const position = positionOf(office.templateKey);
  if (position === null || !stateBoardYear(position, year)) {
    return [];
  }
  if (contest.kind === 'primary' && contest.date === augustPrimary(year)) {
    return [partyPrimaryTrack(year, holidays), writeInTrack(contest.date)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [independentTrack(year), writeInTrack(contest.date)];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Certification: the state board of canvassers' last day (K.S.A. 25-3205, 25-3206).

const PRIMARY_CANVASS = cite(
  'K.S.A. 25-3205(a)',
  S25_3205,
  'The meeting shall be called not later than September 1 next following the election, except when the date falls on Sunday, then not later than the next following day which is not a legal holiday',
  STATE_FROM,
);
const GENERAL_CANVASS = cite(
  'K.S.A. 25-3206(b)',
  S25_3206,
  'In the case of general elections, the meeting shall be called not later than December 1 next following the election, except when the date falls on Sunday, then not later than the following day',
  STATE_FROM,
);

function certification(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== KS_SCHOOL_STATE_BOARD) {
    // K.S.A. 25-3104 covers every election canvassed by the county board: 13 days after the vote.
    return ksCountyCertification(contest);
  }
  const year = yearOf(contest.date);
  if (contest.kind === 'primary') {
    const day = `${String(year)}-09-01`;
    if (weekdayOf(day) !== SUNDAY) {
      return computed(day, PRIMARY_CANVASS);
    }
    // The next day that is not a legal holiday: a Monday Labor Day moves it to the Tuesday.
    const next = roll(addDays(day, 1), 'next_business_day', calendarFor(year, holidays));
    return computed(next, PRIMARY_CANVASS);
  }
  if (contest.kind === 'general') {
    const day = `${String(year)}-12-01`;
    return computed(weekdayOf(day) === SUNDAY ? addDays(day, 1) : day, GENERAL_CANVASS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;
type StepChange = { readonly note: Citation; readonly anchor?: RunPlanTemplateStep['anchor'] };

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * The generic steps in the generic order, with a note on the steps the given sections set, and
 * `register_committee` directly after `prepare_declaration` when a committee rule is given.
 */
function plan(
  validFrom: IsoDate,
  changes: Partial<Record<RunPlanTemplateStep['id'], StepChange>>,
  committee: Citation | null,
): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const change = changes[step.id];
    steps.push({
      ...step,
      formKinds: [...step.formKinds],
      anchor: change?.anchor ?? step.anchor,
      note: change === undefined ? null : noteOf(change.note),
    });
    if (step.id === 'prepare_declaration' && committee !== null) {
      steps.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: noteOf(committee),
      });
    }
  }
  return {
    state: STATE,
    validFrom,
    steps,
    // No section read sets a notary's fee every filer pays, requires a paid notice or names
    // campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A petition takes the place of the declaration and fee, so it is due when filing closes. */
function localPlan(filing: LocalFiling): RunPlanTemplate {
  return plan(
    LOCAL_FROM,
    {
      collect_signatures: { note: filing.petition, anchor: 'closes_on' },
      prepare_declaration: { note: LOCAL_DEADLINE },
      pay_filing_fee: { note: filing.fee },
      file_paperwork: { note: LOCAL_DEADLINE },
    },
    null,
  );
}

const BOARD_PLAN = localPlan(BOARD_FILING);
const COLLEGE_PLAN = localPlan(COLLEGE_FILING);

const COMMITTEE = cite(
  'K.S.A. 25-4144',
  S25_4144,
  'Not later than 10 days after becoming a candidate, every candidate shall appoint a treasurer or in lieu thereof shall appoint a candidate committee.',
  STATE_FROM,
);

const PARTY_PRIMARY_PLAN = plan(
  STATE_FROM,
  {
    collect_signatures: { note: STATE_DEADLINE, anchor: 'closes_on' },
    prepare_declaration: { note: STATE_FEE },
    pay_filing_fee: { note: STATE_FEE },
    file_paperwork: { note: STATE_DEADLINE },
  },
  COMMITTEE,
);

/** An independent files the nomination petition alone, by the Monday before the primary. */
const INDEPENDENT_PLAN = plan(
  STATE_FROM,
  {
    collect_signatures: { note: INDEPENDENT_DEADLINE, anchor: 'closes_on' },
    file_paperwork: { note: INDEPENDENT_DEADLINE },
  },
  COMMITTEE,
);

const SCHOOL_BOARD = 'school-board';
const COLLEGE_BOARD = 'community-college-board';
const STATE_EDUCATION_BOARD = 'state-education-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === SCHOOL_BOARD && track === 'nonpartisan' && on >= LOCAL_FROM) {
    return BOARD_PLAN;
  }
  if (officeTypeId === COLLEGE_BOARD && track === 'nonpartisan' && on >= LOCAL_FROM) {
    return COLLEGE_PLAN;
  }
  if (officeTypeId === STATE_EDUCATION_BOARD && on >= STATE_FROM) {
    if (track === 'write_in') return affidavitPlan(on, WRITE_IN_DEADLINE);
    if (track === 'party_primary') {
      return PARTY_PRIMARY_PLAN;
    }
    if (track === 'independent') {
      return INDEPENDENT_PLAN;
    }
  }
  return null;
}

export const ksSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [KS_SCHOOL_BOARD, KS_SCHOOL_COLLEGE, KS_SCHOOL_STATE_BOARD],
  trackSets: [KS_SCHOOL_NONPARTISAN, KS_SCHOOL_STATE_PARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD, COLLEGE_BOARD, STATE_EDUCATION_BOARD],
  contests: ({ office, year }) => {
    switch (office.schedule) {
      case KS_SCHOOL_BOARD:
        return localContests(year, BOARD_PRIMARY, BOARD_GENERAL);
      case KS_SCHOOL_COLLEGE:
        return localContests(year, COLLEGE_PRIMARY, COLLEGE_GENERAL);
      case KS_SCHOOL_STATE_BOARD:
        return stateBoardContests(office, year);
      default:
        throw new RangeError(`ks schools: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === KS_SCHOOL_NONPARTISAN) {
      return localTracks(
        contest,
        office.schedule === KS_SCHOOL_COLLEGE ? COLLEGE_FILING : BOARD_FILING,
        holidays,
      );
    }
    if (office.trackSet === KS_SCHOOL_STATE_PARTISAN) {
      return stateBoardTracks(office, contest, holidays);
    }
    throw new RangeError(`ks schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office, contest }, holidays) => certification(office, contest, holidays),
  runPlan: schoolRunPlan,
};

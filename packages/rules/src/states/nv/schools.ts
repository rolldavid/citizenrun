// Nevada's school and education boards (D-950): the county school districts' boards of trustees,
// the State Board of Education's four elected members and the Board of Regents, all school offices
// the Election Code makes nonpartisan (NRS 293.103, 293.195). Their candidates are nominated at the
// primary on the second Tuesday in June of each even-numbered year (NRS 293.175) and elected at the
// general election (NRS 293.12755); a candidate who wins a majority at the primary, or is unopposed
// and receives a vote, is declared elected there (NRS 293.260(3)(b), (5)(b)), so the primary can
// elect (D-329). Every candidate files a declaration of candidacy in the March period of NRS
// 293.177(1)(b) and may withdraw within 7 working days after it closes (NRS 293.202). Nevada
// forbids write-in votes (NRS 293.270(2)), so no track is a write-in track. Each rule answers only
// for contests from 2022, the first year fixtured: an earlier contest gets no output (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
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

const STATE = 'NV';

/** The county school districts' boards of trustees: each even year's primary and general. */
export const NV_SCHOOL_TRUSTEE = 'nv_school_trustee';
/** The State Board of Education's elected members, one for each congressional district. */
export const NV_SCHOOL_STATE_BOARD = 'nv_school_state_board';
/** The Board of Regents, by district. */
export const NV_SCHOOL_REGENTS = 'nv_school_regents';
/** The nonpartisan declaration of candidacy in the March filing period. */
export const NV_SCHOOL_NONPARTISAN = 'nv_school_nonpartisan';

const NRS_293 = 'https://www.leg.state.nv.us/NRS/NRS-293.html';
const NRS_386 = 'https://www.leg.state.nv.us/NRS/NRS-386.html';
const NRS_396 = 'https://www.leg.state.nv.us/NRS/NRS-396.html';
const CLARK_GUIDE_2026 =
  'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:87081077-a781-4f1b-a628-0865c869eaea/original/as/cg26.pdf';

/** The first contest this part gives: the 2022 primary, the first one fixtured. */
const FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Election days.

export const PRIMARY_DAY = cite(
  'NRS 293.175(1)',
  NRS_293,
  'The primary election must be held on the second Tuesday in June of each even-numbered year.',
);
export const GENERAL_DAY = cite(
  'NRS 293.12755',
  NRS_293,
  'A general election must be held throughout the State on the first Tuesday after the first Monday of November in each even-numbered year.',
);

/** The Board of Regents' thirteen districts and their years, in the text in force to 2029-01-01. */
export const REGENTS_YEARS_13 = cite(
  'NRS 396.040(2) [Effective through January 1, 2029.]',
  NRS_396,
  '(a) At the general election in 2002, and every 6 years thereafter, one member of the Board of Regents must be elected from districts 2, 3, 5 and 10. (b) At the general election in 2004, and every 6 years thereafter, one member of the Board of Regents must be elected from districts 6, 7, 8, 11 and 13. (c) At the general election in 2006, and every 6 years thereafter, one member of the Board of Regents must be elected from districts 1, 4, 9 and 12.',
  FROM,
  '2027-12-31',
);
/** The nine districts of the text effective 2029-01-02, which elects its first members in 2028. */
export const REGENTS_YEARS_9 = cite(
  'NRS 396.040(2) [Effective January 2, 2029.]',
  NRS_396,
  '(a) At the general election in 2028, and every 4 years thereafter, one member of the Board of Regents must be elected from districts 1, 4, 6, 7 and 9. (b) At the general election in 2030, and every 4 years thereafter, one member of the Board of Regents must be elected from districts 2, 3, 5 and 8.',
  '2028-01-01',
);

const PRIMARY_ELECTS = true; // NRS 293.260(3)(b), (5)(b): a nonpartisan primary can elect.

export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function isElectionYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_YEAR && year % 2 === 0;
}

function primaryAndGeneral(year: number): readonly ContestOut[] {
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: PRIMARY_ELECTS,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Which seats are up.

const STATE_BOARD_KEY = /^state-board-of-education-district-([1-4])$/;
const REGENTS_KEY = /^board-of-regents-district-(\d+)$/;

/**
 * The State Board of Education's four elected seats, each a four-year term (NRS 385.021(7)(a)),
 * were all elected at the 2024 general election: Clark County's 2024 candidate guide lists
 * Districts 1 and 3 and its list of 2024 winners District 4, and Washoe County's officials page
 * gives District 2's member a term from 2025-01-06 (D-923: the cycle of a key no statute dates).
 */
const STATE_BOARD_FIRST = 2024;
const STATE_BOARD_EVERY = 4;

export function stateBoardDistrict(templateKey: string): number | null {
  const match = STATE_BOARD_KEY.exec(templateKey);
  return match === null ? null : Number(match[1]);
}

function stateBoardElectedIn(year: number): boolean {
  return year >= STATE_BOARD_FIRST && (year - STATE_BOARD_FIRST) % STATE_BOARD_EVERY === 0;
}

const REGENTS_13: Readonly<Record<number, number>> = {
  // district: the first year of its six-year cycle (NRS 396.040(2), text to 2029-01-01)
  1: 2006,
  2: 2002,
  3: 2002,
  4: 2006,
  5: 2002,
  6: 2004,
  7: 2004,
  8: 2004,
  9: 2006,
  10: 2002,
  11: 2004,
  12: 2006,
  13: 2004,
};
const REGENTS_9: Readonly<Record<number, number>> = {
  // district: the first year of its four-year cycle (NRS 396.040(2), text from 2029-01-02)
  1: 2028,
  2: 2030,
  3: 2030,
  4: 2028,
  5: 2030,
  6: 2028,
  7: 2028,
  8: 2030,
  9: 2028,
};
const REGENTS_NINE_FROM = 2028;

export function regentsDistrict(templateKey: string): number | null {
  const match = REGENTS_KEY.exec(templateKey);
  const n = match === null ? NaN : Number(match[1]);
  return Number.isInteger(n) && REGENTS_13[n] !== undefined ? n : null;
}

/** The citation that elects `district` in `year`, or null when the district is not elected then. */
function regentsCitation(district: number, year: number): Citation | null {
  if (year < REGENTS_NINE_FROM) {
    const first = REGENTS_13[district];
    return first !== undefined && (year - first) % 6 === 0 ? REGENTS_YEARS_13 : null;
  }
  const first = REGENTS_9[district];
  return first !== undefined && year >= first && (year - first) % 4 === 0 ? REGENTS_YEARS_9 : null;
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isElectionYear(year)) {
    return [];
  }
  switch (office.schedule) {
    case NV_SCHOOL_TRUSTEE:
      return primaryAndGeneral(year);
    case NV_SCHOOL_STATE_BOARD:
      return stateBoardDistrict(office.templateKey) !== null && stateBoardElectedIn(year)
        ? primaryAndGeneral(year)
        : [];
    case NV_SCHOOL_REGENTS: {
      const district = regentsDistrict(office.templateKey);
      if (district === null || regentsCitation(district, year) === null) {
        return [];
      }
      // The years come from NRS 396.040(2); the dates from NRS 293.175(1) and 293.12755.
      return primaryAndGeneral(year);
    }
    default:
      throw new RangeError(`nv schools: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The March filing period (NRS 293.177(1)(b)) and the withdrawal deadline (NRS 293.202).

export const FILING_PERIOD = cite(
  'NRS 293.177(1)(b)',
  NRS_293,
  'For all other candidates, the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
);
export const NO_PETITION = cite(
  'NRS 293.177(1)',
  NRS_293,
  'a name may not be printed on a ballot to be used at a primary election unless the person named has filed a declaration of candidacy with the appropriate filing officer and paid the filing fee required by NRS 293.193',
);
export const WITHDRAWAL = cite(
  'NRS 293.202(1)',
  NRS_293,
  'A withdrawal of candidacy for office must be in writing and must be presented by the candidate in person, within 7 days, excluding Saturdays, Sundays and holidays, after the last day for filing, to the officer whose duty it is to receive filings for candidacy for that office.',
);
const WITHDRAWAL_WORKING_DAYS = 7;

export const TRUSTEE_FILING_OFFICER = cite(
  'NRS 386.250(2)',
  NRS_386,
  'File a declaration of candidacy, as defined in NRS 293.0455, with the county clerk of the county whose boundaries are conterminous with the boundaries of the county school district.',
);
export const STATE_FILING_OFFICER = cite(
  'NRS 293.185',
  NRS_293,
  '1. For United States Senator, Representative in Congress, statewide offices, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising more than one county, and all other offices whose districts comprise more than one county, with the Secretary of State. 2. For Representative in Congress and district offices voted for wholly within one county, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising but one or part of one county, county and township officers, with the county clerk.',
);

/** The 2026 fees as Clark County's 2026 candidate guide states them under NRS 293.193. */
const FEES_FROM: IsoDate = '2026-01-01';
export const TRUSTEE_FEE_2026 = cite(
  'NRS 293.193',
  CLARK_GUIDE_2026,
  '$30 in cash, cashier’s check or certified check, no personal checks (NRS 293.193)',
  FEES_FROM,
);
export const REGENTS_FEE_2026 = cite(
  'NRS 293.193(2)',
  CLARK_GUIDE_2026,
  'NO FEE—office has no compensation (NRS 293.193(2))',
  FEES_FROM,
);
/** State Board of Education members are compensated state officers (NRS 293.109, NRS 385.050). */
export const STATE_BOARD_FEE = cite(
  'NRS 293.193(1)',
  NRS_293,
  'Any state office, other than Governor or justice of the Supreme Court....... 200',
);
const TRUSTEE_FEE_CENTS = 3000;
const STATE_BOARD_FEE_CENTS = 20_000;

/** The first Monday in March of `year`: the filing period opens (NRS 293.177(1)(b)). */
export function filingOpens(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, MONDAY, 1);
}

/** The second Friday after the first Monday in March: the filing period closes at 5 p.m. */
export function filingCloses(year: number): IsoDate {
  return addDays(filingOpens(year), 4 + 7);
}

/** The seventh day after `lastDay`, Saturdays, Sundays and holidays excluded (NRS 293.202(1)). */
export function withdrawalDeadline(lastDay: IsoDate, holidays: StateHolidays): IsoDate {
  let date = lastDay;
  let counted = 0;
  while (counted < WITHDRAWAL_WORKING_DAYS) {
    date = addDays(date, 1);
    if (isBusinessDay(date, holidays(Number(date.slice(0, 4))))) {
      counted += 1;
    }
  }
  return date;
}

function feeFor(office: OfficeRef, contestDate: IsoDate): TrackOut['fee'] {
  if (office.officeTypeId === 'state-education-board') {
    return computed({ kind: 'fixed', cents: STATE_BOARD_FEE_CENTS }, STATE_BOARD_FEE);
  }
  if (contestDate < FEES_FROM) {
    return null;
  }
  if (office.officeTypeId === 'school-board') {
    return computed({ kind: 'fixed', cents: TRUSTEE_FEE_CENTS }, TRUSTEE_FEE_2026);
  }
  if (office.officeTypeId === 'university-regent') {
    return computed({ kind: 'none' }, REGENTS_FEE_2026);
  }
  return null;
}

function whereToFile(office: OfficeRef): TrackOut['whereToFile'] {
  return office.officeTypeId === 'school-board'
    ? computed(
        'the county clerk of the county whose boundaries are conterminous with the school district',
        TRUSTEE_FILING_OFFICER,
      )
    : computed(
        'the Secretary of State for a district of more than one county; otherwise the county clerk',
        STATE_FILING_OFFICER,
      );
}

function filingTracksFor(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== NV_SCHOOL_NONPARTISAN) {
    throw new RangeError(`nv schools: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  // The declaration is filed once, in March, for the primary; the general takes no filing.
  if (contest.kind !== 'primary' || !isElectionYear(year) || contest.date !== primaryDate(year)) {
    return [];
  }
  const opens = filingOpens(year);
  const closes = filingCloses(year);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, FILING_PERIOD),
      closesOn: computed(closes, FILING_PERIOD),
      closesTime: computed('17:00', FILING_PERIOD),
      petitionOpens: null,
      petitionDue: null,
      fee: feeFor(office, contest.date),
      signatures: computed({ kind: 'none' }, NO_PETITION),
      alternatives: [],
      whereToFile: whereToFile(office),
      withdrawalDeadline: computed(withdrawalDeadline(closes, holidays), WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322).

export const COUNTY_CANVASS = cite(
  'NRS 293.387(1)',
  NRS_293,
  'As soon as the returns from all the precincts and districts in any county have been received by the board of county commissioners, the board shall meet and canvass the returns. The canvass must be completed on or before the 10th day following the election.',
);
const COUNTY_CANVASS_DAYS = 10;
export const STATE_CANVASS = cite(
  'NRS 293.395(2)',
  NRS_293,
  'On the fourth Tuesday of November after each general election, the justices of the Supreme Court, or a majority thereof, shall meet with the Secretary of State, and shall open and canvass the vote for the number of presidential electors to which this State may be entitled, United States Senator, Representative in Congress, members of the Legislature, state officers who are elected statewide or by district, district judges, or district officers whose districts include area in more than one county and for and against any question submitted.',
);

function certificationFor(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  const year = Number(contest.date.slice(0, 4));
  if (!isElectionYear(year)) {
    return null;
  }
  const regular =
    (contest.kind === 'primary' && contest.date === primaryDate(year)) ||
    (contest.kind === 'general' && contest.date === novemberElectionDay(year));
  if (!regular) {
    return null;
  }
  if (office.schedule === NV_SCHOOL_TRUSTEE) {
    return computed(addDays(contest.date, COUNTY_CANVASS_DAYS), COUNTY_CANVASS);
  }
  // A regent and a member of the State Board are state officers (NRS 293.109): the Supreme Court
  // canvasses their general election; no section read dates the compiling of their primary.
  if (contest.kind === 'general') {
    return computed(nthWeekdayOfMonth(year, 11, TUESDAY, 4), STATE_CANVASS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format).

/** The generic steps in the generic order, each with its generic anchor (03b section 4.14). */
function boardTemplate(): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
  }));
  return {
    state: STATE,
    validFrom: FROM,
    steps,
    // The declaration is sworn before a notary or another person authorized to administer an oath
    // (NRS 293.177(2)(b)); no section read sets that fee, a required notice or the use of campaign
    // funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const RUN_PLAN_TYPES: readonly string[] = [
  'school-board',
  'state-education-board',
  'university-regent',
];
const BOARD_TEMPLATE = boardTemplate();

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_TYPES.includes(officeTypeId) || on < FROM) {
    return null;
  }
  return track === 'nonpartisan' ? BOARD_TEMPLATE : null;
}

export const nvSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [NV_SCHOOL_TRUSTEE, NV_SCHOOL_STATE_BOARD, NV_SCHOOL_REGENTS],
  trackSets: [NV_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracksFor(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationFor(office, contest),
  runPlan: schoolRunPlan,
};

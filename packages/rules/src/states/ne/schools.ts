// Nebraska's school and education boards (D-950, D-951). Boards of Class I, II and III school
// districts and the community college boards of governors are nominated at the statewide primary
// and elected at the statewide general election; the Class V board's districts, the Board of
// Regents' districts and the State Board of Education's districts are elected in the years their
// sections name, read from the template key (D-894, D-923); the Class IV board is elected with its
// city's council at the general city election, whose dates no fixture yet reproduces, so its
// schedule gives no contest (D-330); educational service unit boards are elected at each even
// year's general election with no primary. Candidate filing forms for the primary are filed between
// January 5 and February 15 by incumbents and between January 5 and March 1 by others, and for the
// general election ballot alone between January 5 and July 15 by incumbents and between January 5
// and August 1 by others; a write-in affidavit by the second Friday before the election; a petition
// for the general election ballot by September 1. A deadline on a Saturday, Sunday or legal holiday
// moves to the next business day, and a filing is due by 5 p.m.
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
/** The text of 32-617 as Laws 2011, LB499 left it, before Laws 2024, LB287. */
const LB499 = 'https://nebraskalegislature.gov/FloorDocs/102/PDF/Slip/LB499.pdf';
/** The text of 32-617 as Laws 2024, LB287 left it, before Laws 2025, LB521. */
const LB287 = 'https://nebraskalegislature.gov/FloorDocs/108/PDF/Slip/LB287.pdf';

/** Boards of Class I, II and III districts and community college boards: every even year. */
export const NE_SCHOOL_BOARD = 'ne_school_board';
/** The Class V board: even-numbered districts and odd-numbered districts in alternate cycles. */
export const NE_SCHOOL_OMAHA = 'ne_school_omaha';
/** The Class IV board: elected with the city council at the general city election. */
export const NE_SCHOOL_LINCOLN = 'ne_school_lincoln';
/** The Board of Regents of the University of Nebraska: each district in its six-year cycle. */
export const NE_SCHOOL_REGENT = 'ne_school_regent';
/** The State Board of Education: each district in its four-year cycle. */
export const NE_SCHOOL_STATE_BOARD = 'ne_school_state_board';
/** Educational service unit boards: half the districts at each even year's general election. */
export const NE_SCHOOL_ESU = 'ne_school_esu';

/** Papers filed with the election commissioner or county clerk. */
export const NE_SCHOOL_NONPARTISAN = 'ne_school_nonpartisan';
/** Papers filed with the Secretary of State (offices elected in more than one county). */
export const NE_SCHOOL_STATE_NONPARTISAN = 'ne_school_state_nonpartisan';
/** The Class IV board's papers, which follow the city election. */
export const NE_SCHOOL_LINCOLN_TRACKS = 'ne_school_lincoln_city';
/** Papers for the general election ballot alone, filed with the Secretary of State. */
export const NE_SCHOOL_GENERAL_FILING = 'ne_school_general_filing';

/** The first election year this part answers: the first cycle of the January 5 opening. */
const FIRST_YEAR = 2022;
const VALID_FROM = '2022-01-01';
/**
 * Laws 2022, LB843, § 25 moved the first day of a write-in affidavit to January 5 during the 2022
 * cycle; the opening day is given from the 2023 contests on.
 */
const WRITE_IN_OPENING_FROM: IsoDate = '2023-01-01';
/**
 * Laws 2024, LB287 took effect when approved, 16 April 2024 (its section 82), and its section 33
 * is among the sections operative on that date (section 76).
 */
const LB287_FROM: IsoDate = '2024-04-16';
const BEFORE_LB287: IsoDate = '2024-04-15';
/**
 * Laws 2025, LB521, section 42 became operative three calendar months after the 2025 session
 * adjourned (its section 83), before the 2026 cycle; the version is chosen from that cycle's first
 * filing day, and no petition deadline falls between the two (D-330).
 */
const LB521_FROM: IsoDate = '2026-01-05';
const BEFORE_LB521: IsoDate = '2026-01-04';

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation,
    sourceUrl: `${STATUTE}${section}`,
    quote,
    validFrom,
    validTo,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DATE = cite(
  'Neb. Rev. Stat. 32-401',
  '32-401',
  'The statewide primary election shall be held on the first Tuesday after the second Monday in May in even-numbered years.',
);
const GENERAL_DATE = cite(
  'Neb. Rev. Stat. 32-403',
  '32-403',
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
);
const FIVE_PM = cite(
  'Neb. Rev. Stat. 32-206(3)',
  '32-206',
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
);
const INCUMBENT_WINDOW = cite(
  'Neb. Rev. Stat. 32-606(1)',
  '32-606',
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and February 15 prior to the date of the primary election.',
);
const OTHERS_WINDOW = cite(
  'Neb. Rev. Stat. 32-606(1)',
  '32-606',
  'All other candidates shall file for office between January 5 and March 1 prior to the date of the primary election.',
);
const GENERAL_INCUMBENT_WINDOW = cite(
  'Neb. Rev. Stat. 32-606(2)',
  '32-606',
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and July 15 prior to the date of the general election.',
);
const GENERAL_OTHERS_WINDOW = cite(
  'Neb. Rev. Stat. 32-606(2)',
  '32-606',
  'All other candidates shall file for office between January 5 and August 1 prior to the date of the general election.',
);
const WRITE_IN_DUE = cite(
  'Neb. Rev. Stat. 32-615(1)',
  '32-615',
  'no later than the second Friday prior to the election.',
);
const WRITE_IN_OPENS = cite(
  'Neb. Rev. Stat. 32-615(1)',
  '32-615',
  'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
  WRITE_IN_OPENING_FROM,
);

/** The petition for the nonpartisan general election ballot (32-617(1)), in each text since 2011. */
const PETITION_DUE: readonly Versioned<Citation>[] = [
  {
    validFrom: VALID_FROM,
    validTo: BEFORE_LB287,
    rule: {
      citation: 'Neb. Rev. Stat. 32-617(1) (as amended by Laws 2011, LB499, § 2)',
      sourceUrl: LB499,
      quote: 'Such petitions shall be filed by September 1 in the year of the general election.',
      validFrom: VALID_FROM,
      validTo: BEFORE_LB287,
    },
  },
  {
    validFrom: LB287_FROM,
    validTo: BEFORE_LB521,
    rule: {
      citation: 'Neb. Rev. Stat. 32-617(1) (as amended by Laws 2024, LB287, § 33)',
      sourceUrl: LB287,
      quote: 'Such petitions shall be filed by September 1 in the year of the general election',
      validFrom: LB287_FROM,
      validTo: BEFORE_LB521,
    },
  },
  {
    validFrom: LB521_FROM,
    validTo: null,
    rule: cite(
      'Neb. Rev. Stat. 32-617(1)',
      '32-617',
      'Except as provided in section 32-621, such petitions shall be filed by August 1 in the year of the general election for partisan offices and September 1 in the year of the general election for nonpartisan offices, and all signed petitions not filed with the filing officer by such date shall become invalid.',
      LB521_FROM,
    ),
  },
];

const WITH_COUNTY = cite(
  'Neb. Rev. Stat. 32-607(2)(b), (c)',
  '32-607',
  '(b) For officers elected within a county, in the office of the election commissioner or county clerk; (c) For officers in school districts which include land in adjoining counties, in the office of the election commissioner or county clerk of the county in which the greatest number of registered voters entitled to vote for the officers reside;',
);
const WITH_SECRETARY = cite(
  'Neb. Rev. Stat. 32-607(2)(a)',
  '32-607',
  'members of the boards of educational service units, members of governing boards of community colleges, and other offices filled by election held in more than one county, in the office of the Secretary of State;',
);
const NO_FEE_BOARDS = cite(
  'Neb. Rev. Stat. 32-608(4)',
  '32-608',
  'No filing fee shall be required for any candidate for membership on a school board, on the board of an educational service unit, on the board of governors of a community college area,',
);
const STATE_BOARD_FEE = cite(
  'Neb. Rev. Stat. 32-608(2)(d)',
  '32-608',
  '(d) For Regents of the University of Nebraska, members of the State Board of Education, and directors of metropolitan utilities districts, twenty-five dollars.',
);
const DECLINE_PRIMARY = cite(
  'Neb. Rev. Stat. 32-622(1)',
  '32-622',
  'If any person who has filed for elective office pursuant to subsection (1) of section 32-606 notifies the filing officer in writing duly acknowledged by March 1 before the primary election that he or she declines to be a candidate, the name shall not be printed on the primary election ballot, but no declination shall be effective after such date.',
);
const DECLINE_GENERAL = cite(
  'Neb. Rev. Stat. 32-622(2)',
  '32-622',
  '(2) If any person who has filed for elective office pursuant to subsection (2) of section 32-606 notifies the filing officer in writing duly acknowledged by August 1 before the general election that he or she declines to be a candidate, the name shall not be printed on the general election ballot, but no declination shall be effective after such date.',
);
const STATE_CANVASS = cite(
  'Neb. Rev. Stat. 32-1037',
  '32-1037',
  'The board of state canvassers shall meet at a location designated by the Secretary of State on the fourth Monday after each statewide primary and general election for the sole purpose of canvassing the votes cast for all officers and issues certified to the election commissioner or county clerk by the Secretary of State.',
);
const OMAHA_YEARS = cite(
  'Neb. Rev. Stat. 32-545(2)',
  '32-545',
  'In 2014, candidates for election to such board of education from even-numbered districts shall be nominated at the statewide primary election and elected at the statewide general election and shall take office on the first Monday in January 2015. In 2016, candidates for election to such board of education from odd-numbered districts shall be nominated at the statewide primary election and elected at the statewide general election',
);
const REGENT_YEARS = cite(
  'Neb. Rev. Stat. 32-510',
  '32-510',
  'One regent from district number one and one regent from district number two shall be elected at the statewide general election in 1996 and each six years thereafter. One regent from district number six and one regent from district number seven shall be elected at the statewide general election in 1992 and each six years thereafter. One regent from district number three, one regent from district number four, one regent from district number five, and one regent from district number eight shall be elected at the statewide general election in 1994 and each six years thereafter.',
);
const STATE_BOARD_YEARS = cite(
  'Neb. Rev. Stat. 32-511',
  '32-511',
  'One member from district number one, one member from district number two, one member from district number three, and one member from district number four shall be elected at the statewide general election in 1996 and each four years thereafter. One member from district number five, one member from district number six, one member from district number seven, and one member from district number eight shall be elected at the statewide general election in 1994 and each four years thereafter.',
);

/** 32-545(2): even-numbered districts from 2014, odd-numbered from 2016, every four years. */
const OMAHA_KEY = /^omaha-board-district-([1-9])$/;
/** 32-510: the first election year of each regent district, every six years. */
const REGENT_KEY = /^regent-district-([1-8])$/;
const REGENT_FIRST: Readonly<Record<string, number>> = {
  '1': 1996,
  '2': 1996,
  '3': 1994,
  '4': 1994,
  '5': 1994,
  '6': 1992,
  '7': 1992,
  '8': 1994,
};
/** 32-511: districts 1 to 4 from 1996, districts 5 to 8 from 1994, every four years. */
const STATE_BOARD_KEY = /^state-board-of-education-district-([1-8])$/;

function assertYear(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR) {
    throw new RangeError(`ne schools: no rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 2), TUESDAY);
}

/** The statewide primary and general of an even year: the nonpartisan primary nominates. */
function statewideContests(year: number, yearCitation: Citation | null): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: yearCitation ?? PRIMARY_DATE,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: yearCitation ?? GENERAL_DATE,
      electsOutright: false,
    },
  ];
}

/**
 * A key with no cited years: the statewide primary and general in its derived cycle's years, dated
 * by the schedule's own days (D-942); none without one (D-923).
 */
function derivedContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year) ? statewideContests(year, null) : [];
}

function omahaContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const match = OMAHA_KEY.exec(office.templateKey);
  if (match === null) {
    // No district number: the section gives no years for the key, so only a derived cycle's
    // (D-923, D-942).
    return derivedContests(office, year);
  }
  const first = Number(match[1]) % 2 === 0 ? 2014 : 2016;
  return (year - first) % 4 === 0 ? statewideContests(year, OMAHA_YEARS) : [];
}

function regentContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const match = REGENT_KEY.exec(office.templateKey);
  const first = match === null ? undefined : REGENT_FIRST[match[1] ?? ''];
  if (first === undefined) {
    return derivedContests(office, year);
  }
  return (year - first) % 6 === 0 ? statewideContests(year, REGENT_YEARS) : [];
}

function stateBoardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const match = STATE_BOARD_KEY.exec(office.templateKey);
  if (match === null) {
    return derivedContests(office, year);
  }
  const first = Number(match[1]) <= 4 ? 1996 : 1994;
  return (year - first) % 4 === 0 ? statewideContests(year, STATE_BOARD_YEARS) : [];
}

/**
 * 32-515: members elected in 2008 for odd-numbered districts served to 2011 and for even-numbered
 * districts to 2013, and their successors serve four years, so odd-numbered districts are elected
 * in 2022/2026/2030 and even-numbered districts in 2024/2028/2032; 32-606(2) puts the board on the
 * general election ballot alone.
 */
const ESU_DISTRICT_KEY = /:district-(\d{1,2})$/u;

function officeDistrictKey(office: Pick<OfficeRef, 'districtKey'>): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  return typeof districtKey === 'string' ? districtKey : undefined;
}

function esuContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  const match = ESU_DISTRICT_KEY.exec(officeDistrictKey(office) ?? '');
  if (match?.[1] !== undefined) {
    const n = Number(match[1]);
    const first = n % 2 === 1 ? 2022 : 2024;
    if ((year - first) % 4 !== 0) {
      return [];
    }
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DATE,
      electsOutright: false,
    },
  ];
}

/** The state's holidays of the year and the next, so a roll across the year's end is seen. */
function calendarOf(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: 'NE',
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** 32-206(3): a deadline on a Saturday, Sunday or legal holiday is due on the next business day. */
function due(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', calendarOf(d, holidays));
}

/** The second Friday before the election day (32-615(1)). */
function secondFridayBefore(election: IsoDate): IsoDate {
  const lastFriday = daysBefore(election, ((weekdayOf(election) - FRIDAY + 6) % 7) + 1);
  return daysBefore(lastFriday, 7);
}

function feeFor(office: OfficeRef): Computed<FeeRule> {
  if (
    office.trackSet === NE_SCHOOL_STATE_NONPARTISAN &&
    (office.officeTypeId === 'university-regent' || office.officeTypeId === 'state-education-board')
  ) {
    return computed({ kind: 'fixed', cents: 2500 }, STATE_BOARD_FEE);
  }
  return computed({ kind: 'none' }, NO_FEE_BOARDS);
}

function whereToFile(office: OfficeRef): Computed<string> {
  return office.trackSet === NE_SCHOOL_NONPARTISAN
    ? computed('the election commissioner or county clerk', WITH_COUNTY)
    : computed('the Secretary of State', WITH_SECRETARY);
}

function track(office: OfficeRef, kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed('17:00', FIVE_PM),
    petitionOpens: null,
    petitionDue: null,
    fee: feeFor(office),
    signatures: null,
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: null,
  };
}

/** The write-in affidavit: to the second Friday before the election (32-615(1), 32-608(3)). */
function writeInTrack(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const election = contest.date;
  return {
    ...track(
      office,
      'write_in',
      computed(due(secondFridayBefore(election), holidays), WRITE_IN_DUE),
    ),
    opensOn:
      election >= WRITE_IN_OPENING_FROM
        ? computed(`${String(yearOf(election))}-01-05`, WRITE_IN_OPENS)
        : null,
    signatures: computed({ kind: 'none' }, WRITE_IN_DUE),
  };
}

/** The candidate filing forms of the primary: incumbents and others (32-606(1)). */
function primaryTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  const decline = computed(due(`${String(year)}-03-01`, holidays), DECLINE_PRIMARY);
  const form = (kind: TrackKind, closes: IsoDate, citation: Citation): TrackOut => ({
    ...track(office, kind, computed(due(closes, holidays), citation)),
    opensOn: computed(`${String(year)}-01-05`, citation),
    signatures: computed({ kind: 'none' }, citation),
    withdrawalDeadline: decline,
  });
  return [
    form('incumbent', `${String(year)}-02-15`, INCUMBENT_WINDOW),
    form('nonpartisan', `${String(year)}-03-01`, OTHERS_WINDOW),
    writeInTrack(office, contest, holidays),
  ];
}

/**
 * The general election: a petition for the nonpartisan ballot (32-617(1), 32-618(1)) and the
 * write-in affidavit. The petition's signature counts are shares of a past election's votes with a
 * cap the signature rules cannot carry, so `signatures` is null.
 */
function generalTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const citation = selectVersion(PETITION_DUE, contest.date);
  const closes = computed(due(`${String(yearOf(contest.date))}-09-01`, holidays), citation);
  return [
    { ...track(office, 'independent', closes), petitionDue: closes },
    writeInTrack(office, contest, holidays),
  ];
}

/** The candidate filing forms for the general election ballot alone (32-606(2)). */
function generalOnlyTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertYear(yearOf(contest.date));
  if (contest.kind !== 'general') {
    return [];
  }
  const year = yearOf(contest.date);
  const decline = computed(due(`${String(year)}-08-01`, holidays), DECLINE_GENERAL);
  const form = (kind: TrackKind, closes: IsoDate, citation: Citation): TrackOut => ({
    ...track(office, kind, computed(due(closes, holidays), citation)),
    opensOn: computed(`${String(year)}-01-05`, citation),
    signatures: computed({ kind: 'none' }, citation),
    withdrawalDeadline: decline,
  });
  return [
    form('incumbent', `${String(year)}-07-15`, GENERAL_INCUMBENT_WINDOW),
    form('nonpartisan', `${String(year)}-08-01`, GENERAL_OTHERS_WINDOW),
    writeInTrack(office, contest, holidays),
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertYear(yearOf(contest.date));
  if (contest.kind === 'primary') {
    return primaryTracks(office, contest, holidays);
  }
  if (contest.kind === 'general') {
    return generalTracks(office, contest, holidays);
  }
  // Runoffs and special elections take no papers under these sections.
  return [];
}

const RUN_PLAN_TYPES = [
  'school-board',
  'community-college-board',
  'university-regent',
  'state-education-board',
] as const;
const RUN_PLAN_TRACKS: ReadonlySet<TrackKind> = new Set([
  'incumbent',
  'nonpartisan',
  'independent',
  'write_in',
]);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

/** The generic steps in the generic order, every anchor the generic one (03b section 4.14). */
function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'NE',
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const neSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [
    NE_SCHOOL_BOARD,
    NE_SCHOOL_OMAHA,
    NE_SCHOOL_LINCOLN,
    NE_SCHOOL_REGENT,
    NE_SCHOOL_STATE_BOARD,
    NE_SCHOOL_ESU,
  ],
  trackSets: [
    NE_SCHOOL_NONPARTISAN,
    NE_SCHOOL_STATE_NONPARTISAN,
    NE_SCHOOL_LINCOLN_TRACKS,
    NE_SCHOOL_GENERAL_FILING,
  ],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => {
    assertYear(year);
    switch (office.schedule) {
      case NE_SCHOOL_BOARD:
        return statewideContests(year, null);
      case NE_SCHOOL_OMAHA:
        return omahaContests(office, year);
      case NE_SCHOOL_REGENT:
        return regentContests(office, year);
      case NE_SCHOOL_STATE_BOARD:
        return stateBoardContests(office, year);
      case NE_SCHOOL_ESU:
        return esuContests(office, year);
      case NE_SCHOOL_LINCOLN:
        // The general city election (15-301, 32-544): no published notice of the county's election
        // commissioner has been read, so no contest is given (D-923).
        return [];
      default:
        throw new RangeError(`ne schools: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }, holidays) => {
    switch (office.trackSet) {
      case NE_SCHOOL_NONPARTISAN:
      case NE_SCHOOL_STATE_NONPARTISAN:
        return filingTracks(office, contest, holidays);
      case NE_SCHOOL_GENERAL_FILING:
        return generalOnlyTracks(office, contest, holidays);
      case NE_SCHOOL_LINCOLN_TRACKS:
        return [];
      default:
        throw new RangeError(`ne schools: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ office, contest }) => {
    // The state canvass counts the offices the Secretary of State certifies (32-1037); the county
    // canvassing board convenes on no fixed day (32-1031), so a county-filed board has none.
    if (office.schedule !== NE_SCHOOL_REGENT && office.schedule !== NE_SCHOOL_STATE_BOARD) {
      return null;
    }
    const firstMonday = firstWeekdayAfter(contest.date, MONDAY);
    return computed(addDays(firstMonday, 21), STATE_CANVASS);
  },
  runPlan: (officeTypeId, track) => {
    if (!(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
      return null;
    }
    if (track !== null && !RUN_PLAN_TRACKS.has(track)) {
      return null;
    }
    return runPlanTemplate();
  },
};

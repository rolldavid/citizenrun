// Nebraska's school and education boards (D-950, D-951). Boards of Class I, II and III school
// districts and the community college boards of governors are nominated at the statewide primary
// and elected at the statewide general election; the Class V board's districts and the Board of
// Regents' districts are elected in the years their sections name, read from the template key
// (D-894, D-923); the Class IV board is elected with its city's council, on a date the city's
// charter sets, so its schedule gives no contest (D-330). Candidate filing forms for the primary
// are filed between January 5 and February 15 by incumbents and between January 5 and March 1 by
// others; a deadline on a weekend or a holiday moves to the next business day, as the published
// calendars show (D-330).
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';

/** Boards of Class I, II and III districts and community college boards: every even year. */
export const NE_SCHOOL_BOARD = 'ne_school_board';
/** The Class V board: even-numbered districts and odd-numbered districts in alternate cycles. */
export const NE_SCHOOL_OMAHA = 'ne_school_omaha';
/** The Class IV board: elected with the city council, on the date the city's charter sets. */
export const NE_SCHOOL_LINCOLN = 'ne_school_lincoln';
/** The Board of Regents of the University of Nebraska: each district in its six-year cycle. */
export const NE_SCHOOL_REGENT = 'ne_school_regent';

/** Papers filed with the election commissioner or county clerk. */
export const NE_SCHOOL_NONPARTISAN = 'ne_school_nonpartisan';
/** Papers filed with the Secretary of State (offices elected in more than one county). */
export const NE_SCHOOL_STATE_NONPARTISAN = 'ne_school_state_nonpartisan';
/** The Class IV board's papers, which follow the city election. */
export const NE_SCHOOL_LINCOLN_TRACKS = 'ne_school_lincoln_city';

/** The first election year this part answers: the first cycle of the January 5 opening. */
const FIRST_YEAR = 2022;
const VALID_FROM = '2022-01-01';

function cite(citation: string, section: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${STATUTE}${section}`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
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

function assertYear(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR) {
    throw new RangeError(`ne schools: no rules for ${String(year)}`);
  }
}

function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 2), TUESDAY);
}

/** The statewide primary and general of an even year: the nonpartisan primary nominates (R-016). */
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

function omahaContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const match = OMAHA_KEY.exec(office.templateKey);
  if (match === null) {
    // No district number: the section gives no years for the key (D-923).
    return [];
  }
  const first = Number(match[1]) % 2 === 0 ? 2014 : 2016;
  return (year - first) % 4 === 0 ? statewideContests(year, OMAHA_YEARS) : [];
}

function regentContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const match = REGENT_KEY.exec(office.templateKey);
  const first = match === null ? undefined : REGENT_FIRST[match[1] ?? ''];
  if (first === undefined) {
    return [];
  }
  return (year - first) % 6 === 0 ? statewideContests(year, REGENT_YEARS) : [];
}

/** The state's holidays of the year and the next, so a roll across the year's end is seen. */
function calendarOf(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = Number(d.slice(0, 4));
  return {
    state: 'NE',
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

function feeFor(office: OfficeRef, trackSet: string): Computed<FeeRule> {
  if (
    trackSet === NE_SCHOOL_STATE_NONPARTISAN &&
    (office.officeTypeId === 'university-regent' || office.officeTypeId === 'state-education-board')
  ) {
    return computed({ kind: 'fixed', cents: 2500 }, STATE_BOARD_FEE);
  }
  return computed({ kind: 'none' }, NO_FEE_BOARDS);
}

function primaryTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contest.kind !== 'primary') {
    // The filing form is filed for the primary; the general's petition route is not written here.
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertYear(year);
  const trackSet = office.trackSet;
  const where =
    trackSet === NE_SCHOOL_STATE_NONPARTISAN
      ? computed('the Secretary of State', WITH_SECRETARY)
      : computed('the election commissioner or county clerk', WITH_COUNTY);
  const fee = feeFor(office, trackSet);
  const track = (kind: TrackKind, closes: IsoDate, citation: Citation): TrackOut => ({
    track: kind,
    opensOn: computed(`${String(year)}-01-05`, citation),
    closesOn: computed(roll(closes, 'next_business_day', calendarOf(closes, holidays)), citation),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: null,
    alternatives: [],
    whereToFile: where,
    withdrawalDeadline: null,
  });
  return [
    track('incumbent', `${String(year)}-02-15`, INCUMBENT_WINDOW),
    track('nonpartisan', `${String(year)}-03-01`, OTHERS_WINDOW),
  ];
}

const RUN_PLAN_TYPES = ['school-board', 'community-college-board', 'university-regent'] as const;
const RUN_PLAN_TRACKS: ReadonlySet<TrackKind> = new Set(['incumbent', 'nonpartisan']);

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
  schedules: [NE_SCHOOL_BOARD, NE_SCHOOL_OMAHA, NE_SCHOOL_LINCOLN, NE_SCHOOL_REGENT],
  trackSets: [NE_SCHOOL_NONPARTISAN, NE_SCHOOL_STATE_NONPARTISAN, NE_SCHOOL_LINCOLN_TRACKS],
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
      case NE_SCHOOL_LINCOLN:
        // The city's charter sets the date (32-544): no state default, no contest (D-330).
        return [];
      default:
        throw new RangeError(`ne schools: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }, holidays) => {
    switch (office.trackSet) {
      case NE_SCHOOL_NONPARTISAN:
      case NE_SCHOOL_STATE_NONPARTISAN:
        return primaryTracks(office, contest, holidays);
      case NE_SCHOOL_LINCOLN_TRACKS:
        return [];
      default:
        throw new RangeError(`ne schools: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ office, contest }) => {
    // The state canvass counts the offices the Secretary of State certifies (32-1037); the county
    // canvass of a school board is not computed here.
    if (office.schedule !== NE_SCHOOL_REGENT) {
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

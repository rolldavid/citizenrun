// Utah's municipal family part (D-950, D-951): the odd-year municipal primary and general
// (Utah Code 20A-1-201.5(2), 20A-1-202(1); the 2023 dates of H.B. 2001, 2023 Second Special
// Session), the declaration of candidacy for municipal office (20A-9-203(3)) and the write-in
// declaration (20A-9-601(1)(a)), each in the version in force for the contest (D-330), and the
// municipal canvass (20A-4-301(2)(b)). A filing fee is set only by municipal ordinance
// (20A-9-203(3)(a)(ii)), so none is given. A municipality in the alternate voting methods pilot
// project (20A-4-6) or one that nominates by convention (20A-9-404(3), (4)) is a local exception.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  addDays,
  daysBefore,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
  weekdayOf,
  FRIDAY,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const XCODE = 'https://le.utah.gov/xcode/';
const HB_2001_2023_S2 = 'https://le.utah.gov/~2023S2/bills/hbillenr/HB2001.htm';

/** Every odd year: some of the body's seats are elected at each municipal election. */
export const UT_MUNI_MUNICIPAL = 'ut_muni_municipal';
/** The odd years after a presidential election year (Utah Code 10-3-205(1)). */
export const UT_MUNI_AFTER_PRESIDENTIAL = 'ut_muni_after_presidential';
/** An office whose election years no cited source gives: no contest (D-923). */
export const UT_MUNI_UNANCHORED = 'ut_muni_unanchored';
/** The declaration of candidacy and the write-in declaration of a municipal office. */
export const UT_MUNI_NONPARTISAN = 'ut_muni_nonpartisan';

function code(title: string, chapter: string, file: string): string {
  return `${XCODE}Title${title}/Chapter${chapter}/${file}.html`;
}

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

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY = cite(
  'Utah Code 20A-1-201.5(2)',
  code('20A', '1', 'C20A-1-S201.5_2024050220240621'),
  'A municipal primary election shall be held, if necessary, on the second Tuesday following the first Monday in August before the regular municipal election to nominate persons for:',
  '2024-05-02',
);
const GENERAL = cite(
  'Utah Code 20A-1-202(1)',
  code('20A', '1', 'C20A-1-S202_2024050220240621'),
  'a municipal general election shall be held in municipalities, and special districts as applicable, on the first Tuesday after the first Monday in November of each odd-numbered year.',
  '2024-05-02',
);
const PRIMARY_2023 = cite(
  'H.B. 2001 (2023 Second Special Session), Utah Code 20A-1-207(7)',
  HB_2001_2023_S2,
  'the 2023 municipal primary election date is September 5, 2023.',
  '2023-06-17',
);
const GENERAL_2023 = cite(
  'H.B. 2001 (2023 Second Special Session), Utah Code 20A-1-207(8)',
  HB_2001_2023_S2,
  'the 2023 municipal general election date is November 21, 2023.',
  '2023-06-17',
);

/** The year H.B. 2001 (2023 Second Special Session) moved both municipal elections. */
const MOVED_YEAR = 2023;

/** The second Tuesday following the first Monday in August (20A-1-201.5(2)). */
export function municipalPrimaryDate(year: number): IsoDate {
  if (year === MOVED_YEAR) {
    return '2023-09-05';
  }
  const firstMonday = nthWeekdayOfMonth(year, 8, MONDAY, 1);
  return addDays(firstMonday, 8);
}

/** The first Tuesday after the first Monday in November (20A-1-202(1)). */
export function municipalGeneralDate(year: number): IsoDate {
  return year === MOVED_YEAR ? '2023-11-21' : novemberElectionDay(year);
}

function isOddYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 1;
}

/** 10-3-205(1): the year following a year in which a presidential election is held. */
function isAfterPresidential(year: number): boolean {
  return Number.isInteger(year) && year % 4 === 1;
}

/** The municipal primary, held if necessary (20A-9-404(2)), and the municipal general. */
function municipalContests(year: number): readonly ContestOut[] {
  const moved = year === MOVED_YEAR;
  return [
    {
      date: municipalPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: moved ? PRIMARY_2023 : PRIMARY,
      electsOutright: false,
    },
    {
      date: municipalGeneralDate(year),
      kind: 'general',
      party: null,
      dateCitation: moved ? GENERAL_2023 : GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case UT_MUNI_MUNICIPAL:
      return isOddYear(input.year) ? municipalContests(input.year) : [];
    case UT_MUNI_AFTER_PRESIDENTIAL:
      return isAfterPresidential(input.year) ? municipalContests(input.year) : [];
    case UT_MUNI_UNANCHORED: {
      // Only a derived cycle's odd years, the municipal general's (D-942); else none (D-923).
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && isOddYear(input.year) && inCycle(cycle, input.year)
        ? municipalContests(input.year)
        : [];
    }
    default:
      throw new RangeError(`ut municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy (20A-9-203(3)), chosen by the primary's date.

/** 20A-9-203 as amended in 2025 (Chapter 448) took effect 7 May 2025. */
const DECLARATION_2025_FROM = '2025-05-07';
/** 20A-9-203 as amended in 2026 (Chapter 102) took effect 25 May 2026. */
const DECLARATION_2026_FROM = '2026-05-25';

const DECLARATION_JUNE = cite(
  'Utah Code 20A-9-203(3)(a)(i)',
  code('20A', '9', 'C20A-9-S203_2019051420190514'),
  'file a declaration of candidacy, in person with the city recorder or town clerk, during the office hours described in Section 10-3-301 and not later than the close of those office hours, between June 1 and June 7 of any odd-numbered year;',
  '2019-05-14',
  '2025-05-06',
);
const COMMENCEMENT_ROLL = cite(
  'Utah Code 20A-1-104(3)(b)(ii)',
  code('20A', '1', 'C20A-1-S104_2019051420190514'),
  'if the commencement date of a time period preceding a specified date or event falls on a Saturday, Sunday, or legal holiday, the following business day shall be used;',
  '2019-05-14',
  '2025-05-06',
);
const DEADLINE_ROLL = cite(
  'Utah Code 20A-1-104(3)(b)(iv)',
  code('20A', '1', 'C20A-1-S104_2019051420190514'),
  'if a deadline that falls before or after a specified date or event falls on a Saturday, Sunday, or legal holiday, the deadline shall be considered to fall on the following business day.',
  '2019-05-14',
  '2025-05-06',
);
const OPENS_2025 = cite(
  'Utah Code 20A-9-203(3)(d)(i)',
  code('20A', '9', 'C20A-9-S203_2025050720250507'),
  'if June 1 is not a business day, the first business day after June 1; and',
  DECLARATION_2025_FROM,
  '2026-05-24',
);
const CLOSES_2025 = cite(
  'Utah Code 20A-9-203(3)(d)(ii)',
  code('20A', '9', 'C20A-9-S203_2025050720250507'),
  'ends at 5 p.m. on the fourth business day after the day on which the filing period begins.',
  DECLARATION_2025_FROM,
  '2026-05-24',
);
const WHERE_2025 = cite(
  'Utah Code 20A-9-203(3)(a)(i)',
  code('20A', '9', 'C20A-9-S203_2025050720250507'),
  'file a declaration of candidacy, in person with the city recorder or town clerk, during the filing period described in Subsection',
  DECLARATION_2025_FROM,
  '2026-05-24',
);
const OPENS_2026 = cite(
  'Utah Code 20A-9-203(3)(d)(i)',
  code('20A', '9', 'C20A-9-S203_2026050620260525'),
  'begins at 8 a.m. on the first business day in June; and',
  DECLARATION_2026_FROM,
);
const CLOSES_2026 = cite(
  'Utah Code 20A-9-203(3)(d)(ii)',
  code('20A', '9', 'C20A-9-S203_2026050620260525'),
  'if the day described in Subsection (3)(d)(ii)(A) is a Friday, ends at 5 p.m. on the next business day after that Friday.',
  DECLARATION_2026_FROM,
);
const WHERE_2026 = cite(
  'Utah Code 20A-9-203(3)(a)(i)',
  code('20A', '9', 'C20A-9-S203_2026050620260525'),
  'file a declaration of candidacy, in person with the city recorder or town clerk, during the filing period described in Subsection',
  DECLARATION_2026_FROM,
);

type Window = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<string> | null;
  readonly whereToFile: Computed<string>;
};
type DeclarationRule = (year: number, holidays: StateHolidays) => Window;

const RECORDER_OR_CLERK = 'the city recorder or town clerk';

/** The calendar of the year of `d`: every date this part moves lies in June, August or September. */
function calendarFor(holidays: StateHolidays, d: IsoDate): HolidayCalendar {
  return holidays(yearOf(d));
}

function nextBusinessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', calendarFor(holidays, d));
}

/** The business day `n` business days after `d` (20A-1-104(2)(b): only business days count). */
function businessDaysAfter(d: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let day = d;
  for (let counted = 0; counted < n;) {
    day = addDays(day, 1);
    if (isBusinessDay(day, calendarFor(holidays, day))) {
      counted += 1;
    }
  }
  return day;
}

/** To 6 May 2025: June 1 to June 7, each moved off a weekend or holiday by 20A-1-104(3)(b). */
const juneFirstToSeventh: DeclarationRule = (year, holidays) => {
  const opens = `${String(year)}-06-01`;
  const closes = `${String(year)}-06-07`;
  const opensOn = nextBusinessDay(opens, holidays);
  const closesOn = nextBusinessDay(closes, holidays);
  return {
    opensOn: computed(opensOn, opensOn === opens ? DECLARATION_JUNE : COMMENCEMENT_ROLL),
    closesOn: computed(closesOn, closesOn === closes ? DECLARATION_JUNE : DEADLINE_ROLL),
    // The section closes the period with the clerk's office hours and states no hour.
    closesTime: null,
    whereToFile: computed(RECORDER_OR_CLERK, DECLARATION_JUNE),
  };
};

/** 7 May 2025 to 24 May 2026: from June 1 (or the next business day) for five business days. */
const fourBusinessDays2025: DeclarationRule = (year, holidays) => {
  const opensOn = nextBusinessDay(`${String(year)}-06-01`, holidays);
  return {
    opensOn: computed(opensOn, OPENS_2025),
    closesOn: computed(businessDaysAfter(opensOn, 4, holidays), CLOSES_2025),
    closesTime: computed('17:00', CLOSES_2025),
    whereToFile: computed(RECORDER_OR_CLERK, WHERE_2025),
  };
};

/** From 25 May 2026: as in 2025, but a close that falls on a Friday moves to the next business day. */
const fourBusinessDays2026: DeclarationRule = (year, holidays) => {
  const opensOn = nextBusinessDay(`${String(year)}-06-01`, holidays);
  const fourth = businessDaysAfter(opensOn, 4, holidays);
  const closesOn = weekdayOf(fourth) === FRIDAY ? businessDaysAfter(fourth, 1, holidays) : fourth;
  return {
    opensOn: computed(opensOn, OPENS_2026),
    closesOn: computed(closesOn, CLOSES_2026),
    closesTime: computed('17:00', CLOSES_2026),
    whereToFile: computed(RECORDER_OR_CLERK, WHERE_2026),
  };
};

const DECLARATION_VERSIONS: readonly Versioned<DeclarationRule>[] = [
  { validFrom: DECLARATION_JUNE.validFrom, validTo: '2025-05-06', rule: juneFirstToSeventh },
  { validFrom: DECLARATION_2025_FROM, validTo: '2026-05-24', rule: fourBusinessDays2025 },
  { validFrom: DECLARATION_2026_FROM, validTo: null, rule: fourBusinessDays2026 },
];

// ---------------------------------------------------------------------------------------------
// The write-in declaration (20A-9-601(1)(a)), chosen by the general's date.

/** 20A-9-601 as amended in 2025 (Chapter 448) took effect 7 May 2025. */
export const WRITE_IN_2025_FROM = '2025-05-07';

const WRITE_IN_2019 = cite(
  'Utah Code 20A-9-601(1)(a)',
  code('20A', '9', 'C20A-9-S601_2019051420190514'),
  'with the appropriate filing officer before 5 p.m. no later than 65 days before the regular general election or a municipal general election in which the individual intends to be a write-in candidate.',
  '2019-05-14',
  '2024-04-30',
);
const WRITE_IN_2024 = cite(
  'Utah Code 20A-9-601(1)(a)',
  code('20A', '9', 'C20A-9-S601_2024050120240501'),
  'with the appropriate filing officer before 5 p.m. no later than 65 days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  '2024-05-01',
  '2025-05-06',
);
export const WRITE_IN_2025 = cite(
  'Utah Code 20A-9-601(1)(a)',
  code('20A', '9', 'C20A-9-S601_2025050720250507'),
  'with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  WRITE_IN_2025_FROM,
);

type WriteInRule = { readonly citation: Citation; readonly roll: 'next' | 'last' };

const WRITE_IN_VERSIONS: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: WRITE_IN_2019.validFrom,
    validTo: '2024-04-30',
    rule: { citation: WRITE_IN_2019, roll: 'next' },
  },
  {
    validFrom: WRITE_IN_2024.validFrom,
    validTo: '2025-05-06',
    rule: { citation: WRITE_IN_2024, roll: 'next' },
  },
  { validFrom: WRITE_IN_2025_FROM, validTo: null, rule: { citation: WRITE_IN_2025, roll: 'last' } },
];

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration of candidacy, filed for the primary (and, with no primary, the general). */
function declarationTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const window = selectVersion(DECLARATION_VERSIONS, contest.date)(yearOf(contest.date), holidays);
  return {
    ...emptyTrack('nonpartisan', window.closesOn),
    opensOn: window.opensOn,
    closesTime: window.closesTime,
    // Municipal ordinance sets filing fee and nomination petition rules.
    fee: null,
    signatures: null,
    whereToFile: window.whereToFile,
  };
}

/**
 * The write-in declaration: 65 days before the general, moved to the next business day by
 * 20A-1-104(3)(b)(iv) until 6 May 2025, and from 7 May 2025 the last business day at least 65
 * calendar days before it.
 */
function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { citation, roll: direction } = selectVersion(WRITE_IN_VERSIONS, contest.date);
  const unrolled = daysBefore(contest.date, 65);
  const closesOn =
    direction === 'next'
      ? nextBusinessDay(unrolled, holidays)
      : roll(unrolled, 'previous_business_day', calendarFor(holidays, unrolled));
  const closesCitation = direction === 'next' && closesOn !== unrolled ? DEADLINE_ROLL : citation;
  return {
    ...emptyTrack('write_in', computed(closesOn, closesCitation)),
    closesTime: computed('17:00', citation),
    fee: null,
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed('the appropriate filing officer', citation),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.office.trackSet !== UT_MUNI_NONPARTISAN) {
    throw new RangeError(`ut municipal: unknown track set ${input.office.trackSet}`);
  }
  switch (input.contest.kind) {
    case 'primary':
      return [declarationTrack(input.contest, holidays)];
    case 'general':
      return [writeInTrack(input.contest, holidays)];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the board of municipal canvassers canvasses no later than 14 calendar days
// after a municipal primary or general election.

const CANVASS_PRIOR_FROM: IsoDate = '2018-01-01';
const CANVASS_PRIOR_TO: IsoDate = '2025-05-06';

const CANVASS_2023_GENERAL = cite(
  'H.B. 2001 (2023 Second Special Session), Utah Code 20A-1-207(12)',
  HB_2001_2023_S2,
  'December 6, 2023, for the 2023 municipal general election',
  '2023-06-17',
  '2023-12-31',
);
const CANVASS_GENERAL_PRIOR = cite(
  'Utah Code 20A-4-301(2)(b)',
  `${XCODE}Title20A/Chapter4/20A-4-S301.html`,
  'The board of municipal canvassers shall meet to canvass the returns of a municipal general election no sooner than seven days after the election and no later than 14 days after the election.',
  CANVASS_PRIOR_FROM,
  CANVASS_PRIOR_TO,
);
const CANVASS_PRIMARY_PRIOR = cite(
  'Utah Code 20A-4-301(2)(b)',
  `${XCODE}Title20A/Chapter4/20A-4-S301.html`,
  'The board of municipal canvassers shall meet to canvass the returns of a municipal primary election no sooner than seven days after the election and no later than 14 days after the election.',
  CANVASS_PRIOR_FROM,
  CANVASS_PRIOR_TO,
);
const CANVASS_GENERAL = cite(
  'Utah Code 20A-4-301(2)(b)(i)',
  code('20A', '4', 'C20A-4-S301_2025050720250507'),
  'for canvassing of returns from a municipal general election, no sooner than seven calendar days after the day of the election and no later than 14 calendar days after the day of the election; or',
  '2025-05-07',
);
const CANVASS_PRIMARY = cite(
  'Utah Code 20A-4-301(2)(b)(ii)',
  code('20A', '4', 'C20A-4-S301_2025050720250507'),
  'for canvassing of returns from a municipal primary election, no sooner than seven calendar days after the day of the election and no later than 14 calendar days after the election.',
  '2025-05-07',
);

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  if (input.contest.kind === 'general' && input.contest.date === '2023-11-21') {
    return computed('2023-12-06', CANVASS_2023_GENERAL);
  }
  if (input.contest.date < CANVASS_PRIOR_FROM) {
    return null;
  }
  const prior = input.contest.date < CANVASS_GENERAL.validFrom;
  switch (input.contest.kind) {
    case 'primary':
      return computed(
        addDays(input.contest.date, 14),
        prior ? CANVASS_PRIMARY_PRIOR : CANVASS_PRIMARY,
      );
    case 'general':
      return computed(
        addDays(input.contest.date, 14),
        prior ? CANVASS_GENERAL_PRIOR : CANVASS_GENERAL,
      );
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the declaration is filed in person.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'UT',
  validFrom: DECLARATION_JUNE.validFrom,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: WHERE_2026.quote,
      sourceUrl: WHERE_2026.sourceUrl,
      ruleCitation: WHERE_2026.citation,
    }),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Utah's municipal family: the odd-year municipal elections and their declarations. */
export const utMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [UT_MUNI_MUNICIPAL, UT_MUNI_AFTER_PRESIDENTIAL, UT_MUNI_UNANCHORED],
  trackSets: [UT_MUNI_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

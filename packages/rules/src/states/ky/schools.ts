// Kentucky's school and education boards (D-950, D-951): the boards of education of the county and
// independent school districts, elected on the nonpartisan ballot at the regular November election
// of each even year for four-year terms. A candidate files a petition of nomination with the county
// clerk in the window that closes at 4 p.m. on the first Tuesday after the first Monday in June; a
// write-in candidate files a declaration of intent. County districts elect from five divisions whose
// years each district keeps, so a division seat takes its years from its results (D-923, D-942);
// independent boards are elected in part at every even-year election (D-993 item 1); the large
// school district's five divisions follow 2026 Ky. Acts ch. 154. The Kentucky Board of Education,
// the commissioner, the superintendents and the university and college boards are appointed.
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

/** A county district's division seat: the even years of its own cycle, from its results. */
export const KY_SCHOOL_DIVISION = 'ky_school_division';
/** An independent district's board, elected in part at each even-year November election. */
export const KY_SCHOOL_INDEPENDENT = 'ky_school_independent';
/** The large school district's five divisions: their years by template key (D-894). */
export const KY_SCHOOL_JEFFERSON = 'ky_school_jefferson';
/** A board of education candidate's petition of nomination, or a write-in declaration. */
export const KY_SCHOOL_BOARD = 'ky_school_board';

const STATUTE = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
const KRS_160_200 = `${STATUTE}56916`;
const KRS_118_365 = `${STATUTE}52140`;
const KRS_118_315 = `${STATUTE}57003`;
const KRS_446_030 = `${STATUTE}19391`;
const KRS_64_012 = `${STATUTE}57720`;
const KRS_118_425 = `${STATUTE}56461`;
const ACT_154_2026 = 'https://apps.legislature.ky.gov/law/acts/26RS/documents/0154.pdf';
const ACT_125_2025 = 'https://apps.legislature.ky.gov/law/acts/25RS/documents/0125.pdf';

/** The first school election year the sources of this part were read for. */
const FIRST = '2022-01-01';
const FIRST_YEAR = 2022;
/** KRS 118.365 as 2022 Ky. Acts ch. 87 left it: the June petition deadline. */
const PETITION_WINDOW_FROM = '2022-04-07';
/** The last day the write-in declaration was due by the fourth Friday in October. */
const WRITE_IN_OCTOBER_TO = '2025-06-26';
/** 2025 Ky. Acts ch. 125: the write-in declaration is due by the certification deadline. */
const WRITE_IN_CERTIFICATION_FROM = '2025-06-27';
/** KRS 118.425 as 2025 Ky. Acts ch. 125 left it. */
const CERTIFICATION_FROM = '2025-06-27';
/** KRS 64.012 as 2026 Ky. Acts chs. 134, 135 and 199 left it. */
const FEES_FROM = '2026-07-15';
/** 2026 Ky. Acts ch. 154 (veto overridden April 14, 2026). */
const ACT_154_FROM = '2026-04-14';
const JEFFERSON_FIRST_YEAR = 2026;
const TERM_YEARS = 4;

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

const NOVEMBER = cite(
  'KRS 160.200(1)',
  KRS_160_200,
  'Except as provided in subsection (3) of this section, the elections shall be held at the regular November election.',
  FIRST,
);
const JEFFERSON_2026 = cite(
  '2026 Ky. Acts ch. 154, sec. 17',
  ACT_154_2026,
  'All five elected members established under Section 8 of this Act shall be elected at the next regular election following the effective date of this section of this Act.',
  ACT_154_FROM,
);
const JEFFERSON_A_LATER = cite(
  '2026 Ky. Acts ch. 154, sec. 17',
  ACT_154_2026,
  'Members initially elected for Divisions One, Two, and Three established in Section 9 of this Act shall be for a standard four year term.',
  ACT_154_FROM,
);
const JEFFERSON_B_LATER = cite(
  '2026 Ky. Acts ch. 154, sec. 17',
  ACT_154_2026,
  'the members initially elected for Division Four and Division Five established in Section 9 of this Act shall be for a two year term with subsequent terms being a standard four year term.',
  ACT_154_FROM,
);

function general(year: number, dateCitation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

/** Whether `year` is one of the office's result-derived cycle years (D-942 O-A). */
function inDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = office.derivedCycle;
  if (cycle === null || !Number.isInteger(cycle.every) || cycle.every < 1) {
    return false;
  }
  return year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

/** Elected in `first + k × every` (k ≥ 0), through `last` when it is set. */
type Cycle = {
  readonly first: number;
  readonly every: number;
  readonly last: number | null;
  readonly citation: Citation;
};

/** Divisions One to Three: all five in 2026, then a standard four-year term. */
const JEFFERSON_FOUR_YEAR: readonly Cycle[] = [
  {
    first: JEFFERSON_FIRST_YEAR,
    every: TERM_YEARS,
    last: JEFFERSON_FIRST_YEAR,
    citation: JEFFERSON_2026,
  },
  { first: JEFFERSON_FIRST_YEAR, every: TERM_YEARS, last: null, citation: JEFFERSON_A_LATER },
];
/** Divisions Four and Five: all five in 2026, a first term of two years, then four. */
const JEFFERSON_TWO_THEN_FOUR: readonly Cycle[] = [
  {
    first: JEFFERSON_FIRST_YEAR,
    every: TERM_YEARS,
    last: JEFFERSON_FIRST_YEAR,
    citation: JEFFERSON_2026,
  },
  { first: JEFFERSON_FIRST_YEAR + 2, every: TERM_YEARS, last: null, citation: JEFFERSON_B_LATER },
];

/**
 * Template key to election years, the first matching cycle citing them (D-894). A key not listed
 * has no contests: no source gives its years.
 */
const JEFFERSON_KEYS: ReadonlyMap<string, readonly Cycle[]> = new Map([
  ['jefferson-county-board-of-education-division-1', JEFFERSON_FOUR_YEAR],
  ['jefferson-county-board-of-education-division-2', JEFFERSON_FOUR_YEAR],
  ['jefferson-county-board-of-education-division-3', JEFFERSON_FOUR_YEAR],
  ['jefferson-county-board-of-education-division-4', JEFFERSON_TWO_THEN_FOUR],
  ['jefferson-county-board-of-education-division-5', JEFFERSON_TWO_THEN_FOUR],
]);

function jeffersonContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = (JEFFERSON_KEYS.get(office.templateKey) ?? []).find(
    (c) =>
      year >= c.first && (c.last === null || year <= c.last) && (year - c.first) % c.every === 0,
  );
  return cycle === undefined ? [] : [general(year, cycle.citation)];
}

const SCHEDULES: readonly string[] = [
  KY_SCHOOL_DIVISION,
  KY_SCHOOL_INDEPENDENT,
  KY_SCHOOL_JEFFERSON,
];

function schoolContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!SCHEDULES.includes(office.schedule)) {
    throw new RangeError(`ky schools: unknown schedule ${office.schedule}`);
  }
  // Board members are elected in even years only (KRS 160.200(1)).
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  switch (office.schedule) {
    case KY_SCHOOL_INDEPENDENT:
      return [general(year, NOVEMBER)];
    case KY_SCHOOL_DIVISION: {
      // A division's years are kept district by district: none without a result to anchor them.
      const cycle = office.derivedCycle;
      return cycle !== null && inDerivedCycle(office, year) ? [general(year, cycle.citation)] : [];
    }
    default:
      return jeffersonContests(office, year);
  }
}

const PETITION_WINDOW = cite(
  'KRS 118.365(2)',
  KRS_118_365,
  'for candidates for members of boards of education, and for candidates for supervisors of soil and water conservation districts shall be filed with the county clerk not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot and not later than the first Tuesday after the first Monday in June preceding the day fixed by law for the holding of regular elections for the offices sought.',
  PETITION_WINDOW_FROM,
);
const PETITION_HOUR = cite(
  'KRS 118.365(8)',
  KRS_118_365,
  'shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which papers are permitted to be filed.',
  PETITION_WINDOW_FROM,
);
const SIGNATURES_FROM = cite(
  'KRS 118.315(2)',
  KRS_118_315,
  'shall not be affixed on the document to be filed prior to the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot.',
  FIRST,
);
const SIGNATURES = cite(
  'KRS 118.315(2)',
  KRS_118_315,
  'for a city officer or board of education member, two (2) petitioners',
  FIRST,
);
const ROLL = cite(
  'KRS 446.030(1)(a)',
  KRS_446_030,
  'The last day of the period so computed is to be included, unless it is a Saturday, a Sunday, a legal holiday, or a day on which the public office in which a document is required to be filed is actually and legally closed, in which event the period runs until the end of the next day which is not one (1) of the days just mentioned.',
  FIRST,
);
const PETITION_FEE = cite(
  'KRS 64.012(1)(t)',
  KRS_64_012,
  'Filing notification and declaration and petition of candidates for county and independent boards of education ...........................................$20.00',
  FEES_FROM,
);
const WRITE_IN_FEE = cite(
  'KRS 64.012(1)(w)',
  KRS_64_012,
  'Filing declaration of intent to be a write-in candidate for office ..............$50.00',
  FEES_FROM,
);
const WHERE_TO_FILE = computed('the county clerk', PETITION_WINDOW);

/** How the write-in declaration's last day is found. */
type WriteInRule =
  | {
      readonly kind: 'fourth_friday_october';
      readonly closing: Citation;
      readonly window: Citation;
    }
  | {
      readonly kind: 'certification_deadline';
      readonly closing: Citation;
      readonly presidential: Citation;
      readonly window: Citation;
    };

const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: FIRST,
    validTo: WRITE_IN_OCTOBER_TO,
    rule: {
      kind: 'fourth_friday_october',
      closing: cite(
        'KRS 117.265(2) (before 2025 Ky. Acts ch. 125)',
        ACT_125_2025,
        'fourth Friday in October preceding the date of the regular election',
        FIRST,
        WRITE_IN_OCTOBER_TO,
      ),
      window: cite(
        'KRS 117.265(2)',
        ACT_125_2025,
        'The declaration of intent shall be filed no earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot, and no later than 4 p.m. local time at the place of filing when filed on the last date on which papers may be filed.',
        FIRST,
        WRITE_IN_OCTOBER_TO,
      ),
    },
  },
  {
    validFrom: WRITE_IN_CERTIFICATION_FROM,
    validTo: null,
    rule: {
      kind: 'certification_deadline',
      closing: cite(
        'KRS 117.265(2); KRS 118.215(1)(b)',
        ACT_125_2025,
        'Not later than the fourth Monday in August, except as provided in paragraph (c) of this subsection; and',
        WRITE_IN_CERTIFICATION_FROM,
      ),
      presidential: cite(
        'KRS 117.265(2); KRS 118.215(1)(c)',
        ACT_125_2025,
        'Not later than the Monday after the Friday following the first Tuesday in September preceding a regular election, for those years in which there is an election for President and Vice President of the United States.',
        WRITE_IN_CERTIFICATION_FROM,
      ),
      window: cite(
        'KRS 117.265(2)',
        ACT_125_2025,
        'The declaration of intent shall be filed no earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot, and no later than 4 p.m. local time at the place of filing when filed on the last date on which papers may be filed.',
        WRITE_IN_CERTIFICATION_FROM,
      ),
    },
  },
];

/** The first Wednesday after the first Monday in November of the year before the election. */
function novemberOpening(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year - 1, 11, MONDAY, 1), WEDNESDAY);
}

function calendarFor(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: 'KY',
    year,
    holidays: [...holidays(year - 1).holidays, ...holidays(year).holidays],
  };
}

function petitionTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const opens = novemberOpening(year);
  const unrolled = firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
  const rolled = roll(unrolled, 'next_business_day', calendarFor(unrolled, holidays));
  const fees = contest.date >= FEES_FROM;
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, PETITION_WINDOW),
    closesOn: computed(rolled, rolled === unrolled ? PETITION_WINDOW : ROLL),
    closesTime: computed('16:00', PETITION_HOUR),
    petitionOpens: computed(opens, SIGNATURES_FROM),
    petitionDue: null,
    fee: fees ? computed({ kind: 'fixed', cents: 2000 }, PETITION_FEE) : null,
    signatures: computed({ kind: 'fixed', count: 2 }, SIGNATURES),
    alternatives: [],
    whereToFile: WHERE_TO_FILE,
    withdrawalDeadline: null,
  };
}

/**
 * The write-in declaration's last day. In a presidential year the Monday after the Friday after
 * the first Tuesday in September is Labor Day when September 1 is a Tuesday (first in 2048); the
 * day runs to the next business day as the Board's calendars run the other KRS 118.215(1) days.
 */
function writeInClosing(
  rule: WriteInRule,
  year: number,
  holidays: StateHolidays,
): Computed<IsoDate> {
  let unrolled: Computed<IsoDate>;
  if (rule.kind === 'fourth_friday_october') {
    unrolled = computed(nthWeekdayOfMonth(year, 10, FRIDAY, 4), rule.closing);
  } else if (year % 4 === 0) {
    const friday = firstWeekdayAfter(nthWeekdayOfMonth(year, 9, TUESDAY, 1), FRIDAY);
    unrolled = computed(firstWeekdayAfter(friday, MONDAY), rule.presidential);
  } else {
    unrolled = computed(nthWeekdayOfMonth(year, 8, MONDAY, 4), rule.closing);
  }
  const rolled = roll(unrolled.value, 'next_business_day', calendarFor(unrolled.value, holidays));
  return rolled === unrolled.value ? unrolled : computed(rolled, ROLL);
}

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const rule = selectVersion(WRITE_IN, contest.date);
  return {
    track: 'write_in',
    opensOn: computed(novemberOpening(year), rule.window),
    closesOn: writeInClosing(rule, year, holidays),
    closesTime: computed('16:00', rule.window),
    petitionOpens: null,
    petitionDue: null,
    fee: contest.date >= FEES_FROM ? computed({ kind: 'fixed', cents: 5000 }, WRITE_IN_FEE) : null,
    signatures: computed({ kind: 'none' }, rule.window),
    alternatives: [],
    whereToFile: WHERE_TO_FILE,
    withdrawalDeadline: null,
  };
}

function schoolTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== KY_SCHOOL_BOARD) {
    throw new RangeError(`ky schools: unknown track set ${office.trackSet}`);
  }
  // Only the November regular election of an even year, from the window this part was read for.
  if (
    contest.kind !== 'general' ||
    yearOf(contest.date) % 2 !== 0 ||
    contest.date < PETITION_WINDOW_FROM
  ) {
    return [];
  }
  return [petitionTrack(contest, holidays), writeInTrack(contest, holidays)];
}

const CERTIFICATION = cite(
  'KRS 118.425(2)',
  KRS_118_425,
  'not later than the second Monday after the election, the county board of elections shall issue certificates of election where the successful candidate was voted for by the electors of one (1) county, or of a district less than one (1) county',
  CERTIFICATION_FROM,
);

/** Jefferson County, the county containing the city of the first class. */
const JEFFERSON_COUNTY = '21111';

/**
 * The county board of elections' certificates of election: by the second Monday after the
 * election. In a county containing a city of the first class KRS 118.425(3) sets December 30 for
 * candidates "voted for by the electors of the county", and whether a division or an independent
 * district's member is one of them is not settled by the text: no date there.
 */
function schoolCertification(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.trackSet !== KY_SCHOOL_BOARD ||
    contest.date < CERTIFICATION_FROM ||
    office.countyGeoid === JEFFERSON_COUNTY ||
    office.schedule === KY_SCHOOL_JEFFERSON
  ) {
    return null;
  }
  return computed(addDays(firstWeekdayAfter(contest.date, MONDAY), 7), CERTIFICATION);
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * The run plan of a board of education candidate: the seven generic steps. The petition of
 * nomination is itself the paper filed by the closing day, so `collect_signatures` is anchored to
 * the closing day with the statute's words; a write-in declaration needs no signatures, and the
 * step's `when` hides it.
 */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: 'KY',
  validFrom: FIRST,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], {
      quote:
        'Petitions of nomination for candidates for city offices except as provided in KRS 83A.047, for candidates for members of boards of education, and for candidates for supervisors of soil and water conservation districts shall be filed with the county clerk',
      sourceUrl: KRS_118_365,
      ruleCitation: 'KRS 118.365(2)',
    }),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const PLAN_TRACKS: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in'];

function schoolRunPlan(
  officeTypeId: string,
  trackKind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || !PLAN_TRACKS.includes(trackKind) || on < FIRST) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

export const kySchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: SCHEDULES,
  trackSets: [KY_SCHOOL_BOARD],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office, year }) => schoolContests(office, year),
  filingTracks: ({ office, contest }, holidays) => schoolTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => schoolCertification(office, contest),
  runPlan: schoolRunPlan,
};

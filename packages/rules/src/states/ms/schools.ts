// Mississippi's school and education boards (D-950, D-951): the elected county boards of education
// (Miss. Code Ann. §§ 37-5-1, 37-5-7, 37-5-9) and the elected trustees of consolidated and line
// consolidated school districts (§§ 37-7-207, 37-7-221, 37-7-225, 37-7-227). Both are chosen on the
// nonpartisan ballot of the November general election of each year, with a runoff when no
// candidate has a majority; candidates qualify by petition in a window counted back from the
// general. Laws 2024, S.B. 2144 moved the runoff from three to four weeks after the election from
// 1 January 2025; Laws 2025, S.B. 2659 moved the window from the 90th to the 60th day before the
// election to the 105th to the 75th, from 1 July 2025, and rolls a 75th day that falls on a
// weekend or legal holiday to the next business day.
import { addDays, daysBefore, novemberElectionDay, roll, selectVersion } from '../../dates.ts';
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

/** The school board elections of the November general election of each year. */
export const MS_SCHOOL_BOARD = 'ms_school_board';
/** A county board of education member's petition, filed with the county election commissioners. */
export const MS_SCHOOL_COUNTY_BOARD = 'ms_school_county_board';
/** A consolidated or line consolidated district trustee's petition, filed with the county registrar. */
export const MS_SCHOOL_TRUSTEE = 'ms_school_trustee';
/** The template key whose election years Miss. Code Ann. § 37-5-7(4) fixes. */
export const MS_SCHOOL_HOLMES_KEY = 'holmes-county-board-of-education';

const SB_2144_HTM =
  'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2100-2199/SB2144SG.htm';
const SB_2144_PDF =
  'https://billstatus.ls.state.ms.us/documents/2024/pdf/SB/2100-2199/SB2144SG.pdf';
const SB_2659_HTM =
  'https://billstatus.ls.state.ms.us/documents/2025/html/SB/2600-2699/SB2659SG.htm';
const SB_2659_PDF =
  'https://billstatus.ls.state.ms.us/documents/2025/pdf/SB/2600-2699/SB2659SG.pdf';
const HB_1292_HTM =
  'https://billstatus.ls.state.ms.us/documents/2026/html/HB/1200-1299/HB1292IN.htm';
const GUIDE_2024 =
  'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf';
const GUIDE_2026 =
  'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2026%20Candidate%20Qualifying%20Guide%20revised%20and%20final%20for%20pubs.pdf';

/** The first school election year this module's sources were read for. */
const FIRST = '2022-01-01';
/** Laws 2024, S.B. 2144, § 14: the four-week runoff, from 1 January 2025. */
const FOUR_WEEK_RUNOFF_FROM = '2025-01-01';
/** Laws 2025, S.B. 2659, § 10: the 105-to-75-day window, from 1 July 2025. */
const NEW_WINDOW_FROM = '2025-07-01';
/** Miss. Code Ann. § 37-5-7(4): Holmes County's board is elected in 2023 and every four years. */
const HOLMES_FIRST_YEAR = 2023;
const HOLMES_EVERY = 4;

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

const GENERAL_DATE = cite(
  'Miss. Code Ann. § 37-7-215',
  SB_2144_HTM,
  'All such elections shall be held on the first Tuesday after the first Monday in November of each year and in the same manner as general state and county elections are held and conducted.',
  FIRST,
);
const HOLMES_DATE = cite(
  'Miss. Code Ann. § 37-5-7(4)',
  HB_1292_HTM,
  'Subsequent elections for the Holmes County Board of Education shall be held on the first Tuesday after the first Monday in November 2023 and every four (4) years thereafter at the same time and manner as other general elections are held, and the member shall be elected for a term of four (4) years.',
  '2023-01-01',
);

type Runoff = { readonly weeks: number; readonly citation: Citation };

const COUNTY_RUNOFFS: readonly Versioned<Runoff>[] = [
  {
    validFrom: FIRST,
    validTo: '2024-12-31',
    rule: {
      weeks: 3,
      citation: cite(
        'Miss. Code Ann. § 37-5-9 (before Laws 2024, S.B. 2144)',
        SB_2144_HTM,
        'The runoff election, in the event that such is necessary, shall be held * * * three (3)',
        FIRST,
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: FOUR_WEEK_RUNOFF_FROM,
    validTo: null,
    rule: {
      weeks: 4,
      citation: cite(
        'Miss. Code Ann. § 37-5-9',
        SB_2659_HTM,
        'The runoff election, in the event that such is necessary, shall be held four (4) weeks after the first election.',
        FOUR_WEEK_RUNOFF_FROM,
      ),
    },
  },
];

const TRUSTEE_RUNOFFS: readonly Versioned<Runoff>[] = [
  {
    validFrom: FIRST,
    validTo: '2024-12-31',
    rule: {
      weeks: 3,
      citation: cite(
        'Miss. Code Ann. § 37-7-227(1) (before Laws 2024, S.B. 2144)',
        SB_2144_HTM,
        'a runoff shall be held in the same manner * * * three (3)',
        FIRST,
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: FOUR_WEEK_RUNOFF_FROM,
    validTo: null,
    rule: {
      weeks: 4,
      citation: cite(
        'Miss. Code Ann. § 37-7-227(1)',
        SB_2144_PDF,
        'four (4) weeks after the election between the two (2) candidates receiving the highest number of votes upon the first ballot.',
        FOUR_WEEK_RUNOFF_FROM,
      ),
    },
  },
];

/** The qualifying window: opens `from` days and closes `to` days before the general election. */
type Window = {
  readonly from: number;
  readonly to: number;
  /** The section that moves a closing day on a weekend or legal holiday to the next business day. */
  readonly roll: Citation | null;
  readonly window: Citation;
  readonly closesTime: Citation;
};

/** Laws 2025, S.B. 2659: the same words in §§ 37-5-9 and 37-7-225. */
function rollCitation(citation: string): Citation {
  return cite(
    citation,
    SB_2659_HTM,
    'If the seventy-fifth day before the election falls on a Saturday, Sunday or legal holiday, the petition required under this section shall be filed by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.',
    NEW_WINDOW_FROM,
  );
}

const COUNTY_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: FIRST,
    validTo: '2025-06-30',
    rule: {
      from: 90,
      to: 60,
      roll: null,
      window: cite(
        'Miss. Code Ann. § 37-5-9 (before Laws 2025, S.B. 2659)',
        SB_2144_HTM,
        'provided that the candidate files with the county election commissioners, not more than ninety (90) days and not less than sixty (60) days prior to the date of such general election',
        FIRST,
        '2025-06-30',
      ),
      closesTime: cite(
        'Mississippi Secretary of State, 2024 Candidate Qualifying Guide',
        GUIDE_2024,
        'No more than ninety (90) days nor later than 5:00 p.m. on the sixtieth (60th) day before the election.',
        FIRST,
        '2025-06-30',
      ),
    },
  },
  {
    validFrom: NEW_WINDOW_FROM,
    validTo: null,
    rule: {
      from: 105,
      to: 75,
      roll: rollCitation('Miss. Code Ann. § 37-5-9'),
      window: cite(
        'Miss. Code Ann. § 37-5-9',
        SB_2659_PDF,
        'not more than * * * one hundred five (105) days and not less than * * * seventy-five (75) days prior to the date of such general election',
        NEW_WINDOW_FROM,
      ),
      closesTime: cite(
        'Mississippi Secretary of State, 2026 Candidate Qualifying Guide',
        GUIDE_2026,
        'No earlier than one hundred five (105) days nor later than 5:00 p.m. on the seventy-fifth (75th) day before the election.',
        NEW_WINDOW_FROM,
      ),
    },
  },
];

const TRUSTEE_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: FIRST,
    validTo: '2025-06-30',
    rule: {
      from: 90,
      to: 60,
      roll: null,
      window: cite(
        'Miss. Code Ann. § 37-7-225 (before Laws 2025, S.B. 2659)',
        GUIDE_2024,
        'No more than ninety (90) days nor later than 5:00 p.m. on the sixtieth (60th) day before the election.',
        FIRST,
        '2025-06-30',
      ),
      closesTime: cite(
        'Mississippi Secretary of State, 2024 Candidate Qualifying Guide',
        GUIDE_2024,
        'No more than ninety (90) days nor later than 5:00 p.m. on the sixtieth (60th) day before the election.',
        FIRST,
        '2025-06-30',
      ),
    },
  },
  {
    validFrom: NEW_WINDOW_FROM,
    validTo: null,
    rule: {
      from: 105,
      to: 75,
      roll: rollCitation('Miss. Code Ann. § 37-7-225'),
      window: cite(
        'Miss. Code Ann. § 37-7-225',
        GUIDE_2026,
        'No earlier than one hundred five (105) days nor later than 5:00 p.m. on the seventy-fifth (75th) day before the election.',
        NEW_WINDOW_FROM,
      ),
      closesTime: cite(
        'Mississippi Secretary of State, 2026 Candidate Qualifying Guide',
        GUIDE_2026,
        'No earlier than one hundred five (105) days nor later than 5:00 p.m. on the seventy-fifth (75th) day before the election.',
        NEW_WINDOW_FROM,
      ),
    },
  },
];

type Filing = {
  readonly windows: readonly Versioned<Window>[];
  readonly runoffs: readonly Versioned<Runoff>[];
  readonly where: Computed<string>;
  readonly signatures: Citation;
};

const FILINGS: Readonly<Record<string, Filing>> = {
  [MS_SCHOOL_COUNTY_BOARD]: {
    windows: COUNTY_WINDOWS,
    runoffs: COUNTY_RUNOFFS,
    where: computed(
      'the county election commissioners',
      cite(
        'Miss. Code Ann. § 37-5-9',
        SB_2659_HTM,
        'provided that the candidate files with the county election commissioners, not more than',
        FIRST,
      ),
    ),
    signatures: cite(
      'Miss. Code Ann. § 37-5-9',
      SB_2144_HTM,
      'a petition of nomination signed by not less than fifty (50) qualified electors of the county residing within each supervisors district',
      FIRST,
    ),
  },
  [MS_SCHOOL_TRUSTEE]: {
    windows: TRUSTEE_WINDOWS,
    runoffs: TRUSTEE_RUNOFFS,
    where: computed(
      'the county registrar',
      cite(
        'Miss. Code Ann. § 37-7-225',
        SB_2659_HTM,
        'provided that such candidate shall have filed with the county registrar, not more than',
        FIRST,
      ),
    ),
    signatures: cite(
      'Miss. Code Ann. § 37-7-225',
      SB_2659_HTM,
      'a petition of nomination signed by not less than fifty (50) qualified electors of the school district',
      FIRST,
    ),
  },
};

function filingOf(trackSet: string): Filing {
  const filing = FILINGS[trackSet];
  if (filing === undefined) {
    throw new RangeError(`ms schools: unknown track set ${trackSet}`);
  }
  return filing;
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** Whether the office is elected in `year`: every year, or Holmes County's cited cycle. */
function electedIn(office: OfficeRef, year: number): boolean {
  if (office.templateKey !== MS_SCHOOL_HOLMES_KEY) {
    return true;
  }
  return year >= HOLMES_FIRST_YEAR && (year - HOLMES_FIRST_YEAR) % HOLMES_EVERY === 0;
}

function schoolContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MS_SCHOOL_BOARD) {
    throw new RangeError(`ms schools: unknown schedule ${office.schedule}`);
  }
  if (!electedIn(office, year)) {
    return [];
  }
  const general = novemberElectionDay(year);
  const runoff = selectVersion(filingOf(office.trackSet).runoffs, general);
  const generalCitation =
    office.templateKey === MS_SCHOOL_HOLMES_KEY && year >= HOLMES_FIRST_YEAR
      ? HOLMES_DATE
      : GENERAL_DATE;
  return [
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: generalCitation,
      electsOutright: false,
    },
    {
      date: addDays(general, runoff.weeks * 7),
      kind: 'general_runoff',
      party: null,
      dateCitation: runoff.citation,
      electsOutright: false,
    },
  ];
}

/** The calendar of the year and the next, so a roll across New Year finds its holiday. */
function calendarFor(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: 'MS',
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

function schoolTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const filing = filingOf(office.trackSet);
  // Runoffs are contests, not tracks: no paper is filed for one.
  if (contest.kind !== 'general') {
    return [];
  }
  const window = selectVersion(filing.windows, contest.date);
  const closes = daysBefore(contest.date, window.to);
  const rolled =
    window.roll === null
      ? closes
      : roll(closes, 'next_business_day', calendarFor(closes, holidays));
  const closesOn =
    window.roll !== null && rolled !== closes
      ? computed(rolled, window.roll)
      : computed(closes, window.window);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(daysBefore(contest.date, window.from), window.window),
      closesOn,
      closesTime: computed('17:00', window.closesTime),
      petitionOpens: null,
      petitionDue: closesOn,
      fee: computed({ kind: 'none' }, filing.signatures),
      signatures: computed({ kind: 'fixed', count: 50 }, filing.signatures),
      alternatives: [],
      whereToFile: filing.where,
      withdrawalDeadline: null,
    },
  ];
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
 * The run plan of a school board candidate: the seven generic steps, with the petition gathered
 * before it is filed with the qualifying papers, so `collect_signatures` is anchored to the
 * closing day with the statute's words.
 */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: 'MS',
  validFrom: NEW_WINDOW_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], {
      quote:
        'not more than * * * one hundred five (105) days and not less than * * * seventy-five (75) days prior to the date of such general election',
      sourceUrl: SB_2659_PDF,
      ruleCitation: 'Miss. Code Ann. § 37-5-9',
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

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || track !== 'nonpartisan' || on < NEW_WINDOW_FROM) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

export const msSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MS_SCHOOL_BOARD],
  trackSets: [MS_SCHOOL_COUNTY_BOARD, MS_SCHOOL_TRUSTEE],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office, year }) => schoolContests(office, year),
  filingTracks: ({ office, contest }, holidays) => schoolTracks(office, contest, holidays),
  // No canvass section was read for these elections: no computable date (D-322).
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};

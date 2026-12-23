// West Virginia's school and education boards (D-950, D-951): the county board of education, elected
// on a nonpartisan ballot on primary election day (one contest of kind `general` on that date, which
// decides the seats), its filing tracks and its run plan. The State Board of Education, the State
// Superintendent, the county superintendents and the boards of governors are appointed, so this
// part has no schedule for them.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { addDays, daysBefore, MONDAY, nthWeekdayOfMonth, SATURDAY, TUESDAY } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'WV';

/** The county board of education: its members are elected at each regular primary election. */
export const WV_SCHOOL_BOARD = 'wv_school_board';
/** The certificate of announcement with the county clerk, and the write-in certificate. */
export const WV_SCHOOL_NONPARTISAN = 'wv_school_nonpartisan';

const CODE = 'https://code.wvlegislature.gov/';
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline=';

/** The earliest contest this part's rules are fixtured for (the 2022 primary's calendar). */
const FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;

function cite(citation: string, path: string, quote: string): Citation {
  return { citation, sourceUrl: `${CODE}${path}/`, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** W. Va. Code § 3-5-1: the primary election day. */
export const PRIMARY_DAY = cite(
  'W. Va. Code § 3-5-1',
  '3-5-1',
  'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
);

/** W. Va. Code § 3-5-6(a): the board is elected on primary day on a nonpartisan ballot. */
export const BOARD_ON_PRIMARY_DAY = cite(
  'W. Va. Code § 3-5-6(a)',
  '3-5-6',
  'An election for the purpose of electing members of the county board of education shall be held on the same date as the primary elections, as provided by law, but upon a nonpartisan ballot printed for the purpose.',
);

/** W. Va. Code § 18-5-1b: members are elected at each regular primary election. */
export const BOARD_YEARS = cite(
  'W. Va. Code § 18-5-1b',
  '18-5-1b',
  'As the terms of county school board members who presently hold office expire, members shall be elected for four-year terms at the time of each regular primary election commencing with the year one thousand nine hundred ninety.',
);

/** W. Va. Code § 3-5-7(c): the filing period and the county clerk's hours on its last day. */
export const FILING_PERIOD = cite(
  'W. Va. Code § 3-5-7(c)',
  '3-5-7',
  'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
);

/** The same subsection's proviso: the county clerk's office closes at noon on the last day. */
export const CLERK_HOURS = cite(
  'W. Va. Code § 3-5-7(c)',
  '3-5-7',
  'The offices of the county clerk in all counties of the state shall be open on that final day of a political filing period from 9:00 a.m. until 12:00 p.m.',
);

/** W. Va. Code § 3-5-7(b)(2): a single county's office files with the county clerk. */
export const WHERE_TO_FILE = cite(
  'W. Va. Code § 3-5-7(b)(2)',
  '3-5-7',
  'Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates, State Senate, circuit judge or family court judge, shall file a certificate of announcement with the clerk the county commission.',
);

/** W. Va. Code § 3-5-8(a)(4): the board's filing fee. */
export const FILING_FEE = cite(
  'W. Va. Code § 3-5-8(a)(4)',
  '3-5-8',
  'A candidate for county board of education shall pay a fee of $25.',
);
const FEE_CENTS = 2500;
/** W. Va. Code § 3-5-8a: petition in lieu of filing fee (4 signatures per whole dollar = 100). */
export const PETITION_IN_LIEU = cite(
  'W. Va. Code § 3-5-8a',
  '3-5-8a',
  'The number of required signatures shall be four qualified voters for each whole dollar of the filing fee: Provided, That the filing fee shall be waived, in whole and not in part.',
);
const WRITE_IN_NO_FEE: Citation = {
  citation: 'W. Va. Code § 3-6-4a',
  sourceUrl: GUIDE_2026,
  quote: 'Write-in candidates are not required to pay a filing fee or collect signatures.',
  validFrom: FROM,
  validTo: null,
};

/** W. Va. Code § 3-5-11(b)(1): the withdrawal deadline of an election held with the primary. */
export const WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(1)',
  '3-5-11',
  'For primary or special primary elections or nonpartisan elections held in conjunction with a primary election: The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than the third Tuesday following the close of the candidate filing period.',
);
/** The third Tuesday after the last Saturday in January: three days, then two weeks. */
const WITHDRAWAL_DAYS = 17;

/** W. Va. Code § 3-6-4a(c)(1): the write-in certificate's deadline. */
export const WRITE_IN = cite(
  'W. Va. Code § 3-6-4a(c)(1)',
  '3-6-4a',
  'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
);
const WRITE_IN_DAYS = 49;

/** W. Va. Code § 3-6-4a(b): the write-in certificate is filed with the same officer. */
export const WRITE_IN_WHERE = cite(
  'W. Va. Code § 3-6-4a(b)',
  '3-6-4a',
  'The certificate of announcement shall be filed with the filing officer for the political division of the office as prescribed in section seven, article five of this chapter.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The primary election day of `year`: the second Tuesday in May. */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

/** The first day of the filing period: the second Monday in January of the primary's year. */
export function filingOpens(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 1, MONDAY, 2);
}

/** The last day of the filing period: the last Saturday in January of the primary's year. */
export function filingCloses(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 1, SATURDAY, -1);
}

function boardContests(year: number): readonly ContestOut[] {
  // An even year from the first fixtured one: the regular primary, on which the board is elected.
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: primaryDay(year),
      kind: 'general',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
  ];
}

function boardTracks(contest: ContestRef): readonly TrackOut[] {
  // Only the primary-day election of an even year has these papers.
  const year = yearOf(contest.date);
  if (contest.kind !== 'general' || contest.date !== primaryDay(year) || year < FIRST_YEAR) {
    return [];
  }
  const closesOn = filingCloses(year);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(filingOpens(year), FILING_PERIOD),
      closesOn: computed(closesOn, FILING_PERIOD),
      // In person, the county clerk's office takes the certificate until noon of the last day.
      closesTime: computed('12:00', CLERK_HOURS),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'fixed', cents: FEE_CENTS }, FILING_FEE),
      signatures: computed<SignatureRule>({ kind: 'none' }, FILING_PERIOD),
      alternatives: [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed<SignatureRule>({ kind: 'fixed', count: 100 }, PETITION_IN_LIEU),
        },
      ],
      whereToFile: computed('the clerk of the county commission', WHERE_TO_FILE),
      withdrawalDeadline: computed(addDays(closesOn, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
    {
      track: 'write_in',
      opensOn: null,
      closesOn: computed(daysBefore(contest.date, WRITE_IN_DAYS), WRITE_IN),
      // "The close of business" names no hour.
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: computed<FeeRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
      signatures: computed<SignatureRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
      alternatives: [],
      whereToFile: computed('the clerk of the county commission', WRITE_IN_WHERE),
      withdrawalDeadline: null,
    },
  ];
}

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
    // No section read sets a notary fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD = 'school-board';
const BOARD_TEMPLATE = boardTemplate();

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || on < FROM) {
    return null;
  }
  return track === 'nonpartisan' || track === 'write_in' ? BOARD_TEMPLATE : null;
}

export const wvSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [WV_SCHOOL_BOARD],
  trackSets: [WV_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule !== WV_SCHOOL_BOARD) {
      throw new RangeError(`wv schools: unknown schedule ${office.schedule}`);
    }
    return boardContests(year);
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet !== WV_SCHOOL_NONPARTISAN) {
      throw new RangeError(`wv schools: unknown track set ${office.trackSet}`);
    }
    return boardTracks(contest);
  },
  // The canvass sections were not read for a computable date (D-322).
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};

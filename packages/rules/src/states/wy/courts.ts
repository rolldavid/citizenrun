// Wyoming's courts (D-950). Every justice and judge the governor appoints from the judicial
// nominating commission's list, and every circuit and chancery court judge the code brings under
// the same section, stands only for retention: at the general election before the term ends, on a
// nonpartisan judicial ballot, a majority voting yes retains them (Wyo. Const. art. 5, sec. 4(g),
// (h); W.S. 5-9-110, 5-13-107; 22-2-105(a)). A retention contest (O-E), with no party, that elects
// nobody outright. The one paper is the judge's declaration of intent, filed "not more than 6
// months nor less than 3 months before the general election" (art. 5, sec. 4(h)): the incumbent's
// track. A full-time circuit court magistrate stands for retention in the county (W.S. 5-9-207(b))
// and the code gives no paper for it, so its track set returns no track. Which year a seat is up
// follows its judge's appointment, so the template gives no stagger and stage 4 counts the years
// unknown (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { novemberElectionDay, roll } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATE = 'WY';

/** The schedule of every court office, and the track set of the judges who file a declaration. */
export const WY_COURT_RETENTION = 'wy_court_retention';
/** The track set of a full-time circuit court magistrate: retained with no paper filed. */
export const WY_COURT_MAGISTRATE = 'wy_court_magistrate';

/** The office types this part answers the run plan of. */
export const WY_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/**
 * The first contest date the part serves: the earliest general election its fixtures reproduce is
 * the 2022 one, and every text it cites was in force then.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** Art. 5, sec. 4(h): the declaration's window, in months before the general election. */
export const OPENS_MONTHS_BEFORE = 6;
export const CLOSES_MONTHS_BEFORE = 3;

const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';
const CONSTITUTION = 'https://wyoleg.gov/statutes/compress/title97.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FIRST_SERVED_DATE, validTo: null };
}

const GENERAL_ELECTION = cite(
  'W.S. 22-2-104(a)',
  TITLE_22,
  '(a) A general election shall be held for all the precincts of this state on the Tuesday next following the first Monday in November of each even-numbered year.',
);
const DECLARATION = cite(
  'Wyo. Const. art. 5, § 4(h)',
  CONSTITUTION,
  'A justice or judge selected hereunder, or one that is in office upon the effective date of this amendment, who shall desire to retain his judicial office a succeeding term, following the expiration of his existing term of office, shall file with the appropriate office not more than 6 months nor less than 3 months before the general election to be held before the expiration of his existing term of office a declaration of intent to stand for election for a succeeding term.',
);
const FIRST_DAY = cite(
  'W.S. 22-2-110(a)',
  TITLE_22,
  'If the first day of a time period falls on a Saturday, Sunday or full legal holiday, the preceding day which is not a Saturday, Sunday or full legal holiday shall be used.',
);
const LAST_DAY = cite(
  'W.S. 22-2-110(a)',
  TITLE_22,
  'If the last day of a time period falls on a Saturday, Sunday or full legal holiday, the next day which is not a Saturday, Sunday or full legal holiday shall be used.',
);
const ON_THE_BALLOT = cite(
  'Wyo. Const. art. 5, § 4(h)',
  CONSTITUTION,
  'When such a declaration of intent is filed, the appropriate electorate shall vote upon a nonpartisan judicial ballot on the question of retention in or rejection from office of such justice or judge, and if a majority of those voting on the question vote affirmatively, the justice or judge shall be elected to serve the succeeding term prescribed by law.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WY courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== WY_COURT_RETENTION) {
    throw new RangeError(`WY courts: unknown schedule ${office.schedule}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/**
 * The same day of the month `months` calendar months before `date`. The general election falls on
 * 2 to 8 November, so six and three months before are 2 to 8 May and 2 to 8 August, days every
 * month has.
 */
export function monthsBefore(date: IsoDate, months: number): IsoDate {
  const year = yearOf(date);
  const month = Number(date.slice(5, 7)) - months;
  const shifted = month >= 1 ? { year, month } : { year: year - 1, month: month + 12 };
  return `${String(shifted.year)}-${String(shifted.month).padStart(2, '0')}-${date.slice(8, 10)}`;
}

/** The holidays of the date's year with the years around it, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR - 1 && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * The question of retention is put at the general election (art. 5, sec. 4(g), (h); 22-2-105(a)),
 * held on the Tuesday after the first Monday in November of each even year (22-2-104(a)): a
 * retention contest (O-E) on that date. An odd year has no general election, so no contest. The
 * dates are the same for every court, so they never depend on the template key.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/**
 * The declaration's first day: six months before the general election, always a Sunday (2 to 8
 * May), which 22-2-110(a) moves back to the Friday before.
 */
export function declarationOpens(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = monthsBefore(general, OPENS_MONTHS_BEFORE);
  return {
    value: roll(unrolled, 'previous_business_day', calendarAround(unrolled, holidays)),
    citation: { ...DECLARATION, citation: `${DECLARATION.citation}; ${FIRST_DAY.citation}` },
  };
}

/**
 * The declaration's last day: three months before the general election, always a Monday (2 to 8
 * August), which 22-2-110(a) would move to the next business day were it ever one of none.
 */
export function declarationCloses(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = monthsBefore(general, CLOSES_MONTHS_BEFORE);
  return {
    value: roll(unrolled, 'next_business_day', calendarAround(unrolled, holidays)),
    citation: { ...DECLARATION, citation: `${DECLARATION.citation}; ${LAST_DAY.citation}` },
  };
}

/** The judge's declaration of intent: the incumbent's track. */
function retentionTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  return {
    track: 'incumbent',
    opensOn: declarationOpens(contest.date, holidays),
    closesOn: declarationCloses(contest.date, holidays),
    // Art. 5, sec. 4(h) states no hour.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    // Declaration of intent only; no filing fee is required for judicial retention.
    fee: { value: { kind: 'none' }, citation: DECLARATION },
    signatures: { value: { kind: 'none' }, citation: DECLARATION },
    alternatives: [],
    // "the appropriate office" (art. 5, sec. 4(h)); no section names it.
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === WY_COURT_MAGISTRATE) {
    // 5-9-207(b) puts a full-time magistrate's retention to the county's voters and gives no
    // declaration or other paper for it.
    return [];
  }
  if (office.trackSet !== WY_COURT_RETENTION) {
    throw new RangeError(`WY courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  assertServed(yearOf(contest.date));
  return [retentionTrack(contest, holidays)];
}

/**
 * The state canvassing board's certification closes on no day the code fixes (22-16-118, read by
 * the statewide family): no computable date (D-322).
 */
function certificationDate(office: OfficeRef): Computed<IsoDate> | null {
  assertSchedule(office);
  return null;
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting justice's or judge's plan for another term: the generic steps in their order
 * (PIPE-runplan-format); the declaration of intent is the paper, and the ballot is art. 5,
 * sec. 4(h)'s nonpartisan judicial question.
 */
export const WY_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: FIRST_SERVED_DATE,
  steps: [
    {
      id: 'check_eligibility',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'choose_ballot_line',
      when: 'partisan',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['petition'],
      note: null,
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['declaration'],
      note: null,
    },
    {
      id: 'pay_filing_fee',
      when: 'fee',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'file_paperwork',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'confirm_on_ballot',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: note(ON_THE_BALLOT),
    },
  ],
  // No section states a notarization or advertising cost.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting justice or judge files, and only the declaration of intent: the incumbent's track. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!WY_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < WY_COURT_RETENTION_PLAN.validFrom ? null : WY_COURT_RETENTION_PLAN;
}

export const wyCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [WY_COURT_RETENTION],
  trackSets: [WY_COURT_RETENTION, WY_COURT_MAGISTRATE],
  runPlanOfficeTypes: WY_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office }) => certificationDate(office),
  runPlan,
};

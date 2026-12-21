// Utah's courts (D-950): every justice and judge of a court of record is appointed and then stands
// only in an unopposed retention election on the nonpartisan ballot of the regular general election
// (Utah Const. art. VIII, secs. 8 and 9; Utah Code 20A-12-201). The justice or judge who wishes to
// retain office files a declaration of candidacy from July 1 to 5 p.m. on July 15 of the election
// year, the one paper of the contest, written as the incumbent's track. The question is a retention
// contest (O-E): no party, and it elects nobody outright. Which year a seat is up follows its judge's
// appointment, so the template gives no stagger and stage 4 counts the years unknown (D-923).
import { MONDAY, novemberElectionDay, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

export const UT_COURT_RETENTION = 'ut_court_retention';

/** The office types this part answers the run plan of. */
export const UT_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/**
 * The first contest date the part serves: the earliest Lieutenant Governor's notice of election its
 * fixtures reproduce is the 2022 one, which states the same July window as every later notice.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The day the version of 20A-12-201 read for the fee and the filing office took effect. */
export const FEE_TEXT_FROM: IsoDate = '2026-03-13';

const CODE = 'https://le.utah.gov/xcode';

function code(
  section: string,
  path: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
): Citation {
  return {
    citation: `Utah Code ${section}`,
    sourceUrl: `${CODE}/${path}`,
    quote,
    validFrom,
    validTo: null,
  };
}

const GENERAL_ELECTION = code(
  '20A-1-201(1)',
  'Title20A/Chapter1/C20A-1-S201_2023022720230227.html',
  'A regular general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
const RETENTION_ELECTION = code(
  '20A-12-201(1)(a)',
  'Title20A/Chapter12/C20A-12-S201_2026031320260313.html',
  'Each judicial appointee to a court is subject to an unopposed retention election at the first general election held more than three years after the judge or justice was appointed.',
);
const DECLARATION_PERIOD = code(
  '20A-12-201(2)(a)(i)',
  'Title20A/Chapter12/C20A-12-S201_2026031320260313.html',
  "file a declaration of candidacy with the lieutenant governor, or with the county clerk in the candidate's county of residence, within the period beginning on July 1 and ending at 5 p.m. on July 15 in the year of a regular general election",
);
const WHERE_TO_FILE = { ...DECLARATION_PERIOD, validFrom: FEE_TEXT_FROM };
const FILING_FEE = code(
  '20A-12-201(2)(a)(ii)',
  'Title20A/Chapter12/C20A-12-S201_2026031320260313.html',
  'pay a filing fee of $50.',
  FEE_TEXT_FROM,
);
const NEXT_BUSINESS_DAY = code(
  '20A-1-104(4)',
  'Title20A/Chapter1/C20A-1-S104_2026050620260506.html',
  'if a deadline described in this title ends on a weekend or holiday, the deadline is extended to the next business day',
);
/** The Lieutenant Governor's notice that shows the period's first day moved off a Sunday. */
const OPENING_MOVED: Citation = {
  citation: 'Lieutenant Governor, Notice of Election, 2018 Regular General Election, item 4',
  sourceUrl: 'https://vote.utah.gov/wp-content/uploads/2023/09/2018-Election-Notice.pdf',
  quote:
    'the Declaration of Candidacy filing period for justices and judges of a court of record begins Monday, July 2, 2018 and ends at 5:00 p.m., Monday, July 16, 2018, and;',
  validFrom: FIRST_SERVED_DATE,
  validTo: null,
};
const STATE_CANVASS = code(
  '20A-4-306(1)(a)(i)',
  'Title20A/Chapter4/C20A-4-S306_2025050720250507.html',
  'on the fourth Monday of November, at noon; or',
);
function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`UT courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== UT_COURT_RETENTION) {
    throw new RangeError(`UT courts: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== UT_COURT_RETENTION) {
    throw new RangeError(`UT courts: unknown track set ${office.trackSet}`);
  }
}

/**
 * Retention is on the regular general election ballot of each even year (20A-1-201, 20A-12-201): a
 * retention contest (O-E) on the general's date. An odd year has no regular general election, so no
 * retention contest (D-923: no contest in a year no cited source anchors).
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

/** July 1 of the election year, moved off a weekend or holiday as the 2018 notice moved it. */
export function declarationOpens(electionYear: number, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = `${String(electionYear)}-07-01`;
  const value = roll(unrolled, 'next_business_day', holidays(electionYear));
  return { value, citation: value === unrolled ? DECLARATION_PERIOD : OPENING_MOVED };
}

/** 5 p.m. on July 15 of the election year, extended to the next business day (20A-1-104(4)). */
export function declarationCloses(
  electionYear: number,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const unrolled = `${String(electionYear)}-07-15`;
  const value = roll(unrolled, 'next_business_day', holidays(electionYear));
  return { value, citation: value === unrolled ? DECLARATION_PERIOD : NEXT_BUSINESS_DAY };
}

/** The declaration to be retained: the incumbent's track. */
function retentionTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const feeText = contest.date >= FEE_TEXT_FROM;
  const fee: Computed<FeeRule> | null = feeText
    ? { value: { kind: 'fixed', cents: 5000 }, citation: FILING_FEE }
    : null;
  return {
    track: 'incumbent',
    opensOn: declarationOpens(year, holidays),
    closesOn: declarationCloses(year, holidays),
    closesTime: { value: '17:00', citation: DECLARATION_PERIOD },
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: { value: { kind: 'none' }, citation: DECLARATION_PERIOD },
    alternatives: [],
    whereToFile: feeText
      ? {
          value:
            "the lieutenant governor, or the county clerk of the candidate's county of residence",
          citation: WHERE_TO_FILE,
        }
      : null,
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertTrackSet(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  return [retentionTrack(contest, holidays)];
}

/** The state board of canvassers convenes on the fourth Monday of November (20A-4-306). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return null;
  }
  return {
    value: nthWeekdayOfMonth(yearOf(contest.date), 11, MONDAY, 4),
    citation: STATE_CANVASS,
  };
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting justice's or judge's plan for another term: the generic steps in their order
 * (PIPE-runplan-format); the declaration is the one of 20A-12-201(2), with its fee, and the ballot is the
 * unopposed retention question on the nonpartisan ballot.
 */
export const UT_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: 'UT',
  validFrom: FEE_TEXT_FROM,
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
      note: note(DECLARATION_PERIOD),
    },
    {
      id: 'pay_filing_fee',
      when: 'fee',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: note(FILING_FEE),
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
      note: note(RETENTION_ELECTION),
    },
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting justice or judge files, and only the declaration to be retained. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!UT_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < UT_COURT_RETENTION_PLAN.validFrom ? null : UT_COURT_RETENTION_PLAN;
}

export const utCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [UT_COURT_RETENTION],
  trackSets: [UT_COURT_RETENTION],
  runPlanOfficeTypes: UT_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

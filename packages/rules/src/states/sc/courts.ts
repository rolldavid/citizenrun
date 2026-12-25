// South Carolina's courts (D-950): the judges of probate, the one judicial office South Carolina's
// voters elect, one in each county for four years at every alternate general election reckoning
// from 1958. The Supreme Court, the Court of Appeals, the circuit and family courts and the
// Administrative Law Court are elected by the General Assembly, magistrates and masters-in-equity
// are appointed by the Governor, and municipal judges by their councils. A judge of probate is
// nominated at the June party primary, with a second primary two weeks later when no candidate has a
// majority, or by a nominating petition for the November general election. No section read requires
// a write-in candidate to file.
import {
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
  TUESDAY,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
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

const STATE = 'SC';

/** The schedule and the track set of every judge of probate. */
export const SC_COURT_PROBATE = 'sc_court_probate';

/**
 * The first contest date whose filing tracks the part serves: the 2018 elections, the first under
 * the text of S.C. Code § 7-11-15 that 2018 Act No. 142 made effective on 15 March 2018, and the
 * earliest published calendar the fixtures reproduce.
 */
export const FIRST_SERVED_DATE: IsoDate = '2018-03-15';
/** The first year whose contests the part gives: the first year a publication read names the parties. */
export const FIRST_CONTEST_YEAR = 2022;
/** The year the statute reckons the judges' alternate general elections from (S.C. Code § 7-13-30). */
export const PROBATE_CYCLE_FROM = 1958;
/** 2026 Act No. 137 (H.3557): the new texts of §§ 7-11-15 and 7-13-40 take effect on 1 January 2027. */
const JANUARY_2027_TEXT: IsoDate = '2027-01-01';
const BEFORE_2027: IsoDate = '2026-12-31';

const CODE = 'https://www.scstatehouse.gov/code';
const NOMINATIONS = `${CODE}/t07c011`;
const ELECTIONS = `${CODE}/t07c013`;
const CANVASS = `${CODE}/t07c017.php`;
const PROBATE_COURTS = `${CODE}/t14c023.php`;
const SEC_CANDIDATES = 'https://scvotes.gov/candidates/';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PETITION_NO_FEE = cite(
  'South Carolina Election Commission, Candidates',
  SEC_CANDIDATES,
  'Generally, there are no filing fees for petition candidates. However, it is possible for a local jurisdiction, such as a municipality, to require a filing fee in addition to a petition.',
  FIRST_SERVED_DATE,
);

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// --- the election dates ---

/** The judges' cycle, which the fragment's stagger group follows. */
export const PROBATE_CYCLE = cite(
  'S.C. Code § 7-13-30',
  ELECTIONS,
  'The probate judge in every county shall be elected at every alternate general election, reckoning from the year 1958.',
  FIRST_SERVED_DATE,
);
const PRIMARY_DATE = cite(
  'S.C. Code § 7-13-40',
  ELECTIONS,
  'a party primary must be held by the party and conducted by the State Election Commission and the respective county boards of voter registration and elections on the second Tuesday in June of each general election year, and a second and third primary each two weeks successively thereafter, if necessary.',
  FIRST_SERVED_DATE,
);
const SECOND_PRIMARY_DATE = cite(
  'S.C. Code § 7-13-50',
  ELECTIONS,
  'A second primary, when necessary, must be held two weeks after the first and is subject to the rules governing the first primary.',
  FIRST_SERVED_DATE,
);
const GENERAL_DATE = cite(
  'S.C. Code § 7-13-10',
  ELECTIONS,
  'General elections for Federal, State and county officers in this State shall be held on the first Tuesday following the first Monday in November in each even-numbered year',
  FIRST_SERVED_DATE,
);

/**
 * The parties that hold the June primaries: the State Election Commission's publications of 2022
 * ("a runoff for a statewide office in both the Democratic and Republican Primaries"), 2024 ("The
 * Democratic Party and the Republican Party are holding Primaries on June 11") and 2026 ("the
 * primary in which you're voting (Democratic or Republican)"); a later year keeps that list.
 */
export const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** The second Tuesday of June (S.C. Code § 7-13-40). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

/** True in the years the judges of probate are elected: every fourth even year from 1958. */
export function isProbateYear(year: number): boolean {
  return year % 2 === 0 && (year - PROBATE_CYCLE_FROM) % 4 === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== SC_COURT_PROBATE) {
    throw new RangeError(`SC courts: unknown schedule ${office.schedule}`);
  }
  if (year < FIRST_CONTEST_YEAR) {
    throw new RangeError(`SC courts: ${String(year)} is before the first year served`);
  }
  if (!isProbateYear(year)) {
    return [];
  }
  const primary = primaryDay(year);
  const second = addDays(primary, 14);
  const contest = (
    date: IsoDate,
    kind: ContestOut['kind'],
    party: string | null,
    dateCitation: Citation,
  ): ContestOut => ({ date, kind, party, dateCitation, electsOutright: false });
  return [
    ...PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY_DATE)),
    ...PRIMARY_PARTIES.map((party) =>
      contest(second, 'primary_runoff', party, SECOND_PRIMARY_DATE),
    ),
    contest(novemberElectionDay(year), 'general', null, GENERAL_DATE),
  ];
}

// --- the papers ---

/** The party candidate's filing period of S.C. Code § 7-11-15(A) in one text. */
type FilingPeriod = {
  readonly opens: { readonly monthDay: string; readonly rolls: Citation | null };
  readonly closes: { readonly monthDay: string; readonly rolls: Citation };
  readonly period: Citation;
  readonly fee: Citation;
};

const FILING_PERIODS: readonly Versioned<FilingPeriod>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: BEFORE_2027,
    rule: {
      // Only the closing day moves; the 2024 calendar opens filing on Saturday 16 March.
      opens: { monthDay: '03-16', rolls: null },
      closes: {
        monthDay: '03-30',
        rolls: cite(
          'S.C. Code § 7-11-15(A)',
          NOMINATIONS,
          'If March thirtieth is on a Saturday or Sunday, the time for filing extends to the next regular business day.',
          FIRST_SERVED_DATE,
          BEFORE_2027,
        ),
      },
      period: cite(
        'S.C. Code § 7-11-15(A)',
        NOMINATIONS,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March thirtieth as provided in this section.',
        FIRST_SERVED_DATE,
        BEFORE_2027,
      ),
      fee: cite(
        'S.C. Code § 7-13-40',
        ELECTIONS,
        'The filing fee for each office is one percent of the total salary for the term of that office or one hundred dollars, whichever amount is greater.',
        FIRST_SERVED_DATE,
        BEFORE_2027,
      ),
    },
  },
  {
    validFrom: JANUARY_2027_TEXT,
    validTo: null,
    rule: {
      opens: {
        monthDay: '03-16',
        rolls: cite(
          'S.C. Code § 7-11-15(A) (2026 Act No. 137)',
          NOMINATIONS,
          'If March sixteenth is on a Saturday or Sunday, then the time for filing begins at noon on the next business day.',
          JANUARY_2027_TEXT,
        ),
      },
      closes: {
        monthDay: '03-25',
        rolls: cite(
          'S.C. Code § 7-11-15(A) (2026 Act No. 137)',
          NOMINATIONS,
          'If March twenty-fifth is on a Saturday or Sunday, then the time for filing extends to noon on the next business day.',
          JANUARY_2027_TEXT,
        ),
      },
      period: cite(
        'S.C. Code § 7-11-15(A) (2026 Act No. 137)',
        NOMINATIONS,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March twenty-fifth as provided in this section.',
        JANUARY_2027_TEXT,
      ),
      fee: cite(
        'S.C. Code § 7-11-15(B) (2026 Act No. 137)',
        NOMINATIONS,
        'All candidates seeking nomination by political party primary or political party convention for a general election or special election must pay a filing fee equal to one percent of the total salary for the term of the applicable office, or one hundred dollars, whichever is greater.',
        JANUARY_2027_TEXT,
      ),
    },
  },
];

const PRIMARY_WHERE = cite(
  'S.C. Code § 7-11-15(A)(3)',
  NOMINATIONS,
  'Candidates seeking nomination for a countywide or less than countywide office shall file their statements of intention of candidacy and party pledge and submit any filing fees with the county board of voter registration and elections in the county of their residence.',
  FIRST_SERVED_DATE,
);

const PETITION_DUE = cite(
  'S.C. Code § 7-13-351',
  ELECTIONS,
  "if the petition is submitted to the officer, commissioner, or other authority, as the case may be, for general elections held under Section 7-13-10, not later than twelve o'clock noon on July fifteenth or, if July fifteenth falls on Saturday or Sunday, not later than twelve o'clock noon on the following Monday.",
  FIRST_SERVED_DATE,
);
const WITHDRAWAL = cite(
  'S.C. Code § 7-13-390',
  ELECTIONS,
  'After the proper officer, board of voter registration and elections or other authority has been notified of the nomination, as hereinbefore specified, of any candidate for office, he shall not withdraw such nomination unless upon the written request of the candidate so nominated made at least thirty days before the day of election.',
  FIRST_SERVED_DATE,
);
const PETITION_SIGNATURES = cite(
  'S.C. Code § 7-11-70',
  NOMINATIONS,
  "A candidate's nominating petition for any office in this State shall contain the signatures of at least five percent of the qualified registered electors of the geographical area of the office for which he offers as a candidate; provided, that no petition candidate is required to furnish the signatures of more than ten thousand qualified registered electors for any office.",
  FIRST_SERVED_DATE,
);
const PETITION_WHERE = cite(
  'S.C. Code § 7-11-70',
  NOMINATIONS,
  'The petition must be certified to the State Election Commission in the case of national, state, circuit, and multicounty district offices; with the county board of voter registration and elections in the case of countywide or less than countywide offices with the exception of municipal offices',
  FIRST_SERVED_DATE,
);

const NOON = '12:00';
const COUNTY_BOARD = 'the county board of voter registration and elections';
/** One percent of the salary of a four-year term (S.C. Code § 14-23-30) is four percent of a year's. */
const PROBATE_TERM_YEARS = 4;

function isWeekend(d: IsoDate): boolean {
  const day = weekdayOf(d);
  return day === 0 || day === 6;
}

/**
 * A day the statute moves only off a Saturday or Sunday, to the next day that is not a Saturday,
 * Sunday or legal holiday (S.C. Code §§ 7-11-15(A), 7-13-351).
 */
function movedOffWeekend(
  unrolled: IsoDate,
  citation: Citation,
  rolls: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  if (!isWeekend(unrolled)) {
    return computed(unrolled, citation);
  }
  return computed(roll(unrolled, 'next_business_day', holidays(yearOf(unrolled))), rolls);
}

/** The Monday after a 15 July that falls on a Saturday or Sunday (S.C. Code § 7-13-351). */
function petitionDue(year: number): Computed<IsoDate> {
  const unrolled = `${String(year)}-07-15`;
  const day = weekdayOf(unrolled);
  const moved = day === 6 ? addDays(unrolled, 2) : day === 0 ? addDays(unrolled, 1) : unrolled;
  return computed(moved, PETITION_DUE);
}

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

/** The statement of intention of candidacy and party pledge, filed with the county board. */
function partyPrimaryTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const { opens, closes, period, fee } = selectVersion(FILING_PERIODS, contest.date);
  const opensOn =
    opens.rolls === null
      ? computed(`${String(year)}-${opens.monthDay}`, period)
      : movedOffWeekend(`${String(year)}-${opens.monthDay}`, period, opens.rolls, holidays);
  return {
    ...emptyTrack(
      'party_primary',
      movedOffWeekend(`${String(year)}-${closes.monthDay}`, period, closes.rolls, holidays),
    ),
    opensOn,
    closesTime: computed(NOON, period),
    fee: computed(
      { kind: 'percent_of_annual_pay', percent: PROBATE_TERM_YEARS, minimumCents: 10_000 },
      fee,
    ),
    signatures: computed({ kind: 'none' }, period),
    whereToFile: computed(COUNTY_BOARD, PRIMARY_WHERE),
  };
}

/** The nominating petition for the general election, submitted to the county board. */
function petitionTrack(contest: ContestRef): TrackOut {
  const due = petitionDue(yearOf(contest.date));
  return {
    ...emptyTrack('independent', due),
    closesTime: computed(NOON, PETITION_DUE),
    petitionDue: due,
    fee: computed({ kind: 'none' }, PETITION_NO_FEE),
    signatures: computed({ kind: 'percent_of_registered', percent: 5 }, PETITION_SIGNATURES),
    whereToFile: computed(COUNTY_BOARD, PETITION_WHERE),
    withdrawalDeadline: computed(addDays(contest.date, -30), WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== SC_COURT_PROBATE) {
    throw new RangeError(`SC courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [petitionTrack(contest)];
  }
  // No candidate files for a second primary (S.C. Code § 7-13-50), and the judges have no other
  // contest of their own.
  return [];
}

// --- certification (D-322) ---

const PRIMARY_CANVASS = cite(
  'S.C. Code § 7-17-510',
  CANVASS,
  "The board of voter registration and elections for the counties shall convene a meeting on the Thursday next following the primary, before one o'clock p.m. of that day and shall organize as the county board of canvassers for primaries.",
  FIRST_SERVED_DATE,
);
const GENERAL_CANVASS = cite(
  'S.C. Code § 7-17-10',
  CANVASS,
  "shall meet in some convenient place at the county seat on the Friday next following the election, before one o'clock in the afternoon of that day, and shall proceed to organize as the county board of canvassers.",
  FIRST_SERVED_DATE,
);

/** The county board of canvassers' meeting: the Thursday after a primary, the Friday after a general. */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== SC_COURT_PROBATE) {
    throw new RangeError(`SC courts: unknown schedule ${office.schedule}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return null;
  }
  if (contest.kind === 'primary' || contest.kind === 'primary_runoff') {
    return computed(addDays(contest.date, 2), PRIMARY_CANVASS);
  }
  if (contest.kind === 'general') {
    return computed(addDays(contest.date, 3), GENERAL_CANVASS);
  }
  return null;
}

// --- the run plan (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation, ruleCitation: string = citation.citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation };
}

const ELIGIBILITY = cite(
  'S.C. Code § 14-23-1040',
  PROBATE_COURTS,
  "No person is eligible to hold the office of judge of probate who is not at the time of his election a citizen of the United States and of this State, has not attained the age of twenty-one years upon his election, has not become a qualified elector of the county in which he is to be a judge, and has not received a four-year bachelor's degree from an accredited post-secondary institution or if he has received no degree he must have four years' experience as an employee in a probate judge's office in this State.",
  FIRST_SERVED_DATE,
);
const NOMINATION_METHODS = cite(
  'S.C. Code § 7-11-10(A)',
  NOMINATIONS,
  'Nominations for candidates for the offices to be voted on in a general or special election may be by political party primary, by political party convention, or by petition;',
  FIRST_SERVED_DATE,
);
/** The statement's form: subsection (C) until 2027, (E) of the text 2026 Act No. 137 enacts. */
const STATEMENT_FORM_QUOTE =
  'The statement of intention of candidacy required in this section and in Section 7-13-190(B) must be on a form designed and provided by the State Election Commission.';

type RunPlanVersion = { readonly validFrom: IsoDate; readonly statementSubsection: string };

const RUN_PLAN_VERSIONS: readonly Versioned<RunPlanVersion>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: BEFORE_2027,
    rule: { validFrom: FIRST_SERVED_DATE, statementSubsection: '(C)' },
  },
  {
    validFrom: JANUARY_2027_TEXT,
    validTo: null,
    rule: { validFrom: JANUARY_2027_TEXT, statementSubsection: '(E)' },
  },
];

const FILERS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    officeTypeId !== 'trial-judge' ||
    filer === null ||
    !FILERS.has(filer) ||
    on < FIRST_SERVED_DATE
  ) {
    return null;
  }
  const version = selectVersion(RUN_PLAN_VERSIONS, on);
  const primary = filer === 'party_primary';
  const statement: Note = {
    quote: STATEMENT_FORM_QUOTE,
    sourceUrl: NOMINATIONS,
    ruleCitation: `S.C. Code § 7-11-15${version.statementSubsection}`,
  };
  return {
    state: STATE,
    validFrom: version.validFrom,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBILITY)),
      step('choose_ballot_line', 'partisan', null, [], note(NOMINATION_METHODS)),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        primary ? null : note(PETITION_SIGNATURES),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        primary ? statement : null,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        primary ? note(PRIMARY_WHERE) : note(PETITION_DUE),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read sets a notary's fee, a required paid notice or the use of campaign funds for
    // childcare for these candidates.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const scCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [SC_COURT_PROBATE],
  trackSets: [SC_COURT_PROBATE],
  runPlanOfficeTypes: ['trial-judge'],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

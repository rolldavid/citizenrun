// Indiana's courts family part (D-950). The justices of the Supreme Court and the judges of the
// Court of Appeals and the Tax Court are appointed and then stand in retention elections at the
// general election (Ind. Const. art. 7, secs. 10 and 11). A judge of a circuit, superior or probate
// court, or of a Marion County township small claims court, is nominated at the May primary on a
// declaration of candidacy filed with the Election Division from 118 days to noon 88 days before
// the primary, and elected at the November general election; an independent files a petition of
// nomination, a write-in candidate a declaration of intent. The judges of the Allen County Superior
// Court and of the Vanderburgh Circuit and Superior Courts are elected at the general election
// without party designation, on a declaration filed in the same window; the judges of the Lake,
// Marion and St. Joseph Superior Courts are appointed and stand for retention. A filing deadline on
// a day the office is closed rolls to noon the next day it is open (IC 3-5-4-1.5). A judge who
// wishes to stand for retention files a statement: an appellate judge, or a judge of the Lake or St.
// Joseph Superior Court, with the Secretary of State by noon July 15 of the election year; a judge
// of the Marion Superior Court with the Secretary of State and the Marion County circuit court clerk
// by the deadline of the primary's declarations of candidacy. Without the statement the question
// is not put to the voters.
//
// Which year a judge's seat is elected follows the judge's own six-year term or appointment, which
// no source read states seat by seat: a seat is elected in a year an Election Division calendar or
// the Judicial Branch names for it, else in its cycle derived from certified results (D-942), else
// in no year (D-923). The Indiana Code's own pages (iga.in.gov) answered every request with an empty
// script shell, so every rule is cited to the Election Division's own publication that states it
// and names the section.
import { IN_NO_FEE } from './statewide.ts';
import { IN_TRIAL_JUDGE_FIRST_YEAR } from './cycle-data.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const ELECTIONS = 'https://www.in.gov/sos/elections/files';
/** The Election Division's 2026 Election Administrator's Manual. */
const MANUAL_2026 = `${ELECTIONS}/2026-Election-Administrators-Manual.FINAL.pdf`;
/** The Election Division's 2026 Candidate Guide. */
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
/** The Election Division's election calendars (Election Administrator's Edition). */
export const CALENDAR_2022 = `${ELECTIONS}/2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
export const CALENDAR_2024 = `${ELECTIONS}/2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
export const CALENDAR_2026 = `${ELECTIONS}/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf`;
/** The Indiana Judicial Branch's page of the appellate judges up for retention. */
const RETENTION_PAGE = 'https://www.in.gov/courts/retention';

/** Circuit, superior and probate courts: a party primary in May, the general in November. */
export const IN_COURT_PARTISAN = 'in_court_partisan';
/** The Marion County township small claims courts: the same contests, in their own years. */
export const IN_COURT_SMALL_CLAIMS = 'in_court_small_claims';
/** Allen Superior Court, Vanderburgh Circuit and Superior Courts: the general only, no party. */
export const IN_COURT_NONPARTISAN = 'in_court_nonpartisan';
/** The Supreme Court, the Court of Appeals and the Tax Court: retention at the general. */
export const IN_COURT_APPELLATE = 'in_court_appellate';
/** The Lake, Marion and St. Joseph Superior Courts: retention at the general. */
export const IN_COURT_LOCAL_RETENTION = 'in_court_local_retention';
/** The track set of a retention question: the judge's statement with the Secretary of State. */
export const IN_COURT_RETENTION = 'in_court_retention';
/** The Marion Superior Court's retention statement, in the primary's declaration window. */
export const IN_COURT_MARION_RETENTION = 'in_court_marion_retention';

/** The office types this part answers the run plan of. */
export const IN_COURT_RUN_PLAN_TYPES: readonly string[] = ['trial-judge'];

/** The first contest year of the texts read (the 2022 calendar is the earliest fixtured). */
const FIRST_YEAR = 2022;
const IN_FORCE: IsoDate = '2022-01-01';

const NOON: LocalTime = '12:00';
const MAY = 5;
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;
/** Days before the primary: the first and the last day of a declaration, and its withdrawal. */
const DECLARATION_OPENS = 118;
const DECLARATION_CLOSES = 88;
const DECLARATION_WITHDRAWAL = 81;
/** The month and day of the fixed deadlines before the general election. */
const PETITION_DUE = '06-30';
const PETITION_FILED = '07-15';
const WRITE_IN_DUE = '07-03';
const WITHDRAWAL_DUE = '07-15';
const RETENTION_STATEMENT_DUE = '07-15';
const SECRETARY_OF_STATE = 'the Indiana Secretary of State';
const MARION_STATEMENT_WHERE =
  'the Indiana Secretary of State and the Marion County circuit court clerk';
const ELECTION_DIVISION = 'the Indiana Election Division';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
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
  'IC 3-10-1-3',
  MANUAL_2026,
  'In Indiana, the primary election is held on the first Tuesday after the first Monday in May.',
);
const GENERAL = cite(
  'IC 3-10-2-1',
  MANUAL_2026,
  'Federal law requires the general election to be held on the first Tuesday after the first Monday in November in even-numbered years;',
);
const SMALL_CLAIMS_2022 = cite(
  '2022 Indiana Election Calendar, Offices on the Ballot',
  CALENDAR_2022,
  'Judges of circuit and superior court in several counties; Marion County township small claims judges',
  '2022-01-01',
  '2022-12-31',
);
const SMALL_CLAIMS_2026 = cite(
  '2026 Indiana Election Calendar, Offices on the Ballot',
  CALENDAR_2026,
  'Judges of Circuit and Superior court in several counties; Marion County township small claims court judges',
  '2026-01-01',
  '2026-12-31',
);

/** The years an Election Division calendar names the Marion County small claims judges. */
export const SMALL_CLAIMS_YEARS: ReadonlyMap<number, Citation> = new Map([
  [2022, SMALL_CLAIMS_2022],
  [2026, SMALL_CLAIMS_2026],
]);

const SUPREME_2022 = cite(
  '2022 Indiana Election Calendar, Offices on the Ballot',
  CALENDAR_2022,
  'Voters will vote on the retention of justices of the Indiana Supreme Court, a judge of the Indiana Court of Appeals, and local judges in several counties',
  '2022-01-01',
  '2022-12-31',
);
const SUPREME_2024 = cite(
  '2024 Indiana Election Calendar, Offices on the Ballot',
  CALENDAR_2024,
  'Voters will vote on the retention of justices of the Indiana Supreme Court, judges of the Indiana Court of Appeals, and local judges in several counties',
  '2024-01-01',
  '2024-12-31',
);
const APPELLATE_2026 = cite(
  'Indiana Judicial Branch, Judicial Retention: Judges up for Retention',
  RETENTION_PAGE,
  'The next judicial retention election for state appellate judges will take place in November 2026.',
  '2026-01-01',
  '2026-12-31',
);

/**
 * The years a published source names each appellate entry's retention question in: the Election
 * Division's calendars for the Supreme Court, and the Judicial Branch's list of the judges up in
 * 2026 (a Fourth and a Fifth District judge of the Court of Appeals and the Tax Court's judge). A
 * calendar that names the Court of Appeals without its district gives no year to a district.
 */
export const APPELLATE_YEARS: Readonly<Record<string, ReadonlyMap<number, Citation>>> = {
  'supreme-court-justice': new Map([
    [2022, SUPREME_2022],
    [2024, SUPREME_2024],
  ]),
  'court-of-appeals-judge-district-4': new Map([[2026, APPELLATE_2026]]),
  'court-of-appeals-judge-district-5': new Map([[2026, APPELLATE_2026]]),
  'tax-court-judge': new Map([[2026, APPELLATE_2026]]),
};

/** The first Tuesday after the first Monday in May (IC 3-10-1-3). */
export function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, MAY, MONDAY, 1), TUESDAY);
}

/** True when the office's verified 6-year class or result-derived cycle elects it in `year`. */
function derivedYear(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  if (cycle !== undefined) {
    return year % 2 === 0 && inCycle(cycle, year);
  }
  const first = IN_TRIAL_JUDGE_FIRST_YEAR.get(office.templateKey);
  return first !== undefined && year % 2 === 0 && (year - first) % 6 === 0;
}

function general(year: number, kind: 'general' | 'retention', citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind,
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

function primaryAndGeneral(year: number, generalCitation: Citation): readonly ContestOut[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY,
      electsOutright: false,
    })),
    general(year, 'general', generalCitation),
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  const schedule = office.schedule;
  if (
    schedule !== IN_COURT_PARTISAN &&
    schedule !== IN_COURT_SMALL_CLAIMS &&
    schedule !== IN_COURT_NONPARTISAN &&
    schedule !== IN_COURT_APPELLATE &&
    schedule !== IN_COURT_LOCAL_RETENTION
  ) {
    throw new RangeError(`in courts: unknown schedule ${schedule}`);
  }
  if (!Number.isInteger(year) || year < FIRST_YEAR) {
    return [];
  }
  switch (schedule) {
    case IN_COURT_PARTISAN:
      return derivedYear(office, year) ? primaryAndGeneral(year, GENERAL) : [];
    case IN_COURT_SMALL_CLAIMS: {
      const published = SMALL_CLAIMS_YEARS.get(year);
      if (published !== undefined) {
        return primaryAndGeneral(year, published);
      }
      return derivedYear(office, year) ? primaryAndGeneral(year, GENERAL) : [];
    }
    case IN_COURT_NONPARTISAN:
      return derivedYear(office, year) ? [general(year, 'general', GENERAL)] : [];
    case IN_COURT_APPELLATE: {
      const published = APPELLATE_YEARS[office.templateKey]?.get(year);
      if (published !== undefined) {
        return [general(year, 'retention', published)];
      }
      return derivedYear(office, year) ? [general(year, 'retention', GENERAL)] : [];
    }
    case IN_COURT_LOCAL_RETENTION:
      return derivedYear(office, year) ? [general(year, 'retention', GENERAL)] : [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const DECLARATION = cite(
  'IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6',
  MANUAL_2026,
  'Current law requires that all candidates affiliated with one of the two major political parties file a declaration of candidacy with the appropriate authority between one hundred eighteen (118) days and noon (prevailing local time), eighty-eight (88) days before the primary election.',
);
const DECLARATION_WITHDRAWN = cite(
  'IC 3-8-2-20',
  MANUAL_2026,
  'The deadline to withdraw a declaration of candidacy is noon (prevailing local time) eighty-one (81) days before the primary election.',
);
const NO_PETITION = cite(
  'IC 3-8-2-5',
  GUIDE_2026,
  '(Petitions signed by registered voters are NOT required of Democratic or Republican Party candidates for these offices.)',
);
const WHERE_JUDICIAL = cite(
  'IC 3-8-2-5',
  MANUAL_2026,
  'Judge of a circuit, superior, probate, or small claims court; prosecuting attorneys Indiana Election Division',
);
const NONPARTISAN_DECLARATION = cite(
  'IC 3-8-2-4; IC 3-8-2-5',
  GUIDE_2026,
  'The first day to file with the Election Division is Wednesday, January 7, 2026, and the DEADLINE to file is 12:00 p.m. or noon (ET), on Friday, February 6, 2026. (IC 3-8-2-4; IC 3-8-2-5)',
);
const NONPARTISAN_WHERE = cite(
  'IC 33-33-2-9',
  GUIDE_2026,
  'A candidate for Allen County Superior Court judge must file a declaration of candidacy and a receipt showing the timely filing of the statement of economic interests with the Election Division (CAN-41).',
);
const PETITION_FIRST_DAY = cite(
  'IC 3-8-6-10',
  CALENDAR_2026,
  'First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2026 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. (IC 3-8-6-10)',
  '2026-01-01',
);
const PETITION_TO_REGISTRATION = cite(
  'IC 3-8-6-10; IC 3-5-4-1.5',
  MANUAL_2026,
  'the deadline for filing petitions with the county voter registration official, which is noon, June 30.',
);
const PETITION_TO_DIVISION = cite(
  'IC 3-8-6-12; IC 3-5-4-1.5',
  MANUAL_2026,
  'The deadline to file certified petitions of nomination along with the candidate’s consent and statement of economic interests in noon (local prevailing time), July 15 before the election, pursuant to state law.',
);
const PETITION_WHERE = cite(
  'IC 3-8-6-12; IC 3-8-6-14(a)',
  GUIDE_2026,
  'and who wishes to be a candidate for a judicial office or for prosecuting attorney at the general election, must file a written consent to become a candidate (CAN-20) and a certified petition of nomination (CAN-19) with the Election Division.',
);
const PETITION_WITHDRAWN = cite(
  'IC 3-8-6-13.5; IC 3-5-4-1.5',
  MANUAL_2026,
  'A candidate may withdraw a petition of nomination not later than noon (prevailing local time), July 15, before the General or Municipal Election.',
);
const WRITE_IN_FIRST_DAY = cite(
  'IC 3-8-2-2.5; IC 3-8-2-4',
  CALENDAR_2026,
  'First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.',
  '2026-01-01',
);
const WRITE_IN = cite(
  'IC 3-8-2-2.5; IC 3-8-2-4; IC 3-5-4-1.5',
  GUIDE_2026,
  '(Deadline date moves from noon, July 3, 2026, to noon, July 6, 2026, due to July 3, 2026, being on an observed state holiday)',
);
const WRITE_IN_WHERE = cite(
  'IC 3-8-2-2.5',
  MANUAL_2026,
  'For those candidates running for federal, statewide, state legislative, or judicial office, including prosecuting attorney in even-numbered years, the CAN-3 and the specialized statement of economic interests is filed with the secretary of state or Indiana Election Division.',
);
const WRITE_IN_WITHDRAWN = cite(
  'IC 3-8-2-2.7; IC 3-5-4-1.5',
  MANUAL_2026,
  'A write-in candidate may withdraw not later than noon (prevailing local time), July 15.',
);

const APPELLATE_STATEMENT = cite(
  'IC 33-24-2-2; IC 33-25-2-2',
  MANUAL_2026,
  'they must first file a statement with the Indiana Secretary of State, not later than noon, July 15 before the general election indicating that the Justice or judge wishes to have their judicial retention question placed on the ballot.',
);
const LOCAL_STATEMENT = cite(
  'IC 33-33-45-42; IC 33-33-71-43',
  MANUAL_2026,
  'the judge must file a statement with the Indiana Secretary of State, not later than noon, July 15 before the general election indicating that the judge wishes to have their judicial retention question placed on the ballot in their county.',
);
const MARION_STATEMENT = cite(
  'IC 33-33-49-13.3; IC 3-8-2-4',
  MANUAL_2026,
  'the judge must file a statement with the Indiana Secretary of State and the Marion County circuit court clerk, not later than the deadline for a candidate to file a declaration of candidacy for the primary election under IC 3-8-2-4 in the year the judge’s term is to expire,',
);
const MARION_WINDOW = cite(
  'IC 33-33-49-13.3',
  GUIDE_2026,
  'The first day that a Marion County Superior Court judge may file a statement is Wednesday, January 7, 2026, and the DEADLINE to file is 12:00 p.m. or noon (ET), Friday, February 6, 2026. (IC 33-33-49-13.3)',
);

/** A deadline on a day the office is closed rolls to the next day it is open (IC 3-5-4-1.5). */
function rolled(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

function onDay(year: number, monthDay: string, holidays: StateHolidays): IsoDate {
  return rolled(`${String(year)}-${monthDay}`, holidays);
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  closesTime: Citation,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(NOON, closesTime),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration of candidacy for a major party's primary nomination, with the Election Division. */
function declarationTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    ...track(
      'party_primary',
      computed(rolled(daysBefore(primary, DECLARATION_CLOSES), holidays), DECLARATION),
      DECLARATION,
    ),
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS), DECLARATION),
    signatures: computed({ kind: 'none' }, NO_PETITION),
    whereToFile: computed(ELECTION_DIVISION, WHERE_JUDICIAL),
    withdrawalDeadline: computed(
      rolled(daysBefore(primary, DECLARATION_WITHDRAWAL), holidays),
      DECLARATION_WITHDRAWN,
    ),
  };
}

/** The CAN-41 declaration for a seat elected without party designation, in the primary's window. */
function nonpartisanTrack(year: number, holidays: StateHolidays): TrackOut {
  const primary = primaryDate(year);
  return {
    ...track(
      'nonpartisan',
      computed(rolled(daysBefore(primary, DECLARATION_CLOSES), holidays), NONPARTISAN_DECLARATION),
      NONPARTISAN_DECLARATION,
    ),
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS), NONPARTISAN_DECLARATION),
    signatures: computed({ kind: 'none' }, NONPARTISAN_DECLARATION),
    whereToFile: computed(ELECTION_DIVISION, NONPARTISAN_WHERE),
  };
}

/** The petition of nomination: certified by the county, then filed with the Election Division. */
function petitionTrack(year: number, holidays: StateHolidays): TrackOut {
  return {
    ...track(
      'independent',
      computed(onDay(year, PETITION_FILED, holidays), PETITION_TO_DIVISION),
      PETITION_TO_DIVISION,
    ),
    petitionOpens:
      year >= 2026
        ? computed(daysBefore(primaryDate(year), DECLARATION_OPENS), PETITION_FIRST_DAY)
        : null,
    petitionDue: computed(onDay(year, PETITION_DUE, holidays), PETITION_TO_REGISTRATION),
    // IC 3-8-6-3: 2% of total votes cast for Secretary of State in the district (not representable).
    signatures: null,
    whereToFile: computed(ELECTION_DIVISION, PETITION_WHERE),
    withdrawalDeadline: computed(onDay(year, WITHDRAWAL_DUE, holidays), PETITION_WITHDRAWN),
  };
}

/** The declaration of intent to be a write-in candidate, with the Election Division. */
function writeInTrack(year: number, holidays: StateHolidays): TrackOut {
  return {
    ...track('write_in', computed(onDay(year, WRITE_IN_DUE, holidays), WRITE_IN), WRITE_IN),
    opensOn:
      year >= 2026
        ? computed(daysBefore(primaryDate(year), DECLARATION_OPENS), WRITE_IN_FIRST_DAY)
        : null,
    signatures: computed({ kind: 'none' }, WRITE_IN),
    whereToFile: computed(ELECTION_DIVISION, WRITE_IN_WHERE),
    withdrawalDeadline: computed(onDay(year, WITHDRAWAL_DUE, holidays), WRITE_IN_WITHDRAWN),
  };
}

/**
 * The statement of an appellate judge, or of a Lake or St. Joseph Superior Court judge, that asks
 * for the retention question: with the Secretary of State by noon July 15, rolled as the module
 * rolls its other July deadlines (IC 3-5-4-1.5).
 */
function retentionStatementTrack(
  year: number,
  holidays: StateHolidays,
  statement: Citation,
): TrackOut {
  return {
    ...track(
      'incumbent',
      computed(onDay(year, RETENTION_STATEMENT_DUE, holidays), statement),
      statement,
    ),
    signatures: computed({ kind: 'none' }, statement),
    whereToFile: computed(SECRETARY_OF_STATE, statement),
  };
}

/** The Marion Superior Court judge's statement: in the primary's declaration window. */
function marionStatementTrack(year: number, holidays: StateHolidays): TrackOut {
  const primary = primaryDate(year);
  return {
    ...track(
      'incumbent',
      computed(rolled(daysBefore(primary, DECLARATION_CLOSES), holidays), MARION_STATEMENT),
      MARION_WINDOW,
    ),
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS), MARION_WINDOW),
    signatures: computed({ kind: 'none' }, MARION_STATEMENT),
    whereToFile: computed(MARION_STATEMENT_WHERE, MARION_STATEMENT),
  };
}

/**
 * A partisan seat: the declaration for the primary; the petition of nomination and the write-in
 * declaration for the general. A seat without party designation: its declaration and the write-in
 * declaration for the general. A retention question: the judge's statement.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  const trackSet = office.trackSet;
  if (
    trackSet !== IN_COURT_PARTISAN &&
    trackSet !== IN_COURT_NONPARTISAN &&
    trackSet !== IN_COURT_RETENTION &&
    trackSet !== IN_COURT_MARION_RETENTION
  ) {
    throw new RangeError(`in courts: unknown track set ${trackSet}`);
  }
  if (contest.date < IN_FORCE) {
    return [];
  }
  const year = yearOf(contest.date);
  if (trackSet === IN_COURT_RETENTION || trackSet === IN_COURT_MARION_RETENTION) {
    if (contest.kind !== 'retention') {
      return [];
    }
    if (trackSet === IN_COURT_MARION_RETENTION) {
      return [marionStatementTrack(year, holidays)];
    }
    const statement =
      office.schedule === IN_COURT_APPELLATE ? APPELLATE_STATEMENT : LOCAL_STATEMENT;
    return [retentionStatementTrack(year, holidays, statement)];
  }
  if (trackSet === IN_COURT_PARTISAN) {
    if (contest.kind === 'primary') {
      return [declarationTrack(contest.date, holidays)];
    }
    return contest.kind === 'general'
      ? [petitionTrack(year, holidays), writeInTrack(year, holidays)]
      : [];
  }
  return contest.kind === 'general'
    ? [nonpartisanTrack(year, holidays), writeInTrack(year, holidays)]
    : [];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

const RUN_PLAN_TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'write_in',
  'nonpartisan',
];

type Step = RunPlanTemplate['steps'][number];

function note(citation: Citation): NonNullable<Step['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  stepNote: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** A judicial candidate files every paper with the Election Division. */
export const IN_COURT_RUN_PLAN: RunPlanTemplate = {
  state: 'IN',
  validFrom: IN_FORCE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', [], note(WHERE_JUDICIAL)),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !IN_COURT_RUN_PLAN_TYPES.includes(officeTypeId) ||
    (kind !== null && !RUN_PLAN_TRACKS.includes(kind)) ||
    on < IN_COURT_RUN_PLAN.validFrom
  ) {
    return null;
  }
  return IN_COURT_RUN_PLAN;
}

/** Indiana's courts family. */
export const inCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [
    IN_COURT_PARTISAN,
    IN_COURT_SMALL_CLAIMS,
    IN_COURT_NONPARTISAN,
    IN_COURT_APPELLATE,
    IN_COURT_LOCAL_RETENTION,
  ],
  trackSets: [
    IN_COURT_PARTISAN,
    IN_COURT_NONPARTISAN,
    IN_COURT_RETENTION,
    IN_COURT_MARION_RETENTION,
  ],
  runPlanOfficeTypes: [...IN_COURT_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The Election Division's certification of judicial offices states no day the code fixes
  // (D-322).
  certificationDate: (input) => {
    const { schedule } = input.office;
    if (
      schedule !== IN_COURT_PARTISAN &&
      schedule !== IN_COURT_SMALL_CLAIMS &&
      schedule !== IN_COURT_NONPARTISAN &&
      schedule !== IN_COURT_APPELLATE &&
      schedule !== IN_COURT_LOCAL_RETENTION
    ) {
      throw new RangeError(`in courts: unknown schedule ${schedule}`);
    }
    return null;
  },
  runPlan,
};

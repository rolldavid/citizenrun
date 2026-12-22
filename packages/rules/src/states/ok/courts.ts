// Oklahoma's courts family part (D-950, D-951). The justices of the Supreme Court and the judges of
// the Court of Criminal Appeals and the Court of Civil Appeals are appointed from the Judicial
// Nominating Commission's nominees and then stand only for retention: at the general election next
// before a term ends, the voters of the whole state answer whether each is retained (a retention
// contest, O-E: no party, and it elects nobody). A judge who wants another term files a declaration
// with the Secretary of State at least sixty days before that election, at no fee. A retention
// question takes no filing track, so the declaration is a note of the run plan.
// Each seat's year follows its six-year term, as the State Election Board's terms-of-office sheet
// gives it by district and office (D-894, D-923).
//
// District judges and associate district judges are elected for four-year terms at a nonpartisan
// election. Each files a declaration with the Secretary of the State Election Board in the April
// filing period, with a fee or a petition in lieu of it. Their names go on the June primary ballot
// only when more than two file; a candidate with a majority there is elected when the office's
// nominating district is the whole judicial district (an associate district judge always), and
// otherwise the two leaders go on to the November general election. No runoff primary is held for
// these offices, and the code counts no written-in name, so no write-in track is given.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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

/** The retention questions of the appellate courts' seats. */
export const OK_COURT_RETENTION = 'ok_court_retention';
/** The nonpartisan elections of the district judges and associate district judges. */
export const OK_COURT_DISTRICT = 'ok_court_district';

const STATE = 'OK';

const CONSTITUTION_VII_B = 'https://www.oklegislature.gov/OKStatutes/CompleteTitles/oc7B.rtf';
const TITLE_20 = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os20.pdf';
const TITLE_26 = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
const SB_375_2023 = 'https://www.oklegislature.gov/cf_pdf/2023-24%20ENR/SB/SB375%20ENR.PDF';
const TERMS_OF_OFFICE_2024 =
  'https://oklahoma.gov/content/dam/ok/en/elections/terms-of-office/2024-terms-of-office.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
export const SERVED_FROM: IsoDate = '2022-01-01';
/** Laws 2023, c. 329 (SB 375), emergency effective June 6, 2023, moved the primary and the period. */
const SB_375_FROM: IsoDate = '2023-06-06';
const BEFORE_SB_375: IsoDate = '2023-06-05';
const SB_375_FIRST_YEAR = 2024;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The retention question (Const. art. VII-B, §§ 2 and 5; 20 O.S. §§ 30.16, 30.18; 26 O.S. Article 11).
const RETENTION_DECLARATION = cite(
  'Okla. Const. art. VII-B, § 2',
  CONSTITUTION_VII_B,
  'At the general election next before his term expires, any Judicial Officer may seek retention in office by filing with the Secretary of State, not less than sixty (60) days before the date of such election, a declaration of candidacy to succeed himself.',
);
const CIVIL_APPEALS_DECLARATION = cite(
  '20 O.S. § 30.16',
  TITLE_20,
  'At the General Election next before a term expires, any Judge of the Court of Civil Appeals may seek retention in office by filing with the Secretary of State, not less than sixty (60) days before the date of the election, a declaration of candidacy to succeed himself or herself.',
);
const NO_RETENTION_FEE = cite(
  '26 O.S. § 11-104',
  TITLE_26,
  'No fee shall be charged by the Secretary of State for the filing of a Declaration of Candidacy.',
);
const RETENTION_BALLOT = cite(
  '26 O.S. § 11-109',
  TITLE_26,
  'Vote separately on each justice or judge; they are not running against each other.',
);
const RETENTION_CERTIFIED = cite(
  '26 O.S. § 11-106',
  TITLE_26,
  'If a Declaration of Candidacy is filed, an election held, and no contest thereto is filed, the State Election Board shall certify the result to the Secretary of State by 5:00 p.m. Tuesday next following the General Election.',
);
/** The general election's Tuesday to the Tuesday next following it (26 O.S. § 11-106). */
const ONE_WEEK = 7;
const RETENTION_TERM_YEARS = 6;

type Cycle = { readonly next: number; readonly every: number; readonly citation: Citation };

function termsRow(row: string, section: string): Cycle {
  const year = Number(/ (20\d\d)\b/.exec(row)?.[1]);
  return {
    next: year,
    every: RETENTION_TERM_YEARS,
    citation: cite(
      `${section} (State Election Board, 2024 Terms of Office)`,
      TERMS_OF_OFFICE_2024,
      row,
    ),
  };
}

const SUPREME_COURT = 'Okla. Const. art. VII-B, § 5';
const CRIMINAL_APPEALS = '20 O.S. § 35';
const CIVIL_APPEALS = '20 O.S. § 30.15';

/**
 * Each appellate seat by template key, with the year the 2024 terms-of-office sheet next puts it on
 * the retention ballot; it is up every six years from that year. An election for an unexpired term
 * that a newly appointed judge stands for in another year (Const. art. VII-B, § 5) is not given.
 */
export const OK_COURT_RETENTION_CYCLES: ReadonlyMap<string, Cycle> = new Map([
  [
    'supreme-court-justice-district-1',
    termsRow('District 1 6 2026 2nd Monday in January January 11, 2027 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-2',
    termsRow('District 2 6 2028 2nd Monday in January January 8, 2029 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-3',
    termsRow('District 3 6 2024 2nd Monday in January January 13, 2025 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-4',
    termsRow('District 4 6 2024 2nd Monday in January January 13, 2025 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-5',
    termsRow('District 5 6 2028 2nd Monday in January January 8, 2029 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-6',
    termsRow('District 6 6 2026 2nd Monday in January January 11, 2027 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-7',
    termsRow('District 7 6 2024 2nd Monday in January January 13, 2025 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-8',
    termsRow('District 8 6 2028 2nd Monday in January January 8, 2029 (h)', SUPREME_COURT),
  ],
  [
    'supreme-court-justice-district-9',
    termsRow('District 9 6 2026 2nd Monday in January January 11, 2027 (h)', SUPREME_COURT),
  ],
  [
    'court-of-criminal-appeals-judge-district-1',
    termsRow('District 1 * 6 2028 * 2nd Monday in January January 8, 2029 (i)', CRIMINAL_APPEALS),
  ],
  [
    'court-of-criminal-appeals-judge-district-2',
    termsRow('District 2 6 2026 2nd Monday in January January 11, 2027 (i)', CRIMINAL_APPEALS),
  ],
  [
    'court-of-criminal-appeals-judge-district-3',
    termsRow('District 3 6 2026 2nd Monday in January January 11, 2027 (i)', CRIMINAL_APPEALS),
  ],
  [
    'court-of-criminal-appeals-judge-district-4',
    termsRow('District 4 6 2024 2nd Monday in January January 13, 2025 (i)', CRIMINAL_APPEALS),
  ],
  [
    'court-of-criminal-appeals-judge-district-5',
    termsRow('District 5 6 2024 2nd Monday in January January 13, 2025 (i)', CRIMINAL_APPEALS),
  ],
  [
    'court-of-civil-appeals-judge-district-1-office-1',
    termsRow(
      'District 1 – Office 1 6 2026 2nd Monday in January January 11, 2027 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-1-office-2',
    termsRow(
      'District 1 – Office 2 6 2026 2nd Monday in January January 11, 2027 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-2-office-1',
    termsRow(
      'District 2 – Office 1 6 2026 2nd Monday in January January 11, 2027 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-2-office-2',
    termsRow(
      'District 2 – Office 2 6 2026*** 2nd Monday in January January 11, 2027 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-3-office-1',
    termsRow(
      'District 3 – Office 1 6 2028 2nd Monday in January January 8, 2029 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-3-office-2',
    termsRow(
      'District 3 – Office 2 6 2028 2nd Monday in January January 8, 2029 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-4-office-1',
    termsRow(
      'District 4 – Office 1 6 2028 2nd Monday in January January 8, 2029 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-4-office-2',
    termsRow(
      'District 4 – Office 2 ** 6 2028 ** 2nd Monday in January January 8, 2029 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-5-office-1',
    termsRow(
      'District 5 – Office 1 6 2024 2nd Monday in January January 13, 2025 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-5-office-2',
    termsRow(
      'District 5 – Office 2 6 2024 2nd Monday in January January 13, 2025 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-6-office-1',
    termsRow(
      'District 6 – Office 1 6 2024 2nd Monday in January January 13, 2025 (j)',
      CIVIL_APPEALS,
    ),
  ],
  [
    'court-of-civil-appeals-judge-district-6-office-2',
    termsRow(
      'District 6 – Office 2 6 2024 2nd Monday in January January 13, 2025 (j)',
      CIVIL_APPEALS,
    ),
  ],
]);

// The district courts' elections (26 O.S. §§ 1-101, 1-102, 11-110 to 11-113; Const. art. VII, § 8(f)).
const PRIMARY_BEFORE_SB_375 = cite(
  '26 O.S. § 1-102, before Laws 2023, c. 329',
  SB_375_2023,
  'A Primary Election shall be held on the last third Tuesday in June of each even-numbered year',
  SERVED_FROM,
  BEFORE_SB_375,
);
const PRIMARY = cite(
  '26 O.S. § 1-102',
  TITLE_26,
  'A Primary Election shall be held on the third Tuesday in June of each even-numbered year',
  SB_375_FROM,
);
const DISTRICT_JUDGES_UP = cite(
  'Okla. Const. art. VII, § 8(f) (State Election Board, 2024 Terms of Office)',
  TERMS_OF_OFFICE_2024,
  'District Judges (75) 4 2026 2nd Monday in January January 11, 2027 (k)',
);
const ASSOCIATE_JUDGES_UP = cite(
  'Okla. Const. art. VII, § 8(f) (State Election Board, 2024 Terms of Office)',
  TERMS_OF_OFFICE_2024,
  'Associate District Judges (77) 4 2026 2nd Monday in January January 11, 2027 (k)',
);
/** Every judgeship of the district courts is elected in 2026 and every four years (art. VII, § 8(f)). */
const DISTRICT_COURT_YEAR = 2026;
const DISTRICT_COURT_EVERY = 4;
export const ASSOCIATE_DISTRICT_JUDGE = 'associate-district-judge';

/**
 * The district judge offices whose nominating district is not the whole judicial district or
 * electoral division they are elected from (26 O.S. § 11-112): the Fourth District's three offices
 * (20 O.S. § 92.5), the Twelfth's offices one and three (§ 92.13) and the Fourteenth's offices
 * nominated from Tulsa or Pawnee County and elected at large (§ 92.15a). A majority at the primary
 * elects none of them.
 */
export const OK_COURT_NOT_COEXTENSIVE: ReadonlySet<string> = new Set([
  'district-judge-district-4-office-1',
  'district-judge-district-4-office-2',
  'district-judge-district-4-office-3',
  'district-judge-district-12-office-1',
  'district-judge-district-12-office-3',
  ...[1, 3, 5, 7, 9, 10, 12, 13, 14].map((n) => `district-judge-district-14-office-${String(n)}`),
]);

// The filing period (26 O.S. §§ 5-102, 5-110, 5-112, 5-115, 3-101(C)).
const FILING_BEFORE_SB_375 = cite(
  '26 O.S. § 5-110, before Laws 2023, c. 329',
  SB_375_2023,
  'no earlier than 8:00 a.m. on the second first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday',
  SERVED_FROM,
  BEFORE_SB_375,
);
const FILING = cite(
  '26 O.S. § 5-110',
  TITLE_26,
  'Declarations of Candidacy provided herein must be filed with the secretary of the appropriate election board no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.',
  SB_375_FROM,
);
const FILING_DAY_MOVES = cite(
  '26 O.S. § 3-101(C)',
  TITLE_26,
  'In the event that any day of a candidate filing period occurs on a Saturday, Sunday, or any official state holiday, that day of the filing period shall be scheduled for the next business day.',
);
const FEE = cite(
  '26 O.S. § 5-112(A)(2)(g)',
  TITLE_26,
  'for candidates for District Judge or Associate District Judge, Five Hundred Dollars ($500.00)',
);
const PETITION_IN_LIEU = cite(
  '26 O.S. § 5-112(A)(1)',
  TITLE_26,
  "A petition supporting a candidate's filing signed by not fewer than two percent (2%) of the number of registered voters in the district, county or state, as appropriate for the office sought",
);
const PETITION_WITH_DECLARATION = cite(
  '26 O.S. § 5-112(A)',
  TITLE_26,
  'A declaration of candidacy must be accompanied by:',
);
const WHERE_TO_FILE = cite(
  '26 O.S. § 5-102',
  TITLE_26,
  'Candidates for United States Senator, United States Representative, state officer, State Senator, State Representative, district judge, associate district judge and district attorney shall file Declarations of Candidacy with the Secretary of the State Election Board.',
);
const WITHDRAWAL = cite(
  '26 O.S. § 5-115',
  TITLE_26,
  'shall be filed on or before 5:00 p.m. on the second business day following the close of the filing period prescribed by law',
);
/** The code counts no written-in name, so no write-in track is given. */
export const OK_COURT_WRITE_IN_RULE = cite(
  '26 O.S. § 7-127(1)',
  TITLE_26,
  'If the name of any person is written on a ballot, the name shall not be counted;',
);
/** The filing period runs from a Wednesday to the next Friday. */
const WEDNESDAY_TO_FRIDAY = FRIDAY - WEDNESDAY;
/** The close of filing is followed by two business days for a withdrawal (§ 5-115). */
const WITHDRAWAL_BUSINESS_DAYS = 2;
const PERCENT_OF_REGISTERED = 2;
const FEE_CENTS = 50_000;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ok courts: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== OK_COURT_RETENTION && id !== OK_COURT_DISTRICT) {
    throw new RangeError(`ok courts: unknown ${kind} ${id}`);
  }
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** The retention question of a seat in the years its term ends; none for a key the sheet lacks. */
function retentionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = OK_COURT_RETENTION_CYCLES.get(office.templateKey);
  if (cycle === undefined || mod(year - cycle.next, cycle.every) !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: cycle.citation,
      electsOutright: false,
    },
  ];
}

/** The primary of an even year: the last Tuesday in June before SB 375, the third from it. */
function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  return year < SB_375_FIRST_YEAR
    ? { date: nthWeekdayOfMonth(year, 6, TUESDAY, -1), citation: PRIMARY_BEFORE_SB_375 }
    : { date: nthWeekdayOfMonth(year, 6, TUESDAY, 3), citation: PRIMARY };
}

/** Whether a majority at the primary elects to the office (26 O.S. §§ 11-112, 11-113; D-329). */
export function primaryElects(templateKey: string): boolean {
  return !OK_COURT_NOT_COEXTENSIVE.has(templateKey);
}

/** The nonpartisan primary, held when more than two file (§ 11-111), and the general election. */
function districtContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (mod(year - DISTRICT_COURT_YEAR, DISTRICT_COURT_EVERY) !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  const elects = primaryElects(office.templateKey);
  return [
    {
      date: primary.date,
      kind: 'primary',
      party: null,
      dateCitation: primary.citation,
      electsOutright: elects,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation:
        office.templateKey === ASSOCIATE_DISTRICT_JUDGE ? ASSOCIATE_JUDGES_UP : DISTRICT_JUDGES_UP,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return office.schedule === OK_COURT_RETENTION
    ? retentionContests(office, year)
    : districtContests(office, year);
}

type FilingPeriod = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly citation: Citation;
};

/** A day of the period, moved to the next business day when it falls on none (§ 3-101(C)). */
function periodDay(day: IsoDate, citation: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const moved = roll(day, 'next_business_day', holidays(yearOf(day)));
  return computed(moved, moved === day ? citation : FILING_DAY_MOVES);
}

/** The April filing period of `year` (§ 5-110). */
function filingPeriod(year: number, holidays: StateHolidays): FilingPeriod {
  const before = year < SB_375_FIRST_YEAR;
  const wednesday = nthWeekdayOfMonth(year, 4, WEDNESDAY, before ? 2 : 1);
  const citation = before ? FILING_BEFORE_SB_375 : FILING;
  return {
    opensOn: periodDay(wednesday, citation, holidays),
    closesOn: periodDay(addDays(wednesday, WEDNESDAY_TO_FRIDAY), citation, holidays),
    citation,
  };
}

/** The `n`th business day after `d`. */
function businessDaysAfter(d: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let date = d;
  for (let left = n; left > 0;) {
    date = addDays(date, 1);
    if (isBusinessDay(date, holidays(yearOf(date)))) {
      left -= 1;
    }
  }
  return date;
}

/**
 * The candidate's declaration in the April period, with the fee of § 5-112(A)(2)(g) or the petition
 * of § 5-112(A)(1) in its place, filed with the Secretary of the State Election Board (§ 5-102).
 */
function nonpartisanTrack(year: number, holidays: StateHolidays): TrackOut {
  const period = filingPeriod(year, holidays);
  return {
    track: 'nonpartisan',
    opensOn: period.opensOn,
    closesOn: period.closesOn,
    closesTime: computed('17:00', period.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: FEE_CENTS }, FEE),
    signatures: computed({ kind: 'none' }, FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: PERCENT_OF_REGISTERED },
          PETITION_IN_LIEU,
        ),
      },
    ],
    whereToFile: computed('The Secretary of the State Election Board', WHERE_TO_FILE),
    withdrawalDeadline: computed(
      businessDaysAfter(period.closesOn.value, WITHDRAWAL_BUSINESS_DAYS, holidays),
      WITHDRAWAL,
    ),
  };
}

/**
 * The declaration belongs to the primary, the first election of the cycle: the general election and
 * a retention question take no filing of their own.
 */
function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = yearOf(contest.date);
  assertServed(year);
  if (office.trackSet === OK_COURT_RETENTION || contest.kind !== 'primary' || year % 2 !== 0) {
    return [];
  }
  return [nonpartisanTrack(year, holidays)];
}

/** The retention result is certified by 5 p.m. on the Tuesday after the general (§ 11-106). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertKnown(office.schedule, 'schedule');
  if (office.schedule !== OK_COURT_RETENTION || contest.kind !== 'retention') {
    // No canvass section for the district courts' elections has been read (D-322).
    return null;
  }
  return computed(addDays(contest.date, ONE_WEEK), RETENTION_CERTIFIED);
}

// The run plans (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * A district judge or associate district judge candidate: the petition in lieu of the fee goes in
 * with the declaration, so its step is anchored on the close of filing. No section read gives the
 * campaign-finance registration a deadline, so the plan has no register_committee step.
 */
export const OK_COURT_DISTRICT_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], null),
    step('choose_ballot_line', 'partisan', null, [], null),
    step(
      'collect_signatures',
      'signatures',
      'closes_on',
      ['petition'],
      note(PETITION_WITH_DECLARATION),
    ),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], note(FEE)),
    step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/**
 * A sitting appellate judge's plan for another term: no track is given, so the steps keep their
 * generic anchors with no deadline, and the declaration's sixty days are its notes.
 */
export const OK_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], null),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step(
      'prepare_declaration',
      'always',
      'closes_on',
      ['declaration'],
      note(RETENTION_DECLARATION),
    ),
    step('pay_filing_fee', 'fee', 'closes_on', [], note(NO_RETENTION_FEE)),
    step('file_paperwork', 'always', 'closes_on', [], note(CIVIL_APPEALS_DECLARATION)),
    step('confirm_on_ballot', 'always', null, [], note(RETENTION_BALLOT)),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The office types whose run plan this part answers. */
export const OK_COURT_RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SERVED_FROM) {
    return null;
  }
  if (officeTypeId === 'trial-judge' && track === 'nonpartisan') {
    return OK_COURT_DISTRICT_PLAN;
  }
  if (officeTypeId === 'state-appellate-judge' && track === null) {
    return OK_COURT_RETENTION_PLAN;
  }
  return null;
}

export const okCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [OK_COURT_RETENTION, OK_COURT_DISTRICT],
  trackSets: [OK_COURT_RETENTION, OK_COURT_DISTRICT],
  runPlanOfficeTypes: OK_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

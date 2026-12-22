// Oklahoma's statewide family part (D-950): the Governor, the Lieutenant Governor, the Attorney
// General, the State Treasurer, the State Auditor and Inspector, the Commissioner of Labor, the
// Insurance Commissioner, the Corporation Commission, both houses of the Legislature, the state's
// seats in Congress, and the member-elected trustees of the Police Pension and Retirement Board and
// the Law Enforcement Retirement Board.
// Each recognized party nominates at the Primary Election, held on the third Tuesday in June of
// each even year (26 O.S. § 1-102, from Laws 2023, c. 329; the last Tuesday in June before it), with
// a Runoff Primary Election on the fourth Tuesday of August (§ 1-103) and the General Election on
// the first Tuesday after the first Monday of November (§ 1-101). Every candidate, a party's or an
// independent, files a Declaration of Candidacy with the Secretary of the State Election Board
// (§ 5-102) from 8:00 a.m. on the first Wednesday of April to 5:00 p.m. on the Friday after it
// (§ 5-110; the second Wednesday before Laws 2023, c. 329), with the fee of § 5-112(A)(2) or, in its
// place, a petition of 2 percent of the registered voters (§ 5-112(A)(1)). A day of the filing
// period that falls on an official state holiday moves to the next business day (§ 3-101(C)). A
// party's candidate may withdraw until 5:00 p.m. on the second business day after the period closes
// (§ 5-115), a candidate in the General Election until 5:00 p.m. on the Friday after the Runoff
// Primary (§ 5-116.1). The State Election Board certifies the results for state officers after
// 5 p.m. on the Tuesday after the election (§ 7-136). Title 26 has no write-in candidacy: a name is
// on a ballot only after its Declaration of Candidacy is filed (§ 5-101), and its only write-in is
// the federal write-in absentee ballot (§ 14-146).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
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

const STATE = 'OK';

/** The executive officers: every fourth year, 2022 and 2026 in the rules' reach. */
export const OK_QUADRENNIAL = 'ok_quadrennial';
/** The Legislature: the Senate by its two groups of districts, the House every even year. */
export const OK_LEGISLATURE = 'ok_legislature';
/** The seats in Congress: every even year. */
export const OK_BIENNIAL = 'ok_biennial';
/** The Corporation Commission: one of its three seats at every even year's general election. */
export const OK_CORPORATION_COMMISSION = 'ok_corporation_commission';
/** A party's or an independent's Declaration of Candidacy in the April filing period. */
export const OK_PARTISAN = 'ok_partisan';
/**
 * The member-elected trustees of the Police Pension and Retirement Board and the Law Enforcement
 * Retirement Board: elected by the system's members as the board sets (11 O.S. § 50-103.1(A);
 * 47 O.S. § 2-303(A)), so no contest and no filing track.
 */
export const OK_PENSION_BOARD = 'ok_pension_board';

/** The recognized parties, whose candidates filed in 2022, 2024 and 2026 (the candidate list books). */
export const OK_PRIMARY_PARTIES = ['democratic', 'libertarian', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const OK_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'labor-commissioner',
  'utility-commission',
  'state-senate',
  'state-house',
] as const;

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const EXECUTIVE_FIRST = 2022;
const EVERY_FOURTH = 4;
/** The Corporation Commission's three seats: next on the ballot in 2022, 2024 and 2026, six-year terms. */
const COMMISSION_SEAT_FIRSTS: readonly number[] = [2022, 2024, 2026];
const COMMISSION_TERM = 6;
/** The Senate's groups: the even-numbered districts elected in 2022, the odd-numbered in 2024. */
const SENATE_GROUP_FIRST: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);
const APRIL = 4;
const JUNE = 6;
const AUGUST = 8;
const FRIDAY_AFTER_WEDNESDAY = 2;
const FRIDAY_AFTER_TUESDAY = 3;
const CERTIFIED_DAYS_AFTER = 7;
const WITHDRAWAL_BUSINESS_DAYS = 2;
const EIGHT_AM = '08:00';
const FIVE_PM = '17:00';
const RULES_FROM: IsoDate = '2022-01-01';
/** Laws 2023, c. 329 (SB 375) took effect on the Governor's approval. */
const LAWS_2023_C_329_FROM: IsoDate = '2023-06-06';
const BEFORE_LAWS_2023_C_329_TO: IsoDate = '2023-06-05';

/** Title 26 of the Oklahoma Statutes, Elections, as the Legislature publishes it. */
export const OK_TITLE_26 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
/** Enrolled Senate Bill 375 (2023), Laws 2023, c. 329, with the words it struck. */
export const OK_SB_375 = 'https://www.oklegislature.gov/cf_pdf/2023-24%20ENR/SB/SB375%20ENR.PDF';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = RULES_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY = cite(
  '26 O.S. § 1-102',
  OK_TITLE_26,
  'A Primary Election shall be held on the third Tuesday in June of each even-numbered year, at which time each political party recognized by the laws of this state shall nominate its candidates for the offices to be filled at the next succeeding General Election unless otherwise provided by law.',
  LAWS_2023_C_329_FROM,
);
const PRIMARY_BEFORE = cite(
  '26 O.S. § 1-102 (before Laws 2023, c. 329)',
  OK_SB_375,
  'Section 1-102. A Primary Election shall be held on the last third Tuesday in June of each even-numbered year',
  RULES_FROM,
  BEFORE_LAWS_2023_C_329_TO,
);
const RUNOFF = cite(
  '26 O.S. § 1-103',
  OK_TITLE_26,
  'the two candidates receiving the highest number of votes at such election shall be placed on the official ballot as candidates for such nomination at a Runoff Primary Election to be held on the fourth Tuesday of August in the same year.',
);
const GENERAL = cite(
  '26 O.S. § 1-101',
  OK_TITLE_26,
  'On the first Tuesday succeeding the first Monday of November, 1976, and every four (4) years thereafter, a General Election shall be held, at which time electors for President and Vice President shall be elected. On said date, and every two (2) years thereafter, United States Senators and United States Representatives',
);
/** § 5-110: the period's hours and days, in force for contests from 6 June 2023. */
export const OK_FILING_PERIOD: Citation = cite(
  '26 O.S. § 5-110',
  OK_TITLE_26,
  'Declarations of Candidacy provided herein must be filed with the secretary of the appropriate election board no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.',
  LAWS_2023_C_329_FROM,
);
/** § 5-110 before Laws 2023, c. 329, as the enrolled act prints it beside the word it struck. */
export const OK_FILING_PERIOD_BEFORE: Citation = cite(
  '26 O.S. § 5-110 (before Laws 2023, c. 329)',
  OK_SB_375,
  'no earlier than 8:00 a.m. on the second first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.',
  RULES_FROM,
  BEFORE_LAWS_2023_C_329_TO,
);
/** § 3-101(C): a day of a filing period on a weekend or a state holiday moves to the next business day. */
export const OK_FILING_DAY_MOVES: Citation = cite(
  '26 O.S. § 3-101(C)',
  OK_TITLE_26,
  'In the event that any day of a candidate filing period occurs on a Saturday, Sunday, or any official state holiday, that day of the filing period shall be scheduled for the next business day.',
);
const WHERE_TO_FILE = cite(
  '26 O.S. § 5-102',
  OK_TITLE_26,
  'Candidates for United States Senator, United States Representative, state officer, State Senator, State Representative, district judge, associate district judge and district attorney shall file Declarations of Candidacy with the Secretary of the State Election Board.',
);
const PETITION_IN_LIEU = cite(
  '26 O.S. § 5-112(A)(1)',
  OK_TITLE_26,
  "1. A petition supporting a candidate's filing signed by not fewer than two percent (2%) of the number of registered voters in the district, county or state, as appropriate for the office sought; or",
);
const WITHDRAWAL_PRIMARY = cite(
  '26 O.S. § 5-115',
  OK_TITLE_26,
  'and shall be filed on or before 5:00 p.m. on the second business day following the close of the filing period prescribed by law.',
);
const WITHDRAWAL_GENERAL = cite(
  '26 O.S. § 5-116.1',
  OK_TITLE_26,
  'and shall be filed on or before 5:00 p.m. on the Friday following the date of the Runoff Primary Election.',
);
const CERTIFICATION = cite(
  '26 O.S. § 7-136',
  OK_TITLE_26,
  'The State Election Board shall use such county returns to certify the results of such election for all state officers and questions after 5 p.m. on Tuesday next succeeding the election.',
);

const FEE_GOVERNOR = cite(
  '26 O.S. § 5-112(A)(2)(a)',
  OK_TITLE_26,
  'a. for candidates for Governor, Two Thousand Dollars ($2,000.00),',
);
const FEE_US_SENATOR = cite(
  '26 O.S. § 5-112(A)(2)(b)',
  OK_TITLE_26,
  'b. for candidates for United States Senator, Two Thousand Dollars ($2,000.00),',
);
const FEE_US_CONGRESS = cite(
  '26 O.S. § 5-112(A)(2)(c)',
  OK_TITLE_26,
  'c. for candidates for United States Congress, One Thousand Dollars ($1,000.00),',
);
const FEE_STATE_OFFICERS = cite(
  '26 O.S. § 5-112(A)(2)(d)',
  OK_TITLE_26,
  'd. for candidates for Lieutenant Governor, Corporation Commission, Attorney General, State Auditor and Inspector, State Superintendent of Public Instruction, State Treasurer, Commissioner of Insurance and Commissioner of Labor, One Thousand Dollars ($1,000.00),',
);
const FEE_HOUSE = cite(
  '26 O.S. § 5-112(A)(2)(e)',
  OK_TITLE_26,
  'e. for candidates for the State House of Representatives, Five Hundred Dollars ($500.00),',
);
const FEE_SENATE = cite(
  '26 O.S. § 5-112(A)(2)(f)',
  OK_TITLE_26,
  'f. for candidates for the State Senate, Seven Hundred Fifty Dollars ($750.00),',
);

/** The fee of § 5-112(A)(2) by office type, in cents. */
const FEES: ReadonlyMap<string, { readonly cents: number; readonly citation: Citation }> = new Map([
  ['governor', { cents: 200_000, citation: FEE_GOVERNOR }],
  ['us-senate', { cents: 200_000, citation: FEE_US_SENATOR }],
  ['us-house', { cents: 100_000, citation: FEE_US_CONGRESS }],
  ['statewide-executive-other', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['attorney-general', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['state-treasurer', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['insurance-commissioner', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['labor-commissioner', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['utility-commission', { cents: 100_000, citation: FEE_STATE_OFFICERS }],
  ['state-senate', { cents: 75_000, citation: FEE_SENATE }],
  ['state-house', { cents: 50_000, citation: FEE_HOUSE }],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** The Primary Election of an even year (§ 1-102): the third Tuesday in June, before 2023 the last. */
export function okPrimary(year: number): Computed<IsoDate> {
  const current = nthWeekdayOfMonth(year, JUNE, TUESDAY, 3);
  if (current >= LAWS_2023_C_329_FROM) {
    return { value: current, citation: PRIMARY };
  }
  return { value: nthWeekdayOfMonth(year, JUNE, TUESDAY, -1), citation: PRIMARY_BEFORE };
}

/** The Runoff Primary Election: the fourth Tuesday of August (§ 1-103). */
export function okRunoff(year: number): Computed<IsoDate> {
  return { value: nthWeekdayOfMonth(year, AUGUST, TUESDAY, 4), citation: RUNOFF };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each party's primary, each party's runoff and the General Election. */
function cycle(year: number): readonly ContestOut[] {
  const primary = okPrimary(year);
  const runoff = okRunoff(year);
  return [
    ...OK_PRIMARY_PARTIES.map((party) =>
      contest(primary.value, 'primary', party, primary.citation),
    ),
    ...OK_PRIMARY_PARTIES.map((party) =>
      contest(runoff.value, 'primary_runoff', party, runoff.citation),
    ),
    contest(novemberElectionDay(year), 'general', null, GENERAL),
  ];
}

/** A Senate office's group gives its years; an office with no group, or another, is refused. */
function senateYear(office: OfficeRef, year: number): boolean {
  const first =
    office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST.get(office.staggerGroup);
  if (first === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  return mod(year - first, EVERY_FOURTH) === 0;
}

function legislatureYear(office: OfficeRef, year: number): boolean {
  if (office.officeTypeId === 'state-senate') {
    return senateYear(office, year);
  }
  return office.officeTypeId === 'state-house' && mod(year, 2) === 0;
}

function commissionYear(year: number): boolean {
  return COMMISSION_SEAT_FIRSTS.some((first) => mod(year - first, COMMISSION_TERM) === 0);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case OK_QUADRENNIAL:
      assertServed(year);
      return mod(year - EXECUTIVE_FIRST, EVERY_FOURTH) === 0 ? cycle(year) : [];
    case OK_LEGISLATURE:
      assertServed(year);
      return legislatureYear(office, year) ? cycle(year) : [];
    case OK_BIENNIAL:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year) : [];
    case OK_CORPORATION_COMMISSION:
      assertServed(year);
      return commissionYear(year) ? cycle(year) : [];
    case OK_PENSION_BOARD:
      // Each board holds its members' ballot as it sets.
      return [];
    default:
      return [];
  }
}

/** The April filing period of a year (§ 5-110), each day moved off a holiday (§ 3-101(C)). */
function filingPeriod(
  year: number,
  holidays: StateHolidays,
): { readonly opensOn: Computed<IsoDate>; readonly closesOn: Computed<IsoDate> } {
  const current = nthWeekdayOfMonth(year, APRIL, WEDNESDAY, 1);
  const [wednesday, citation] =
    current >= LAWS_2023_C_329_FROM
      ? [current, OK_FILING_PERIOD]
      : [nthWeekdayOfMonth(year, APRIL, WEDNESDAY, 2), OK_FILING_PERIOD_BEFORE];
  const calendar = holidays(year);
  return {
    opensOn: { value: roll(wednesday, 'next_business_day', calendar), citation },
    closesOn: {
      value: roll(addDays(wednesday, FRIDAY_AFTER_WEDNESDAY), 'next_business_day', calendar),
      citation,
    },
  };
}

/** The second business day after `closesOn` (§ 5-115). */
function secondBusinessDayAfter(closesOn: IsoDate, holidays: StateHolidays): IsoDate {
  let date = closesOn;
  let left = WITHDRAWAL_BUSINESS_DAYS;
  while (left > 0) {
    date = addDays(date, 1);
    if (isBusinessDay(date, holidays(yearOf(date)))) {
      left -= 1;
    }
  }
  return date;
}

/** One Declaration of Candidacy in the April period, with the office's fee or the petition in its place. */
function declaration(
  office: OfficeRef,
  kind: TrackKind,
  year: number,
  withdrawal: Computed<IsoDate>,
  holidays: StateHolidays,
): TrackOut {
  const { opensOn, closesOn } = filingPeriod(year, holidays);
  const fee = FEES.get(office.officeTypeId);
  const feeRule: Computed<FeeRule> | null =
    fee === undefined
      ? null
      : { value: { kind: 'fixed', cents: fee.cents }, citation: fee.citation };
  return {
    track: kind,
    opensOn,
    closesOn,
    closesTime: { value: FIVE_PM, citation: closesOn.citation },
    petitionOpens: null,
    petitionDue: null,
    fee: feeRule,
    signatures: { value: { kind: 'none' }, citation: feeRule?.citation ?? closesOn.citation },
    alternatives:
      feeRule === null
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: {
                value: { kind: 'percent_of_registered', percent: 2 },
                citation: PETITION_IN_LIEU,
              },
            },
          ],
    whereToFile: { value: 'Secretary of the State Election Board', citation: WHERE_TO_FILE },
    withdrawalDeadline: withdrawal,
  };
}

/**
 * The papers of a contest: a party's Declaration for its primary, an independent's for the General
 * Election, both in the April period. A runoff takes no filing (its candidates are the primary's).
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== OK_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (mod(year, 2) !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    const { closesOn } = filingPeriod(year, holidays);
    const withdrawal = {
      value: secondBusinessDayAfter(closesOn.value, holidays),
      citation: WITHDRAWAL_PRIMARY,
    };
    return [declaration(office, 'party_primary', year, withdrawal, holidays)];
  }
  if (c.kind === 'general') {
    const withdrawal = {
      value: addDays(okRunoff(year).value, FRIDAY_AFTER_TUESDAY),
      citation: WITHDRAWAL_GENERAL,
    };
    return [declaration(office, 'independent', year, withdrawal, holidays)];
  }
  return [];
}

/** The State Election Board certifies state officers' results on the Tuesday after the election. */
function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (office.trackSet !== OK_PARTISAN) {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: addDays(c.date, CERTIFIED_DAYS_AFTER), citation: CERTIFICATION };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const PETITION_WITH_THE_DECLARATION: Note = {
  quote: 'A. A declaration of candidacy must be accompanied by:',
  sourceUrl: OK_TITLE_26,
  ruleCitation: '26 O.S. § 5-112(A)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The run-plan template of a party's candidate and of an independent candidate. */
function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The petition in place of the fee goes in with the Declaration, by the period's close.
      step(
        'collect_signatures',
        'signatures',
        'closes_on',
        ['petition'],
        PETITION_WITH_THE_DECLARATION,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // No registration deadline relative to the filing period was read, so the step has no anchor.
      step('register_committee', 'always', null, ['finance_registration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(OK_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RULES_FROM
  ) {
    return null;
  }
  return plan();
}

export const okStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [
    OK_QUADRENNIAL,
    OK_LEGISLATURE,
    OK_BIENNIAL,
    OK_CORPORATION_COMMISSION,
    OK_PENSION_BOARD,
  ],
  trackSets: [OK_PARTISAN, OK_PENSION_BOARD],
  runPlanOfficeTypes: [...OK_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan,
};

/** The opening hour the filing period's section states, which `opensOn` cannot carry. */
export const OK_FILING_OPENS_AT = EIGHT_AM;

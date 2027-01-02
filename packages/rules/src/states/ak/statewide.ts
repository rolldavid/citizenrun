// Alaska's statewide family part (D-950): the Governor and the Lieutenant Governor, elected
// jointly, both houses of the Legislature and the state's seats in Congress. No other statewide
// office is elective (Alaska Const. art. III), and no statewide retirement system has
// member-elected trustees (AS 37.10.210(b)).
// Since the 2022 elections every candidate for these offices runs in one top-four primary, held on
// the third Tuesday of August of each even year (AS 15.25.010, 15.25.020); it nominates for no
// party, so its contests carry no party and elect no one (D-329). A candidate files a declaration
// of candidacy with the fee of AS 15.25.050 at or before 5:00 p.m. on June 1, extended 24 hours
// when June 1 is a Sunday or a holiday (AS 15.25.040); the declaration is one nonpartisan track,
// whatever the candidate's registration. No petition puts a candidate on the general election
// ballot; a write-in candidate files a letter of intent no later than five days before the general
// election, held on the Tuesday after the first Monday of November (AS 15.15.020, 15.25.105). The
// state ballot counting review ends on no day the code fixes (AS 15.15.440, 15.15.450), so no
// certification date is computed (D-322).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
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

const STATE = 'AK';

/** The Governor and the Lieutenant Governor: every fourth year from 2022. */
export const AK_GUBERNATORIAL = 'ak_gubernatorial';
/** The Legislature: each Senate letter group every fourth year, the House every even year. */
export const AK_LEGISLATURE = 'ak_legislature';
/** The seats in Congress: every even year (stage 2 gives each U.S. Senate seat its class). */
export const AK_FEDERAL = 'ak_federal';
/** The top-four primary's declaration of candidacy and the general election's write-in letter. */
export const AK_TOP_FOUR = 'ak_top_four';

/** The office types whose run plan this part answers. */
export const AK_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'state-senate',
  'state-house',
] as const;

/** The first year of the top-four primary's contests the part serves, and the last. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const GUBERNATORIAL_FIRST = 2022;
const EVERY_FOURTH = 4;
/**
 * The Senate's letter groups: group A (districts B, D, F, H, J, L, N, P, R and T) elected in 2024
 * for four-year terms, the Division of Elections' "Offices up for election in 2024"; group B (the
 * other ten) the other half (Alaska Const. art. II, § 3: "One-half of the senators shall be elected
 * every two years."). The Senate's 2022 election followed the 2021 redistricting, whose term
 * assignments were not read, so no Senate year before 2024 is served.
 */
const SENATE_GROUP_FIRST: ReadonlyMap<string, number> = new Map([
  ['A', 2024],
  ['B', 2026],
]);
const SENATE_FIRST_SERVED = 2024;
const JUNE = 6;
const AUGUST = 8;
const JUNE_FIRST = 1;
/** The withdrawal notice must reach the director at least 52 days before the primary. */
const WITHDRAWAL_DAYS = 52;
/** The write-in letter of intent is due no later than five days before the general election. */
const WRITE_IN_DAYS = 5;
const FIVE_PM = '17:00';
const RULES_FROM: IsoDate = '2022-01-01';

const BASIS = 'https://www.akleg.gov/basis/statutes.asp?media=print';
export const AK_15_25 = `${BASIS}&secStart=15.25.010&secEnd=15.25.200`;
export const AK_15_15 = `${BASIS}&secStart=15.15.010&secEnd=15.15.070`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: RULES_FROM, validTo: null };
}

const PRIMARY = cite(
  'AS 15.25.020',
  AK_15_25,
  'The primary election is held on the third Tuesday in August of every even-numbered year.',
);
const GENERAL = cite(
  'AS 15.15.020',
  AK_15_15,
  'The general election is held on the Tuesday after the first Monday in November in every even numbered year.',
);
/** AS 15.25.040(a)(1): the declaration by 5:00 p.m. on June 1. */
export const AK_JUNE_FIRST: Citation = cite(
  'AS 15.25.040(a)(1)',
  AK_15_25,
  '(1) the actual physical delivery of the declaration in person or by mail at or before 5:00 p.m., prevailing time, June 1 of the year in which a general election is held for the office; or',
);
/** AS 15.25.040(b): June 1 on a Sunday or a holiday is extended 24 hours. */
export const AK_JUNE_FIRST_EXTENDED: Citation = cite(
  'AS 15.25.040(b)',
  AK_15_25,
  'If June 1 is a Sunday or holiday, the deadlines for postmarking and receipt of the declaration shall be extended 24 hours in each instance.',
);
const DECLARATION_NO_PETITION = cite(
  'AS 15.25.030(a)',
  AK_15_25,
  'A person who seeks to become a candidate in the primary election or a special primary election shall execute and file a declaration of candidacy.',
);
const WHERE_TO_FILE = cite(
  'AS 15.25.040(c)',
  AK_15_25,
  'A candidate for a statewide office or a candidate for a district-wide office shall file either with the director or an election supervisor.',
);
const FEE = cite(
  'AS 15.25.050(a)',
  AK_15_25,
  'The filing fee for candidates for office of governor, lieutenant governor, United States senator, and United States representative is $100. The filing fee for candidates for office of state senator and state representative is $30.',
);
const WITHDRAWAL = cite(
  'AS 15.25.055',
  AK_15_25,
  "A candidate's name must appear on the primary election ballot unless notice of the withdrawal from the primary is received by the director at least 52 days before the date of the primary election.",
);
/** AS 15.25.105(c): the write-in letter of intent no later than five days before the general. */
export const AK_WRITE_IN: Citation = cite(
  'AS 15.25.105(c)',
  AK_15_25,
  'A letter of intent under (a) of this section must be filed not later than five days before the general election.',
);
const WRITE_IN_WHERE = cite(
  'AS 15.25.105(a)',
  AK_15_25,
  'Votes for a write-in candidate may not be counted unless that candidate has filed a letter of intent with the director stating',
);

/** Fees of AS 15.25.050(a) by office type, in cents. */
const FEES: ReadonlyMap<string, number> = new Map([
  ['governor', 10_000],
  ['statewide-executive-other', 10_000],
  ['us-senate', 10_000],
  ['us-house', 10_000],
  ['state-senate', 3_000],
  ['state-house', 3_000],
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

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The top-four primary of an even year: the third Tuesday of August (AS 15.25.020). */
export function akPrimary(year: number): Computed<IsoDate> {
  return { value: nthWeekdayOfMonth(year, AUGUST, TUESDAY, 3), citation: PRIMARY };
}

/** An even year's contests: the top-four primary, with no party, and the general election. */
function cycle(year: number): readonly ContestOut[] {
  const primary = akPrimary(year);
  return [
    {
      date: primary.value,
      kind: 'primary',
      party: null,
      dateCitation: primary.citation,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

/** A Senate office's letter group gives its years; an office with no group, or another, is refused. */
function senateYear(office: OfficeRef, year: number): boolean {
  const first =
    office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST.get(office.staggerGroup);
  if (first === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  if (year < SENATE_FIRST_SERVED) {
    throw new RangeError(`${STATE}: no Senate rules for ${String(year)}`);
  }
  return mod(year - first, EVERY_FOURTH) === 0;
}

function legislatureYear(office: OfficeRef, year: number): boolean {
  if (office.officeTypeId === 'state-senate') {
    return senateYear(office, year);
  }
  return office.officeTypeId === 'state-house' && mod(year, 2) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case AK_GUBERNATORIAL:
      assertServed(year);
      return mod(year - GUBERNATORIAL_FIRST, EVERY_FOURTH) === 0 ? cycle(year) : [];
    case AK_LEGISLATURE:
      assertServed(year);
      return legislatureYear(office, year) ? cycle(year) : [];
    case AK_FEDERAL:
      assertServed(year);
      return mod(year, 2) === 0 ? cycle(year) : [];
    default:
      return [];
  }
}

/**
 * The declaration deadline of a year: June 1, extended 24 hours when it is a Sunday or a holiday of
 * the state's calendar (AS 15.25.040(a)(1), (b)). A Saturday June 1 stays, as in 2024.
 */
export function akDeclarationDeadline(year: number, holidays: StateHolidays): Computed<IsoDate> {
  const june = dateIn(year, JUNE, JUNE_FIRST);
  const holiday = holidays(year).holidays.some((h) => h.date === june);
  return weekdayOf(june) === SUNDAY || holiday
    ? { value: addDays(june, 1), citation: AK_JUNE_FIRST_EXTENDED }
    : { value: june, citation: AK_JUNE_FIRST };
}

/** The write-in letter's deadline for a general election: five days before it (AS 15.25.105(c)). */
export function akWriteInDeadline(general: IsoDate): Computed<IsoDate> {
  return { value: daysBefore(general, WRITE_IN_DAYS), citation: AK_WRITE_IN };
}

function feeOf(officeTypeId: string): Computed<FeeRule> | null {
  const cents = FEES.get(officeTypeId);
  return cents === undefined ? null : { value: { kind: 'fixed', cents }, citation: FEE };
}

/** The one declaration every candidate files for the top-four primary, whatever their party. */
function declarationTrack(office: OfficeRef, c: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(c.date);
  const closesOn = akDeclarationDeadline(year, holidays);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: { value: FIVE_PM, citation: AK_JUNE_FIRST },
    petitionOpens: null,
    petitionDue: null,
    fee: feeOf(office.officeTypeId),
    signatures: { value: { kind: 'none' }, citation: DECLARATION_NO_PETITION },
    alternatives: [],
    whereToFile: {
      value: 'Director of Elections or an election supervisor',
      citation: WHERE_TO_FILE,
    },
    withdrawalDeadline: {
      value: daysBefore(akPrimary(year).value, WITHDRAWAL_DAYS),
      citation: WITHDRAWAL,
    },
  };
}

/** A write-in candidate's letter of intent for the general election (AS 15.25.105). */
function writeInTrack(c: ContestRef): TrackOut {
  const closesOn = akWriteInDeadline(c.date);
  return {
    track: 'write_in',
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: WRITE_IN_WHERE },
    signatures: { value: { kind: 'none' }, citation: WRITE_IN_WHERE },
    alternatives: [],
    whereToFile: { value: 'Director of Elections', citation: WRITE_IN_WHERE },
    withdrawalDeadline: null,
  };
}

/**
 * The papers of a contest: the declaration of candidacy for the top-four primary, and the write-in
 * letter of intent for the general election (no write-in vote is counted at the primary, AS
 * 15.25.070, and no petition reaches the general election ballot).
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AK_TOP_FOUR) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (mod(year, 2) !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    return [declarationTrack(office, c, holidays)];
  }
  return c.kind === 'general' ? [writeInTrack(c)] : [];
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

/** The run-plan template of a top-four declarant or a write-in candidate: the generic steps. */
function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // No petition reaches either ballot, so the step's condition never holds.
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // No registration deadline relative to the filing deadline was read, so the step has no anchor.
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
    !(AK_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RULES_FROM
  ) {
    return null;
  }
  return kind === 'nonpartisan' || kind === 'write_in' ? plan() : null;
}

const AK_2026_GENERAL_CERTIFICATION: Citation = {
  citation:
    'Alaska Division of Elections, 2026 General Election Official Election Summary Report (November 23, 2026)',
  sourceUrl: 'https://www.elections.alaska.gov/enr/26GENR/results/ElectionSummaryReportRPT.pdf',
  quote:
    '11/23/2026 10:54:32 AM — State of Alaska — 2026 GENERAL ELECTION — Election Summary Report — November 3, 2026 — OFFICIAL RESULTS',
  validFrom: '2026-11-03',
  validTo: '2026-11-03',
};

export function akStatewideCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (
    contest.date === '2026-11-03' &&
    (contest.kind === 'general' || contest.kind === 'retention')
  ) {
    return { value: '2026-11-23', citation: AK_2026_GENERAL_CERTIFICATION };
  }
  return null;
}

export const akStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [AK_GUBERNATORIAL, AK_LEGISLATURE, AK_FEDERAL],
  trackSets: [AK_TOP_FOUR],
  runPlanOfficeTypes: [...AK_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  // The state ballot counting review closes on no day the code fixes (AS 15.15.440); return
  // verified official certification dates where published.
  certificationDate: ({ contest }) => akStatewideCertificationDate(contest),
  runPlan,
};

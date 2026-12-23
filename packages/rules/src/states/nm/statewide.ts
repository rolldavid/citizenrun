// New Mexico's statewide family part (PIPE-rules-api; D-950): the executive officers of the
// constitution's Article V, both chambers of the legislature, the federal offices and the
// member-elected trustees of the Public Employees Retirement Association. The primary (NMSA 1978,
// § 1-8-11) and general (N.M. Const. art. XX, sec. 6) elections; the one party_primary track is the
// candidate's declaration and nominating petition on the filing day of § 1-8-26, beside the state
// convention's designation (§§ 1-8-21, 1-8-21.1), as PIPE-rules-api's "Nomination by caucus,
// assembly or convention" writes it; the primary write-in declaration (§ 1-8-36.1); the
// independent candidate's declaration and petition (§ 1-8-52) and the general write-in declaration
// (§ 1-8-66) on the twenty-third day after the primary; the state canvass (§ 1-13-15); the
// computation of time of § 1-1-22; and the run plans. The holidays are those of `holidays.ts`,
// which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'NM';

/** Chapter 1 (the Election Code) of the New Mexico Statutes Annotated 1978, as the Compilation Commission publishes it. */
export const NM_CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
/** The Constitution of New Mexico, as the Compilation Commission publishes it. */
export const NM_CONSTITUTION = 'https://nmonesource.com/nmos/c/en/5916/1/document.do';
/** The Secretary of State's 2021 Election Handbook, reprinting the Election Code as it then stood. */
export const NM_ELECTION_HANDBOOK_2021 =
  'https://www.sos.nm.gov/wp-content/uploads/2021/10/NM-Election-Handbook-SOS.pdf';
const NM_CANDIDATE_GUIDE_2026 =
  'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-Primary-Candidate-Guide_Final-.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** Governor, Lieutenant Governor, Secretary of State, Attorney General, State Auditor, State Treasurer, Commissioner of Public Lands. */
export const NM_STATE_EXECUTIVE = 'nm_state_executive';
/** The senators and representatives of the legislature. */
export const NM_LEGISLATURE = 'nm_legislature';
/** The United States Senators and Representatives. */
export const NM_FEDERAL = 'nm_federal';
/** The member-elected members of the Public Employees Retirement Association's retirement board. */
export const NM_PENSION_BOARD = 'nm_pension_board';
/**
 * A partisan office's tracks: the major party candidate's declaration and nominating petition
 * (`party_primary`), the primary and general write-in declarations (`write_in`) and the independent
 * candidate's declaration and petition (`independent`).
 */
export const NM_PARTISAN = 'nm_partisan';
/** The retirement board's elected members: elections the board's rules conduct, with no filing the code states. */
export const NM_PENSION_TRUSTEE = 'nm_pension_trustee';

const OWN_SCHEDULES: readonly string[] = [
  NM_STATE_EXECUTIVE,
  NM_LEGISLATURE,
  NM_FEDERAL,
  NM_PENSION_BOARD,
];

/** The first contest year the part serves: the earliest fixtured contest year. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** Laws 2019, ch. 212 (the 2019 amendments of §§ 1-1-5.9, 1-8-26 and 1-13-15), effective 3 April 2019. */
const LAWS_2019_FROM: IsoDate = '2019-04-03';
/** Laws 2023, ch. 39 (the 2023 amendments of §§ 1-8-33, 1-8-36.1, 1-8-51 and 1-8-66), effective 16 June 2023. */
export const LAWS_2023_FROM: IsoDate = '2023-06-16';
const BEFORE_2023: IsoDate = '2023-06-15';

/** Primary write-in candidates file a nominating petition with the same signature count as primary candidates. */
export const PRIMARY_WRITE_IN_PETITION: Citation = {
  citation:
    'New Mexico Secretary of State, 2026 Primary Candidate Guide, p. 10 (NMSA 1978, § 1-8-36.1(C))',
  sourceUrl: NM_CANDIDATE_GUIDE_2026,
  quote:
    'A person desiring to be a write-in candidate for one of the offices listed in Subsection A of 1-8-36.1, NMSA 1978 in the primary election, shall file with the proper filing officer a declaration of intent to be a write-in candidate, accompanied by a nominating petition containing the same number of signatures required of other candidates for major party nomination for the same office.',
  validFrom: LAWS_2023_FROM,
  validTo: null,
};

/** Candidates who are required to file nominating petitions do not pay a filing fee. */
export const PETITION_OFFICE_NO_FEE: Citation = {
  citation: 'New Mexico Secretary of State, 2026 Primary Candidate Guide, p. 27',
  sourceUrl: NM_CANDIDATE_GUIDE_2026,
  quote:
    'Candidates for United States representative, statewide offices (including supreme court justice and court of appeals judge), all state legislative offices, district court judge, metropolitan court judge, district attorney, magistrate court judge, and public education commission are required to file nominating petitions upon filing for office with the appropriate filing officer. Candidates who are required to file nominating petitions do not pay a filing fee.',
  validFrom: LAWS_2023_FROM,
  validTo: null,
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function nmsa(
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
  sourceUrl: string = NM_CHAPTER_1,
): Citation {
  return { citation: `NMSA 1978, § ${section}`, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function versions<T>(
  ...windows: readonly (readonly [IsoDate, IsoDate | null, T])[]
): Versioned<T>[] {
  return windows.map(([validFrom, validTo, rule]) => ({ validFrom, validTo, rule }));
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = nmsa(
  '1-8-11',
  'A primary election shall be held in each county in this state on the first Tuesday after the first Monday in June of each even-numbered year.',
  SERVED_FROM,
);

const GENERAL_DAY: Citation = {
  citation: 'N.M. Const. art. XX, sec. 6',
  sourceUrl: NM_CONSTITUTION,
  quote:
    'General elections shall be held in the state on the Tuesday after the first Monday in November in each even-numbered year.',
  validFrom: SERVED_FROM,
  validTo: null,
};

/** The first Tuesday after the first Monday in June (1-8-11). */
export function nmPrimaryDay(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 6, MONDAY, 1), 1);
}

/**
 * The parties holding a primary: the major political parties (1-8-1(A)). The Democratic,
 * Republican and Libertarian parties in 2020 (the Secretary of State's 2020 candidate guide) and
 * 2024 (the 2024 proclamation), and the Libertarian party in the 2022 primary results; from 2026
 * the Democratic and Republican parties only (the 2026 proclamation).
 */
const PRIMARY_PARTIES: readonly Versioned<readonly string[]>[] = versions(
  [SERVED_FROM, '2025-12-31', ['democratic', 'libertarian', 'republican']],
  ['2026-01-01', null, ['democratic', 'republican']],
);

function partyPrimaries(year: number): readonly ContestOut[] {
  const date = nmPrimaryDay(year);
  return selectVersion(PRIMARY_PARTIES, date).map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/** Each party's primary and the general election of an even `year` (1-8-11; art. XX, sec. 6). */
export function partisanContests(year: number): readonly ContestOut[] {
  return [...partyPrimaries(year), general(year)];
}

/**
 * The executive officers serve four-year terms beginning on 1 January after their election (N.M.
 * Const. art. V, sec. 1), and the 2026 proclamation calls the seven offices with four-year terms:
 * 2022, 2026, 2030 and so on.
 */
const isExecutiveYear = (year: number): boolean => mod(year - 2026, 4) === 0;
/** The senate's forty-two four-year terms were all called in 2024 (the 2024 proclamation): 2024, 2028 and so on. */
const isSenateYear = (year: number): boolean => mod(year - 2024, 4) === 0;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case NM_STATE_EXECUTIVE:
      return isExecutiveYear(year) ? partisanContests(year) : [];
    case NM_LEGISLATURE:
      // Representatives every even year; senators every fourth (N.M. Const. art. IV, sec. 4).
      if (office.officeTypeId === 'state-senate') {
        return isSenateYear(year) ? partisanContests(year) : [];
      }
      return isEven(year) ? partisanContests(year) : [];
    case NM_FEDERAL:
      // A Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    case NM_PENSION_BOARD:
      // 10-11-130(C): "Elections shall be conducted according to rules the retirement board adopts".
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Days and business days (1-1-22).

/** The holidays of the date's year with the years around it, so a roll finds them all. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter((y) => y >= 2019 && y <= LAST_SERVED_YEAR);
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * 1-1-22: an actual deadline that falls on a weekend or state-recognized holiday moves to the next
 * business day, unless it is expressed as a day of the week. The twenty-third day after the primary
 * is a count of days, so it moves; the Tuesdays of 1-8-26 and 1-8-36.1 are days of the week, so
 * they never move.
 */
function nextBusinessDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

// ---------------------------------------------------------------------------------------------
// Filing officers (1-1-5.9).

const STATEWIDE_OR_FEDERAL_OFFICER = nmsa(
  '1-1-5.9(B)',
  'B. declarations of candidacy and candidate qualification documents by any candidate for statewide or federal office, the secretary of state; and',
  LAWS_2019_FROM,
);
export const COUNTY_CLERK_OFFICER = nmsa(
  '1-1-5.9(C)',
  'C. declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
  LAWS_2019_FROM,
);

/** Statewide executive offices and the federal offices file with the Secretary of State. */
const isStatewideOrFederal = (office: OfficeRef): boolean => office.schedule !== NM_LEGISLATURE;

function whereToFile(office: OfficeRef): Computed<string> {
  return isStatewideOrFederal(office)
    ? computed('Secretary of State', STATEWIDE_OR_FEDERAL_OFFICER)
    : computed(
        'the county clerk of the county in which the candidate resides',
        COUNTY_CLERK_OFFICER,
      );
}

// ---------------------------------------------------------------------------------------------
// The major party candidate's declaration and nominating petition (1-8-26, 1-8-33).

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

const STATEWIDE_FILING_DAY = nmsa(
  '1-8-26(A)',
  'A. Declarations of candidacy by preprimary convention designation for any statewide office or for the office of United States representative shall be filed with the proper filing officer on the first Tuesday in February of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.',
  LAWS_2019_FROM,
);
export const OTHER_FILING_DAY = nmsa(
  '1-8-26(B)',
  'B. Declarations of candidacy for any other office to be nominated in the primary election shall be filed with the proper filing officer on the second Tuesday of March of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.',
  LAWS_2019_FROM,
);
export const PRIMARY_WITHDRAWAL = nmsa(
  '1-8-44',
  'A candidate seeking to withdraw from a primary election shall withdraw no later than the first Tuesday in April before that primary election by filing a signed and notarized statement of withdrawal with the proper filing officer.',
  LAWS_2019_FROM,
);
export const GENERAL_WITHDRAWAL = nmsa(
  '1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election:",
  LAWS_2019_FROM,
);

const STATEWIDE_SIGNATURES = nmsa(
  '1-8-33(B)',
  "Nominating petitions for those candidates shall be signed by a number of voters equal to at least two percent of the total vote of the candidate's party in the state or congressional district, or the following number of voters, whichever is greater: for statewide offices, two hundred thirty voters; and for congressional candidates, seventy-seven voters.",
  LAWS_2023_FROM,
);
export const OTHER_SIGNATURES = nmsa(
  '1-8-33(C)',
  "(1) for the public education commission, two percent of the total vote of the candidate's party in the district; for judicial candidates, two percent of the total vote of the candidate's party in the district or division; and for all other candidates, three percent of the total vote of the candidate's party in the district; or",
  LAWS_2023_FROM,
);

/**
 * The share of the party's total vote for governor at the last primary that nominated one (1-8-33(A)):
 * two percent for statewide offices and the federal offices (1-8-33(B)), three percent for the
 * legislature (1-8-33(C)(1)). The statute's floor (230, 77, 17 or 10 voters, "whichever is
 * greater") is the least a candidate needs, so the rule is the percentage, which evaluates to null
 * at launch. The 2023 text is the one read; earlier contests carry no signature rule.
 */
function partySignatures(office: OfficeRef, contestDate: IsoDate): Computed<SignatureRule> | null {
  if (contestDate < LAWS_2023_FROM) {
    return null;
  }
  return isStatewideOrFederal(office)
    ? computed(
        { kind: 'percent_of_votes', percent: 2, base: 'last_governor' },
        STATEWIDE_SIGNATURES,
      )
    : computed({ kind: 'percent_of_votes', percent: 3, base: 'last_governor' }, OTHER_SIGNATURES);
}

const FILING_HOURS_CLOSE = '17:00';

/**
 * The one `party_primary` track: the declaration of candidacy and its nominating petition, filed on
 * one day between 9:00 a.m. and 5:00 p.m. (1-8-26; 1-8-30(B) files the petition with the
 * declaration). A statewide or federal candidate files on the first Tuesday in February and goes to
 * the party's state convention (1-8-21.1); one who is not designated may file a new declaration with
 * more signatures (1-8-21(A), 1-8-33(D)) on a day the convention's date sets, which the run plan's
 * note quotes. Everyone else files on the second Tuesday of March.
 */
function partyPrimary(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const statewide = isStatewideOrFederal(ctx.office);
  const date = statewide
    ? nthWeekdayOfMonth(year, 2, TUESDAY, 1)
    : nthWeekdayOfMonth(year, 3, TUESDAY, 2);
  const citation = statewide ? STATEWIDE_FILING_DAY : OTHER_FILING_DAY;
  const day = computed(date, citation);
  return {
    track: 'party_primary',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FILING_HOURS_CLOSE, citation),
    petitionOpens: null,
    petitionDue: day,
    fee:
      ctx.contest.date >= LAWS_2023_FROM
        ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE)
        : null,
    signatures: partySignatures(ctx.office, ctx.contest.date),
    alternatives: [],
    whereToFile: whereToFile(ctx.office),
    withdrawalDeadline: computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), PRIMARY_WITHDRAWAL),
  };
}

// ---------------------------------------------------------------------------------------------
// Write-in declarations (1-8-36.1, 1-8-66).

const PRIMARY_WRITE_IN_SENTENCE =
  'Such declaration of intent shall be filed between 9:00 a.m. and 5:00 p.m. on the third Tuesday in March.';
export const PRIMARY_WRITE_IN: readonly Versioned<Citation>[] = versions(
  [
    SERVED_FROM,
    BEFORE_2023,
    nmsa(
      '1-8-36.1(C)',
      PRIMARY_WRITE_IN_SENTENCE,
      SERVED_FROM,
      BEFORE_2023,
      NM_ELECTION_HANDBOOK_2021,
    ),
  ],
  [LAWS_2023_FROM, null, nmsa('1-8-36.1(C)', PRIMARY_WRITE_IN_SENTENCE, LAWS_2023_FROM)],
);

export const GENERAL_WRITE_IN: readonly Versioned<Citation>[] = versions(
  [
    SERVED_FROM,
    BEFORE_2023,
    nmsa(
      '1-8-66(A)',
      'A. A person desiring to be a write-in candidate in a general election shall file with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day after the primary election a declaration of intent to be a write-in candidate.',
      SERVED_FROM,
      BEFORE_2023,
      NM_ELECTION_HANDBOOK_2021,
    ),
  ],
  [
    LAWS_2023_FROM,
    null,
    nmsa(
      '1-8-66(A)',
      'A. A person desiring to be a write-in candidate in a general election shall file with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day after the primary election a declaration of intent to be a write-in candidate, accompanied by a petition signed by a number of voters equal to at least one percent of the total number of votes cast in the area sought to be represented as were cast for governor at the last preceding general election at which a governor was elected.',
      LAWS_2023_FROM,
    ),
  ],
);

/** The twenty-third day after the year's primary, moved off a weekend or holiday (1-1-22). */
export function twentyThirdDayAfterPrimary(year: number, holidays: StateHolidays): IsoDate {
  return nextBusinessDay(addDays(nmPrimaryDay(year), 23), holidays);
}

/**
 * A primary write-in files on the third Tuesday in March (1-8-36.1(C)); a general election write-in
 * on the twenty-third day after the primary (1-8-66(A)), both between 9:00 a.m. and 5:00 p.m. Since
 * 16 June 2023 a general write-in files a petition signed by 1% of the last gubernatorial vote.
 */
function writeIn(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const primary = ctx.contest.kind === 'primary';
  const citation = selectVersion(primary ? PRIMARY_WRITE_IN : GENERAL_WRITE_IN, ctx.contest.date);
  const date = primary
    ? nthWeekdayOfMonth(year, 3, TUESDAY, 3)
    : twentyThirdDayAfterPrimary(year, ctx.holidays);
  const day = computed(date, citation);
  const after2023 = ctx.contest.date >= LAWS_2023_FROM;
  const primarySigs = primary ? partySignatures(ctx.office, ctx.contest.date) : null;
  return {
    track: 'write_in',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FILING_HOURS_CLOSE, citation),
    petitionOpens: null,
    petitionDue: after2023 ? day : null,
    fee: after2023 ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures: !after2023
      ? null
      : primary
        ? primarySigs === null
          ? null
          : computed(primarySigs.value, PRIMARY_WRITE_IN_PETITION)
        : computed({ kind: 'percent_of_votes', percent: 1, base: 'last_governor' }, citation),
    alternatives: [],
    whereToFile: whereToFile(ctx.office),
    withdrawalDeadline: primary
      ? computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), PRIMARY_WITHDRAWAL)
      : computed(
          nextBusinessDay(daysBefore(ctx.contest.date, 70), ctx.holidays),
          GENERAL_WITHDRAWAL,
        ),
  };
}

// ---------------------------------------------------------------------------------------------
// The independent candidate's declaration and nominating petition (1-8-52, 1-8-51).

export const INDEPENDENT_DAY = nmsa(
  '1-8-52(A)',
  'A. Declarations of independent candidacy and nominating petitions shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day following the primary election of each even-numbered year',
  SERVED_FROM,
);
const INDEPENDENT_STATEWIDE_SIGNATURES = nmsa(
  '1-8-51(C)',
  'C. Nominating petitions for an independent candidate for United States senator or any other statewide elective office shall be signed by a number of voters equal to at least two percent of the total number of votes cast in the state.',
  LAWS_2023_FROM,
);
const INDEPENDENT_HOUSE_SIGNATURES = nmsa(
  '1-8-51(D)',
  'D. Nominating petitions for an independent candidate for United States representative shall be signed by a number of voters equal to at least two percent of the total number of votes cast in the district.',
  LAWS_2023_FROM,
);
const INDEPENDENT_LEGISLATURE_SIGNATURES = nmsa(
  '1-8-51(E)',
  'E. Nominating petitions for an independent candidate for a member of the legislature, district judge, district attorney or county office shall be signed by a number of voters equal to at least two percent of the total number of votes cast in the district, division or county, as the case may be;',
  LAWS_2023_FROM,
);

/** Two percent of the vote for governor at the last gubernatorial general election (1-8-51(A)). */
function independentSignatures(
  office: OfficeRef,
  contestDate: IsoDate,
): Computed<SignatureRule> | null {
  if (contestDate < LAWS_2023_FROM) {
    return null;
  }
  const rule: SignatureRule = { kind: 'percent_of_votes', percent: 2, base: 'last_governor' };
  if (office.schedule === NM_LEGISLATURE) {
    return computed(rule, INDEPENDENT_LEGISLATURE_SIGNATURES);
  }
  if (office.officeTypeId === 'us-house') {
    return computed(rule, INDEPENDENT_HOUSE_SIGNATURES);
  }
  return computed(rule, INDEPENDENT_STATEWIDE_SIGNATURES);
}

/** Declaration and petition on the twenty-third day after the primary, 9:00 a.m. to 5:00 p.m. (1-8-52(A)). */
function independent(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const day = computed(twentyThirdDayAfterPrimary(year, ctx.holidays), INDEPENDENT_DAY);
  return {
    track: 'independent',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FILING_HOURS_CLOSE, INDEPENDENT_DAY),
    petitionOpens: null,
    petitionDue: day,
    fee:
      ctx.contest.date >= LAWS_2023_FROM
        ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE)
        : null,
    signatures: independentSignatures(ctx.office, ctx.contest.date),
    alternatives: [],
    whereToFile: whereToFile(ctx.office),
    withdrawalDeadline: computed(
      nextBusinessDay(daysBefore(ctx.contest.date, 70), ctx.holidays),
      GENERAL_WITHDRAWAL,
    ),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== NM_PARTISAN) {
    // NM_PENSION_TRUSTEE: the board's rules conduct the elections (10-11-130(C)); no filing is stated.
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx), writeIn(ctx)];
    case 'general':
      return [independent(ctx), writeIn(ctx)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the state canvassing board meets on the third Tuesday after each
// statewide election and declares the results (1-13-15(A)); the primary and the general election
// are Tuesdays, so the day is twenty-one days after.

const STATE_CANVASS = nmsa(
  '1-13-15(A)',
  'A. The state canvassing board shall meet in the state capitol on the third Tuesday after each statewide election and proceed to approve the report of the canvass and declare the results of the election or nomination of each candidate voted upon by the entire state and by the voters of more than one county.',
  LAWS_2019_FROM,
);

function certificationDate(ctx: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  if (ctx.office.trackSet !== NM_PARTISAN) {
    return null;
  }
  if (ctx.contest.kind !== 'primary' && ctx.contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(ctx.contest.date, 21), STATE_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order, with the Election
// Code's words where a step needs them. No committee step: the Campaign Reporting Act's
// registration section was not read for this part.

/** The office types of this family whose run plan the part answers. */
export const NM_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'oil-gas-land-commission',
  'state-senate',
  'state-house',
];

/** The statewide executive types, whose candidates go to the state convention (1-8-21.1). */
const CONVENTION_TYPES: readonly string[] = NM_STATEWIDE_RUN_PLAN_TYPES.filter(
  (type) => type !== 'state-senate' && type !== 'state-house',
);

/** The day the last of the quoted texts came into force (Laws 2023, ch. 39). */
const RUN_PLAN_FROM: IsoDate = LAWS_2023_FROM;

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string): Note {
  return { quote, sourceUrl: NM_CHAPTER_1, ruleCitation: `NMSA 1978, § ${section}` };
}

const ELIGIBLE: Note = {
  quote:
    'Every citizen of the United States who is a legal resident of the state and is a qualified elector therein, shall be qualified to hold any elective public office except as otherwise provided in this constitution.',
  sourceUrl: NM_CONSTITUTION,
  ruleCitation: 'N.M. Const. art. VII, sec. 2(A)',
};
const CONVENTION_OR_PETITION = note(
  '1-8-21(A)',
  'Candidates shall file nominating petitions at the time of filing their declarations of candidacy. Candidates who seek, but do not obtain, preprimary convention designation by a major political party may file new declarations of candidacy and nominating petitions pursuant to Section 1-8-33 NMSA 1978.',
);
const PETITION_WITH_DECLARATION = note(
  '1-8-30(B)',
  'B. In making a declaration of candidacy, the candidate at the same time shall file a nominating petition, which shall be on the form prescribed by law.',
);
const INDEPENDENT_BALLOT = note(
  '1-8-48(A)',
  'A. Nomination as an independent candidate shall be made by filing a declaration of independent candidacy and a nominating petition with the proper filing officer.',
);
const INDEPENDENT_PETITION = note(
  '1-8-52(A)',
  'A. Declarations of independent candidacy and nominating petitions shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day following the primary election of each even-numbered year',
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function signaturesNote(officeTypeId: string, track: TrackKind | null): Note | null {
  if (track === 'independent') {
    return INDEPENDENT_PETITION;
  }
  return CONVENTION_TYPES.includes(officeTypeId)
    ? CONVENTION_OR_PETITION
    : PETITION_WITH_DECLARATION;
}

function nmRunPlan(officeTypeId: string, track: TrackKind | null): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        track === 'independent' ? INDEPENDENT_BALLOT : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        signaturesNote(officeTypeId, track),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No notary or paid notice cost is stated by a section read here.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!NM_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  return nmRunPlan(officeTypeId, track);
}

// ---------------------------------------------------------------------------------------------
// The part.

export const nmStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [NM_PARTISAN, NM_PENSION_TRUSTEE],
  runPlanOfficeTypes: NM_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: (input) => certificationDate(input),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

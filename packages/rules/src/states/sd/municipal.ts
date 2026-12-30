// South Dakota's municipal family part (D-950): the nominating petitions of municipal offices
// (SDCL 9-13-7, 9-13-9, 9-13-7.1) under their three texts (before 2026: an April or a June election;
// from 1 January 2026, SL 2025, ch 40: the Tuesday seventy days before a June or November election;
// from 1 July 2026, SL 2026, ch 35: the third Tuesday of March or of August), the City of Sioux
// Falls's 2026 election and runoff, and the annual township meeting (SDCL 8-3-1).
//
// A municipality's governing body chooses each year whether its election is in June or November
// (SDCL 9-13-1), and its ordinances set the terms of its offices, so a municipality whose choice no
// official source gives has no contest here (D-330). The township meeting elects its officers
// with no paper filed unless the board requires petitions (SDCL 8-3-1.1); no dated notice of a
// meeting is fixtured, so the meeting has no contest. South Dakota municipal ballots carry no party
// designation (SDCL 9-13-21) and no write-in line, so no partisan or write-in track is given. No
// section sets a filing fee, so none is given.
import { SD_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATUTES = 'https://sdlegislature.gov/api/Statutes/';
/** The Secretary of State's 2025 Election Code: the texts in force before 2026, beside the 2026 ones. */
const ELECTION_CODE_2025 =
  'https://sdsos.gov/elections-voting/assets/Archive/2025%20Documents/2025%20Election%20Code.pdf';
/** The City of Sioux Falls's 2026 election handbook (City Clerk). */
const SIOUX_FALLS_HANDBOOK =
  'https://www.siouxfalls.gov/files/assets/public/v/3/city-council/city-clerk/elections/2026-city-election-handbook.pdf';

/** A municipality whose election month no official source gives: no contest (D-330). */
export const SD_MUNI_MUNICIPAL = 'sd_muni_municipal';
/** The City of Sioux Falls: its 2026 election and runoff. */
export const SD_MUNI_SIOUX_FALLS = 'sd_muni_sioux_falls';
/** The annual township meeting (SDCL 8-3-1): no contest without a fixtured notice. */
export const SD_MUNI_TOWNSHIP_MEETING = 'sd_muni_township_meeting';
/** Nominating petitions of municipal offices. */
export const SD_MUNI_NONPARTISAN = 'sd_muni_nonpartisan';
/** Township officers chosen at the annual meeting: no track. */
export const SD_MUNI_MEETING = 'sd_muni_meeting';

/** SL 2025, ch 40 took effect 1 January 2026. */
const SL_2025_40_FROM = '2026-01-01';
const BEFORE_SL_2025_40 = '2025-12-31';
/** SL 2026, ch 35 names no effective date, so it took effect 1 July 2026 (SDCL 2-14-16). */
const SL_2026_35_FROM = '2026-07-01';
const BEFORE_SL_2026_35 = '2026-06-30';

const FIVE_PM: LocalTime = '17:00';
const JANUARY = 1;
const FEBRUARY = 2;
const MARCH = 3;
const APRIL = 4;
const JUNE = 6;
const AUGUST = 8;
const SIOUX_FALLS_ELECTION_YEAR = 2026;

function statuteUrl(section: string): string {
  return `${STATUTES}${section}.html`;
}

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

// ---------------------------------------------------------------------------------------------
// Election dates.

/** The second Tuesday of April: the annual election before 2026 (SDCL 9-13-1 as it then read). */
export function aprilElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 2);
}

/** The first Tuesday after the first Monday in June (SDCL 9-13-1). */
export function juneElectionDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, JUNE, MONDAY, 1), TUESDAY);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The same day of the month `months` months earlier (election days fall on the 2nd to the 8th). */
function monthsBefore(d: IsoDate, months: number): IsoDate {
  const year = yearOf(d);
  const month = Number(d.slice(5, 7));
  const index = year * 12 + (month - 1) - months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return `${String(y)}-${String(m).padStart(2, '0')}-${d.slice(8, 10)}`;
}

// ---------------------------------------------------------------------------------------------
// Contests.

const SIOUX_FALLS_ELECTION = cite(
  'Sioux Falls City Charter 6.01(a); SDCL 9-13-1',
  SIOUX_FALLS_HANDBOOK,
  'The 2026 municipal election will be held on the first Tuesday after the first Monday in June, in conjunction with the primary election. If needed, a runoff election will be held three weeks from the date of the aforementioned election.',
  SL_2025_40_FROM,
);
const SIOUX_FALLS_RUNOFF = cite(
  'Sioux Falls Code of Ordinances 38.010',
  SIOUX_FALLS_HANDBOOK,
  'if no candidate in a race involving three or more candidates receives a majority of the votes cast for that particular elective office, a runoff election shall be held three weeks from the date of the first election.',
  SL_2025_40_FROM,
);
/** A runoff is held three weeks after the first election (SDCL 9-13-26.1). */
const RUNOFF_DAYS = 21;

/**
 * Sioux Falls's 2026 election in June with the primary, and the runoff three weeks later where no
 * candidate has a majority. The handbook names no later year's month, so later years have none.
 */
function siouxFallsContests(year: number): readonly ContestOut[] {
  if (year !== SIOUX_FALLS_ELECTION_YEAR) {
    return [];
  }
  const date = juneElectionDate(year);
  return [
    {
      date,
      kind: 'general',
      party: null,
      dateCitation: SIOUX_FALLS_ELECTION,
      electsOutright: false,
    },
    {
      date: addDays(date, RUNOFF_DAYS),
      kind: 'general_runoff',
      party: null,
      dateCitation: SIOUX_FALLS_RUNOFF,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case SD_MUNI_MUNICIPAL:
    case SD_MUNI_TOWNSHIP_MEETING:
      return [];
    case SD_MUNI_SIOUX_FALLS:
      return siouxFallsContests(input.year);
    default:
      throw new RangeError(`sd municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nominating petitions.

// Before 2026 (the Secretary of State's 2025 Election Code prints these texts beside the 2026 ones).
const APRIL_FILING = cite(
  'SDCL 9-13-7',
  ELECTION_CODE_2025,
  'No candidate for elective municipal office may be nominated unless a nominating petition is filed with the finance officer no later than five p.m. on the last Friday in February preceding the day of election.',
  '2020-07-01',
  BEFORE_SL_2025_40,
);
const APRIL_WHERE = cite(
  'SDCL 9-13-7',
  ELECTION_CODE_2025,
  'a nominating petition is filed with the finance officer',
  '2020-07-01',
  BEFORE_SL_2025_40,
);
const APRIL_CIRCULATION = cite(
  'SDCL 9-13-9',
  ELECTION_CODE_2025,
  'No nominating petition may be circulated until on or after the last Friday in January before the election.',
  '2017-07-01',
  BEFORE_SL_2025_40,
);
const JUNE_CIRCULATION_OLD = cite(
  'SDCL 9-13-40',
  ELECTION_CODE_2025,
  'No nominating petition may be circulated for signature until March first.',
  '2007-07-01',
  BEFORE_SL_2025_40,
);
const JUNE_FILING_OLD = cite(
  'SDCL 9-13-40',
  ELECTION_CODE_2025,
  'Nominating petitions shall be filed under the provisions of § 9-13-7 by the last Tuesday in March.',
  '2007-07-01',
  BEFORE_SL_2025_40,
);
const WITHDRAWAL_OLD = cite(
  'SDCL 9-13-7.1',
  ELECTION_CODE_2025,
  'The name of a withdrawn or deceased candidate may not be printed on the ballot if the candidate withdraws or dies no later than five p.m. on the deadline day for filing nominating petitions.',
  '2010-07-01',
  BEFORE_SL_2026_35,
);

// From 1 January 2026 to 30 June 2026 (SL 2025, ch 40).
const SEVENTY_DAYS_FILING = cite(
  'SDCL 9-13-7',
  ELECTION_CODE_2025,
  'five p.m. on the Tuesday seventy days before the date of the election.',
  SL_2025_40_FROM,
  BEFORE_SL_2026_35,
);
const SEVENTY_DAYS_WHERE = cite(
  'SDCL 9-13-7',
  ELECTION_CODE_2025,
  'No candidate for elective municipal office may be nominated unless the candidate files a nominating petition with the finance officer',
  SL_2025_40_FROM,
  BEFORE_SL_2026_35,
);
/** The seventy days of SL 2025, ch 40. */
const SEVENTY_DAYS = 70;

// From 1 January 2026 (SL 2025, ch 40), unchanged by SL 2026, ch 35.
const FOUR_MONTHS_CIRCULATION = cite(
  'SDCL 9-13-9',
  statuteUrl('9-13-9'),
  'A nominating petition may not be circulated more than four months before the election.',
  SL_2025_40_FROM,
);
const FOUR_MONTHS = 4;

// Even-numbered years: SDCL 9-13-37 overrides the four-month rule for municipal elections held
// with the June primary or November general election.
const EVEN_YEAR_CIRCULATION = cite(
  'SDCL 9-13-37',
  statuteUrl('9-13-37'),
  'Any other provision of this chapter notwithstanding, in an even-numbered year, a nominating petition may not be circulated before January first for a June election or before June first for a November election.',
  SL_2025_40_FROM,
);

const THIRD_CLASS_POPULATION_MAX = 500;
const THIRD_CLASS_SIGNATURE_COUNT = 3;
const THIRD_CLASS_SIGNATURES = cite(
  'SDCL 9-13-9; SDCL 9-2-1',
  statuteUrl('9-13-9'),
  'In municipalities of the third class, the nominating petition must be signed by not less than three registered voters of the municipality.',
  '2000-07-01',
);

// From 1 July 2026 (SL 2026, ch 35).
const THIRD_TUESDAY_FILING = cite(
  'SDCL 9-13-7',
  statuteUrl('9-13-7'),
  'No candidate for elective municipal office may be nominated unless the candidate files a nominating petition with the municipal finance officer no later than five p.m. local time, on the third Tuesday of March, for an election held on the first Tuesday after the first Monday in June, or before five p.m. local time, on the third Tuesday of August for an election held on the first Tuesday after the first Monday in November.',
  SL_2026_35_FROM,
);
const THIRD_TUESDAY_WHERE = cite(
  'SDCL 9-13-7',
  statuteUrl('9-13-7'),
  'the candidate files a nominating petition with the municipal finance officer',
  SL_2026_35_FROM,
);
const THURSDAY_WITHDRAWAL = cite(
  'SDCL 9-13-7.1',
  statuteUrl('9-13-7.1'),
  'The finance officer may not print the name of a candidate if the candidate withdraws or dies before five p.m. local time, on the first Thursday after the deadline for filing a nominating petition.',
  SL_2026_35_FROM,
);

// The City of Sioux Falls's charter (2026 handbook).
const SIOUX_FALLS_SIGNATURES = cite(
  'Sioux Falls City Charter 6.01(c)',
  SIOUX_FALLS_HANDBOOK,
  'The mayoral and at-large council candidate nominating petitions shall be signed by not less than 200 registered voters of the city. The council district nominating petitions shall be signed by not less than 50 registered voters of the city.',
  SL_2025_40_FROM,
);
const SIOUX_FALLS_WHERE = cite(
  'SDCL 9-13-7; Sioux Falls City Charter 6.01(c)',
  SIOUX_FALLS_HANDBOOK,
  'File petition with the Sioux Falls City Clerk',
  SL_2025_40_FROM,
);
const SIOUX_FALLS_KEY = 'sioux-falls-';
const SIOUX_FALLS_DISTRICT_KEY = 'sioux-falls-council-districts';
const SIOUX_FALLS_CITYWIDE = 200;
const SIOUX_FALLS_DISTRICT = 50;

/** The dates of one contest's papers under the text in force for it; null for a date no text names. */
type Papers = {
  readonly petitionOpens: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<LocalTime> | null;
  readonly withdrawal: Computed<IsoDate>;
  readonly where: Citation;
};

/** Before 2026: the April election and the June election of SDCL 9-13-40 (and 9-13-37). */
function papersBefore2026(date: IsoDate): Papers | null {
  const year = yearOf(date);
  if (date === aprilElectionDate(year)) {
    const closesOn = nthWeekdayOfMonth(year, FEBRUARY, FRIDAY, -1);
    return {
      petitionOpens: computed(nthWeekdayOfMonth(year, JANUARY, FRIDAY, -1), APRIL_CIRCULATION),
      closesOn: computed(closesOn, APRIL_FILING),
      closesTime: computed(FIVE_PM, APRIL_FILING),
      withdrawal: computed(closesOn, WITHDRAWAL_OLD),
      where: APRIL_WHERE,
    };
  }
  if (date === juneElectionDate(year)) {
    const closesOn = nthWeekdayOfMonth(year, MARCH, TUESDAY, -1);
    return {
      petitionOpens: computed(`${String(year)}-03-01`, JUNE_CIRCULATION_OLD),
      closesOn: computed(closesOn, JUNE_FILING_OLD),
      // SDCL 9-13-40 names the day and no hour.
      closesTime: null,
      withdrawal: computed(closesOn, WITHDRAWAL_OLD),
      where: APRIL_WHERE,
    };
  }
  return null;
}

/** Petition circulation opening date from 2026 onward: Jan 1 / June 1 in even years (SDCL 9-13-37), four months prior in odd years (SDCL 9-13-9). */
function petitionOpensFor(date: IsoDate): Computed<IsoDate> {
  const year = yearOf(date);
  if (year % 2 === 0) {
    if (date === juneElectionDate(year)) {
      return computed(`${String(year)}-01-01`, EVEN_YEAR_CIRCULATION);
    }
    if (date === novemberElectionDay(year)) {
      return computed(`${String(year)}-06-01`, EVEN_YEAR_CIRCULATION);
    }
  }
  return computed(monthsBefore(date, FOUR_MONTHS), FOUR_MONTHS_CIRCULATION);
}

/** From 1 January to 30 June 2026: the Tuesday seventy days before any election day. */
function papersSeventyDays(date: IsoDate): Papers {
  const closesOn = daysBefore(date, SEVENTY_DAYS);
  return {
    petitionOpens: petitionOpensFor(date),
    closesOn: computed(closesOn, SEVENTY_DAYS_FILING),
    closesTime: computed(FIVE_PM, SEVENTY_DAYS_FILING),
    withdrawal: computed(closesOn, WITHDRAWAL_OLD),
    where: SEVENTY_DAYS_WHERE,
  };
}

/** From 1 July 2026: the third Tuesday of March or of August, before the June or November election. */
function papersThirdTuesday(date: IsoDate): Papers | null {
  const year = yearOf(date);
  let closesOn: IsoDate;
  if (date === juneElectionDate(year)) {
    closesOn = nthWeekdayOfMonth(year, MARCH, TUESDAY, 3);
  } else if (date === novemberElectionDay(year)) {
    closesOn = nthWeekdayOfMonth(year, AUGUST, TUESDAY, 3);
  } else {
    return null;
  }
  return {
    petitionOpens: petitionOpensFor(date),
    closesOn: computed(closesOn, THIRD_TUESDAY_FILING),
    closesTime: computed(FIVE_PM, THIRD_TUESDAY_FILING),
    withdrawal: computed(firstWeekdayAfter(closesOn, THURSDAY), THURSDAY_WITHDRAWAL),
    where: THIRD_TUESDAY_WHERE,
  };
}

/** The text in force for a contest on `date`. */
function papersFor(date: IsoDate): Papers | null {
  if (date <= BEFORE_SL_2025_40) {
    return papersBefore2026(date);
  }
  if (date <= BEFORE_SL_2026_35) {
    return papersSeventyDays(date);
  }
  return papersThirdTuesday(date);
}

function isSiouxFalls(office: OfficeRef, date: IsoDate): boolean {
  return office.templateKey.startsWith(SIOUX_FALLS_KEY) && date >= SIOUX_FALLS_SIGNATURES.validFrom;
}

/**
 * Sioux Falls's charter counts; third-class municipalities (population <= 500 under SDCL 9-2-1)
 * require at least three registered voters (SDCL 9-13-9); first- and second-class municipalities
 * depend on voter roll counts so none is returned here.
 */
function signatures(office: OfficeRef, date: IsoDate): Computed<SignatureRule> | null {
  if (isSiouxFalls(office, date)) {
    const count =
      office.templateKey === SIOUX_FALLS_DISTRICT_KEY ? SIOUX_FALLS_DISTRICT : SIOUX_FALLS_CITYWIDE;
    return computed({ kind: 'fixed', count }, SIOUX_FALLS_SIGNATURES);
  }
  if (
    office.jurisdictionKind === 'city' &&
    office.population !== null &&
    office.population >= 0 &&
    office.population <= THIRD_CLASS_POPULATION_MAX
  ) {
    return computed({ kind: 'fixed', count: THIRD_CLASS_SIGNATURE_COUNT }, THIRD_CLASS_SIGNATURES);
  }
  return null;
}

function whereToFile(office: OfficeRef, date: IsoDate, papers: Papers): Computed<string> {
  return isSiouxFalls(office, date)
    ? computed('the Sioux Falls City Clerk', SIOUX_FALLS_WHERE)
    : computed('the municipal finance officer', papers.where);
}

const MUNICIPAL_ELECTION_CHOICE = cite(
  'SDCL 9-13-1',
  statuteUrl('9-13-1'),
  'In each municipality an election of officers must be held each year on the first Tuesday after the first Monday in June or the first Tuesday after the first Monday in November.',
  SL_2025_40_FROM,
);

/** SDCL 9-13-1.3: a municipal governing body may adopt an ordinance to hold regular elections only in even-numbered years. */
export const SD_EVEN_YEAR_ORDINANCE_CITATION = cite(
  'SDCL 9-13-1.3',
  statuteUrl('9-13-1.3'),
  'The governing body of a municipality may, by ordinance, require that regular municipal elections be held only in even-numbered years.',
  SL_2025_40_FROM,
);

export type MunicipalElectionOption = {
  readonly season: 'june' | 'november';
  readonly electionDate: IsoDate;
  readonly electionCitation: Citation;
  readonly petitionOpens: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<LocalTime> | null;
  readonly withdrawalDeadline: Computed<IsoDate>;
  readonly choiceDeadlineNote: string;
  readonly evenYearOptOutCitation: Citation | null;
  readonly unopposedNoElection: true;
};

export type MunicipalElectionOptionsInput = {
  /**
   * True when the municipality adopted an even-year-only election ordinance under SDCL 9-13-1.3,
   * in which case odd-year regular elections (such as 2027) are not held and expiring terms run a
   * year longer.
   */
  readonly evenYearsOnly?: boolean;
};

/**
 * The two statutory annual municipal election options for `year` (SDCL 9-13-1) for ordinary
 * municipalities whose choice is not yet fixed. Excludes Sioux Falls (which has its own schedule),
 * and returns no options in odd-numbered years when the municipality has adopted an even-year-only
 * ordinance under SDCL 9-13-1.3.
 */
export function municipalElectionOptions(
  office: OfficeRef,
  year: number,
  options: MunicipalElectionOptionsInput = {},
): readonly MunicipalElectionOption[] {
  if (
    office.schedule !== SD_MUNI_MUNICIPAL ||
    office.templateKey.startsWith(SIOUX_FALLS_KEY) ||
    !Number.isInteger(year) ||
    year < 2026
  ) {
    return [];
  }
  const isOddYear = year % 2 === 1;
  if (isOddYear && options.evenYearsOnly === true) {
    return [];
  }
  const candidates: readonly (readonly ['june' | 'november', IsoDate])[] = [
    ['june', juneElectionDate(year)],
    ['november', novemberElectionDay(year)],
  ];
  const out: MunicipalElectionOption[] = [];
  for (const [season, electionDate] of candidates) {
    const papers = papersFor(electionDate);
    if (papers === null) {
      continue;
    }
    out.push({
      season,
      electionDate,
      electionCitation: MUNICIPAL_ELECTION_CHOICE,
      petitionOpens: papers.petitionOpens,
      closesOn: papers.closesOn,
      closesTime: papers.closesTime,
      withdrawalDeadline: papers.withdrawal,
      choiceDeadlineNote: isOddYear
        ? 'Check first for an even-year-only ordinance (SDCL 9-13-1.3); otherwise the municipality chooses June or November by January 14.'
        : 'Municipality chooses June or November by January 14.',
      evenYearOptOutCitation: isOddYear ? SD_EVEN_YEAR_ORDINANCE_CITATION : null,
      unopposedNoElection: true,
    });
  }
  return out;
}

/** The nominating petition of a municipal election; a runoff takes no papers. */
function nonpartisanTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const papers = papersFor(contest.date);
  if (papers === null) {
    return [];
  }
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: papers.closesOn,
      closesTime: papers.closesTime,
      petitionOpens: papers.petitionOpens,
      petitionDue: papers.closesOn,
      fee: computed({ kind: 'none' }, SD_NO_FEE),
      signatures: signatures(office, contest.date),
      alternatives: [],
      whereToFile: whereToFile(office, contest.date, papers),
      withdrawalDeadline: papers.withdrawal,
    },
  ];
}

// The dates are fixed weekdays no holiday reaches and no section moves, so no roll is applied.
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case SD_MUNI_NONPARTISAN:
      return nonpartisanTracks(input.office, input.contest);
    case SD_MUNI_MEETING:
      return [];
    default:
      throw new RangeError(`sd municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the governing body canvasses within seven days (SDCL 9-13-24), a runoff
// in the same manner (SDCL 9-13-26.1).

const CANVASS = cite(
  'SDCL 9-13-24',
  statuteUrl('9-13-24'),
  'within seven days of the election, the governing body shall canvass the election returns, declare the result, and enter the result on its journal.',
  '1988-07-01',
);
const CANVASS_DAYS = 7;

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  if (input.office.trackSet !== SD_MUNI_NONPARTISAN) {
    return null;
  }
  if (input.contest.kind !== 'general' && input.contest.kind !== 'general_runoff') {
    return null;
  }
  return computed(addDays(input.contest.date, CANVASS_DAYS), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the nominating petition is the filing, so the signatures are
// due when the petition is filed.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'SD',
  validFrom: SL_2025_40_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], {
      quote: 'Upon verification, the filing of a nominating petition constitutes nomination.',
      sourceUrl: statuteUrl('9-13-7'),
      ruleCitation: 'SDCL 9-13-7',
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

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** South Dakota's municipal family: municipal nominating petitions and the township meeting. */
export const sdMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [SD_MUNI_MUNICIPAL, SD_MUNI_SIOUX_FALLS, SD_MUNI_TOWNSHIP_MEETING],
  trackSets: [SD_MUNI_NONPARTISAN, SD_MUNI_MEETING],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

// Missouri's municipal family part (D-950): the officers of cities, towns, villages and townships,
// elected on the general municipal election day, the first Tuesday after the first Monday in April
// of every year (RSMo 115.121); townships elect theirs in the odd-numbered years. A candidate files
// a declaration of candidacy with the political subdivision from 8:00 a.m. on the seventeenth to
// 5:00 p.m. on the fourteenth Tuesday before the election under RSMo 115.127.5 as in force from
// 28 August 2021, and from 8:00 a.m. on the sixteenth to 5:00 p.m. on the thirteenth Tuesday under
// the section as in force from 28 August 2026, whose closing day moves to the next day that is not
// a state or federal holiday. A write-in candidate declares by 5:00 p.m. on the second Friday
// before the election (RSMo 115.453). The City of St. Louis elects its mayor, comptroller and
// president of the board of aldermen, and an alderperson for each of its fourteen wards (the odd
// wards with the mayor, the even wards with the president), in the odd-numbered years after a
// nonpartisan March primary. Its Board of Election Commissioners publishes the filing days for
// those offices (100 and 60 days before the primary) without naming a section; the track is written
// from that page and left undeclared (D-997 item 6).
import { localDeclarationPlan, LOCAL_FILING_FROM, localWriteInPlan } from './local-filing.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

function revisor(section: string): string {
  return `https://revisor.mo.gov/main/OneSection.aspx?section=${section}`;
}
/** RSMo 115.127 as in force from 28 August 2021 to 27 August 2026 (the Revisor's prior version). */
const SECTION_115_127_OF_2021 =
  'https://revisor.mo.gov/main/OneSection.aspx?section=115.127&bid=50036';
const TEXAS_COUNTY_TOWNSHIPS = 'https://www.texascountymissouri.gov/government/townships/';
const ST_LOUIS_CHARTER =
  'https://www.stlouis-mo.gov/government/city-laws/charter/upload/city-charter-stlouis-print.pdf';
const ST_LOUIS_ELECTION_DATES =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/dates.cfm';
// The Board of Election Commissioners' "File to Run for Office" page (the owner's saved copy of
// 2026-12-08, D-990).
const ST_LOUIS_HOW_TO_FILE =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/how-to-file.cfm';

/** Cities and villages: the general municipal election, every April. */
export const MO_MUNI_APRIL = 'mo_muni_april';
/** Townships: the general municipal election of the odd-numbered years. */
export const MO_MUNI_TOWNSHIP = 'mo_muni_township';
/** The City of St. Louis's mayor and comptroller: 2025, 2029, and every fourth year. */
export const MO_MUNI_STL_MAYOR = 'mo_muni_stl_mayor';
/** The City of St. Louis's president of the board of aldermen: 2027, 2031, and every fourth year. */
export const MO_MUNI_STL_PRESIDENT = 'mo_muni_stl_president';
/** A declaration of candidacy with the political subdivision, and a write-in declaration. */
export const MO_MUNI_NONPARTISAN = 'mo_muni_nonpartisan';
/**
 * The City of St. Louis's municipal offices: a declaration of candidacy for the March primary,
 * written from the Board of Election Commissioners' pages (no section read), undeclared.
 */
export const MO_MUNI_STL = 'mo_muni_stl';
/** The template keys of the City of St. Louis's alderpersons: `st-louis-alderperson-ward-<n>`. */
export const STL_ALDERPERSON_KEY = /^st-louis-alderperson-ward-(\d+)$/;

/** The earliest text this part reads: RSMo 115.127 as in force from 28 August 2021. */
export const MO_MUNI_IN_FORCE = '2021-08-28';
/** RSMo 115.127 as amended, in force from 28 August 2026. */
export const MO_MUNI_2026_AMENDMENT = '2026-08-28';
const BEFORE_2026_AMENDMENT = '2026-08-27';

/** The day the Board of Election Commissioners' filing pages were read: their rule serves on from it. */
const STL_FILING_FROM: IsoDate = '2026-12-08';
const OPENING_HOUR: LocalTime = '08:00';
const CLOSING_HOUR: LocalTime = '17:00';
const MARCH = 3;
const APRIL = 4;
const WEEK = 7;
const TWO_WEEKS = 14;
/** Every fourth year from these (St. Louis City Charter, art. II, §§ 2 and 3). */
const STL_MAYOR_CYCLE = { first: 2025, every: 4 } as const;
const STL_PRESIDENT_CYCLE = { first: 2027, every: 4 } as const;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = MO_MUNI_IN_FORCE,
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

function inCycle(year: number, cycle: { readonly first: number; readonly every: number }): boolean {
  return Number.isInteger(year) && year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

// ---------------------------------------------------------------------------------------------
// Contests.

const GENERAL_MUNICIPAL = cite(
  'RSMo 115.121',
  revisor('115.121'),
  'The election day for the election of political subdivision and special district officers shall be the first Tuesday after the first Monday in April each year, and shall be known as the general municipal election day.',
);
const TOWNSHIP_YEARS = cite(
  'RSMo 65.110; RSMo 115.121',
  TEXAS_COUNTY_TOWNSHIPS,
  'Township officials are elected in the odd-number year during the April Municipal Elections.',
);
const STL_MAYOR_ELECTION = cite(
  'St. Louis City Charter, art. II, §§ 1 and 2',
  ST_LOUIS_CHARTER,
  'At the general city election in 1917, and every four years thereafter, a mayor and comptroller shall be elected each for a term of four years and until his successor qualifies.',
);
const STL_PRESIDENT_ELECTION = cite(
  'St. Louis City Charter, art. II, §§ 1 and 3',
  ST_LOUIS_CHARTER,
  'one alderman from each even-numbered ward, and a president of the board of aldermen, shall be elected, each for a term of four years.',
);
const STL_ODD_WARDS = cite(
  'City of St. Louis Board of Election Commissioners, Election Years',
  ST_LOUIS_ELECTION_DATES,
  'The Mayor, Comptroller, and all Aldermen/women serving odd-numbered wards stand for reelection every four years: in 2025, 2029, 2033, etc.',
);
const STL_EVEN_WARDS = cite(
  'City of St. Louis Board of Election Commissioners, Election Years',
  ST_LOUIS_ELECTION_DATES,
  'The President of the Board of Aldermen and all Aldermen/women serving even-numbered wards stand for reelection every four years: in 2027, 2031, 2035, etc.',
);
const STL_PRIMARY = cite(
  'RSMo 115.123',
  ST_LOUIS_ELECTION_DATES,
  'The Primary Municipal Election in the City of St. Louis is held on the first Tuesday after the first Monday in March in each odd-numbered year.',
);

/** The first Tuesday after the first Monday of a month. */
function tuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, month, MONDAY, 1), TUESDAY);
}

/** The general municipal election day (RSMo 115.121). */
export function generalMunicipalElectionDay(year: number): IsoDate {
  return tuesdayAfterFirstMonday(year, APRIL);
}

function general(date: IsoDate, citation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation: citation, electsOutright: false };
}

/** St. Louis's nonpartisan March primary and its April general election in a cycle year. */
function stLouisContests(year: number, generalCitation: Citation): readonly ContestOut[] {
  return [
    {
      date: tuesdayAfterFirstMonday(year, MARCH),
      kind: 'primary',
      party: null,
      dateCitation: STL_PRIMARY,
      electsOutright: false,
    },
    general(generalMunicipalElectionDay(year), generalCitation),
  ];
}

/** An alderperson of the City of St. Louis: elected by ward, on the mayor's or the president's years. */
function isAlderperson(office: OfficeRef): boolean {
  return STL_ALDERPERSON_KEY.test(office.templateKey);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case MO_MUNI_APRIL:
      return [general(generalMunicipalElectionDay(year), GENERAL_MUNICIPAL)];
    case MO_MUNI_TOWNSHIP:
      return year % 2 === 1 ? [general(generalMunicipalElectionDay(year), TOWNSHIP_YEARS)] : [];
    case MO_MUNI_STL_MAYOR:
      return inCycle(year, STL_MAYOR_CYCLE)
        ? stLouisContests(year, isAlderperson(input.office) ? STL_ODD_WARDS : STL_MAYOR_ELECTION)
        : [];
    case MO_MUNI_STL_PRESIDENT:
      return inCycle(year, STL_PRESIDENT_CYCLE)
        ? stLouisContests(
            year,
            isAlderperson(input.office) ? STL_EVEN_WARDS : STL_PRESIDENT_ELECTION,
          )
        : [];
    default:
      throw new RangeError(`mo municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

type FilingWindow = {
  /** The Tuesday before the election the filing opens on, at 8:00 a.m. */
  readonly opensTuesday: number;
  /** The Tuesday before the election the filing closes on, at 5:00 p.m. */
  readonly closesTuesday: number;
  /** The closing day moves to the next day that is not a state or federal holiday. */
  readonly closingRolls: boolean;
  readonly citation: Citation;
};

const WINDOWS: readonly Versioned<FilingWindow>[] = [
  {
    validFrom: MO_MUNI_IN_FORCE,
    validTo: BEFORE_2026_AMENDMENT,
    rule: {
      opensTuesday: 17,
      closesTuesday: 14,
      closingRolls: false,
      citation: cite(
        'RSMo 115.127.5',
        SECTION_115_127_OF_2021,
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the seventeenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the fourteenth Tuesday prior to the election.',
        MO_MUNI_IN_FORCE,
        BEFORE_2026_AMENDMENT,
      ),
    },
  },
  {
    validFrom: MO_MUNI_2026_AMENDMENT,
    validTo: null,
    rule: {
      opensTuesday: 16,
      closesTuesday: 13,
      closingRolls: true,
      citation: cite(
        'RSMo 115.127.5',
        revisor('115.127'),
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the thirteenth Tuesday prior to the election, or if the thirteenth Tuesday prior to the election is a state or federal holiday, the closing filing date shall be 5:00 p.m. on the next day that is not a state or federal holiday.',
        MO_MUNI_2026_AMENDMENT,
      ),
    },
  },
];

const WITHDRAWAL = cite(
  'RSMo 115.127.6',
  revisor('115.127'),
  'a candidate who has filed for an office or who has been duly nominated for an office may, at any time after the certification of the notice of election required in subsection 1 of section 115.125 but no later than 5:00 p.m. on the eighth Tuesday before the election, withdraw as a candidate pursuant to a court order',
);
const WRITE_IN = cite(
  'RSMo 115.453(4)',
  revisor('115.453'),
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day',
);
const WITHDRAWAL_TUESDAY = 8;

/** The election's k-th Tuesday before it: the election is a Tuesday, so k whole weeks before. */
export function tuesdayBefore(election: IsoDate, k: number): IsoDate {
  if (weekdayOf(election) !== TUESDAY) {
    throw new RangeError(`mo municipal: ${election} is not a Tuesday`);
  }
  return daysBefore(election, WEEK * k);
}

/** The second Friday immediately preceding a Tuesday election. */
export function secondFridayBefore(election: IsoDate): IsoDate {
  const firstFriday = daysBefore(election, (weekdayOf(election) - FRIDAY + WEEK) % WEEK || WEEK);
  return daysBefore(firstFriday, WEEK);
}

function declarationTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const window = selectVersion(WINDOWS, election);
  const unrolled = tuesdayBefore(election, window.closesTuesday);
  const closes = window.closingRolls
    ? roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)))
    : unrolled;
  return {
    track: 'nonpartisan',
    opensOn: computed(tuesdayBefore(election, window.opensTuesday), window.citation),
    closesOn: computed(closes, window.citation),
    closesTime: computed(CLOSING_HOUR, window.citation),
    petitionOpens: null,
    petitionDue: null,
    // RSMo 115.127.5 declaration of candidacy requires no statewide filing fee or nominating petition.
    fee: computed({ kind: 'none' }, window.citation),
    signatures: computed({ kind: 'none' }, window.citation),
    alternatives: [],
    whereToFile: computed(
      'the election authority or political subdivision conducting the election',
      window.citation,
    ),
    withdrawalDeadline: computed(tuesdayBefore(election, WITHDRAWAL_TUESDAY), WITHDRAWAL),
  };
}

function writeInTrack(election: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(secondFridayBefore(election), WRITE_IN),
    closesTime: computed(CLOSING_HOUR, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the proper election authority', WRITE_IN),
    withdrawalDeadline: null,
  };
}

// The City of St. Louis's municipal offices (D-997 item 6: written from the cited source, no
// section read, undeclared). The Board of Election Commissioners' dates page gives every municipal
// office the same window, "8:00am, 100 Days before the primary election" to "5:00pm, 60 days before
// the primary election", and a withdrawal "by 5:00pm 50 days prior to the date of the election".
// Its "Upcoming Elections" box for the March 2, 2027 primary shows "Filing begins : 11/23/26" and
// "Filing ends : 01/04/27": the hundredth day before (Sunday, November 22) and the sixtieth (New
// Year's Day) both moved to the next business day, so both days roll. No published year shows a
// withdrawal day, so it is not moved: it is always a Monday, and can be Martin Luther King Jr. Day
// (January 15, 2029).
const STL_FILING = cite(
  'City of St. Louis Board of Election Commissioners, Filing Dates for Municipal Offices',
  ST_LOUIS_ELECTION_DATES,
  'Filing dates for municipal offices Filing opens Filing closes Alderperson, even-numbered wards 8:00am, 100 Days before the primary election 5:00pm, 60 days before the primary election',
  STL_FILING_FROM,
);
const STL_WITHDRAWAL = cite(
  'City of St. Louis Board of Election Commissioners, Filing Dates for Municipal Offices',
  ST_LOUIS_ELECTION_DATES,
  'A person who files a Declaration of Candidacy for a Primary Municipal Election may withdraw as a candidate by 5:00pm 50 days prior to the date of the election.',
  STL_FILING_FROM,
);
const STL_FEE_CITYWIDE = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  '$250 for Mayor, President of the Board of Aldermen, and Comptroller',
  STL_FILING_FROM,
);
const STL_FEE_ALDERPERSON = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  '$100 for Alderperson',
  STL_FILING_FROM,
);
const STL_WHERE = cite(
  'City of St. Louis Board of Election Commissioners, File to Run for Office',
  ST_LOUIS_HOW_TO_FILE,
  'Bring the above documents to: Board of Election Commissioners',
  STL_FILING_FROM,
);
const STL_OPENS_DAYS = 100;
const STL_CLOSES_DAYS = 60;
const STL_WITHDRAWAL_DAYS = 50;

/** The declaration of candidacy for the City of St. Louis's March primary. */
function stLouisTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const next = (d: IsoDate) => roll(d, 'next_business_day', holidays(yearOf(d)));
  const alderperson = isAlderperson(office);
  return {
    track: 'nonpartisan',
    opensOn: computed(next(daysBefore(primary, STL_OPENS_DAYS)), STL_FILING),
    closesOn: computed(next(daysBefore(primary, STL_CLOSES_DAYS)), STL_FILING),
    closesTime: computed(CLOSING_HOUR, STL_FILING),
    petitionOpens: null,
    petitionDue: null,
    fee: computed(
      { kind: 'fixed', cents: alderperson ? 10_000 : 25_000 } as const,
      alderperson ? STL_FEE_ALDERPERSON : STL_FEE_CITYWIDE,
    ),
    // The certificate of nomination's number of signatures is not on the pages read.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the Board of Election Commissioners', STL_WHERE),
    withdrawalDeadline: computed(daysBefore(primary, STL_WITHDRAWAL_DAYS), STL_WITHDRAWAL),
  };
}

/**
 * The April election takes the declaration of candidacy and the write-in declaration. The City of
 * St. Louis's offices take their declaration at the March primary, from the primaries the
 * Board's pages were read for on.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet === MO_MUNI_STL) {
    return contest.kind === 'primary' && contest.date >= STL_FILING_FROM
      ? [stLouisTrack(office, contest.date, holidays)]
      : [];
  }
  if (office.trackSet !== MO_MUNI_NONPARTISAN) {
    throw new RangeError(`mo municipal: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'general' || contest.date < MO_MUNI_IN_FORCE) {
    return [];
  }
  return [declarationTrack(contest.date, holidays), writeInTrack(contest.date)];
}

/** The hour filing opens, which a track has no field for (RSMo 115.127.5). */
export const MO_MUNI_OPENING_HOUR = OPENING_HOUR;

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the verification board certifies the returns to each political
// subdivision not later than the second Tuesday after the election.

const CERTIFICATION = cite(
  'RSMo 115.507.1',
  revisor('115.507'),
  'Not later than the second Tuesday after the election, the verification board shall issue a statement announcing the results of each election held within its jurisdiction and shall certify the returns to each political subdivision and special district submitting a candidate or question at the election.',
);

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { kind, date } = input.contest;
  if ((kind !== 'primary' && kind !== 'general') || date < MO_MUNI_IN_FORCE) {
    return null;
  }
  if (weekdayOf(date) !== TUESDAY) {
    return null;
  }
  return computed(addDays(date, TWO_WEEKS), CERTIFICATION);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

export const MO_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan', 'write_in'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'MO',
  validFrom: MO_MUNI_IN_FORCE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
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
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(MO_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN.validFrom
  ) {
    return null;
  }
  if (kind === 'write_in') return on >= LOCAL_FILING_FROM ? localWriteInPlan(WRITE_IN) : RUN_PLAN;
  return localDeclarationPlan(RUN_PLAN, on);
}

/** Missouri's municipal family: cities, towns, villages and townships. */
export const moMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MO_MUNI_APRIL, MO_MUNI_TOWNSHIP, MO_MUNI_STL_MAYOR, MO_MUNI_STL_PRESIDENT],
  trackSets: [MO_MUNI_NONPARTISAN, MO_MUNI_STL],
  runPlanOfficeTypes: [...MO_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

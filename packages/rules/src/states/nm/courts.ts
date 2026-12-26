// New Mexico's courts (D-950): the justices of the Supreme Court and the judges of the Court of
// Appeals, the district courts, the Bernalillo County Metropolitan Court, the magistrate courts
// and the probate courts. Each is nominated at the June primary and elected at the November general
// election of an even year (NMSA 1978, §§ 1-8-11, 1-8-21; N.M. Const. art. XX, § 6); a justice or
// judge of a court of record who has won a partisan election then stands for retention on a
// nonpartisan ballot at the general election in the last year of each term (art. VI, § 33;
// §§ 1-26-2 to 1-26-6). Magistrates and probate judges are elected at the general elections at
// which the governor is elected (§§ 35-1-3, 34-7-2) and stand for no retention. Municipal judges
// are elected for four years at a regular municipal election (§ 35-14-4(A)): the nonpartisan regular
// local election of odd Novembers (§ 1-22-3(A)) or the municipal officer election of even Marches
// (§ 1-22-3.1(A)), each with its declaration and write-in filing days; Los Alamos County, an
// H class county, elects its municipal judge as a county office at the general election.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { PETITION_OFFICE_NO_FEE } from './statewide.ts';

/** The courts of record: a partisan election, then retention (art. VI, § 33), in every even year. */
export const NM_COURT_JUDICIAL = 'nm_court_judicial';
/** The magistrates, elected at the general elections at which the governor is elected (§ 35-1-3). */
export const NM_COURT_MAGISTRATE = 'nm_court_magistrate';
/** The probate judges, elected at each general election at which the governor is elected (§ 34-7-2). */
export const NM_COURT_PROBATE = 'nm_court_probate';
/** Every court office of the family: a party's primary, independent and write-in candidates. */
export const NM_COURT_PARTISAN = 'nm_court_partisan';
/** Los Alamos County's municipal judge, elected with its county offices (2026, 2030, ...). */
export const NM_COURT_COUNTY_MUNICIPAL = 'nm_court_county_municipal';
/** Every regular local election: a municipal court of several judges elected in turn. */
export const NM_COURT_MUNI_LOCAL = 'nm_court_muni_local';
/** The regular local elections of 2025, 2029, ...: judges elected in 2025 to a four-year term. */
export const NM_COURT_MUNI_LOCAL_2025 = 'nm_court_muni_local_2025';
/** The regular local elections of 2023, 2027, ...: judges elected in 2023 to a four-year term. */
export const NM_COURT_MUNI_LOCAL_2027 = 'nm_court_muni_local_2027';
/** The municipal officer elections of 2026, 2030, ...: judges elected in 2026 to a four-year term. */
export const NM_COURT_MUNI_OFFICER_2026 = 'nm_court_muni_officer_2026';
/** A municipal judge whose election year no published proclamation read gives: no contest. */
export const NM_COURT_MUNI_UNANCHORED = 'nm_court_muni_unanchored';
/** The declaration of candidacy and the write-in declaration of the regular local election. */
export const NM_COURT_MUNI_LOCAL_FILING = 'nm_court_muni_local_filing';
/** The declaration of candidacy and the write-in declaration of the municipal officer election. */
export const NM_COURT_MUNI_OFFICER_FILING = 'nm_court_muni_officer_filing';

/** The office types this part answers the run plan of. */
export const NM_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

const STATE = 'NM';

/** The first contest date the part serves: the earliest calendar its fixtures reproduce is 2020's. */
export const FIRST_SERVED_DATE: IsoDate = '2020-01-01';
const FIRST_SERVED_YEAR = 2020;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2100;
/** Laws 2023, ch. 39 took effect on this day: the sections it amended are cited from it on. */
export const ELECTION_CHANGES_2023: IsoDate = '2023-06-16';
const BEFORE_2023: IsoDate = '2023-06-15';

const CH1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
const CH34 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18534/1/document.do';
const CH35 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18535/1/document.do';
const CONST = 'https://www.sos.nm.gov/wp-content/uploads/2025/01/NM_Constitution_-2025-for-SOS.pdf';
/** The Secretary of State's 2020 primary candidate guide, as the Santa Fe County Clerk publishes it. */
const GUIDE_2020 =
  'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function code(section: string, quote: string, validFrom: IsoDate = FIRST_SERVED_DATE): Citation {
  return cite(`NMSA 1978, § ${section}`, CH1, quote, validFrom);
}

/** Text of the 2020 guide, cited for a contest before Laws 2023, ch. 39 amended its section. */
function guide2020(title: string, quote: string): Citation {
  return cite(title, GUIDE_2020, quote, FIRST_SERVED_DATE, BEFORE_2023);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NM courts: no rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// --- the offices ---

type Court = 'appellate' | 'district' | 'metropolitan' | 'magistrate' | 'county_office';

/** The court of a template key of data/templates/nm/courts.yaml. */
function courtOf(office: OfficeRef): Court {
  const key = office.templateKey;
  if (key === 'supreme-court' || key === 'court-of-appeals') {
    return 'appellate';
  }
  if (key.startsWith('district-court-')) {
    return 'district';
  }
  if (key === 'metropolitan-court') {
    return 'metropolitan';
  }
  if (key.startsWith('magistrate-court-')) {
    return 'magistrate';
  }
  // A county office listed in the proclamation (§ 1-8-21(C)): the probate judge, and Los Alamos
  // County's municipal judge (§ 35-14-1(A): "municipality" includes H class counties).
  if (key === 'probate-judge' || key === 'municipal-judge-los-alamos') {
    return 'county_office';
  }
  throw new RangeError(`NM courts: unknown office ${key}`);
}

/** The Second and Third Judicial Districts are one county each (§ 34-6-1(B), (C)). */
const ONE_COUNTY_DISTRICTS: ReadonlySet<string> = new Set(['district-court-2', 'district-court-3']);

// --- the election days ---

const PRIMARY_DAY = code(
  '1-8-11',
  'A primary election shall be held in each county in this state on the first Tuesday after the first Monday in June of each even-numbered year.',
);
const GENERAL_DAY = cite(
  'N.M. Const. art. XX, § 6',
  CONST,
  'General elections shall be held in the state on the Tuesday after the first Monday in November in each even-numbered year.',
);
const MAGISTRATE_CYCLE = cite(
  'NMSA 1978, § 35-1-3',
  CH35,
  'Magistrates shall be nominated and elected in the 1968 primary and general elections to serve terms from January 1, 1969 until December 31, 1970. Subsequent terms shall be for four years.',
);
const PROBATE_CYCLE = cite(
  'NMSA 1978, § 34-7-2',
  CH34,
  'A probate judge shall be elected at each general election at which the governor is elected.',
);
const RETENTION_DAY: Readonly<Record<'supreme' | 'appeals' | 'district' | 'metro', Citation>> = {
  supreme: code(
    '1-26-3(A)',
    'Each eligible justice of the supreme court shall be subject to retention or rejection at the general election in the last year of the eight-year term of office for the position in which the justice is serving.',
  ),
  appeals: code(
    '1-26-4(A)',
    'Each eligible judge of the court of appeals shall be subject to retention or rejection at the general election in the last year of the eight-year term of office for the position in which the judge is serving.',
  ),
  district: code(
    '1-26-5(A)',
    'Each eligible district court judge shall be subject to retention or rejection at the general election in the last year of the six-year term of office for the position in which the judge is serving.',
  ),
  metro: code(
    '1-26-6(A)',
    'Each eligible metropolitan court judge shall be subject to retention or rejection at the general election in the last year of the four-year term of office for the position in which the judge is serving.',
  ),
};

function retentionDay(office: OfficeRef): Citation {
  switch (office.templateKey) {
    case 'supreme-court':
      return RETENTION_DAY.supreme;
    case 'court-of-appeals':
      return RETENTION_DAY.appeals;
    case 'metropolitan-court':
      return RETENTION_DAY.metro;
    default:
      return RETENTION_DAY.district;
  }
}

/** The primary: the first Tuesday after the first Monday in June of an even year (§ 1-8-11). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

/**
 * The parties whose primaries nominate, as each year's proclamation names them: the Democratic,
 * Republican and Libertarian Parties in 2020 (the 2020 guide's major-party list) and 2024 (the
 * Santa Fe County proclamation), the Democratic and Republican Parties from 2026 (the Secretary of
 * State's 2026 proclamation). A year with no published list takes the list before it (D-962).
 */
export function primaryParties(year: number): readonly string[] {
  return year >= 2026 ? ['democratic', 'republican'] : ['democratic', 'libertarian', 'republican'];
}

/** A year in which the governor is elected: 2026 and every fourth year from it (§ 1-8-13). */
export function isGovernorYear(year: number): boolean {
  return year % 2 === 0 && (year - 2026) % 4 === 0;
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/**
 * An even year's contests: each party's primary and the general election, and for a court of record
 * the retention question on the same day. Which seats are filled or retained in a year follows each
 * division's term (§§ 1-26-5(B), 1-26-6(B)) or is not stated (§§ 1-26-3(B), 1-26-4(B)); the
 * schedule gives the days.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  const schedule = office.schedule;
  if (MUNICIPAL_SCHEDULES.has(schedule)) {
    return municipalContests(schedule, year);
  }
  if (
    schedule !== NM_COURT_JUDICIAL &&
    schedule !== NM_COURT_MAGISTRATE &&
    schedule !== NM_COURT_PROBATE &&
    schedule !== NM_COURT_COUNTY_MUNICIPAL
  ) {
    throw new RangeError(`NM courts: unknown schedule ${schedule}`);
  }
  if (year % 2 !== 0 || (schedule !== NM_COURT_JUDICIAL && !isGovernorYear(year))) {
    return [];
  }
  const primary = primaryDay(year);
  const election = novemberElectionDay(year);
  const out: ContestOut[] = primaryParties(year).map((party) =>
    contest(primary, 'primary', party, PRIMARY_DAY),
  );
  switch (schedule) {
    case NM_COURT_MAGISTRATE:
      out.push(contest(election, 'general', null, MAGISTRATE_CYCLE));
      return out;
    case NM_COURT_PROBATE:
      out.push(contest(election, 'general', null, PROBATE_CYCLE));
      return out;
    case NM_COURT_COUNTY_MUNICIPAL:
      out.push(contest(election, 'general', null, MUNICIPAL_TERM));
      return out;
    case NM_COURT_JUDICIAL:
      out.push(contest(election, 'general', null, GENERAL_DAY));
      out.push(contest(election, 'retention', null, retentionDay(office)));
      return out;
  }
}

// --- the municipal courts (§§ 35-14-1, 35-14-4; the Local Election Act) ---

const MUNICIPAL_TERM = cite(
  'NMSA 1978, § 35-14-4(A)',
  CH35,
  'Municipal judges shall be elected, for terms of four years, at a regular municipal election.',
);
/** Laws 2019, ch. 212, the Local Election Act, signed on April 3, 2019. */
const LOCAL_ELECTION_ACT: IsoDate = '2019-04-03';

function lea(section: string, quote: string): Citation {
  return cite(`NMSA 1978, § ${section}`, CH1, quote, LOCAL_ELECTION_ACT);
}

const LOCAL_ELECTION = lea(
  '1-22-3(A)',
  'A regular local election shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
);
const OFFICER_ELECTION = lea(
  '1-22-3.1(A)',
  'All municipalities shall elect their municipal officers pursuant to this section on the municipal officer election day, which is the first Tuesday in March of even-numbered years, unless the municipality has opted in to the election of its municipal officers at the regular local election.',
);

const MUNICIPAL_SCHEDULES: ReadonlySet<string> = new Set([
  NM_COURT_MUNI_LOCAL,
  NM_COURT_MUNI_LOCAL_2025,
  NM_COURT_MUNI_LOCAL_2027,
  NM_COURT_MUNI_OFFICER_2026,
  NM_COURT_MUNI_UNANCHORED,
]);

/** The first Tuesday after the first Monday in November of an odd year (§ 1-22-3(A)). */
export function localElectionDay(year: number): IsoDate {
  return novemberElectionDay(year);
}

/** The first Tuesday in March of an even year (§ 1-22-3.1(A)). */
export function officerElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 1);
}

/** True when `year` is a whole number of four-year terms from `anchor`. */
function inFourYearCycle(year: number, anchor: number): boolean {
  return (((year - anchor) % 4) + 4) % 4 === 0;
}

function municipalContests(schedule: string, year: number): readonly ContestOut[] {
  const local = year % 2 === 1;
  const localContest = (): readonly ContestOut[] => [
    contest(localElectionDay(year), 'general', null, LOCAL_ELECTION),
  ];
  switch (schedule) {
    case NM_COURT_MUNI_LOCAL:
      return local ? localContest() : [];
    case NM_COURT_MUNI_LOCAL_2025:
      return local && inFourYearCycle(year, 2025) ? localContest() : [];
    case NM_COURT_MUNI_LOCAL_2027:
      return local && inFourYearCycle(year, 2027) ? localContest() : [];
    case NM_COURT_MUNI_OFFICER_2026:
      return !local && inFourYearCycle(year, 2026)
        ? [contest(officerElectionDay(year), 'general', null, OFFICER_ELECTION)]
        : [];
    default:
      return [];
  }
}

const LOCAL_DECLARATION = lea(
  '1-22-7(A)',
  'A candidate for a position that will be filled at a regular local election shall file a declaration of candidacy with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the seventieth day before the date of the regular local election.',
);
const LOCAL_WRITE_IN = lea(
  '1-22-8.1(C)',
  'The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third day preceding the date of the election.',
);
const OFFICER_DECLARATION = lea(
  '1-22-3.1(E)(3)',
  'declarations of candidacy for municipal officer elections shall be filed between 9:00 a.m. and 5:00 p.m. on the fifty-sixth day before the election.',
);
const OFFICER_WRITE_IN = lea(
  '1-22-3.1(E)(4)',
  'write-in candidates for municipal officer elections shall file declarations of candidacy between 9:00 a.m. and 5:00 p.m. on the forty-ninth day before the election.',
);
const MUNICIPAL_CLERK = lea(
  '1-22-3.1(D)(2)',
  'for a municipal officer election, when the Local Election Act or the Election Code references a process or procedure to be conducted by the county clerk in the administration of a regular local election, the process or procedure shall instead be fulfilled and administered by the municipal clerk;',
);
const LOCAL_WITHDRAWAL = lea(
  '1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election:",
);

/** `unrolled`, or the next business day when it is not one (§ 1-1-22). */
function nextBusinessDay(
  unrolled: IsoDate,
  rule: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const calendar = calendarAround(unrolled, holidays);
  let value = unrolled;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return { value, citation: value === unrolled ? rule : NEXT_BUSINESS_DAY };
}

function municipalTrack(
  kind: 'nonpartisan' | 'write_in',
  rule: Citation,
  day: Computed<IsoDate>,
  whereToFile: Computed<string>,
  withdrawalDeadline: Computed<IsoDate> | null,
): TrackOut {
  return {
    track: kind,
    // The section that sets the day states the hours (9:00 a.m. to 5:00 p.m.).
    ...oneDay(day, rule),
    petitionOpens: null,
    petitionDue: null,
    // A municipality's petition or fee, where it asks one, is set by its own ordinance (D-330).
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile,
    withdrawalDeadline,
  };
}

/** The declaration (`nonpartisan`) and write-in filing days of a municipal judge's election. */
function municipalTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'general' || contestRef.date < LOCAL_ELECTION_ACT) {
    return [];
  }
  const before = (days: number, rule: Citation): Computed<IsoDate> =>
    nextBusinessDay(daysBefore(contestRef.date, days), rule, holidays);
  if (office.trackSet === NM_COURT_MUNI_LOCAL_FILING) {
    const county: Computed<string> = { value: COUNTY_CLERK, citation: FILED_WITH_COUNTY };
    return [
      municipalTrack(
        'nonpartisan',
        LOCAL_DECLARATION,
        before(70, LOCAL_DECLARATION),
        county,
        before(63, LOCAL_WITHDRAWAL),
      ),
      municipalTrack('write_in', LOCAL_WRITE_IN, before(63, LOCAL_WRITE_IN), county, null),
    ];
  }
  const clerk: Computed<string> = { value: 'the municipal clerk', citation: MUNICIPAL_CLERK };
  const declaration = before(56, OFFICER_DECLARATION);
  return [
    municipalTrack(
      'nonpartisan',
      OFFICER_DECLARATION,
      declaration,
      clerk,
      nextBusinessDay(addDays(declaration.value, 7), LOCAL_WITHDRAWAL, holidays),
    ),
    municipalTrack('write_in', OFFICER_WRITE_IN, before(49, OFFICER_WRITE_IN), clerk, null),
  ];
}

// --- the filing days ---

const HOURS = '17:00';
const STATEWIDE_FILING = code(
  '1-8-26(A)',
  'Declarations of candidacy by preprimary convention designation for any statewide office or for the office of United States representative shall be filed with the proper filing officer on the first Tuesday in February of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.',
);
const OTHER_FILING = code(
  '1-8-26(B)',
  'Declarations of candidacy for any other office to be nominated in the primary election shall be filed with the proper filing officer on the second Tuesday of March of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.',
);
const PETITION_WITH_DECLARATION = code(
  '1-8-30(B)',
  'In making a declaration of candidacy, the candidate at the same time shall file a nominating petition, which shall be on the form prescribed by law.',
);
const PRIMARY_WITHDRAWAL = code(
  '1-8-44',
  'A candidate seeking to withdraw from a primary election shall withdraw no later than the first Tuesday in April before that primary election by filing a signed and notarized statement of withdrawal with the proper filing officer.',
);
const WRITE_IN_PRIMARY = code(
  '1-8-36.1(C)',
  'Such declaration of intent shall be filed between 9:00 a.m. and 5:00 p.m. on the third Tuesday in March.',
  ELECTION_CHANGES_2023,
);
const WRITE_IN_PRIMARY_OFFICES = code(
  '1-8-36.1(A)',
  'Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public education commission, magistrates and any office voted upon by all voters of the state.',
  ELECTION_CHANGES_2023,
);
const WRITE_IN_PRIMARY_2020 = guide2020(
  'Secretary of State, 2020 Primary Election Candidate Information Guide',
  'March 17, 2020 - FILING DAY FOR WRITE-IN CANDIDATES',
);
const INDEPENDENT_FILING = code(
  '1-8-52(A)',
  'Declarations of independent candidacy and nominating petitions shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day following the primary election of each even-numbered year',
);
const WRITE_IN_GENERAL = code(
  '1-8-66(A)',
  'A person desiring to be a write-in candidate in a general election shall file with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day after the primary election a declaration of intent to be a write-in candidate, accompanied by a petition signed by a number of voters equal to at least one percent of the total number of votes cast in the area sought to be represented as were cast for governor at the last preceding general election at which a governor was elected.',
  ELECTION_CHANGES_2023,
);
const WRITE_IN_GENERAL_2020 = guide2020(
  'Secretary of State, 2020 Primary Election Candidate Information Guide',
  'Declarations of intent to be a write-in candidate for the general election shall file the declaration of intent between 9:00 a.m. and ending at 5:00 p.m. on the twenty-third (23) day following the primary election. NMSA 1978, § 1-8-66(A).',
);
const RETENTION_FILING = code(
  '1-26-2(C)',
  'Declarations of candidacy for nonpartisan judicial retention for the supreme court, court of appeals, district court or metropolitan court shall be filed with the proper filing officer between the hours of 9:00 a.m. and 5:00 p.m. on the twenty-third day after the primary election.',
);
const NEXT_BUSINESS_DAY = code(
  '1-1-22',
  'For the purpose of the Election Code, time periods of less than eleven days shall be computed as calendar days; provided, however, that if an actual deadline falls on a weekend or state-recognized holiday, the next business day shall be the deadline, unless the deadline is expressed as a day of the week, in which case that day remains the actual deadline.',
);

const FILED_WITH_SECRETARY = code(
  '1-1-5.9(B)',
  'B. declarations of candidacy and candidate qualification documents by any candidate for statewide or federal office, the secretary of state; and',
);
const FILED_WITH_COUNTY = code(
  '1-1-5.9(C)',
  'C. declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const SECRETARY = 'the Secretary of State';
const COUNTY_CLERK = 'the county clerk of the county in which the candidate resides';

function where(office: OfficeRef): Computed<string> {
  return courtOf(office) === 'appellate'
    ? { value: SECRETARY, citation: FILED_WITH_SECRETARY }
    : { value: COUNTY_CLERK, citation: FILED_WITH_COUNTY };
}

// --- signatures and fees ---

const SIGNERS_STATEWIDE = code(
  '1-8-33(B)',
  "Nominating petitions for those candidates shall be signed by a number of voters equal to at least two percent of the total vote of the candidate's party in the state or congressional district, or the following number of voters, whichever is greater:  for statewide offices, two hundred thirty voters; and for congressional candidates, seventy-seven voters.",
  ELECTION_CHANGES_2023,
);
const SIGNERS_JUDICIAL = code(
  '1-8-33(C)',
  "for the public education commission, two percent of the total vote of the candidate's party in the district; for judicial candidates, two percent of the total vote of the candidate's party in the district or division; and for all other candidates, three percent of the total vote of the candidate's party in the district; or",
  ELECTION_CHANGES_2023,
);
const COUNTY_OFFICE_FILING = code(
  '1-8-21(C)',
  'Candidates for any county office listed in the proclamation issued pursuant to Section 1-8-13 NMSA 1978 shall have their names placed on the primary election ballot by filing declarations of candidacy and paying a fifty-dollar ($50.00) filing fee or filing a nominating petition containing no fewer than ten signatures for offices elected by district or twenty signatures for offices elected countywide at the time of filing declarations of candidacy with the proper filing officer.',
  ELECTION_CHANGES_2023,
);
const COUNTY_OFFICE_FEE_2020 = guide2020(
  'Secretary of State, 2020 Primary Election Candidate Information Guide',
  'Filling Fees For County Candidates: The filing fee in the primary election for any county office shall be fifty dollars ($50.00), which shall be paid at the time of the filing of the declaration of candidacy for nomination by a political party. NMSA 1978 § 1-8-41.',
);
const INDEPENDENT_SIGNERS = code(
  '1-8-51(E)',
  'Nominating petitions for an independent candidate for a member of the legislature, district judge, district attorney or county office shall be signed by a number of voters equal to at least two percent of the total number of votes cast in the district, division or county, as the case may be;',
  ELECTION_CHANGES_2023,
);

function amended(contestDate: IsoDate): boolean {
  return contestDate >= ELECTION_CHANGES_2023;
}

function governorVotes(percent: number): SignatureRule {
  return { kind: 'percent_of_votes', percent, base: 'last_governor' };
}

function fixedFee(cents: number): FeeRule {
  return { kind: 'fixed', cents };
}

/**
 * The primary petition's signers (§ 1-8-33): two percent of the party's total vote for governor at
 * the last gubernatorial primary, which evaluates to null at launch; the minimum the section adds
 * is in the quote. A county office's candidate pays a fee or files a petition instead (§ 1-8-21(C)).
 */
function primarySigners(office: OfficeRef, contestDate: IsoDate): Computed<SignatureRule> | null {
  if (!amended(contestDate)) {
    return null;
  }
  switch (courtOf(office)) {
    case 'appellate':
      return { value: governorVotes(2), citation: SIGNERS_STATEWIDE };
    case 'county_office':
      return { value: { kind: 'none' }, citation: COUNTY_OFFICE_FILING };
    case 'district':
    case 'metropolitan':
    case 'magistrate':
      return { value: governorVotes(2), citation: SIGNERS_JUDICIAL };
  }
}

// --- the tracks ---

/** The state's holidays of the date's year and its neighbours as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  const days = [year - 1, year, year + 1].flatMap((y) => {
    try {
      return holidays(y).holidays;
    } catch (error) {
      if (error instanceof RangeError) {
        return []; // a year the state's calendar does not serve has no listed holiday
      }
      throw error;
    }
  });
  return { state: STATE, year, holidays: days };
}

/** The twenty-third day after the primary, moved to the next business day when it is not one (§ 1-1-22). */
function dayAfterPrimary(year: number, rule: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = addDays(primaryDay(year), 23);
  const calendar = calendarAround(unrolled, holidays);
  let value = unrolled;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return { value, citation: value === unrolled ? rule : NEXT_BUSINESS_DAY };
}

function oneDay(
  day: Computed<IsoDate>,
  hours: Citation | null,
): Pick<TrackOut, 'opensOn' | 'closesOn' | 'closesTime'> {
  return {
    opensOn: day,
    closesOn: day,
    closesTime: hours === null ? null : { value: HOURS, citation: hours },
  };
}

function partyPrimaryTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const year = yearOf(primary);
  const court = courtOf(office);
  const rule = court === 'appellate' ? STATEWIDE_FILING : OTHER_FILING;
  const closes =
    court === 'appellate'
      ? nthWeekdayOfMonth(year, 2, TUESDAY, 1)
      : nthWeekdayOfMonth(year, 3, TUESDAY, 2);
  const day: Computed<IsoDate> = { value: closes, citation: rule };
  const probate = court === 'county_office';
  const fee: Computed<FeeRule> | null = !probate
    ? amended(primary)
      ? { value: { kind: 'none' }, citation: PETITION_OFFICE_NO_FEE }
      : null
    : amended(primary)
      ? { value: fixedFee(5000), citation: COUNTY_OFFICE_FILING }
      : { value: fixedFee(5000), citation: COUNTY_OFFICE_FEE_2020 };
  return {
    track: 'party_primary',
    ...oneDay(day, rule),
    petitionOpens: null,
    petitionDue: probate ? null : { value: closes, citation: PETITION_WITH_DECLARATION },
    fee,
    signatures: primarySigners(office, primary),
    alternatives:
      probate && amended(primary)
        ? [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: { value: { kind: 'fixed', count: 20 }, citation: COUNTY_OFFICE_FILING },
            },
          ]
        : [],
    whereToFile: where(office),
    withdrawalDeadline: {
      value: nthWeekdayOfMonth(year, 4, TUESDAY, 1),
      citation: PRIMARY_WITHDRAWAL,
    },
  };
}

/** Write-in candidates in the primary: the offices § 1-8-36.1(A) names. */
function writeInAtPrimary(office: OfficeRef): boolean {
  const court = courtOf(office);
  return court === 'appellate' || court === 'district' || court === 'magistrate';
}

function primaryWriteInTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const year = yearOf(primary);
  const rule = amended(primary) ? WRITE_IN_PRIMARY : WRITE_IN_PRIMARY_2020;
  const day: Computed<IsoDate> = { value: nthWeekdayOfMonth(year, 3, TUESDAY, 3), citation: rule };
  return {
    track: 'write_in',
    ...oneDay(day, amended(primary) ? WRITE_IN_PRIMARY : null),
    petitionOpens: null,
    petitionDue: amended(primary) ? day : null,
    fee: amended(primary) ? { value: { kind: 'none' }, citation: PETITION_OFFICE_NO_FEE } : null,
    // § 1-8-36.1(C): the same number of signatures as the party's other candidates.
    signatures: amended(primary)
      ? (() => {
          const signers = primarySigners(office, primary);
          return signers === null
            ? null
            : { value: signers.value, citation: WRITE_IN_PRIMARY_OFFICES };
        })()
      : null,
    alternatives: [],
    whereToFile: where(office),
    withdrawalDeadline: {
      value: nthWeekdayOfMonth(year, 4, TUESDAY, 1),
      citation: PRIMARY_WITHDRAWAL,
    },
  };
}

function independentTrack(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const day = dayAfterPrimary(yearOf(election), INDEPENDENT_FILING, holidays);
  return {
    track: 'independent',
    ...oneDay(day, INDEPENDENT_FILING),
    petitionOpens: null,
    petitionDue: day,
    fee: amended(election) ? { value: { kind: 'none' }, citation: PETITION_OFFICE_NO_FEE } : null,
    // § 1-8-51(E): two percent of the vote for governor in the county; a judicial office's petition
    // needs two-thirds of that, which no signature rule kind states exactly, so it is not known yet.
    signatures:
      courtOf(office) === 'county_office' && amended(election)
        ? { value: governorVotes(2), citation: INDEPENDENT_SIGNERS }
        : null,
    alternatives: [],
    whereToFile: where(office),
    withdrawalDeadline: nextBusinessDay(daysBefore(election, 70), LOCAL_WITHDRAWAL, holidays),
  };
}

function generalWriteInTrack(
  office: OfficeRef,
  election: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const now = amended(election);
  const rule = now ? WRITE_IN_GENERAL : WRITE_IN_GENERAL_2020;
  const day = dayAfterPrimary(yearOf(election), rule, holidays);
  return {
    track: 'write_in',
    ...oneDay(day, rule),
    petitionOpens: null,
    petitionDue: now ? day : null,
    fee: now ? { value: { kind: 'none' }, citation: PETITION_OFFICE_NO_FEE } : null,
    signatures: now ? { value: governorVotes(1), citation: WRITE_IN_GENERAL } : null,
    alternatives: [],
    whereToFile: where(office),
    withdrawalDeadline: nextBusinessDay(daysBefore(election, 70), LOCAL_WITHDRAWAL, holidays),
  };
}

function retentionTrack(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const day = dayAfterPrimary(yearOf(election), RETENTION_FILING, holidays);
  return {
    track: 'incumbent',
    ...oneDay(day, RETENTION_FILING),
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: RETENTION_FILING },
    signatures: { value: { kind: 'none' }, citation: RETENTION_FILING },
    alternatives: [],
    whereToFile: where(office),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (
    office.trackSet === NM_COURT_MUNI_LOCAL_FILING ||
    office.trackSet === NM_COURT_MUNI_OFFICER_FILING
  ) {
    return municipalTracks(office, contestRef, holidays);
  }
  if (office.trackSet !== NM_COURT_PARTISAN) {
    throw new RangeError(`NM courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  switch (contestRef.kind) {
    case 'primary':
      return writeInAtPrimary(office)
        ? [partyPrimaryTrack(office, contestRef.date), primaryWriteInTrack(office, contestRef.date)]
        : [partyPrimaryTrack(office, contestRef.date)];
    case 'general':
      return [
        independentTrack(office, contestRef.date, holidays),
        generalWriteInTrack(office, contestRef.date, holidays),
      ];
    case 'retention': {
      const court = courtOf(office);
      return court === 'magistrate' || court === 'county_office'
        ? []
        : [retentionTrack(office, contestRef.date, holidays)];
    }
    // The part gives no runoff and no special contest.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
      return [];
  }
}

// --- certification ---

const COUNTY_CERTIFICATE = code(
  '1-13-13(C)',
  'On the thirty-first day after any primary or general election, the secretary of state shall issue to those candidates entitled by law election certificates, or certificate of nomination in the case of the primary election, to all county officers, magistrates and to members of the legislature elected from districts wholly within the county.',
);
const STATE_CANVASS = code(
  '1-13-15(A)',
  'The state canvassing board shall meet in the state capitol on the third Tuesday after each statewide election and proceed to approve the report of the canvass and declare the results of the election or nomination of each candidate voted upon by the entire state and by the voters of more than one county.',
);

/**
 * The state canvassing board declares the result of an office voted on by the whole state or by
 * more than one county on the third Tuesday after the election (§ 1-13-15(A)); the Secretary of
 * State issues certificates to county officers and magistrates on the thirty-first day after any
 * primary or general election (§ 1-13-13(C)). Single-county district courts and the metropolitan
 * court are declared by their county canvassing board, on no fixed day (D-322).
 */
function certificationDate(office: OfficeRef, contestRef: ContestRef): Computed<IsoDate> | null {
  // A municipal judge's result is the county canvassing board's (D-322): no fixed day.
  if (contestRef.date < FIRST_SERVED_DATE || office.trackSet !== NM_COURT_PARTISAN) {
    return null;
  }
  const court = courtOf(office);
  if (court === 'magistrate' || court === 'county_office') {
    if (contestRef.kind !== 'primary' && contestRef.kind !== 'general') {
      return null;
    }
    return { value: addDays(contestRef.date, 31), citation: COUNTY_CERTIFICATE };
  }
  const statewideOrMultiCounty =
    court === 'appellate' ||
    (court === 'district' && !ONE_COUNTY_DISTRICTS.has(office.templateKey));
  if (!statewideOrMultiCounty) {
    return null;
  }
  const first = firstWeekdayAfter(contestRef.date, TUESDAY);
  return { value: addDays(first, 14), citation: STATE_CANVASS };
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const JUSTICE_QUALIFICATIONS = cite(
  'N.M. Const. art. VI, § 8',
  CONST,
  "No person shall be qualified to hold the office of justice of the supreme court unless that person is at least thirty-five years old and has been in the actual practice of law for at least ten years preceding that person's assumption of office and has resided in this state for at least three years immediately preceding that person's assumption of office.",
);
const BOTH_ROUTES = code(
  '1-8-21(A)',
  'Candidates who seek, but do not obtain, preprimary convention designation by a major political party may file new declarations of candidacy and nominating petitions pursuant to Section 1-8-33 NMSA 1978.',
);
const DECLARATION_FORM = code(
  '1-8-29',
  'In making a declaration of candidacy by nominating petition or by pre-primary convention designation, the candidate shall submit substantially the following form as approved by the secretary of state for that election:',
);
const INDEPENDENT_PETITION = code(
  '1-8-50(B)',
  'In making a declaration of candidacy, the candidate shall file a nominating petition at the same time, which shall be on forms prescribed by law.',
);
const RETENTION_IN_PERSON = code(
  '1-26-2(D)',
  'Each declaration of candidacy for nonpartisan judicial retention shall be delivered for filing in person by the eligible justice or judge therein named or by a person acting by virtue of written authorization.',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FIRST_SERVED_DATE,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * An appellate candidate files with the Secretary of State in February and may seek the
 * preprimary convention's designation or, failing it, file again with more signatures; both routes
 * lead to the primary ballot, so the petition step quotes § 1-8-21(A).
 */
const APPELLATE_PRIMARY = template({
  check_eligibility: note(JUSTICE_QUALIFICATIONS),
  collect_signatures: note(BOTH_ROUTES),
  prepare_declaration: note(DECLARATION_FORM),
  file_paperwork: note(FILED_WITH_SECRETARY),
});
/** A trial court candidate files the declaration and petition with the county clerk in March. */
const TRIAL_PRIMARY = template({
  collect_signatures: note(PETITION_WITH_DECLARATION),
  prepare_declaration: note(DECLARATION_FORM),
  file_paperwork: note(FILED_WITH_COUNTY),
});
const APPELLATE_INDEPENDENT = template({
  check_eligibility: note(JUSTICE_QUALIFICATIONS),
  collect_signatures: note(INDEPENDENT_PETITION),
  prepare_declaration: note(INDEPENDENT_FILING),
  file_paperwork: note(FILED_WITH_SECRETARY),
});
const TRIAL_INDEPENDENT = template({
  collect_signatures: note(INDEPENDENT_PETITION),
  prepare_declaration: note(INDEPENDENT_FILING),
  file_paperwork: note(FILED_WITH_COUNTY),
});
const APPELLATE_RETENTION = template({
  prepare_declaration: note(RETENTION_FILING),
  file_paperwork: note(RETENTION_IN_PERSON),
});
const TRIAL_RETENTION = APPELLATE_RETENTION;
/** A municipal judge files a declaration of candidacy on the election's one filing day. */
const MUNICIPAL_NONPARTISAN = template({
  prepare_declaration: note(MUNICIPAL_TERM),
});

type Plans = {
  readonly primary: RunPlanTemplate;
  readonly independent: RunPlanTemplate;
  readonly retention: RunPlanTemplate;
};

const PLANS: Readonly<Record<string, Plans>> = {
  'state-appellate-judge': {
    primary: APPELLATE_PRIMARY,
    independent: APPELLATE_INDEPENDENT,
    retention: APPELLATE_RETENTION,
  },
  'trial-judge': {
    primary: TRIAL_PRIMARY,
    independent: TRIAL_INDEPENDENT,
    retention: TRIAL_RETENTION,
  },
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const plans = PLANS[officeTypeId];
  if (plans === undefined || on < FIRST_SERVED_DATE) {
    return null;
  }
  switch (track) {
    case 'party_primary':
    case null:
      return plans.primary;
    case 'independent':
      return plans.independent;
    case 'incumbent':
      return plans.retention;
    case 'nonpartisan':
      return officeTypeId === 'trial-judge' ? MUNICIPAL_NONPARTISAN : null;
    case 'write_in':
      return null;
  }
}

export const nmCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [
    NM_COURT_JUDICIAL,
    NM_COURT_MAGISTRATE,
    NM_COURT_PROBATE,
    NM_COURT_COUNTY_MUNICIPAL,
    NM_COURT_MUNI_LOCAL,
    NM_COURT_MUNI_LOCAL_2025,
    NM_COURT_MUNI_LOCAL_2027,
    NM_COURT_MUNI_OFFICER_2026,
    NM_COURT_MUNI_UNANCHORED,
  ],
  trackSets: [NM_COURT_PARTISAN, NM_COURT_MUNI_LOCAL_FILING, NM_COURT_MUNI_OFFICER_FILING],
  runPlanOfficeTypes: NM_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  certificationDate: ({ office, contest: contestRef }) => certificationDate(office, contestRef),
  runPlan,
};

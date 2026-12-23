// Pennsylvania's courts (D-950): the justices and judges of the Supreme, Superior and Commonwealth
// Courts, of the sixty courts of common pleas and of the Philadelphia Municipal Court, and the
// magisterial district judges. Every one is elected at the municipal election of an odd year after
// a party primary in May (Pa. Const. art. V, § 13(a); Election Code §§ 602 and 604); a justice or
// judge who has served a term may instead stand for retention, on its own question without party
// designation at the same municipal election (art. V, § 15(b)). A party's candidate files a
// nomination petition from the thirteenth to the tenth Tuesday before the primary (§§ 908 and
// 913(d)); a common pleas, Philadelphia Municipal Court or magisterial district judge candidate may
// file in more than one party's primary (§ 910(f)); an independent or minor-party candidate files
// nomination papers from the tenth Wednesday before the primary to the Department of State's August
// deadline (§ 953(b) and the Department's calendars). A justice or judge who seeks retention files a
// declaration of candidacy for retention with the Secretary of the Commonwealth on or before the
// first Monday of January of the election year (art. V, § 15(b); 42 Pa.C.S. § 3153(a)), and may
// revoke it on or before the thirteenth Tuesday before the primary (Election Code § 978.2).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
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

/** Contested elections and retention questions of the justices and judges of courts of record. */
export const PA_COURT_JUDICIAL = 'pa_court_judicial';
/** Contested elections of the magisterial district judges, who stand for no retention. */
export const PA_COURT_MAGISTERIAL = 'pa_court_magisterial';
/** The statewide courts: one party's primary per candidate (Election Code § 910(f)). */
export const PA_COURT_PARTISAN = 'pa_court_partisan';
/** Common pleas, Philadelphia Municipal Court and magisterial district judges: cross-filing (§ 910(f)). */
export const PA_COURT_CROSS_FILE = 'pa_court_cross_file';

/** The office types this part answers the run plan of. */
export const PA_COURT_OFFICE_TYPES: readonly string[] = [
  'state-appellate-judge',
  'trial-judge',
  'justice-of-the-peace',
];

const STATE = 'PA';

/** The first contest date the part serves: the earliest calendar its fixtures reproduce is 2021's. */
export const FIRST_SERVED_DATE: IsoDate = '2021-01-01';
const FIRST_SERVED_YEAR = 2021;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2100;

/**
 * The parties whose primaries nominate: a minor political party nominates by nomination papers
 * (Election Code § 912.2), so the primaries are the Democratic and Republican Parties', the two the
 * Department of State's calendars hold primaries for.
 */
export const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

const CONST =
  'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=00&div=0&chapter=5&iFrame=true';
const TITLE_1 =
  'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=01&div=0&chapter=19&iFrame=true';
const TITLE_42_CHAPTER_31 =
  'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=42&div=0&chapter=31&iFrame=true';
const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
const CALENDARS =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function code(section: string, quote: string): Citation {
  return cite(`25 P.S. § ${section}`, ELECTION_CODE, quote);
}

// --- the election days ---

const MUNICIPAL_PRIMARY = code(
  '2754',
  'There shall be a Municipal primary preceding each municipal election which shall be held on the third Tuesday of May in all odd-numbered years.',
);
const MUNICIPAL_ELECTION = code(
  '2752',
  'The municipal election shall be held biennially on the Tuesday next following the first Monday of November in each odd-numbered year. All judges of courts of record of the various judicial districts and counties, and all county, city, borough, township, ward, school district, poor district and election officers shall be elected at the municipal election.',
);
const JUSTICES_OF_THE_PEACE_ELECTED = cite(
  'Pa. Const. art. V, § 13(a)',
  CONST,
  'Justices, judges and justices of the peace shall be elected at the municipal election next preceding the commencement of their respective terms of office by the electors of the Commonwealth or the respective districts in which they are to serve.',
);
const RETENTION_QUESTION = cite(
  'Pa. Const. art. V, § 15(b)',
  CONST,
  'If a justice or judge files a declaration, his name shall be submitted to the electors without party designation, on a separate judicial ballot or in a separate column on voting machines, at the municipal election immediately preceding the expiration of the term of office of the justice or judge, to determine only the question whether he shall be retained in office.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`PA courts: no rules for ${String(year)}`);
  }
}

/** The municipal primary: the third Tuesday of May of an odd year (Election Code § 604). */
export function municipalPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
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
 * The municipal year's contests: each party's primary and the municipal election, and for a court
 * of record the retention question on the same day. Which of a court's seats is filled or retained
 * in a year follows each judge's term, which no statute states; the schedule gives the days.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== PA_COURT_JUDICIAL && office.schedule !== PA_COURT_MAGISTERIAL) {
    throw new RangeError(`PA courts: unknown schedule ${office.schedule}`);
  }
  if (year % 2 === 0) {
    return [];
  }
  const primary = municipalPrimaryDay(year);
  const election = novemberElectionDay(year);
  const out: ContestOut[] = [
    ...PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, MUNICIPAL_PRIMARY)),
  ];
  if (office.schedule === PA_COURT_MAGISTERIAL) {
    out.push(contest(election, 'general', null, JUSTICES_OF_THE_PEACE_ELECTED));
    return out;
  }
  out.push(contest(election, 'general', null, MUNICIPAL_ELECTION));
  out.push(contest(election, 'retention', null, RETENTION_QUESTION));
  return out;
}

// --- the nomination petition (party_primary) ---

const PETITION_WINDOW = code(
  '2868',
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
const PETITION_FILED = code(
  '2873(d)',
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
const PETITION_FIVE_PM = code(
  '2873',
  "Petitions to be filed in the office of the Secretary of the Commonwealth shall be received in said office not later than 5 o'clock P.M. on the last day for filing same",
);
const PETITION_WITHDRAWAL = code(
  '2874',
  "Such withdrawals, to be effective, must be received in the office of the Secretary of the Commonwealth not later than 5 o'clock P. M. on the fifteenth day next succeeding the last day for filing nomination petitions in said office",
);
const FILED_WITH_SECRETARY = code(
  '2873(a)',
  'Nomination petitions in the case of candidates for the office of President of the United States, United States Senator, Representative in Congress and for all State offices, including senators, representatives and judges of courts of record, for the office of delegate or alternate delegate to National party conventions, and for the office of a member of a State or National committee, shall be filed with the Secretary of the Commonwealth.',
);
const FILED_WITH_COUNTY = code(
  '2873(a)',
  'Nomination petitions in all other cases shall be filed with the county boards of election of the respective counties.',
);

const FEE_STATEWIDE = code(
  '2873(b.1)',
  '1. If for the office of President of the United States, or for any public office to be filled by the electors of the State at large, the sum of two hundred dollars ($200.00).',
);
const FEE_COURT_OF_RECORD = code(
  '2873(b.1)',
  '3. If for the office of judge of a court of record, excepting judges to be voted for by the electors of the State at large, the sum of one hundred dollars ($100.00).',
);
const FEE_DISTRICT_JUSTICE = code(
  '2873(b.1)',
  '8. If for the office of district councilman in a city of the second class or the office of district justice, the sum of fifty dollars ($50.00).',
);

const SIGNERS: Readonly<Record<string, Citation>> = {
  'supreme-court': code(
    '2872.1(8)',
    '(8) Justice of the Supreme Court: One thousand including at least one hundred from each of at least five counties.',
  ),
  'superior-court': code(
    '2872.1(9)',
    '(9) Judge of the Superior Court: One thousand including at least one hundred from each of at least five counties.',
  ),
  'commonwealth-court': code(
    '2872.1(10)',
    '(10) Judge of the Commonwealth Court: One thousand including at least one hundred from each of at least five counties.',
  ),
};
/** The First Judicial District is Philadelphia, a county of the first class. */
const SIGNERS_FIRST_CLASS_COUNTY = code(
  '2872.1(15)',
  '(15) Public or party offices to be filled by a vote of the electors in counties of the first class at large: One thousand.',
);
/** The Fifth Judicial District is Allegheny County, a county of the second class. */
const SIGNERS_SECOND_CLASS_COUNTY = code(
  '2872.1(16)',
  '(16) Public or party offices to be filled by a vote of the electors in counties of the second class at large: Five hundred.',
);
const SIGNERS_FIRST_CLASS_CITY = code(
  '2872.1(17)',
  '(17) Public or party offices to be filled by a vote of the electors in cities of the first class at large: One thousand.',
);
const SIGNERS_OTHER_COURT = code(
  '2872.1(28)',
  '(28) Office of judge of any court of record other than a Statewide court or a court in a county of the first or second class: Two hundred fifty.',
);
const SIGNERS_DISTRICT_JUDGE = code(
  '2872.1(32)',
  "(32) Office of magisterial district judge: One hundred, but only for a candidate's primary election when the candidate does not already hold the office of magisterial district judge.",
);

const SECRETARY = 'the Secretary of the Commonwealth';
const COUNTY_BOARD = 'the county board of elections';
const FIVE_PM = '17:00';

const PHILADELPHIA_COMMON_PLEAS = 'common-pleas-court-1';
const ALLEGHENY_COMMON_PLEAS = 'common-pleas-court-5';
const PHILADELPHIA_MUNICIPAL_COURT = 'philadelphia-municipal-court';

/** A magisterial district judge files with the county board (§ 913(a)); every other judge with the Secretary. */
function filesWithCounty(office: OfficeRef): boolean {
  return office.officeTypeId === 'justice-of-the-peace';
}

function fixed(count: number): SignatureRule {
  return { kind: 'fixed', count };
}

/** The petition's signers by office (Election Code § 912.1), or null for an office the part does not know. */
function signers(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.officeTypeId === 'justice-of-the-peace') {
    return { value: fixed(100), citation: SIGNERS_DISTRICT_JUDGE };
  }
  const statewide = SIGNERS[office.templateKey];
  if (statewide !== undefined) {
    return { value: fixed(1000), citation: statewide };
  }
  switch (office.templateKey) {
    case PHILADELPHIA_COMMON_PLEAS:
      return { value: fixed(1000), citation: SIGNERS_FIRST_CLASS_COUNTY };
    case PHILADELPHIA_MUNICIPAL_COURT:
      return { value: fixed(1000), citation: SIGNERS_FIRST_CLASS_CITY };
    case ALLEGHENY_COMMON_PLEAS:
      return { value: fixed(500), citation: SIGNERS_SECOND_CLASS_COUNTY };
    default:
      return office.templateKey.startsWith('common-pleas-court-')
        ? { value: fixed(250), citation: SIGNERS_OTHER_COURT }
        : null;
  }
}

/** The filing fee of § 913(b.1), the same for a nomination paper (§ 954). */
function feeOf(office: OfficeRef): { readonly cents: number; readonly citation: Citation } {
  if (office.officeTypeId === 'justice-of-the-peace') {
    return { cents: 5000, citation: FEE_DISTRICT_JUSTICE };
  }
  if (office.officeTypeId === 'state-appellate-judge') {
    return { cents: 20000, citation: FEE_STATEWIDE };
  }
  return { cents: 10000, citation: FEE_COURT_OF_RECORD };
}

function fixedFee(cents: number): FeeRule {
  return { kind: 'fixed', cents };
}

function partyPrimaryTrack(office: OfficeRef, primary: IsoDate): TrackOut {
  const opens = addDays(primary, -91); // the thirteenth Tuesday before the primary
  const closes = addDays(primary, -70); // the tenth Tuesday before the primary
  const county = filesWithCounty(office);
  const fee = feeOf(office);
  return {
    track: 'party_primary',
    opensOn: { value: opens, citation: PETITION_WINDOW },
    closesOn: { value: closes, citation: PETITION_FILED },
    closesTime: county ? null : { value: FIVE_PM, citation: PETITION_FIVE_PM },
    petitionOpens: { value: opens, citation: PETITION_WINDOW },
    petitionDue: { value: closes, citation: PETITION_WINDOW },
    fee: { value: fixedFee(fee.cents), citation: fee.citation },
    signatures: signers(office),
    alternatives: [],
    whereToFile: county
      ? { value: COUNTY_BOARD, citation: FILED_WITH_COUNTY }
      : { value: SECRETARY, citation: FILED_WITH_SECRETARY },
    withdrawalDeadline: { value: addDays(closes, 15), citation: PETITION_WITHDRAWAL },
  };
}

// --- the nomination paper (independent) ---

const PAPERS_OPEN = code(
  '2913(b)',
  'No nomination paper shall be circulated prior to the tenth Wednesday prior to the primary',
);
const PAPERS_WITHDRAWAL = code(
  '2938(b)',
  'Such written withdrawals shall be filed with the Secretary of the Commonwealth or the county board of elections, as the case may be, not later than the ordinary closing hour of said office on the seventh day next succeeding the last day for filing nomination papers for said office.',
);
const PAPERS_FEE = code(
  '2914',
  'The same filing fee shall be paid for each candidate nominated by a nomination paper as required in section 913 for the filing of nomination petitions by candidates for nomination to the same office.',
);
const PAPERS_WITH_SECRETARY = code(
  '2913(a)',
  'Nomination papers for candidates for presidential electors, United States Senators, Representatives in Congress, and State offices, including senators, representatives and judges of courts of record, shall be filed with the Secretary of the Commonwealth.',
);
const PAPERS_WITH_COUNTY = code(
  '2913(a)',
  'Nomination papers for all other candidates shall be filed with the county boards of elections of the respective counties.',
);
const WEEKEND_ROLL = cite(
  '1 Pa.C.S. § 1908',
  TITLE_1,
  'Whenever the last day of any such period shall fall on Saturday or on Sunday, or on any day made a legal holiday by the laws of this Commonwealth or of the United States, such day shall be omitted from the computation.',
);

/**
 * The papers' last day as each year's Department of State calendar publishes it: August 1, moved to
 * the next business day when it is not one. The Code's own words (§ 953(c), "the second Friday
 * subsequent to the primary") are not what the Department applies, so the deadline is cited to its
 * calendars (PIPE-rules-api: "exact statute or calendar text"); a year with no published calendar
 * takes the newest one's statement of the rule (D-962).
 */
type PapersDeadline = {
  readonly close: Citation;
  readonly fivePm: Citation | null; // the calendar's 5:00 PM sentence, where it states one
};

function yearCitation(
  year: number,
  title: string,
  path: string,
  quote: string,
  validTo: IsoDate | null = `${String(year)}-12-31`,
): Citation {
  return cite(title, `${CALENDARS}/${path}`, quote, `${String(year)}-01-01`, validTo);
}

const PAPERS_2025_QUOTE =
  'Friday, August 1, 2025 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911. Papers must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth, or no later than the ordinary closing hour of any county board of elections office, as the case may be.';
const PAPERS_2026_QUOTE =
  'Monday, August 3, 2026 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911. Papers must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth, or no later than the ordinary closing hour of any county board of elections office, as the case may be. (Due to August 1 being a Saturday, deadline moves to August 3.)';

/**
 * The 2023 calendar's statement, for the served years before 2025. Only an unmoved August 1 cites
 * it, and in 2021 August 1 fell on a Sunday, so it serves 2023.
 */
const CALENDAR_2023 = cite(
  'Department of State, 2023 Municipal Election Calendar',
  `${CALENDARS}/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf`,
  'AUGUST 1 Last day to circulate and FILE nomination papers nominating minor political party candidates or political body candidates (including independent candidates).',
  FIRST_SERVED_DATE,
  '2024-12-31',
);
const CALENDAR_2025 = yearCitation(
  2025,
  'Department of State, 2025 Municipal Election Calendar',
  '2025/2025-municipal-election-calendar.pdf',
  PAPERS_2025_QUOTE,
);
/** The newest calendar that states the rule and its move off a weekend, for 2026 and every later year. */
const CALENDAR_2026 = yearCitation(
  2026,
  'Department of State, 2026 General Election Calendar',
  '2026/2026-general-election-calendar.pdf',
  PAPERS_2026_QUOTE,
  null,
);

function papersDeadline(year: number): PapersDeadline {
  if (year >= 2026) {
    return { close: CALENDAR_2026, fivePm: CALENDAR_2026 };
  }
  if (year === 2025) {
    return { close: CALENDAR_2025, fivePm: CALENDAR_2025 };
  }
  // The 2021 and 2023 calendars state no hour for the papers.
  return { close: CALENDAR_2023, fivePm: null };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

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

/** August 1, or the next business day when it is a Saturday, a Sunday or a holiday (1 Pa.C.S. § 1908). */
function papersClose(year: number, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = `${String(year)}-08-01`;
  const calendar = calendarAround(unrolled, holidays);
  let value = unrolled;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return { value, citation: value === unrolled ? papersDeadline(year).close : WEEKEND_ROLL };
}

function independentTrack(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(election);
  const opens = addDays(municipalPrimaryDay(year), -69); // the tenth Wednesday before the primary
  const close = papersClose(year, holidays);
  const county = filesWithCounty(office);
  const fivePm = papersDeadline(year).fivePm;
  return {
    track: 'independent',
    opensOn: { value: opens, citation: PAPERS_OPEN },
    closesOn: close,
    closesTime: county || fivePm === null ? null : { value: FIVE_PM, citation: fivePm },
    petitionOpens: { value: opens, citation: PAPERS_OPEN },
    petitionDue: close,
    fee: { value: fixedFee(feeOf(office).cents), citation: PAPERS_FEE },
    // Two per cent of the largest vote cast for an elected officer (§ 951(b)): no signature rule
    // kind states that base, so the count is not known yet.
    signatures: null,
    alternatives: [],
    whereToFile: county
      ? { value: COUNTY_BOARD, citation: PAPERS_WITH_COUNTY }
      : { value: SECRETARY, citation: PAPERS_WITH_SECRETARY },
    withdrawalDeadline: { value: addDays(close.value, 7), citation: PAPERS_WITHDRAWAL },
  };
}

// --- the declaration of candidacy for retention (incumbent) ---

const RETENTION_DECLARATION = cite(
  'Pa. Const. art. V, § 15(b)',
  CONST,
  'A justice or judge elected under section 13(a), appointed under section 13(d) or retained under this section 15(b) may file a declaration of candidacy for retention election with the officer of the Commonwealth who under law shall have supervision over elections on or before the first Monday of January of the year preceding the year in which his term of office expires.',
);
const RETENTION_DECLARATION_FILED = cite(
  '42 Pa.C.S. § 3153(a)',
  TITLE_42_CHAPTER_31,
  'A judge elected under section 3131 (relating to selection of judicial officers for regular terms) or retained under this section may file a declaration of candidacy for retention election with the Secretary of the Commonwealth on or before the first Monday of January of the year preceding the year in which his term of office expires.',
);
/**
 * The only published move of the declaration's day: in 2023 the first Monday of January was the
 * New Year's holiday, and the Department of State's calendar gave the Friday before. No section
 * states the move, so a moved day cites that calendar's statement of it.
 */
const RETENTION_DECLARATION_MOVED = cite(
  'Department of State, 2023 Municipal Election Calendar',
  `${CALENDARS}/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf`,
  'DECEMBER 30, 2022 On or before this day, elected judges seeking retention in 2023 must file their declarations of candidacy for retention election in the office of the SECRETARY OF THE COMMONWEALTH.',
);
const RETENTION_REVOKED = code(
  '2938.2',
  'In the event a justice or a judge had filed a declaration of candidacy for retention under the provisions of section 15 of the Constitution of the Commonwealth of Pennsylvania and thereafter, but on or before the thirteenth Tuesday preceding the primary election, revoked the declaration by notifying the Secretary of the Commonwealth in writing of the same, the Secretary of the Commonwealth shall include such office in certifications under provisions of section 905.',
);

/**
 * The retention question's year is the year before the term expires (art. V, § 15(b)), so the
 * declaration is due on or before the first Monday of January of the election's own year; a first
 * Monday that is not a business day moves to the business day before, as the 2023 calendar did.
 */
function retentionDeclarationTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(election);
  const firstMonday = nthWeekdayOfMonth(year, 1, MONDAY, 1);
  const due = roll(firstMonday, 'previous_business_day', calendarAround(firstMonday, holidays));
  return {
    track: 'incumbent',
    opensOn: null,
    closesOn: {
      value: due,
      citation: due === firstMonday ? RETENTION_DECLARATION : RETENTION_DECLARATION_MOVED,
    },
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: RETENTION_DECLARATION_FILED },
    signatures: { value: { kind: 'none' }, citation: RETENTION_DECLARATION_FILED },
    alternatives: [],
    whereToFile: { value: SECRETARY, citation: RETENTION_DECLARATION_FILED },
    // The thirteenth Tuesday before the municipal primary.
    withdrawalDeadline: {
      value: addDays(municipalPrimaryDay(year), -91),
      citation: RETENTION_REVOKED,
    },
  };
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== PA_COURT_PARTISAN && office.trackSet !== PA_COURT_CROSS_FILE) {
    throw new RangeError(`PA courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  switch (contestRef.kind) {
    case 'primary':
      return [partyPrimaryTrack(office, contestRef.date)];
    case 'general':
      return [independentTrack(office, contestRef.date, holidays)];
    // A retention question names only the judge who filed the declaration (art. V, § 15(b)).
    case 'retention':
      return office.schedule === PA_COURT_JUDICIAL
        ? [retentionDeclarationTrack(contestRef.date, holidays)]
        : [];
    // The part gives no runoff and no special contest.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
      return [];
  }
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFICATIONS = cite(
  'Pa. Const. art. V, § 12(a)',
  CONST,
  'Justices and judges, except the judges of the traffic court in the City of Philadelphia, shall be members of the bar of the Supreme Court.',
);
const JUSTICE_OF_THE_PEACE_QUALIFICATIONS = cite(
  'Pa. Const. art. V, § 12(b)',
  CONST,
  'Justices of the peace shall be members of the bar of the Supreme Court or shall complete a course of training and instruction in the duties of their respective offices and pass an examination prior to assuming office.',
);
const ONE_PARTY = code(
  '2870(f)',
  '(f) unless he is a candidate for judge of a court of common pleas, the Philadelphia Municipal Court or for the office of school director in a district where that office is elective or for the office of justice of the peace that he is not a candidate for nomination for the same office of any party other than the one designated in such petition;',
);
const AFFIDAVIT = code(
  '2870',
  'Each candidate for any State, county, city, borough, incorporated town, township, ward, school district, poor district, election district, party office, party delegate or alternate, or for the office of United States Senator or Representative in Congress, shall file with his nomination petition his affidavit stating',
);
const FEE_AT_FILING = code(
  '2873(b.1)',
  '(b.1) Each person filing any nomination petition shall pay for each petition, at the time of filing, a filing fee to be determined as follows,',
);
const BY_PAPERS = code(
  '2911(a)',
  '(a) In addition to the party nominations made at primaries, nomination of candidates for any public office may also be made by nomination papers signed by qualified electors of the State, or of the electoral district for which the nomination is made, and filed in the manner herein provided.',
);
const PAPERS_AFFIDAVIT = code(
  '2911(e)',
  '(e) There shall be appended to each nomination paper offered for filing an affidavit of each candidate nominated therein,',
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

function petitionPlan(
  eligibility: Citation,
  ballotLine: Citation | null,
  where: Citation,
): RunPlanTemplate {
  return template({
    check_eligibility: note(eligibility),
    ...(ballotLine === null ? {} : { choose_ballot_line: note(ballotLine) }),
    collect_signatures: note(PETITION_WINDOW),
    prepare_declaration: note(AFFIDAVIT),
    pay_filing_fee: note(FEE_AT_FILING),
    file_paperwork: note(where),
  });
}

function papersPlan(eligibility: Citation, where: Citation): RunPlanTemplate {
  return template({
    check_eligibility: note(eligibility),
    choose_ballot_line: note(BY_PAPERS),
    collect_signatures: note(PAPERS_OPEN),
    prepare_declaration: note(PAPERS_AFFIDAVIT),
    pay_filing_fee: note(PAPERS_FEE),
    file_paperwork: note(where),
  });
}

/** A statewide court's party candidate: one party's petition, filed with the Secretary. */
const APPELLATE_PETITION = petitionPlan(QUALIFICATIONS, null, FILED_WITH_SECRETARY);
/** A common pleas or Philadelphia Municipal Court candidate, who may file in each party's primary. */
const TRIAL_PETITION = petitionPlan(QUALIFICATIONS, ONE_PARTY, FILED_WITH_SECRETARY);
/** A magisterial district judge candidate, who may cross-file and files with the county board. */
const DISTRICT_JUDGE_PETITION = petitionPlan(
  JUSTICE_OF_THE_PEACE_QUALIFICATIONS,
  ONE_PARTY,
  FILED_WITH_COUNTY,
);
const APPELLATE_PAPERS = papersPlan(QUALIFICATIONS, PAPERS_WITH_SECRETARY);
const TRIAL_PAPERS = papersPlan(QUALIFICATIONS, PAPERS_WITH_SECRETARY);
const DISTRICT_JUDGE_PAPERS = papersPlan(JUSTICE_OF_THE_PEACE_QUALIFICATIONS, PAPERS_WITH_COUNTY);

const PLANS: Readonly<
  Record<string, { readonly petition: RunPlanTemplate; readonly papers: RunPlanTemplate }>
> = {
  'state-appellate-judge': { petition: APPELLATE_PETITION, papers: APPELLATE_PAPERS },
  'trial-judge': { petition: TRIAL_PETITION, papers: TRIAL_PAPERS },
  'justice-of-the-peace': { petition: DISTRICT_JUDGE_PETITION, papers: DISTRICT_JUDGE_PAPERS },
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
  if (track === 'party_primary' || track === null) {
    return plans.petition;
  }
  return track === 'independent' ? plans.papers : null;
}

export const paCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [PA_COURT_JUDICIAL, PA_COURT_MAGISTERIAL],
  trackSets: [PA_COURT_PARTISAN, PA_COURT_CROSS_FILE],
  runPlanOfficeTypes: PA_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  // The Secretary of the Commonwealth tabulates the returns "forthwith" on receiving the counties'
  // certified returns and certifies a judge's result to the Governor "immediately" (Election Code
  // §§ 1409 and 1415): no section fixes the day, so it is not known yet (D-322).
  certificationDate: () => null,
  runPlan,
};

// Kentucky's statewide family part (PIPE-rules-api; D-950, D-951): the constitutional officers, the
// General Assembly, the members of Congress and the member-elected trustees of the statewide
// retirement systems. The May primary and the November general of KRS 118.025; the party filing
// period of KRS 118.165(2); the independent candidate's statement-of-candidacy form (KRS
// 118.367(1)) and petition of nomination (KRS 118.365(5)); the fees of KRS 118.255(1); the
// petitioners of KRS 118.315(2); the State Board of Elections' count (KRS 118.425(5)); and the run
// plans. A contest from 2023 to 2027 is cited to the State Board of Elections' published calendar
// of its year, which states each date with its hour; a later contest to the section in force, each
// `validFrom` and `validTo` bounding the contests a text governs (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'KY';

// ---------------------------------------------------------------------------------------------
// Sources.

const statute = (id: number): string =>
  `https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=${String(id)}`;
const KRS_118_025 = statute(51687);
const KRS_118_126 = statute(50325);
const KRS_118_165 = statute(57002);
const KRS_118_255 = statute(43797);
const KRS_118_315 = statute(57003);
const KRS_118_365 = statute(52140);
const KRS_118_367 = statute(57004);
const KRS_118_425 = statute(56461);
const CALENDAR_2023 =
  'https://elect.ky.gov/calendar/Documents/2023%20Election%20Calendar%20(Final%20Revision).pdf';
const CALENDAR_2024 =
  'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar%20(Final%20Revision).pdf';
const CALENDAR_2026 =
  'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf';
const CALENDAR_2027 = 'https://elect.ky.gov/Resources/Documents/2027%20Election%20Calendar.pdf';

/** The first and last contest years the part serves; the earliest fixtured year is 2023. */
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
/** The first contest year cited to the sections in force rather than to a published calendar. */
const FIRST_STATUTE_YEAR = 2028;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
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

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The constitutional officers: elected in 2023 and every four years (Ky. Const. § 95). */
export const KY_STATEWIDE = 'ky_statewide';
/** The General Assembly: the House every even year, the Senate's even and odd districts by turns (Ky. Const. §§ 30, 31). */
export const KY_LEGISLATURE = 'ky_legislature';
/** The members of Congress: every even year (the U.S. Senate seats keep their own stagger, PIPE-expand step 8). */
export const KY_FEDERAL = 'ky_federal';
/** The member-elected trustees of the statewide retirement systems: each board runs its own election. */
export const KY_PENSION_BOARD = 'ky_pension_board';

/** A party candidate's notification and declaration, and the independent's statement and petition. */
export const KY_PARTISAN = 'ky_partisan';
/** A retirement system trustee files nothing with an election authority. */
export const KY_PENSION_TRUSTEE = 'ky_pension_trustee';

/**
 * The parties that nominate at the primary (the template's `parties_with_primaries`): the two
 * whose candidates the Secretary of State's 2026 primary ballot positions list.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

// ---------------------------------------------------------------------------------------------
// Election days (KRS 118.025(3) and (4)).

const PRIMARY_DAY = cite(
  'KRS 118.025(3)',
  KRS_118_025,
  'A primary for the nomination of candidates to be voted for at the next regular election shall be held on the first Tuesday after the third Monday in May of each year.',
  '2021-06-29',
);
const GENERAL_DAY = cite(
  'KRS 118.025(4)',
  KRS_118_025,
  'The election of all officers of all governmental units shall be held on the first Tuesday after the first Monday in November.',
  '2021-06-29',
);

/** The first Tuesday after the third Monday in May of `year`. */
export function kyPrimaryDay(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 5, MONDAY, 3), 1);
}

function generalContest(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

function partisanContests(year: number): readonly ContestOut[] {
  const primary = kyPrimaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    generalContest(year),
  ];
}

/** The constitutional officers' first election year in the part's reach (Ky. Const. § 95: 1895 and every four years). */
const STATEWIDE_FIRST_YEAR = 2023;
/** The Lieutenant Governor is nominated with no primary of his or her own (KRS 118.126). */
const LIEUTENANT_GOVERNOR_KEY = 'lieutenant-governor';

/**
 * The Senate: the even-numbered districts (group A) are elected in 2026, 2030 and 2034, the
 * odd-numbered districts (group B) in 2024, 2028, 2032 and 2036 (the State Board of Elections'
 * election schedule). A Senate office with no group, or another group, is refused.
 */
const SENATE_GROUP_YEAR_MOD_4: ReadonlyMap<string, number> = new Map([
  ['A', 2],
  ['B', 0],
]);

function senateYear(office: OfficeRef, year: number): boolean {
  const remainder =
    office.staggerGroup === null ? undefined : SENATE_GROUP_YEAR_MOD_4.get(office.staggerGroup);
  if (remainder === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  return mod(year, 4) === remainder;
}

function legislatureYear(office: OfficeRef, year: number): boolean {
  if (office.officeTypeId === 'state-senate') {
    return senateYear(office, year);
  }
  return office.officeTypeId === 'state-house' && mod(year, 2) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case KY_STATEWIDE:
      if (mod(year - STATEWIDE_FIRST_YEAR, 4) !== 0) {
        return [];
      }
      // The slate is elected jointly at the general; the running mate is designated after the
      // primary, so the Lieutenant Governor has no primary (KRS 118.126).
      return office.templateKey === LIEUTENANT_GOVERNOR_KEY
        ? [generalContest(year)]
        : partisanContests(year);
    case KY_LEGISLATURE:
      return legislatureYear(office, year) ? partisanContests(year) : [];
    case KY_FEDERAL:
      return mod(year, 2) === 0 ? partisanContests(year) : [];
    case KY_PENSION_BOARD:
      // Each retirement system's board elects its trustees by its members' ballot (KRS 61.645(4),
      // 78.782(4), 161.260): no public election and no day the election code fixes.
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The texts of each contest year: the published calendars to 2027, then the sections in force.

type YearTexts = {
  readonly opens: Citation; // the earliest day to file and to sign (the first Wednesday after the first Monday in November)
  readonly party: Citation; // the party filing deadline and its hour
  readonly statement: Citation; // the independent's statement-of-candidacy form, its deadline and hour
  readonly petition: Citation; // the petition of nomination's deadline and, where the text states it, its hour
  readonly petitionHour: Citation | null; // the text that states the petition's hour, when there is one
};

const STATEMENT_BODY =
  'Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement –of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought).';
const PETITION_BODY =
  'Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';
const opensBody = (year: number): string =>
  `Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in ${String(year)} (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).`;

function calendarTexts(
  year: number,
  url: string,
  quotes: {
    readonly opens: string;
    readonly party: string;
    readonly statement: string;
    readonly petition: string;
  },
  petitionHasHour: boolean,
): YearTexts {
  const from = `${String(year)}-01-01`;
  const to = `${String(year)}-12-31`;
  const calendar = `${String(year)} Kentucky Election Calendar`;
  const petition = cite(`KRS 118.365; ${calendar}`, url, quotes.petition, from, to);
  return {
    opens: cite(`KRS 118.165; KRS 118.315(2); ${calendar}`, url, quotes.opens, from, to),
    party: cite(`KRS 118.165; ${calendar}`, url, quotes.party, from, to),
    statement: cite(`KRS 118.367(1); ${calendar}`, url, quotes.statement, from, to),
    petition,
    petitionHour: petitionHasHour ? petition : null,
  };
}

const TEXTS_2023 = calendarTexts(
  2023,
  CALENDAR_2023,
  {
    opens: `Wednesday 11/9/22 ${opensBody(2023)}`,
    party:
      'Friday 1/6 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary.',
    statement: `Monday 4/3 4:00 PM** ${STATEMENT_BODY} … **If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.`,
    petition: `Tuesday 6/6 4:00 PM ${PETITION_BODY}`,
  },
  true,
);
const TEXTS_2024 = calendarTexts(
  2024,
  CALENDAR_2024,
  {
    opens: `Wednesday 11/8/23 ${opensBody(2024)}`,
    party:
      'Friday 1/5 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).',
    statement: `Monday 4/1 4:00 PM** ${STATEMENT_BODY} … **If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.`,
    petition: `Tuesday 6/4 4:00 PM ${PETITION_BODY}`,
  },
  true,
);
const TEXTS_2026 = calendarTexts(
  2026,
  CALENDAR_2026,
  {
    opens: `Wednesday 11/5/25 ${opensBody(2026)}`,
    party:
      'Friday 1/9 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).',
    statement: `Wednesday 4/1 4:00 PM** ${STATEMENT_BODY} … **If the office in which the statement of candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.`,
    petition: `Tuesday 6/2 4:00 PM ${PETITION_BODY}`,
  },
  true,
);
const TEXTS_2027 = calendarTexts(
  2027,
  CALENDAR_2027,
  {
    opens: `Wednesday 11/4/26 ${opensBody(2027)}`,
    party:
      'Friday 1/8/27 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).',
    statement: `Thursday 4/1/27 4:00 PM ${STATEMENT_BODY}`,
    // The 2027 calendar states no hour beside the June deadline.
    petition: `Tuesday 6/8/27 ${PETITION_BODY}`,
  },
  false,
);

const STATUTE_FROM: IsoDate = '2026-04-14';
const PETITION_STATUTE_FROM: IsoDate = '2022-04-07';
const PETITION_STATUTE = cite(
  'KRS 118.365(5), (8)',
  KRS_118_365,
  'petitions of nomination shall be filed as required with the Secretary of State or county clerk not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the offices will appear on the ballot and not later than the first Tuesday after the first Monday in June preceding the day fixed by law for the holding of regular elections for the offices sought. … Petitions of any kind named in this section, statements, and certificates of nomination shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which papers are permitted to be filed.',
  PETITION_STATUTE_FROM,
);
const TEXTS_STATUTE: YearTexts = {
  opens: cite(
    'KRS 118.165(2)',
    KRS_118_165,
    'shall file their nomination papers with the Secretary of State not earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot and not later than the first Friday following the first Monday in January preceding the day fixed by law for holding the primary.',
    STATUTE_FROM,
  ),
  party: cite(
    'KRS 118.165(2)',
    KRS_118_165,
    'shall file their nomination papers with the Secretary of State not earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot and not later than the first Friday following the first Monday in January preceding the day fixed by law for holding the primary. … All nomination papers shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which the papers may be filed.',
    STATUTE_FROM,
  ),
  statement: cite(
    'KRS 118.367(1)',
    KRS_118_367,
    'The statement-of-candidacy form shall be filed not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot and not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought. If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day. The statement-of-candidacy form shall be filed no later than 4 p.m. local time when filed on the last day on which papers are permitted to be filed.',
    STATUTE_FROM,
  ),
  petition: PETITION_STATUTE,
  petitionHour: PETITION_STATUTE,
};

function textsOf(year: number): YearTexts {
  switch (year) {
    case 2023:
      return TEXTS_2023;
    case 2024:
      return TEXTS_2024;
    case 2026:
      return TEXTS_2026;
    case 2027:
      return TEXTS_2027;
    default:
      if (year >= FIRST_STATUTE_YEAR) {
        return TEXTS_STATUTE;
      }
      // 2025 has no regular election of this family's offices.
      throw new RangeError(`${STATE}: no filing text for the contests of ${String(year)}`);
  }
}

/** The first Wednesday after the first Monday in November of the year before the contest. */
function earliestFiling(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year - 1, 11, MONDAY, 1), WEDNESDAY);
}

/** The first Friday following the first Monday in January of the contest year. */
function partyDeadline(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 1, MONDAY, 1), 4);
}

/** The first Tuesday after the first Monday in June of the contest year. */
function petitionDeadline(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 6, MONDAY, 1), 1);
}

/**
 * The filing hour, given only with a citation that states it: "4:00 PM" in each calendar's entry,
 * "no later than 4 p.m. local time" in KRS 118.165(2), 118.367(1) and 118.365(8).
 */
const FOUR_PM = '16:00';

// ---------------------------------------------------------------------------------------------
// Fees, petitioners and the filing office.

const FEES = cite(
  'KRS 118.255(1)',
  KRS_118_255,
  "The Secretary of State shall receive a fee of five hundred dollars ($500) for a candidate for statewide elected state office or the Congress, two hundred dollars ($200) for a candidate for Commonwealth's attorney, the General Assembly, or the District Court, Circuit Court, Court of Appeals, or Supreme Court, twenty dollars ($20) for candidates for a city office, fifty dollars ($50) for other candidates who file with the Secretary of State for each notification and declaration and petition filed with him",
  '2015-01-01',
);
const PETITIONERS = cite(
  'KRS 118.315(2)',
  KRS_118_315,
  "A petition of nomination for a state officer, or any officer for whom all the electors of the state are entitled to vote, shall contain five thousand (5,000) petitioners; for a representative in Congress from any congressional district, or for any officer from any other district except as herein provided, four hundred (400) petitioners; for a county officer, member of the General Assembly, or Commonwealth's attorney, one hundred (100) petitioners;",
  STATUTE_FROM,
);
const SECRETARY = 'the Secretary of State';

/** The office types elected by the voters of the whole state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'us-senate',
]);
const GENERAL_ASSEMBLY_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);
const FEDERAL_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

function fee(officeTypeId: string): Computed<FeeRule> | null {
  if (STATEWIDE_TYPES.has(officeTypeId) || officeTypeId === 'us-house') {
    return computed({ kind: 'fixed', cents: 50_000 }, FEES);
  }
  return GENERAL_ASSEMBLY_TYPES.has(officeTypeId)
    ? computed({ kind: 'fixed', cents: 20_000 }, FEES)
    : null;
}

/**
 * The petitioners of an independent's petition of nomination: 5,000 for an office the whole state
 * elects, 400 for a representative in Congress, 100 for a member of the General Assembly. The
 * section was read as in force from 14 April 2026, so an earlier contest gets none.
 */
function petitioners(officeTypeId: string, contestDate: IsoDate): Computed<SignatureRule> | null {
  if (contestDate < STATUTE_FROM) {
    return null;
  }
  if (STATEWIDE_TYPES.has(officeTypeId)) {
    return computed({ kind: 'fixed', count: 5_000 }, PETITIONERS);
  }
  if (officeTypeId === 'us-house') {
    return computed({ kind: 'fixed', count: 400 }, PETITIONERS);
  }
  return GENERAL_ASSEMBLY_TYPES.has(officeTypeId)
    ? computed({ kind: 'fixed', count: 100 }, PETITIONERS)
    : null;
}

function blankTrack(kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/**
 * The party candidate's notification and declaration, filed with the Secretary of State from the
 * first Wednesday after the first Monday in November of the year before to 4 p.m. on the first
 * Friday following the first Monday in January (KRS 118.165(2)). Neither day can fall on a
 * holiday the list names, so neither moves. The two voters who sign the declaration with the
 * candidate (KRS 118.125(2)) sign no petition, so `signatures` is null.
 */
const PARTY_SIGNERS = cite(
  'KRS 118.125(2)',
  statute(57000),
  'It shall be signed by the candidate and by not less than two (2) registered voters who, at the time of signing, are of the same party as the candidate and from the district or jurisdiction from which the candidate seeks nomination.',
  '2021-01-01',
);

function partyPrimary(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const texts = textsOf(year);
  return {
    ...blankTrack('party_primary', computed(partyDeadline(year), texts.party)),
    opensOn: computed(earliestFiling(year), texts.opens),
    closesTime: computed(FOUR_PM, texts.party),
    fee: fee(office.officeTypeId),
    signatures: computed({ kind: 'fixed', count: 2 }, PARTY_SIGNERS),
    whereToFile: computed(SECRETARY, FEES),
  };
}

/**
 * The independent candidate. For a state office: the statement-of-candidacy form from the first
 * Wednesday after the first Monday in November of the year before to 4 p.m. on 1 April, or the next
 * business day when the office is closed on 1 April (KRS 118.367(1)); then the petition of
 * nomination by the first Tuesday after the first Monday in June (KRS 118.365(5)), signed from the
 * same November day (KRS 118.315(2)). A candidate for federal office files no statement (KRS
 * 118.367(1)), so the petition's deadline closes the track. The June deadline advances past a
 * Saturday, Sunday or holiday (KRS 446.030(1)(a)).
 */
function independent(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const texts = textsOf(year);
  const opens = earliestFiling(year);
  const due = computed(
    roll(petitionDeadline(year), 'next_business_day', holidays(year)),
    texts.petition,
  );
  const shared = {
    opensOn: computed(
      opens,
      FEDERAL_TYPES.has(office.officeTypeId) ? texts.petition : texts.statement,
    ),
    petitionOpens: computed(opens, texts.opens),
    petitionDue: due,
    fee: fee(office.officeTypeId),
    signatures: petitioners(office.officeTypeId, contest.date),
    whereToFile: computed(SECRETARY, FEES),
  };
  if (FEDERAL_TYPES.has(office.officeTypeId)) {
    return {
      ...blankTrack('independent', due),
      ...shared,
      closesTime: texts.petitionHour === null ? null : computed(FOUR_PM, texts.petitionHour),
    };
  }
  const aprilFirst = `${String(year)}-04-01`;
  return {
    ...blankTrack(
      'independent',
      computed(roll(aprilFirst, 'next_business_day', holidays(year)), texts.statement),
    ),
    ...shared,
    closesTime: computed(FOUR_PM, texts.statement),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== KY_PARTISAN || office.templateKey === LIEUTENANT_GOVERNOR_KEY) {
    // KY_PENSION_TRUSTEE: each board takes its own nominations. The Lieutenant Governor files
    // nothing: the candidate for Governor designates the running mate (KRS 118.126(1)).
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      return [partyPrimary(office, contest)];
    case 'general':
      return [independent(office, contest, holidays)];
    // No runoff; special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The State Board of Elections' count (KRS 118.425(5)).

const CERTIFICATION_2023 = {
  primary: cite(
    'KRS 118.425(5); 2023 Kentucky Election Calendar',
    CALENDAR_2023,
    'Monday 6/5 Last day for state board of elections to meet to tabulate votes and make out certificates of nomination (not later than the third Monday after election).',
    '2023-01-01',
    '2023-12-31',
  ),
  general: cite(
    'KRS 118.425(5); 2023 Kentucky Election Calendar',
    CALENDAR_2023,
    'Monday 11/27 Last day for State Board of Elections to meet to tabulate votes and make out certificates of election (not later than third Monday after election).',
    '2023-01-01',
    '2023-12-31',
  ),
};
const CERTIFICATION_2024 = {
  primary: cite(
    'KRS 118.425(5); 2024 Kentucky Election Calendar',
    CALENDAR_2024,
    'Monday 6/10 Last day for state board of elections to meet to tabulate votes and make out certificates of nomination (not later than the third Monday after election).',
    '2024-01-01',
    '2024-12-31',
  ),
  general: cite(
    'KRS 118.425(5); 2024 Kentucky Election Calendar',
    CALENDAR_2024,
    'Monday 11/25 Last day for State Board of Elections to meet to tabulate votes and make out certificates of election (not later than third Monday after election).',
    '2024-01-01',
    '2024-12-31',
  ),
};
const CERTIFICATION_STATUTE = cite(
  'KRS 118.425(5)',
  KRS_118_425,
  'The State Board of Elections shall meet, to count and tabulate the votes received by the different candidates as certified to the Secretary of State no later than the third Monday after the election.',
  '2025-06-27',
);

/** The third Monday after the election day: the last day the State Board meets to count. */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule === KY_PENSION_BOARD ||
    (contest.kind !== 'primary' && contest.kind !== 'general')
  ) {
    return null;
  }
  const year = yearOf(contest.date);
  assertServed(year);
  const date = addDays(firstWeekdayAfter(contest.date, MONDAY), 14);
  const edition = year === 2023 ? CERTIFICATION_2023 : year === 2024 ? CERTIFICATION_2024 : null;
  const citation =
    edition === null
      ? CERTIFICATION_STATUTE
      : contest.kind === 'primary'
        ? edition.primary
        : edition.general;
  return computed(date, citation);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order.

/** The office types of this family whose run plan the part answers. */
export const KY_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted texts serve (the 2023 calendar's). */
const RUN_PLAN_FROM: IsoDate = '2022-11-09';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const RUNNING_MATE = cite(
  'KRS 118.126(1)',
  KRS_118_126,
  'Each candidate for the office of Governor shall designate a candidate for Lieutenant Governor to serve as his or her running mate in a slate of candidates.',
  '2020-07-15',
);
const ELIGIBLE = cite(
  'KRS 118.125(1)',
  statute(57000),
  'shall have his or her name printed on the official ballot of his or her party for an office to which he or she is eligible in that primary, upon filing, with the Secretary of State or county clerk, as appropriate, at the proper time, a notification and declaration.',
  STATUTE_FROM,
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

function plan(officeTypeId: string): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        officeTypeId === 'governor' ? note(RUNNING_MATE) : null,
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        note(TEXTS_STATUTE.party),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(FEES)),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No text read states a notary's fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLAN_TRACKS: ReadonlySet<TrackKind> = new Set<TrackKind>(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !KY_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return track !== null && PLAN_TRACKS.has(track) ? plan(officeTypeId) : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const kyStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [KY_STATEWIDE, KY_LEGISLATURE, KY_FEDERAL, KY_PENSION_BOARD],
  trackSets: [KY_PARTISAN, KY_PENSION_TRUSTEE],
  runPlanOfficeTypes: KY_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

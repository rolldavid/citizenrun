// New York's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county officers outside New York City and of New York City's borough presidents and district
// attorneys. County officers are nominated at the June primary by designating petition and run
// independently by independent nominating petition; the opportunity-to-ballot petition is the
// primary's write-in route. Sheriffs, county clerks and district attorneys keep the years their
// terms give; the other county offices move to even years under County Law § 400(8) from 2025; the
// City's county officers are elected in odd years. An office whose years no source cites is elected
// only on its result-derived cycle (D-923, D-942). County pay is left to each county, so this part
// gives no `countyPay` (D-317).
//
// The Consolidated Laws' official site answered with a challenge page, so the petition and filing
// rules are cited to the Erie County Board of Elections' political calendars, which state the dates
// and name the sections (P3's fallback).
import type { StateRulesPart } from '../../compose.ts';
import { nyGeneralCertification } from '../statutory-certification.ts';
import { TUESDAY, addDays, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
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
import {
  electionLaw,
  OPPORTUNITY_DUE,
  OPPORTUNITY_SIGNING,
  petitionClosingHour,
  REGULAR_FROM,
  petitionBoard,
  PRIMARY_PARTIES,
} from './local-petitions.ts';
import { opportunityPlan } from './opportunity-plan.ts';

export const NY_COUNTY_CONSTITUTIONAL = 'ny_county_constitutional';
export const NY_COUNTY_EVEN_YEAR = 'ny_county_even_year';
export const NY_COUNTY_NYC = 'ny_county_nyc';
export const NY_COUNTY_PARTISAN = 'ny_county_partisan';

const STATE = 'NY';

// The election authorities' own publications, the Department of State's Constitution and the
// Legislature's bill text.
const ERIE_2025 = 'https://elections.erie.gov/pdfs/2025%20Political%20Calendarnew.pdf';
const ERIE_2026 = 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf';
const CONSTITUTION =
  'https://dos.ny.gov/system/files/documents/2025/12/constitution-january-1-2026.pdf';
const NYC_2023 =
  'https://vote.nyc/sites/default/files/pdf/candidates/2023/9_21_2023%203_47_27%20PM_General%20Contest%20List%20Web%20Version.pdf';
const NYC_2025 =
  'https://vote.nyc/sites/default/files/pdf/candidates/2025/9_11_2025_3_39_53_PM_General_ContestList_Web_Version.pdf';
/**
 * The New York City Charter as American Legal Publishing publishes it for the City (current through
 * Local Law 2026/171); read from the owner's saved copy, since the host refuses the pipeline.
 */
const NYC_CHARTER = 'https://codelibrary.amlegal.com/codes/newyorkcity/latest/NYCcharter/0-0-0-1';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2023-01-01';
/** County Law § 400(8) and its transition section apply from this year. */
const EVEN_YEAR_FROM = 2025;
/** The one year the designating-petition filing period ends on the twelfth Monday. */
const TWELFTH_MONDAY_YEAR = 2026;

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

/**
 * A borough president's petition, designating or independent, needs at most the limit of Charter
 * § 1057-b(a)(2), which displaces the Election Law's numbers for the office (§ 1057-b(b)(1)); the
 * limit is written as the count. The other offices' counts are not given (see the tracks).
 */
const BOROUGH_PRESIDENT_SIGNERS: Computed<SignatureRule> = computed(
  { kind: 'fixed', count: 2000 },
  cite(
    'New York City Charter § 1057-b(a)(2)',
    NYC_CHARTER,
    '(2) for the office of borough president, two thousand signatures; and',
  ),
);

const ELN_PDF = 'https://legislation.nysenate.gov/pdf/laws/ELN';
const DESIGNATING_SIGNERS_OPENING =
  '2. All other petitions must be signed by not less than five per centum, as determined by the preceding enrollment, of the then enrolled voters of the party residing within the political unit in which the office or position is to be voted for (excluding voters in inactive status), provided, however, that for the following public offices the number of signatures need not exceed the following limits:';
const DESIGNATING_CITY_COUNTY = cite(
  'N.Y. Election Law § 6-136(2)(b)',
  `${ELN_PDF}6-136/`,
  `${DESIGNATING_SIGNERS_OPENING} … (b) For any office to be filled by all the voters of any county or borough within the city of New York, four thousand signatures;`,
);
const DESIGNATING_LARGE_COUNTY = cite(
  'N.Y. Election Law § 6-136(2)(d)',
  `${ELN_PDF}6-136/`,
  `${DESIGNATING_SIGNERS_OPENING} … (d) For any office to be filled by all the voters of cities or counties, except the city of New York and counties therein, containing more than two hundred fifty thousand inhabitants according to the last preceding federal enumeration, two thousand signatures;`,
);
const DESIGNATING_MIDDLE_COUNTY = cite(
  'N.Y. Election Law § 6-136(2)(e)',
  `${ELN_PDF}6-136/`,
  `${DESIGNATING_SIGNERS_OPENING} … (e) For any office to be filled by all the voters of cities or counties containing more than twenty-five thousand and not more than two hundred fifty thousand inhabitants, according to the last preceding federal enumeration, one thousand signatures;`,
);
const DESIGNATING_SMALL_COUNTY = cite(
  'N.Y. Election Law § 6-136(2)(f)',
  `${ELN_PDF}6-136/`,
  `${DESIGNATING_SIGNERS_OPENING} … (f) For any office to be filled by all the voters of any other city or county, or of a councilmanic district in any city other than the city of New York, five hundred signatures;`,
);
const INDEPENDENT_SIGNERS_OPENING =
  '2. An independent nominating petition for the nomination of candidates for an office to be filled by the voters of any other political unit must be signed by voters numbering five per centum of the total number of votes cast for governor at the last gubernatorial election in such unit, excluding blank and void votes, except that not more than three thousand five hundred signatures shall be required upon any such petition for any office to be filled in any political subdivision of the state wholly outside the city of New York, and not more than the following numbers of signatures shall be required upon any such petition for the following public offices respectively:';
const INDEPENDENT_COUNTY = cite(
  'N.Y. Election Law § 6-142(2)(a)',
  `${ELN_PDF}6-142/`,
  `${INDEPENDENT_SIGNERS_OPENING} (a) for any office to be filled in any county or portion thereof outside the city of New York, one thousand five hundred;`,
);
const INDEPENDENT_CITY_COUNTY = cite(
  'N.Y. Election Law § 6-142(2)(c)',
  `${ELN_PDF}6-142/`,
  `${INDEPENDENT_SIGNERS_OPENING} … (c) for any office to be filled by all the voters of any county or borough in such city, four thousand;`,
);

/** County-wide offices outside New York City (excluding districted county legislatures). */
const COUNTYWIDE_KEYS: ReadonlySet<string> = new Set([
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer-1',
  'county-treasurer-2',
  'county-executive',
  'county-comptroller',
]);

function designatingSignersOf(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.templateKey.startsWith('nyc-borough-president-')) {
    return BOROUGH_PRESIDENT_SIGNERS;
  }
  if (office.templateKey.startsWith('nyc-district-attorney-')) {
    return computed({ kind: 'fixed', count: 4000 }, DESIGNATING_CITY_COUNTY);
  }
  if (
    office.jurisdictionKind !== 'county' ||
    !COUNTYWIDE_KEYS.has(office.templateKey) ||
    office.population === null
  ) {
    return null;
  }
  if (office.population > 250_000) {
    return computed({ kind: 'fixed', count: 2000 }, DESIGNATING_LARGE_COUNTY);
  }
  return office.population > 25_000
    ? computed({ kind: 'fixed', count: 1000 }, DESIGNATING_MIDDLE_COUNTY)
    : computed({ kind: 'fixed', count: 500 }, DESIGNATING_SMALL_COUNTY);
}

function independentSignersOf(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.templateKey.startsWith('nyc-borough-president-')) {
    return BOROUGH_PRESIDENT_SIGNERS;
  }
  if (office.templateKey.startsWith('nyc-district-attorney-')) {
    return computed({ kind: 'fixed', count: 4000 }, INDEPENDENT_CITY_COUNTY);
  }
  if (office.jurisdictionKind === 'county') {
    return computed({ kind: 'fixed', count: 1500 }, INDEPENDENT_COUNTY);
  }
  return null;
}

const AS_ERIE_2025 =
  'as the Erie County Board of Elections’ 2025 State and Local Political Calendar states the date';
const AS_ERIE_2026 =
  'as the Erie County Board of Elections’ 2026 State and Local Political Calendar states the dates';

const PRIMARY_DAY = cite(
  `N.Y. Election Law § 8-100(1)(a), ${AS_ERIE_2025}`,
  ERIE_2025,
  'June 24 POLLS OPEN 6:00 am - 9:00 pm Election Law §8-100(1)(a), (2)',
);
const GENERAL_DAY = cite(
  `N.Y. Election Law § 8-100(1)(c), ${AS_ERIE_2025}`,
  ERIE_2025,
  'November 4 POLLS OPEN 6:00 am - 9:00 pm Election Law §8-100(1)(c), (2)',
);
const DESIGNATING_SIGNING = cite(
  `N.Y. Election Law § 6-134(4), ${AS_ERIE_2025}`,
  ERIE_2025,
  'Feb 25 First day for signing designating petitions. §6-134(4)',
);
const DESIGNATING_FILING = cite(
  `N.Y. Election Law § 6-158(1), ${AS_ERIE_2025}`,
  ERIE_2025,
  'Mar 31 - Apr 3 Dates for filing designating petitions. §6-158(1)',
);
/** The 2026 filing period, which ended on the twelfth Monday before the primary. */
const DESIGNATING_FILING_2026 = cite(
  `N.Y. Election Law § 6-158, as amended for 2026, ${AS_ERIE_2026}`,
  ERIE_2026,
  'Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1)',
  '2026-01-01',
  '2026-12-31',
);
const DESIGNATING_DECLINE = cite(
  `N.Y. Election Law § 6-158(2), ${AS_ERIE_2025}`,
  ERIE_2025,
  'Apr 7 Last day to accept or decline a designation. §6-158(2)',
);
const OTB_SIGNING = cite(
  `N.Y. Election Law § 6-164, ${AS_ERIE_2025}`,
  ERIE_2025,
  'Mar 18 First day for signing OTB petitions. §6-164',
);
const OTB_FILING = cite(
  `N.Y. Election Law § 6-158(4), ${AS_ERIE_2025}`,
  ERIE_2025,
  'Apr 10 Last day to file OTB petitions. §6-158(4)',
);
const INDEPENDENT_SIGNING = cite(
  `N.Y. Election Law § 6-138(4), ${AS_ERIE_2025}`,
  ERIE_2025,
  'Apr 15 First day for signing independent nominating petitions. §6-138(4)',
);
const INDEPENDENT_FILING = cite(
  `N.Y. Election Law § 6-158(9), ${AS_ERIE_2025}`,
  ERIE_2025,
  'May 20-27 Dates for filing independent nominating petitions. §6-158(9)',
);
const INDEPENDENT_DECLINE = cite(
  `N.Y. Election Law § 6-158(11), ${AS_ERIE_2025}`,
  ERIE_2025,
  'May 30 Last day to accept or decline a nomination. §6-158(11)',
);
// The county calendar provides historical examples only. Future contests
// must show the relative statutory rules, not purported dates from 2025.
const REGULAR = {
  primary: electionLaw(
    '8-100',
    '(1)(a)',
    'A primary election shall be held on the fourth Tuesday in June before every general election unless otherwise changed by an act of the legislature.',
  ),
  general: electionLaw(
    '8-100',
    '(1)(c)',
    'The general election shall be held annually on the Tuesday next succeeding the first Monday in November.',
  ),
  designating: electionLaw(
    '6-158',
    '(1)',
    'A designating petition shall be filed not earlier than the thirteenth Monday before, and not later than the twelfth Thursday preceding the primary election.',
  ),
  signing: electionLaw(
    '6-134',
    '(4)',
    'A signature made earlier than thirty-seven days before the last day to file designating petitions for the primary election shall not be counted.',
  ),
  decline: electionLaw(
    '6-158',
    '(2)',
    'A certificate of acceptance or declination of a designation shall be filed not later than the fourth day after the last day to file such designation.',
  ),
  independent: electionLaw(
    '6-158',
    '(9)',
    'A petition for an independent nomination for an office to be filled at the time of a general election shall be filed not earlier than twenty-four weeks and not later than twenty-three weeks preceding such election.',
  ),
  independentSigning: electionLaw(
    '6-138',
    '(4)',
    'A signature made earlier than six weeks prior to the last day to file independent petitions shall not be counted.',
  ),
  independentDecline: electionLaw(
    '6-158',
    '(11)',
    'A certificate of acceptance or declination of an independent nomination for an office to be filled at the time of a general election shall be filed not later than the third day after the twenty-third Tuesday preceding such election except that a candidate who files such a certificate of acceptance for an office for which there have been filed certificates or petitions designating more than one candidate for the nomination of any party, may thereafter file a certificate of declination not later than the third day after the primary election.',
  ),
};
const ODD_YEAR_CITY_OFFICERS = cite(
  'N.Y. Const. art. XIII, § 8',
  CONSTITUTION,
  'All elections of city officers, including supervisors, elected in any city or part of a city, and of county officers elected in any county wholly included in a city, except to fill vacancies, shall be held on the Tuesday succeeding the first Monday in November in an odd-numbered year, and the term of every such officer shall expire at the end of an odd-numbered year.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ny counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`ny counties: unknown ${kind} ${id}`);
  }
}

/** The June primary: the fourth Tuesday of June (Election Law § 8-100(1)(a)). */
export function junePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

/**
 * The years of New York City's borough presidents and district attorneys, from the Board of
 * Elections in the City of New York's contest lists (each office also on the list four years
 * earlier), keyed by template key.
 */
const NYC_CYCLES: ReadonlyMap<string, KeyCycleLike> = (() => {
  const list2025 = (office: string) =>
    cite(
      'Board of Elections in the City of New York, General Election 2025 contest list',
      NYC_2025,
      `${office}, # to be elected: 1`,
    );
  const list2023 = (office: string) =>
    cite(
      'Board of Elections in the City of New York, General Election 2023 contest list',
      NYC_2023,
      `${office}, # to be elected: 1`,
    );
  const entries: [string, KeyCycleLike][] = [
    ['bronx', 'Bronx'],
    ['kings', 'Kings'],
    ['new-york', 'New York'],
    ['queens', 'Queens'],
    ['richmond', 'Richmond'],
  ].map(([slug, county]) => [
    `nyc-borough-president-${String(slug)}`,
    { first: 2025, every: 4, citation: list2025(`Borough President - ${String(county)}`) },
  ]);
  entries.push(
    [
      'nyc-district-attorney-new-york',
      { first: 2025, every: 4, citation: list2025('District Attorney - New York') },
    ],
    [
      'nyc-district-attorney-kings',
      { first: 2025, every: 4, citation: list2025('District Attorney - Kings') },
    ],
    [
      'nyc-district-attorney-bronx',
      { first: 2023, every: 4, citation: list2023('District Attorney - Bronx') },
    ],
    [
      'nyc-district-attorney-queens',
      { first: 2023, every: 4, citation: list2023('District Attorney - Queens') },
    ],
    [
      'nyc-district-attorney-richmond',
      { first: 2023, every: 4, citation: list2023('District Attorney - Richmond') },
    ],
  );
  return new Map(entries);
})();

/**
 * Whether an office on the even-year schedule is elected in `year`. Before 2025 the cycle's years
 * stand. From 2025 an official serving on January 1, 2025 completes the term, and one elected in an
 * odd year after that serves as if elected the year before (S.3505-B of 2023, § 5), so after an odd
 * year from 2025 the next election is one year earlier than the cycle gives, and every later one is
 * in an even year.
 */
export function evenYearActElects(cycle: KeyCycleLike, year: number): boolean {
  if (!Number.isInteger(cycle.every) || cycle.every < 1 || !Number.isInteger(year)) {
    return false;
  }
  if (year < EVEN_YEAR_FROM || cycle.every === 1) {
    return inCycle(cycle, year);
  }
  // The cycle's last year before 2025, then step forward under the act.
  let y = cycle.first - Math.ceil((cycle.first - (EVEN_YEAR_FROM - 1)) / cycle.every) * cycle.every;
  while (y < year) {
    y = y >= EVEN_YEAR_FROM && y % 2 === 1 ? y - 1 + cycle.every : y + cycle.every;
  }
  return y === year;
}

function electedIn(office: OfficeRef, year: number): boolean {
  switch (office.schedule) {
    case NY_COUNTY_CONSTITUTIONAL: {
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && inCycle(cycle, year);
    }
    case NY_COUNTY_EVEN_YEAR: {
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && evenYearActElects(cycle, year);
    }
    case NY_COUNTY_NYC: {
      if (year % 2 === 0) {
        return false;
      }
      const cycle = cycleOf(office, NYC_CYCLES.get(office.templateKey));
      return cycle !== undefined && inCycle(cycle, year);
    }
    default:
      return false;
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(
    office.schedule,
    [NY_COUNTY_CONSTITUTIONAL, NY_COUNTY_EVEN_YEAR, NY_COUNTY_NYC],
    'schedule',
  );
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = junePrimary(year);
  const general =
    office.schedule === NY_COUNTY_NYC
      ? ODD_YEAR_CITY_OFFICERS
      : primary >= REGULAR_FROM
        ? REGULAR.general
        : GENERAL_DAY;
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: primary >= REGULAR_FROM ? REGULAR.primary : PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

const COUNTY_OFFICES = new Map([
  ['sheriff', 'sheriff'],
  ['district-attorney', 'district-attorney'],
  ['county-clerk', 'county-clerk'],
  ['county-treasurer-1', 'county-treasurer'],
  ['county-treasurer-2', 'county-treasurer'],
  ['county-executive', 'county-executive'],
  ['county-comptroller', 'county-row-other'],
  ['county-legislature', 'county-commission'],
]);

function countyBoard(office: OfficeRef, contest: ContestRef): TrackOut['whereToFile'] {
  if (
    office.jurisdictionKind === 'city' &&
    office.schedule === NY_COUNTY_NYC &&
    NYC_CYCLES.has(office.templateKey) &&
    office.officeTypeId ===
      (office.templateKey.startsWith('nyc-district-attorney-')
        ? 'district-attorney'
        : 'county-executive')
  )
    return petitionBoard(office, contest, 'nyc');
  if (
    office.jurisdictionKind === 'county' &&
    (office.schedule === NY_COUNTY_CONSTITUTIONAL || office.schedule === NY_COUNTY_EVEN_YEAR) &&
    COUNTY_OFFICES.get(office.templateKey) === office.officeTypeId
  )
    return petitionBoard(office, contest, 'county');
  return null;
}

/** The last day to file designating petitions: the Thursday after the thirteenth Monday before the primary, or in 2026 the twelfth Monday. */
function designatingDue(year: number, primary: IsoDate): Computed<IsoDate> {
  return year === TWELFTH_MONDAY_YEAR
    ? computed(addDays(primary, -78), DESIGNATING_FILING_2026)
    : computed(
        addDays(primary, -82),
        primary >= REGULAR_FROM ? REGULAR.designating : DESIGNATING_FILING,
      );
}

/**
 * The designating petition: signed from the seventeenth Tuesday before the primary, filed from the
 * thirteenth Monday before it to the Thursday after (in 2026 to the twelfth Monday), declined by the
 * fourth day after the last day to file. The petition is the filing, so it is due when filing closes.
 */
function designatingTrack(
  office: OfficeRef,
  year: number,
  primary: IsoDate,
  signatures: Computed<SignatureRule> | null,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const due = designatingDue(year, primary);
  return {
    track: 'party_primary',
    opensOn: computed(addDays(primary, -85), due.citation),
    closesOn: due,
    closesTime: petitionClosingHour(office, 'party_primary', primary),
    petitionOpens: computed(
      addDays(primary, -119),
      primary >= REGULAR_FROM ? REGULAR.signing : DESIGNATING_SIGNING,
    ),
    petitionDue: due,
    // Petition-only filing; New York Election Law charges no filing fee.
    fee: computed({ kind: 'none' }, due.citation),
    // Election Law § 6-136 caps the count by the office and the county; the section's text was not
    // readable, so the count is not given, except a borough president's (Charter § 1057-b).
    signatures,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: computed(
      addDays(due.value, 4),
      primary >= REGULAR_FROM ? REGULAR.decline : DESIGNATING_DECLINE,
    ),
  };
}

/**
 * The opportunity-to-ballot petition, the primary's write-in route: signed from the sixteenth day
 * before the last day to file designating petitions, filed by the eleventh Thursday before the
 * primary.
 */
function opportunityTrack(
  office: OfficeRef,
  year: number,
  primary: IsoDate,
  signatures: Computed<SignatureRule> | null,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const due = computed(
    addDays(primary, -75),
    primary >= REGULAR_FROM ? OPPORTUNITY_DUE : OTB_FILING,
  );
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: due,
    closesTime: petitionClosingHour(office, 'write_in', primary),
    petitionOpens: computed(
      addDays(designatingDue(year, primary).value, -16),
      primary >= REGULAR_FROM ? OPPORTUNITY_SIGNING : OTB_SIGNING,
    ),
    petitionDue: due,
    fee: computed({ kind: 'none' }, due.citation),
    signatures,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

/**
 * The independent nominating petition: signed from the tenth Tuesday before the primary, filed
 * from the fifth to the fourth Tuesday before it, declined by the third day after.
 */
function independentTrack(
  office: OfficeRef,
  primary: IsoDate,
  signatures: Computed<SignatureRule> | null,
  whereToFile: TrackOut['whereToFile'],
): TrackOut {
  const due = computed(
    addDays(primary, -28),
    primary >= REGULAR_FROM ? REGULAR.independent : INDEPENDENT_FILING,
  );
  return {
    track: 'independent',
    opensOn: computed(addDays(primary, -35), due.citation),
    closesOn: due,
    closesTime: petitionClosingHour(office, 'independent', primary),
    petitionOpens: computed(
      addDays(primary, -70),
      primary >= REGULAR_FROM ? REGULAR.independentSigning : INDEPENDENT_SIGNING,
    ),
    petitionDue: due,
    fee: computed({ kind: 'none' }, due.citation),
    // Five per cent of the last gubernatorial vote in the political unit: a base no signature
    // rule kind expresses, so the count is not given, except a borough president's (Charter
    // § 1057-b).
    signatures,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: computed(
      addDays(due.value, 3),
      primary >= REGULAR_FROM ? REGULAR.independentDecline : INDEPENDENT_DECLINE,
    ),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, [NY_COUNTY_PARTISAN], 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const primary = junePrimary(year);
  const board = countyBoard(office, contest);
  if (contest.kind === 'primary') {
    return [
      designatingTrack(office, year, primary, designatingSignersOf(office), board),
      opportunityTrack(office, year, primary, designatingSignersOf(office), board),
    ];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, primary, independentSignersOf(office), board)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and form
// kinds. The designating petition and the independent nominating petition are each the filing, so
// the signature step keeps its petition_due anchor; the notes quote the rule that sets each date.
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

function runPlanFor(filer: TrackKind, on: IsoDate): RunPlanTemplate {
  const regular = on >= REGULAR_FROM;
  const party = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: regular ? REGULAR_FROM : SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(
          regular
            ? party
              ? REGULAR.signing
              : REGULAR.independentSigning
            : party
              ? DESIGNATING_SIGNING
              : INDEPENDENT_SIGNING,
        ),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(
          regular
            ? party
              ? REGULAR.designating
              : REGULAR.independent
            : party
              ? DESIGNATING_FILING
              : INDEPENDENT_FILING,
        ),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const NY_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !(NY_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  if (filer === 'write_in') return opportunityPlan(on);
  return FILER_TRACKS.has(filer) ? runPlanFor(filer, on) : null;
}

export const nyCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NY_COUNTY_CONSTITUTIONAL, NY_COUNTY_EVEN_YEAR, NY_COUNTY_NYC],
  trackSets: [NY_COUNTY_PARTISAN],
  runPlanOfficeTypes: NY_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => nyGeneralCertification(contest),
  runPlan,
};

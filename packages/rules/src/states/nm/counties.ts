// New Mexico's counties family part (D-950): the contests, filing tracks, certification and run
// plans of the county officers and district attorneys, nominated at the June primary and elected at
// the November general election of even-numbered years.
//
// - nm_county_row: the clerk, treasurer, assessor and sheriff, each elected for four years
//   (N.M. Const. art. X, § 2(A)) on the cycle the Secretary of State's 2026 General Election
//   Proclamation gives county by county (ROW_OFFICES_2026); an office it lists is elected in 2026
//   and every four years, an office it does not list in 2028 and every four years.
// - nm_county_commission: the boards of county commissioners and the Los Alamos County Council,
//   part of whose members are elected at every general election (4-38-6(B), art. X, § 2(C)).
// - nm_county_district_attorney: the district attorneys, elected for four years (art. VI, § 24)
//   in 2024 and every four years ("FOURTEEN DISTRICT ATTORNEYS", Santa Fe County's 2024
//   proclamation), and McKinley County's division in 2026 to fill the unexpired term (the amended
//   2026 proclamation).
// - nm_county_partisan: the declaration of candidacy on the second Tuesday of March (1-8-26(B)),
//   the district attorneys' primary write-in declaration (1-8-36.1), and the independent and
//   write-in declarations on the twenty-third day after the primary (1-8-52(A), 1-8-66(A)).
import type { StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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
import { PETITION_OFFICE_NO_FEE, PRIMARY_WRITE_IN_PETITION } from './statewide.ts';

export const NM_COUNTY_ROW = 'nm_county_row';
export const NM_COUNTY_COMMISSION = 'nm_county_commission';
export const NM_COUNTY_DISTRICT_ATTORNEY = 'nm_county_district_attorney';
export const NM_COUNTY_PARTISAN = 'nm_county_partisan';

const STATE = 'NM';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2020-01-01';

/**
 * Laws 2023, ch. 39 repealed the county filing fee of 1-8-41 and gave county candidates the fee or
 * a petition (1-8-21(C)), and set the petition counts of 1-8-33, 1-8-51 and 1-8-66 as the code now
 * prints them. No county contest falls between the 2022 general and the 2024 primary, so the text
 * before it governs contests through 2023 and the text after it contests from 2024.
 */
const CH_39_FROM: IsoDate = '2024-01-01';
const BEFORE_CH_39: IsoDate = '2023-12-31';

const CH1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
const CONSTITUTION =
  'https://www.sos.nm.gov/wp-content/uploads/2025/01/NM_Constitution_-2025-for-SOS.pdf';
const PROCLAMATION_2026 =
  'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-General-Election-Proclamation-English.pdf';
const PROCLAMATION_2026_AMENDED =
  'https://www.sos.nm.gov/wp-content/uploads/2026/03/IT-0161-19CB5F3FB25-27F10A20F2961D13C1-2026-General-Election-Proclamation_English_Amended-Signed.pdf';
const SANTA_FE_PROCLAMATION_2024 =
  'https://www.santafecountynm.gov/uploads/documents/2024_Proclamation_English.pdf';
const SANTA_FE_GUIDE_2020 =
  'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf';

function cite(
  citation: string,
  quote: string,
  sourceUrl = CH1,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  'NMSA 1978, § 1-8-11',
  'A primary election shall be held in each county in this state on the first Tuesday after the first Monday in June of each even-numbered year.',
);
const GENERAL_DAY = cite(
  'N.M. Const. art. XX, § 6',
  'General elections shall be held in the state on the Tuesday after the first Monday in November in each even-numbered year.',
  CONSTITUTION,
);

/**
 * The parties whose primaries each year's publication names: the 2020 Candidate Information Guide,
 * Santa Fe County's 2024 proclamation and the 2026 proclamation. A year with no publication read
 * (2022) has no primary contest here (not known yet); a later year takes 2026's list until a newer
 * one is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2020, ['democratic', 'libertarian', 'republican']],
  [2024, ['democratic', 'libertarian', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

export const PRIMARY_PARTY_SOURCES: ReadonlyMap<number, Citation> = new Map([
  [
    2020,
    cite(
      '2020 Primary Election Candidate Information Guide, General Eligibility Requirements for All Offices',
      'The three major political parties are the New Mexico Democratic Party, the New Mexico Republican Party and the Libertarian Party of New Mexico.',
      SANTA_FE_GUIDE_2020,
      SERVED_FROM,
      '2020-12-31',
    ),
  ],
  [
    2024,
    cite(
      'Santa Fe County Clerk, 2024 General Election Proclamation',
      'That the Primary Election shall be applicable to the following political parties: the Democratic Party, the Republican Party, and the Libertarian Party to nominate candidates for the following offices:',
      SANTA_FE_PROCLAMATION_2024,
      '2024-01-01',
      '2024-12-31',
    ),
  ],
  [
    2026,
    cite(
      '2026 General Election Proclamation',
      'That the Primary Election shall be applicable to the Democratic Party and the Republican Party to nominate candidates for the following offices:',
      PROCLAMATION_2026,
      '2026-01-01',
    ),
  ],
]);

function partiesOf(year: number): readonly string[] {
  if (year > LAST_LISTED_YEAR) {
    return PRIMARY_PARTIES.get(LAST_LISTED_YEAR) ?? [];
  }
  return PRIMARY_PARTIES.get(year) ?? [];
}

/** The row offices of nm_county_row, by template key. */
const ROW_KEYS: ReadonlySet<string> = new Set([
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'sheriff',
]);

/**
 * The row offices the 2026 General Election Proclamation lists, by county GEOID: every county lists
 * its sheriff and assessor except Eddy County (assessor and clerk) and Lincoln County (clerk and
 * treasurer). Los Alamos County elects no treasurer (the fragment gives it none).
 */
const DEFAULT_2026: ReadonlySet<string> = new Set(['county-assessor', 'sheriff']);
const ROW_OFFICES_2026_EXCEPTIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['35015', new Set(['county-assessor', 'county-clerk'])],
  ['35027', new Set(['county-clerk', 'county-treasurer'])],
]);
const COUNTY_GEOIDS: ReadonlySet<string> = new Set(
  [
    1, 3, 5, 6, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 28, 29, 31, 33, 35, 37, 39, 41, 43, 45,
    47, 49, 51, 53, 55, 57, 59, 61,
  ].map((n) => `35${String(n).padStart(3, '0')}`),
);

/** The proclamation's county blocks that place each row office's cycle (its 2026 list). */
export const ROW_CYCLE_SOURCES: ReadonlyMap<string, Citation> = new Map([
  [
    'default',
    cite(
      'N.M. Const. art. X, § 2(A); 2026 General Election Proclamation, Bernalillo County',
      'BERNALILLO COUNTY ONE COUNTY SHERIFF ONE COUNTY ASSESSOR',
      PROCLAMATION_2026,
    ),
  ],
  [
    '35015',
    cite(
      'N.M. Const. art. X, § 2(A); 2026 General Election Proclamation, Eddy County',
      'ONE COUNTY ASSESSOR ONE COUNTY CLERK',
      PROCLAMATION_2026,
    ),
  ],
  [
    '35027',
    cite(
      'N.M. Const. art. X, § 2(A); 2026 General Election Proclamation, Lincoln County',
      'ONE COUNTY CLERK ONE COUNTY TREASURER',
      PROCLAMATION_2026,
    ),
  ],
]);

/** The year (mod 4) a row office is elected in: 2026's for an office the proclamation lists. */
function rowOfficeElectedIn(office: OfficeRef, year: number): boolean {
  const geoid = office.countyGeoid;
  if (geoid === null || !COUNTY_GEOIDS.has(geoid) || !ROW_KEYS.has(office.templateKey)) {
    return false;
  }
  const listed = (ROW_OFFICES_2026_EXCEPTIONS.get(geoid) ?? DEFAULT_2026).has(office.templateKey);
  const anchor = listed ? 2026 : 2028;
  return (((year - anchor) % 4) + 4) % 4 === 0;
}

/** The district attorneys' keys (the eleventh district's two divisions included). */
const DA_KEY = /^district-attorney-(?:[1-9]|1[0-3]|11-[12])$/;
/** McKinley County's division, elected in 2026 for the rest of the term (the amended proclamation). */
const MCKINLEY_DA = 'district-attorney-11-2';
export const DA_CYCLE_SOURCE = cite(
  'N.M. Const. art. VI, § 24; Santa Fe County Clerk, 2024 General Election Proclamation',
  'FOURTEEN DISTRICT ATTORNEYS (Santa Fe seats only) District 1 FOUR-YEAR TERM',
  SANTA_FE_PROCLAMATION_2024,
);
export const MCKINLEY_DA_2026 = cite(
  'NMSA 1978, § 1-8-16; 2026 General Election Proclamation, amended',
  'ONE DISTRICT ATTORNEY District 11 Division 2 (McKinley) TO FELL UNEXPIRED TERM',
  PROCLAMATION_2026_AMENDED,
  '2026-01-01',
  '2026-12-31',
);

function daElectedIn(office: OfficeRef, year: number): boolean {
  if (!DA_KEY.test(office.templateKey)) {
    return false;
  }
  return year % 4 === 0 || (year === 2026 && office.templateKey === MCKINLEY_DA);
}

function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  switch (office.schedule) {
    case NM_COUNTY_ROW:
      return rowOfficeElectedIn(office, year);
    case NM_COUNTY_COMMISSION:
      // Part of every board is elected at each general election (4-38-6(B); art. X, § 2(C)).
      return true;
    case NM_COUNTY_DISTRICT_ATTORNEY:
      return daElectedIn(office, year);
    default:
      return false;
  }
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nm counties: no rules for ${String(year)}`);
  }
}

/** The first Tuesday after the first Monday in June (1-8-11). */
export function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

// The filing papers.
const FILING_DAY = cite(
  'NMSA 1978, § 1-8-26(B)',
  'B. Declarations of candidacy for any other office to be nominated in the primary election shall be filed with the proper filing officer on the second Tuesday of March of each even-numbered year between the hours of 9:00 a.m. and 5:00 p.m.',
);
const FILING_OFFICER = cite(
  'NMSA 1978, § 1-1-5.9(C)',
  'C. declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const WITHDRAWAL = cite(
  'NMSA 1978, § 1-8-44',
  'A candidate seeking to withdraw from a primary election shall withdraw no later than the first Tuesday in April before that primary election by filing a signed and notarized statement of withdrawal with the proper filing officer.',
);
const GENERAL_WITHDRAWAL = cite(
  'NMSA 1978, § 1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election:",
);
const COUNTY_FEE_OR_PETITION = cite(
  'NMSA 1978, § 1-8-21(C)',
  'C. Candidates for any county office listed in the proclamation issued pursuant to Section 1-8-13 NMSA 1978 shall have their names placed on the primary election ballot by filing declarations of candidacy and paying a fifty-dollar ($50.00) filing fee or filing a nominating petition containing no fewer than ten signatures for offices elected by district or twenty signatures for offices elected countywide at the time of filing declarations of candidacy with the proper filing officer.',
  CH1,
  CH_39_FROM,
);
const COUNTY_FEE_BEFORE_CH_39 = cite(
  'NMSA 1978, § 1-8-41 (repealed by Laws 2023, ch. 39), as the 2020 Candidate Information Guide states it',
  'The filing fee in the primary election for any county office shall be fifty dollars ($50.00), which shall be paid at the time of the filing of the declaration of candidacy for nomination by a political party.',
  SANTA_FE_GUIDE_2020,
  SERVED_FROM,
  BEFORE_CH_39,
);
const DA_PETITION = cite(
  'NMSA 1978, § 1-8-33(C)',
  "(1) for the public education commission, two percent of the total vote of the candidate's party in the district; for judicial candidates, two percent of the total vote of the candidate's party in the district or division; and for all other candidates, three percent of the total vote of the candidate's party in the district; or",
  CH1,
  CH_39_FROM,
);
const PETITION_WITH_DECLARATION = cite(
  'NMSA 1978, § 1-8-30(B)',
  'B. In making a declaration of candidacy, the candidate at the same time shall file a nominating petition, which shall be on the form prescribed by law.',
);
const DA_WRITE_IN_PRIMARY = cite(
  'NMSA 1978, § 1-8-36.1(C)',
  'Such declaration of intent shall be filed between 9:00 a.m. and 5:00 p.m. on the third Tuesday in March.',
);
const INDEPENDENT_DAY = cite(
  'NMSA 1978, § 1-8-52(A)',
  'A. Declarations of independent candidacy and nominating petitions shall be filed with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day following the primary election of each even-numbered year',
);
const INDEPENDENT_PETITION = cite(
  'NMSA 1978, § 1-8-51(A), (E)',
  'E. Nominating petitions for an independent candidate for a member of the legislature, district judge, district attorney or county office shall be signed by a number of voters equal to at least two percent of the total number of votes cast in the district, division or county, as the case may be;',
  CH1,
  CH_39_FROM,
);
const WRITE_IN_GENERAL = cite(
  'NMSA 1978, § 1-8-66(A)',
  'A. A person desiring to be a write-in candidate in a general election shall file with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third day after the primary election a declaration of intent to be a write-in candidate, accompanied by a petition signed by a number of voters equal to at least one percent of the total number of votes cast in the area sought to be represented as were cast for governor at the last preceding general election at which a governor was elected.',
);
const WRITE_IN_GENERAL_PETITION = { ...WRITE_IN_GENERAL, validFrom: CH_39_FROM };

const FIVE_PM = '17:00';
const COUNTY_CLERK = 'the county clerk of the county in which the candidate resides';

/** The district-elected offices whose petition in lieu of the fee takes ten signatures (1-8-21(C)). */
function electedByDistrict(office: OfficeRef): boolean {
  return /^county-commission-[a-z-]+$/.test(office.templateKey);
}

/** The countywide offices whose petition in lieu of the fee takes twenty signatures (1-8-21(C)). */
function electedCountywide(office: OfficeRef): boolean {
  return ROW_KEYS.has(office.templateKey) || office.templateKey === 'los-alamos-county-council';
}

function isDistrictAttorney(office: OfficeRef): boolean {
  return office.officeTypeId === 'district-attorney';
}

/** The second Tuesday in March of the contest's year (1-8-26(B)). */
function filingDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 2);
}

type CountyFee = {
  readonly fee: Computed<FeeRule>;
  readonly petition: boolean;
};

const COUNTY_FEES: readonly Versioned<CountyFee>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_CH_39,
    rule: {
      fee: computed({ kind: 'fixed', cents: 5000 }, COUNTY_FEE_BEFORE_CH_39),
      petition: false,
    },
  },
  {
    validFrom: CH_39_FROM,
    validTo: null,
    rule: { fee: computed({ kind: 'fixed', cents: 5000 }, COUNTY_FEE_OR_PETITION), petition: true },
  },
];

function petitionInLieu(office: OfficeRef): TrackOut['alternatives'] {
  const count = electedByDistrict(office) ? 10 : electedCountywide(office) ? 20 : null;
  if (count === null) {
    // A board whose size and districting no source read gives: whether its members are elected by
    // district or countywide is the county's (4-38-3(B)), so the count is not known yet.
    return [];
  }
  return [
    {
      kind: 'petition_in_lieu_of_fee',
      signatures: computed({ kind: 'fixed', count } as const, COUNTY_FEE_OR_PETITION),
    },
  ];
}

function partyTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const day = computed(filingDay(year), FILING_DAY);
  const withdrawal = computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), WITHDRAWAL);
  const common = {
    track: 'party_primary' as const,
    opensOn: day,
    closesOn: day,
    closesTime: computed(FIVE_PM, FILING_DAY),
    petitionOpens: null,
    whereToFile: computed(COUNTY_CLERK, FILING_OFFICER),
    withdrawalDeadline: withdrawal,
  };
  if (isDistrictAttorney(office)) {
    const signatures: Computed<SignatureRule> | null =
      contest.date >= CH_39_FROM
        ? computed({ kind: 'percent_of_votes', percent: 3, base: 'last_governor' }, DA_PETITION)
        : null;
    return {
      ...common,
      // The nominating petition is filed with the declaration on the filing day (1-8-30(B)).
      petitionDue: computed(day.value, PETITION_WITH_DECLARATION),
      fee: contest.date >= CH_39_FROM ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
      signatures,
      alternatives: [],
    };
  }
  const fees = selectVersion(COUNTY_FEES, contest.date);
  return {
    ...common,
    petitionDue: null,
    fee: fees.fee,
    signatures: computed({ kind: 'none' } as const, fees.fee.citation),
    alternatives: fees.petition ? petitionInLieu(office) : [],
  };
}

/** The district attorneys' primary write-in declaration: the third Tuesday in March (1-8-36.1). */
function primaryWriteInTrack(contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const day = computed(nthWeekdayOfMonth(year, 3, TUESDAY, 3), DA_WRITE_IN_PRIMARY);
  const after2023 = contest.date >= CH_39_FROM;
  return {
    track: 'write_in',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FIVE_PM, DA_WRITE_IN_PRIMARY),
    petitionOpens: null,
    petitionDue: after2023 ? day : null,
    fee: after2023 ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures: after2023
      ? computed(
          { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
          PRIMARY_WRITE_IN_PETITION,
        )
      : null,
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, FILING_OFFICER),
    withdrawalDeadline: computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), WITHDRAWAL),
  };
}

/** The twenty-third day after the year's primary: a Thursday from June 25 to July 1. */
function twentyThirdDay(year: number): IsoDate {
  return addDays(primaryDate(year), 23);
}

function independentTrack(contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const day = computed(twentyThirdDay(year), INDEPENDENT_DAY);
  return {
    track: 'independent',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FIVE_PM, INDEPENDENT_DAY),
    petitionOpens: null,
    petitionDue: day,
    fee: contest.date >= CH_39_FROM ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures:
      contest.date >= CH_39_FROM
        ? computed(
            { kind: 'percent_of_votes', percent: 2, base: 'last_governor' },
            INDEPENDENT_PETITION,
          )
        : null,
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, FILING_OFFICER),
    withdrawalDeadline: computed(daysBefore(contest.date, 70), GENERAL_WITHDRAWAL),
  };
}

function generalWriteInTrack(contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const day = computed(twentyThirdDay(year), WRITE_IN_GENERAL);
  return {
    track: 'write_in',
    opensOn: day,
    closesOn: day,
    closesTime: computed(FIVE_PM, WRITE_IN_GENERAL),
    petitionOpens: null,
    petitionDue: contest.date >= CH_39_FROM ? day : null,
    fee: contest.date >= CH_39_FROM ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures:
      contest.date >= CH_39_FROM
        ? computed(
            { kind: 'percent_of_votes', percent: 1, base: 'last_governor' },
            WRITE_IN_GENERAL_PETITION,
          )
        : null,
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, FILING_OFFICER),
    withdrawalDeadline: computed(daysBefore(contest.date, 70), GENERAL_WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== NM_COUNTY_PARTISAN) {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  if (contest.kind === 'primary') {
    // Write-in candidates are permitted in the primary for district attorneys and not for county
    // offices (1-8-36.1(A)).
    return isDistrictAttorney(office)
      ? [partyTrack(office, contest), primaryWriteInTrack(contest)]
      : [partyTrack(office, contest)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(contest), generalWriteInTrack(contest)];
  }
  return [];
}

const COUNTY_CERTIFICATE = cite(
  'NMSA 1978, § 1-13-13(C)',
  'C. On the thirty-first day after any primary or general election, the secretary of state shall issue to those candidates entitled by law election certificates, or certificate of nomination in the case of the primary election, to all county officers, magistrates and to members of the legislature elected from districts wholly within the county.',
);
const STATE_CANVASS = cite(
  'NMSA 1978, § 1-13-15(A)',
  'A. The state canvassing board shall meet in the state capitol on the third Tuesday after each statewide election and proceed to approve the report of the canvass and declare the results of the election or nomination of each candidate voted upon by the entire state and by the voters of more than one county.',
);

/** The district attorneys elected by the voters of one county: no certificate day the code fixes. */
const SINGLE_COUNTY_DA: ReadonlySet<string> = new Set([
  'district-attorney-2',
  'district-attorney-3',
  'district-attorney-11-1',
  'district-attorney-11-2',
]);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (isDistrictAttorney(office)) {
    if (SINGLE_COUNTY_DA.has(office.templateKey)) {
      return null;
    }
    // The third Tuesday after the election: the election is a Tuesday, so three weeks later.
    return computed(addDays(contest.date, 21), STATE_CANVASS);
  }
  return computed(addDays(contest.date, 31), COUNTY_CERTIFICATE);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds,
// the sections a county candidate reads, and the treasurer the Campaign Reporting Act requires.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite(
    'NMSA 1978, § 1-8-18(A)(2)',
    "(2) residence in the district of the office for which the person is a candidate on the date of the secretary of state's general election proclamation or in the case of a person seeking the office of United States senator or United States representative, residence within New Mexico on the date of the secretary of state's general election proclamation.",
  ),
);
const PARTY_LINE = noteOf(
  cite(
    'NMSA 1978, § 1-8-18(A)(1)',
    "(1) affiliation with that political party on the date of the secretary of state's general election proclamation; and",
  ),
);
const INDEPENDENT_LINE = noteOf(
  cite(
    'NMSA 1978, § 1-8-48(A)',
    'A. Nomination as an independent candidate shall be made by filing a declaration of independent candidacy and a nominating petition with the proper filing officer.',
  ),
);
// The petitions are filed with the declaration on the filing day, so the step anchors to it.
const PARTY_PETITION = noteOf(PETITION_WITH_DECLARATION);
const INDEPENDENT_PETITION_FILED = noteOf(
  cite(
    'NMSA 1978, § 1-8-50(B)',
    'B. In making a declaration of candidacy, the candidate shall file a nominating petition at the same time, which shall be on forms prescribed by law.',
  ),
);
const WRITE_IN_PETITION = noteOf(WRITE_IN_GENERAL);
// 1-19-34(A)(1) requires a treasurer, with no day relative to a track date: no anchor.
const TREASURER = noteOf(
  cite(
    'NMSA 1978, § 1-19-34(A)(1)',
    "(1) a treasurer has been appointed and is constantly maintained; provided, however, that when a duly appointed treasurer is unable for any reason to continue as treasurer, the candidate or committee shall appoint a successor and notify the secretary of state within ten days; and provided further that a candidate may serve as the candidate's own treasurer;",
  ),
);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

type Filer = 'party_primary' | 'independent' | 'write_in';

function runPlanFor(filer: Filer, on: IsoDate): RunPlanTemplate {
  const line =
    filer === 'party_primary' ? PARTY_LINE : filer === 'independent' ? INDEPENDENT_LINE : null;
  const petition =
    filer === 'party_primary'
      ? PARTY_PETITION
      : filer === 'independent'
        ? INDEPENDENT_PETITION_FILED
        : WRITE_IN_PETITION;
  const fee = selectVersion(COUNTY_FEES, on).fee.citation;
  const declaration =
    filer === 'party_primary'
      ? FILING_DAY
      : filer === 'independent'
        ? INDEPENDENT_DAY
        : WRITE_IN_GENERAL;
  return {
    state: STATE,
    validFrom: on < CH_39_FROM ? SERVED_FROM : CH_39_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], line),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], petition),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(declaration)),
      step('register_committee', 'always', null, ['finance_registration'], TREASURER),
      step(
        'pay_filing_fee',
        'fee',
        'closes_on',
        [],
        filer === 'party_primary' ? noteOf(fee) : null,
      ),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(FILING_OFFICER)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the offices of its fragment. */
export const NM_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'sheriff',
  'district-attorney',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent' && filer !== 'write_in') ||
    !(NM_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer, on);
}

export const nmCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NM_COUNTY_ROW, NM_COUNTY_COMMISSION, NM_COUNTY_DISTRICT_ATTORNEY],
  trackSets: [NM_COUNTY_PARTISAN],
  runPlanOfficeTypes: NM_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

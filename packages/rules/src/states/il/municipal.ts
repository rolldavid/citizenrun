// Illinois's municipal family part (D-950, D-951): the City of Chicago's nonpartisan election of
// its mayor, clerk, treasurer and alderpersons at the consolidated primary, with a runoff at the
// consolidated election (65 ILCS 20/21-5, 21-22, 21-25; 10 ILCS 5/2A-1.2), and the nomination
// papers of nonpartisan municipal offices filed before the consolidated primary (10 ILCS 5/10-6(4),
// moved 28 days earlier by P.A. 103-600) with their write-in declarations (10 ILCS 5/17-16.1).
// Illinois charges no filing fee and the cited sections state no closing hour, so neither is given.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackOut,
} from '../../types.ts';

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
const ELECTION_CODE = '00100005';
const MUNICIPAL_CODE = '00650005';
const CITIES_AND_VILLAGES_ACT = '00650020';
/** P.A. 102-15, the text of Section 10-6 before P.A. 103-600. */
const PA_102_15 = 'https://ilga.gov/Documents/legislation/publicacts/102/102-0015.htm';

/** The City of Chicago's elections (65 ILCS 20/21-5, 21-22, 21-25). */
export const IL_MUNI_CHICAGO = 'il_muni_chicago';
/** Nomination papers of a nonpartisan municipal office filed before the consolidated primary. */
export const IL_MUNI_NONPARTISAN_PRIMARY = 'il_muni_nonpartisan_primary';

function ilcsUrl(act: string, section: string): string {
  return `${ILCS}${act}0K${section}.htm`;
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
// Contests.

const MAYOR_ELECTION = cite(
  '65 ILCS 20/21-5(a)',
  ilcsUrl(CITIES_AND_VILLAGES_ACT, '21-5'),
  '(a) The mayor of the city of Chicago shall be elected in 1943 and quadrennially thereafter in a nonpartisan election. The candidate receiving a majority of the votes cast for mayor at the consolidated primary election shall be declared mayor. If no candidate receives a majority of the votes, a runoff election shall be held at the consolidated election,',
  '2004-07-30',
);
const ALDERPERSON_YEARS = cite(
  '65 ILCS 20/21-22(a)',
  ilcsUrl(CITIES_AND_VILLAGES_ACT, '21-22'),
  '(a) A general election for alderpersons shall be held in the year 1943 and every 4 years thereafter, at which one alderperson shall be elected from each of the 50 wards provided for by this Article.',
  '2021-06-17',
);
const ALDERPERSON_DAYS = cite(
  '65 ILCS 20/21-25',
  ilcsUrl(CITIES_AND_VILLAGES_ACT, '21-25'),
  'General elections for alderpersons shall be held in the year or years fixed by law for holding the same, on the last Tuesday of February of such year. Any supplementary election for alderpersons held under the provisions of this Article shall be held on the first Tuesday of April next following the holding of such general election of alderpersons.',
  '2021-12-17',
);
const CLERK_AND_TREASURER = cite(
  '65 ILCS 5/3.1-20-5',
  ilcsUrl(MUNICIPAL_CODE, '3.1-20-5'),
  'The city clerk and the city treasurer shall be elected at the same time that the mayor is elected,',
  '1994-08-11',
);
const NONPARTISAN_CITY_ELECTIONS = cite(
  '10 ILCS 5/2A-1.2',
  ilcsUrl(ELECTION_CODE, '2A-1.2'),
  'At the consolidated primary election in the appropriate odd-numbered years, the mayor, clerk, treasurer, and alderpersons shall be elected in municipalities in which candidates for mayor, clerk, treasurer, or alderperson are not permitted by law to be candidates of political parties, subject to runoff elections to be held at the consolidated election as may be required by law,',
  '2021-12-17',
);

/** Chicago's city offices are elected in 1943 and every fourth year after it. */
const CHICAGO_FIRST_YEAR = 1943;
const CHICAGO_EVERY = 4;
const ALDERPERSON_KEY = /alderperson/;

function isChicagoYear(year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= CHICAGO_FIRST_YEAR &&
    (year - CHICAGO_FIRST_YEAR) % CHICAGO_EVERY === 0
  );
}

/** The last Tuesday in February: the consolidated primary (10 ILCS 5/2A-1.1(b)). */
export function consolidatedPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 2, TUESDAY, -1);
}

/** The first Tuesday in April: the consolidated election (10 ILCS 5/2A-1.1(b)). */
export function consolidatedDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

/**
 * The citations of an office's election and runoff, by its template key: the alderpersons' own
 * sections, the mayor's, and for the clerk and the treasurer, who are elected with the mayor, the
 * Election Code's nonpartisan municipal election.
 */
function chicagoCitations(office: OfficeRef): {
  readonly election: Citation;
  readonly runoff: Citation;
} {
  if (ALDERPERSON_KEY.test(office.templateKey)) {
    return { election: ALDERPERSON_YEARS, runoff: ALDERPERSON_DAYS };
  }
  if (office.officeTypeId === 'mayor') {
    return { election: MAYOR_ELECTION, runoff: MAYOR_ELECTION };
  }
  return { election: CLERK_AND_TREASURER, runoff: NONPARTISAN_CITY_ELECTIONS };
}

/**
 * A Chicago office's contests: the nonpartisan election at the consolidated primary, where a
 * majority elects (D-329), and the runoff at the consolidated election, in 1943 and every fourth
 * year after it (10 ILCS 5/2A-1.1(b) fixes the two days).
 */
function chicagoContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isChicagoYear(year)) {
    return [];
  }
  const { election, runoff } = chicagoCitations(office);
  return [
    {
      date: consolidatedPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: election,
      electsOutright: true,
    },
    {
      date: consolidatedDate(year),
      kind: 'general',
      party: null,
      dateCitation: runoff,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case IL_MUNI_CHICAGO:
      return chicagoContests(input.office, input.year);
    default:
      throw new RangeError(`il municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nomination papers (10 ILCS 5/10-6(4)) and write-in declarations (10 ILCS 5/17-16.1).

/** P.A. 103-600 (Section 10-6) took effect 1 July 2024. */
const PA_103_600_FROM = '2024-07-01';

type Window = { readonly from: number; readonly to: number; readonly citation: Citation };

const NONPARTISAN_PAPERS_OLD = cite(
  '10 ILCS 5/10-6(4)',
  PA_102_15,
  '(4) not more than 99 nor less than 92 days before the consolidated primary in the case of municipal offices to be elected on a nonpartisan basis pursuant to law (including without limitation, those municipal offices subject to Articles 4 and 5 of the Municipal Code);',
  '2021-06-17',
  '2024-06-30',
);
const NONPARTISAN_PAPERS = cite(
  '10 ILCS 5/10-6(4)',
  ilcsUrl(ELECTION_CODE, '10-6'),
  '(4) not more than 127 nor less than 120 days before the consolidated primary in the case of municipal offices to be elected on a nonpartisan basis pursuant to law (including, without limitation, those municipal offices subject to Articles 4 and 5 of the Municipal Code);',
  PA_103_600_FROM,
);

const NONPARTISAN_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: NONPARTISAN_PAPERS_OLD.validFrom,
    validTo: NONPARTISAN_PAPERS_OLD.validTo,
    rule: { from: 99, to: 92, citation: NONPARTISAN_PAPERS_OLD },
  },
  {
    validFrom: PA_103_600_FROM,
    validTo: null,
    rule: { from: 127, to: 120, citation: NONPARTISAN_PAPERS },
  },
];

const PAPERS_WITH_LOCAL_OFFICIAL = cite(
  '10 ILCS 5/10-6',
  ilcsUrl(ELECTION_CODE, '10-6'),
  'certificates of nomination and nomination papers for the nomination of candidates for the other offices of political subdivisions to be filled at regular elections other than the general election shall be filed with the local election official of such subdivision:',
  '2021-06-17',
);
const PAPERS_WITH_BOARD = cite(
  '10 ILCS 5/10-6',
  ilcsUrl(ELECTION_CODE, '10-6'),
  "However, where a political subdivision's boundaries are co-extensive with or are entirely within the jurisdiction of a municipal board of election commissioners, the certificates of nomination and nomination papers for candidates for such political subdivision offices shall be filed in the office of such Board.",
  '2021-06-17',
);
const WARD_SIGNATURES = cite(
  '65 ILCS 20/21-28(a)',
  ilcsUrl(CITIES_AND_VILLAGES_ACT, '21-28'),
  '(a) All nominations for alderperson of any ward in the city shall be by petition. Each petition for nomination of a candidate shall be signed by at least 473 legal voters of the ward.',
  '2021-06-17',
);
const CITY_SIGNATURES = cite(
  '65 ILCS 20/21-28(b)',
  ilcsUrl(CITIES_AND_VILLAGES_ACT, '21-28'),
  '(b) All nominations for mayor, city clerk, and city treasurer in the city shall be by petition. Each petition for nomination of a candidate must be signed by at least 12,500 legal voters of the city.',
  '2021-06-17',
);
const ARTICLE_10_CIRCULATION = cite(
  '10 ILCS 5/10-4',
  ilcsUrl(ELECTION_CODE, '10-4'),
  'Except as otherwise provided in this Code, no petition sheet shall be circulated more than 90 days preceding the last day provided in Section 10-6 for the filing of such petition.',
  '2022-01-07',
);
const WRITE_IN = cite(
  '10 ILCS 5/17-16.1',
  ilcsUrl(ELECTION_CODE, '17-16.1'),
  'Except as otherwise provided in this Code, write-in votes shall be counted only for persons who have filed notarized declarations of intent to be write-in candidates with the proper election authority or authorities not later than 61 days prior to the election.',
  '2021-06-17',
);
const WRITE_IN_WHERE = cite(
  '10 ILCS 5/17-16.1',
  ilcsUrl(ELECTION_CODE, '17-16.1'),
  'with the proper election authority or authorities',
  '2021-06-17',
);
// Chicago calls the February contest its Municipal General Election. This calendar
// confirms where to file. It gives 5 p.m. for the late objection exception only.
// The exception depends on an individual ruling and cannot change the shared deadline.
const CHICAGO_WRITE_IN = cite(
  '10 ILCS 5/18-9.1 (Chicago). December 24, 2026 is the ordinary deadline. February 16, 2027 applies only if a Section 10-10 objection to your nominating papers or petitions is sustained after December 24.',
  ilcsUrl(ELECTION_CODE, '18-9.1'),
  "Except as otherwise provided in this Code, write-in votes shall be counted only for persons who have filed notarized declarations of intent to be write-in candidates with the proper election authority or authorities not later than 61 days prior to the election. However, whenever an objection to a candidate's nominating papers or petitions is sustained under Section 10-10 after the 61st day before the election, then write-in votes shall be counted for that candidate if he or she has filed a notarized declaration of intent to be a write-in candidate for that office with the proper election authority or authorities not later than 7 days prior to the election.",
  '2026-06-09',
  '2027-02-23',
);
const CHICAGO_WRITE_IN_WHERE = cite(
  'Chicago Board of Election Commissioners, 2027 Election Information Pamphlet & Calendar, June 9, 2026 (December 24 and February 16 entries)',
  'https://cboeprod.blob.core.usgovcloudapi.net/prod/2026-06/2027%20Election%20Calendar-ADOPTED.pdf',
  'File in the office of the Board of Election Commissioners.',
  '2026-06-09',
  '2027-02-23',
);
const CHICAGO_TYPES = new Map([
  ['chicago-alderpersons', 'city-council'],
  ['chicago-clerk', 'city-officer'],
  ['chicago-treasurer', 'city-officer'],
  ['chicago-mayor', 'mayor'],
]);

/**
 * 10 ILCS 5/1-6(a): a first or last day that falls on a State holiday, a Saturday or a Sunday
 * extends to the next business day.
 */
const NEXT_BUSINESS_DAY = 'next_business_day';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendar of `year` with the holidays of the year after it, for a roll across New Year. */
function rollCalendar(holidays: StateHolidays, year: number) {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

function businessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, NEXT_BUSINESS_DAY, rollCalendar(holidays, yearOf(d)));
}

function isChicago(office: OfficeRef): boolean {
  return office.templateKey.startsWith('chicago-');
}

function signatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (!isChicago(office)) {
    return null;
  }
  return ALDERPERSON_KEY.test(office.templateKey)
    ? computed({ kind: 'fixed', count: 473 }, WARD_SIGNATURES)
    : computed({ kind: 'fixed', count: 12500 }, CITY_SIGNATURES);
}

const PETITION_CLOSING_HOUR = cite(
  '10 ILCS 5/1-4(a)',
  ilcsUrl(ELECTION_CODE, '1-4'),
  'In any case in which this Act prescribes a period of time within which petitions for nomination must be filed, the office in which petitions must be filed shall remain open for the receipt of such petitions until 5:00 P.M. on the last day of the filing period.',
  '2021-06-17',
);

function emptyTrack(
  kind: TrackOut['track'],
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    // Petition-only filing; the Illinois Election Code charges no filing fee.
    fee: computed({ kind: 'none' }, closesOn.citation),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/**
 * The nonpartisan papers are filed 127 to 120 days (99 to 92 before P.A. 103-600) before the
 * consolidated primary; the write-in declaration 61 days before it. Both belong to the election at
 * the consolidated primary; the runoff takes no papers.
 */
function nonpartisanPrimaryTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contest.kind !== 'primary') {
    return [];
  }
  const window = selectVersion(NONPARTISAN_WINDOWS, contest.date);
  const papers = signatures(office);
  const closesOn = computed(
    businessDay(daysBefore(contest.date, window.to), holidays),
    window.citation,
  );
  const nonpartisan: TrackOut = {
    ...emptyTrack('nonpartisan', closesOn),
    opensOn: computed(
      businessDay(daysBefore(contest.date, window.from), holidays),
      window.citation,
    ),
    closesTime: computed('17:00', PETITION_CLOSING_HOUR),
    petitionOpens:
      papers !== null && yearOf(contest.date) >= 2023
        ? computed(daysBefore(closesOn.value, 90), ARTICLE_10_CIRCULATION)
        : null,
    petitionDue: papers === null ? null : closesOn,
    signatures: papers,
    whereToFile: isChicago(office)
      ? computed('the Board of Election Commissioners of the City of Chicago', PAPERS_WITH_BOARD)
      : computed('the local election official', PAPERS_WITH_LOCAL_OFFICIAL),
  };
  // The exact templates identify the nonpartisan offices even where the
  // optional partisan flag is absent. A contradictory flag blocks the override.
  const chicagoCalendar =
    contest.date === '2027-02-23' &&
    contest.party === null &&
    office.state === 'IL' &&
    office.jurisdictionKind === 'city' &&
    office.schedule === IL_MUNI_CHICAGO &&
    office.countyGeoid === '17031' &&
    office.partisan !== true &&
    CHICAGO_TYPES.get(office.templateKey) === office.officeTypeId;
  const writeInCitation = chicagoCalendar ? CHICAGO_WRITE_IN : WRITE_IN;
  const writeIn: TrackOut = {
    ...emptyTrack(
      'write_in',
      computed(businessDay(daysBefore(contest.date, 61), holidays), writeInCitation),
    ),
    signatures: computed({ kind: 'none' }, writeInCitation),
    whereToFile: chicagoCalendar
      ? computed(
          'the Board of Election Commissioners of the City of Chicago',
          CHICAGO_WRITE_IN_WHERE,
        )
      : computed('the proper election authority', WRITE_IN_WHERE),
  };
  return [nonpartisan, writeIn];
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case IL_MUNI_NONPARTISAN_PRIMARY:
      return nonpartisanPrimaryTracks(input.office, input.contest, holidays);
    default:
      throw new RangeError(`il municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the consolidated election's canvass; the consolidated primary's has no day
// the code fixes (10 ILCS 5/7-56), so it gives none.

const CONSOLIDATED_CANVASS = cite(
  '10 ILCS 5/22-17',
  ilcsUrl(ELECTION_CODE, '22-17'),
  '(a) Except as provided in subsection (b), the canvass of votes cast at the consolidated election shall be conducted by the election authority within 21 days after the close of such elections.',
  '2016-06-30',
);

const CONSOLIDATED_CERT_SCHEDULES: ReadonlySet<string> = new Set([
  IL_MUNI_CHICAGO,
  'il_consolidated',
  'il_consolidated_primary',
  'il_township',
]);

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  if (!CONSOLIDATED_CERT_SCHEDULES.has(input.office.schedule) || input.contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(input.contest.date, 21), CONSOLIDATED_CANVASS);
}

/** Illinois's municipal family: Chicago's schedule and the nonpartisan consolidated-primary papers. */
export const ilMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [IL_MUNI_CHICAGO],
  trackSets: [IL_MUNI_NONPARTISAN_PRIMARY],
  // The run plans of the municipal office types stay the state module's.
  runPlanOfficeTypes: [],
  contests,
  filingTracks,
  certificationDate,
  runPlan: () => null,
};

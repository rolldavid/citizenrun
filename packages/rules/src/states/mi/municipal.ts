// Michigan's municipal family part (D-950): townships and charter townships, villages under the
// General Law Village Act, and the home rule cities whose charters or own pages the fragment cites
// (Detroit, Grand Rapids, Warren).
//
// Township officers are elected at the general November election of 1980 and every fourth year
// after it, for four years (MCL 168.358(1), 168.362(1)); each party nominates them at the August
// primary (MCL 168.345). A party's candidate files a nominating petition, or pays $100 in its
// place, with the township clerk by 4 p.m. of the fifteenth Tuesday before the primary
// (MCL 168.349), and may withdraw until 4 p.m. of the third day after (MCL 168.351). A candidate
// without party affiliation files a qualifying petition by 4 p.m. of the 110th day before the
// general (MCL 168.590c(2)). A village elects its officers at the general November election of
// every even year, with no primary (MCL 168.642(5)), from nonpartisan nominating petitions filed
// with the township clerk by 4 p.m. of the fifteenth Tuesday before it (MCL 168.381(4)). A city
// elected at the odd year general election takes nominating petitions by 4 p.m. of the fifteenth
// Tuesday before the odd year primary (MCL 168.644f(1)); a city elected at the general November
// election files on the state's own petition deadline (MCL 168.646a(1)); a city candidate may
// withdraw until 4 p.m. of the third day after (MCL 168.322a). A write-in candidate files a
// declaration of intent by 4 p.m. on the second Friday before the election (MCL 168.737a(1)). A day
// that falls on a Saturday, Sunday or legal holiday moves to the next secular day (MCL 168.13). The
// board of county canvassers concludes its canvass no later than the fourteenth day after the
// election (MCL 168.822(1)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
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
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** Township officers: each party's August primary and the general, 1980 and every fourth year. */
export const MI_MUNI_TOWNSHIP = 'mi_muni_township';
/** Village officers: the general November election of every even year, no primary. */
export const MI_MUNI_VILLAGE = 'mi_muni_village';
/** Detroit's officers: the city primary and general of 2013 and every fourth year after it. */
export const MI_MUNI_DETROIT = 'mi_muni_detroit';
/** Warren's officers: the odd year primary and general of 2023 and every fourth year after it. */
export const MI_MUNI_WARREN = 'mi_muni_warren';
/** Odd-year home rule cities with two-year terms or staggered biennial cycles (MCL 168.642(1)(a)). */
export const MI_MUNI_CITY_ODD_BIENNIAL = 'mi_muni_city_odd_biennial';
/** Odd-year home rule cities on the 2023/2027 four-year cycle (MCL 168.642(1)(a)). */
export const MI_MUNI_CITY_ODD_2023 = 'mi_muni_city_odd_2023';
/** Odd-year home rule cities on the 2025/2029 four-year cycle (MCL 168.642(1)(a)). */
export const MI_MUNI_CITY_ODD_2025 = 'mi_muni_city_odd_2025';
/** Grand Rapids's offices of the presidential election cycle. */
export const MI_MUNI_GR_PRESIDENTIAL = 'mi_muni_gr_presidential';
/** Grand Rapids's offices of the governor election cycle. */
export const MI_MUNI_GR_GUBERNATORIAL = 'mi_muni_gr_gubernatorial';
/** Grand Rapids's offices elected in part at each cycle: every even year. */
export const MI_MUNI_GR_BIENNIAL = 'mi_muni_gr_biennial';

/** A party's nominating petition (or fee), an independent's qualifying petition, a write-in declaration. */
export const MI_MUNI_TOWNSHIP_PARTISAN = 'mi_muni_township_partisan';
/** A village's nonpartisan nominating petition and a write-in declaration. */
export const MI_MUNI_VILLAGE_NONPARTISAN = 'mi_muni_village_nonpartisan';
/** An odd year city's nonpartisan nominating petition for the primary and a write-in declaration. */
export const MI_MUNI_CITY_ODD_NONPARTISAN = 'mi_muni_city_odd_nonpartisan';
/** An even year city's nonpartisan nominating petition for the primary and a write-in declaration. */
export const MI_MUNI_CITY_EVEN_NONPARTISAN = 'mi_muni_city_even_nonpartisan';

/** The parties that nominate at the August primary; the others nominate by caucus or convention. */
export const MI_MUNI_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const MI_MUNI_RUN_PLAN_TYPES = [
  'township-board',
  'township-officer',
  'mayor',
  'city-council',
  'city-officer',
] as const;
const TOWNSHIP_TYPES: ReadonlySet<string> = new Set(['township-board', 'township-officer']);

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const RULES_FROM: IsoDate = '2022-01-01';
const AUGUST = 8;
const FIFTEEN_TUESDAYS = 105;
const QUALIFYING_DAYS_BEFORE = 110;
const SECOND_FRIDAY_BEFORE = 11;
const WITHDRAWAL_DAYS_AFTER = 3;
const CANVASS_DAYS_AFTER = 14;
const FOUR_PM = '16:00';
const TOWNSHIP_FEE_CENTS = 10_000;

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;
const DETROIT_CHARTER =
  'https://devtraining.detroitmi.gov/sites/training.detroitmi/files/2018-05/2_29_2012_CharterDocument_2_1_WITHOUT_COMMENTARY_1.pdf';
const GR_RUN =
  'https://www.grandrapidsmi.gov/departments/clerks-office/elections/running-for-elected-office/';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: RULES_FROM, validTo: null };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const TOWNSHIP_PRIMARY = cite(
  'MCL 168.345',
  MCL('168-345'),
  'A primary of all political parties shall be held in every organized township of this state on the Tuesday succeeding the first Monday in August preceding every general November election, at which time the qualified and registered electors of each political party may vote for party candidates for township offices.',
);
const TOWNSHIP_YEARS = cite(
  'MCL 168.358(1)',
  MCL('168-358'),
  'At the 1980 general November election, there shall be elected by ballot all of the following township officers: (a) A supervisor. (b) A clerk. (c) A treasurer. (d) Two trustees.',
);
const VILLAGE_ELECTION = cite(
  'MCL 168.642(5)',
  MCL('168-642'),
  '(5) A village shall hold its regular election as follows: (a) A village shall hold its regular election for a village office at the general election and the appropriate township clerk shall conduct the election. (b) A village shall not hold a regular primary election.',
);
const DETROIT_GENERAL = cite(
  'Detroit City Charter, sec. 3-105',
  DETROIT_CHARTER,
  'A regular city general election to fill the elective offices of the City shall be held on the Tuesday after the first Monday of November of 2013 and every fourth year thereafter.',
);
const DETROIT_PRIMARY = cite(
  'Detroit City Charter, sec. 3-105',
  DETROIT_CHARTER,
  'A regular city primary election to nominate candidates for city offices shall be held on the Tuesday after the first Monday of August before the general election.',
);
const ODD_YEAR_GENERAL = cite(
  'MCL 168.642(1)(a)',
  MCL('168-642'),
  '(a) A city shall hold its regular election for a city office at the odd year general election.',
);
const ODD_YEAR_PRIMARY = cite(
  'MCL 168.644e',
  MCL('168-644e'),
  'Except as provided in section 642, an officer required to be elected at the odd year general election must be nominated at the odd year primary election.',
);
const GR_PRESIDENTIAL = cite(
  'City of Grand Rapids, Running for Elected Office',
  GR_RUN,
  'Offices to be elected in a Presidential election cycle: Mayor, City Commissioner (1 per ward), Library Commissioners, GRPS School Board (4)',
);
const GR_GUBERNATORIAL = cite(
  'City of Grand Rapids, Running for Elected Office',
  GR_RUN,
  'Offices to be elected in a Governor election cycle: Comptroller, City Commissioner (1 per ward), Library Commissioners, GRPS School Board (5)',
);
const LOCAL_PRIMARY = cite(
  'MCL 168.646a(1)',
  MCL('168-646a'),
  'Except as provided in section 642, the local primary election must be held on the same day as a state or county primary election.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no municipal rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * The August regular election date: the Tuesday after the first Monday in August.
 * Verified on 2026-12-29 that 2025-SB-0691 (proposing a May primary starting in 2028) was
 * presented to the Governor on 2026-12-21 and had not been signed into law; August stands.
 */
export function miMuniPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** A nonpartisan primary and the general of `year`, each with its citation. */
function nonpartisanCycle(
  year: number,
  primary: Citation,
  general: Citation,
): readonly ContestOut[] {
  return [
    contest(miMuniPrimary(year), 'primary', null, primary),
    contest(novemberElectionDay(year), 'general', null, general),
  ];
}

/** Every `every`th year from `first`. */
function inCycle(year: number, first: number, every: number): boolean {
  return mod(year - first, every) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MI_MUNI_TOWNSHIP:
      if (!inCycle(year, 1980, 4)) {
        return [];
      }
      return [
        ...MI_MUNI_PRIMARY_PARTIES.map((party) =>
          contest(miMuniPrimary(year), 'primary', party, TOWNSHIP_PRIMARY),
        ),
        contest(novemberElectionDay(year), 'general', null, TOWNSHIP_YEARS),
      ];
    case MI_MUNI_VILLAGE:
      return inCycle(year, 0, 2)
        ? [contest(novemberElectionDay(year), 'general', null, VILLAGE_ELECTION)]
        : [];
    case MI_MUNI_DETROIT:
      return inCycle(year, 2013, 4) ? nonpartisanCycle(year, DETROIT_PRIMARY, DETROIT_GENERAL) : [];
    case MI_MUNI_WARREN:
    case MI_MUNI_CITY_ODD_2023:
      return inCycle(year, 2023, 4)
        ? nonpartisanCycle(year, ODD_YEAR_PRIMARY, ODD_YEAR_GENERAL)
        : [];
    case MI_MUNI_CITY_ODD_BIENNIAL:
      return inCycle(year, 2023, 2)
        ? nonpartisanCycle(year, ODD_YEAR_PRIMARY, ODD_YEAR_GENERAL)
        : [];
    case MI_MUNI_CITY_ODD_2025:
      return inCycle(year, 2025, 4)
        ? nonpartisanCycle(year, ODD_YEAR_PRIMARY, ODD_YEAR_GENERAL)
        : [];
    case MI_MUNI_GR_PRESIDENTIAL:
      return inCycle(year, 2024, 4) ? nonpartisanCycle(year, LOCAL_PRIMARY, GR_PRESIDENTIAL) : [];
    case MI_MUNI_GR_GUBERNATORIAL:
      return inCycle(year, 2022, 4) ? nonpartisanCycle(year, LOCAL_PRIMARY, GR_GUBERNATORIAL) : [];
    case MI_MUNI_GR_BIENNIAL:
      return inCycle(year, 2022, 2)
        ? nonpartisanCycle(
            year,
            LOCAL_PRIMARY,
            inCycle(year, 2024, 4) ? GR_PRESIDENTIAL : GR_GUBERNATORIAL,
          )
        : [];
    default:
      throw new RangeError(`mi municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const TOWNSHIP_PETITION = cite(
  'MCL 168.349(1)',
  MCL('168-349'),
  'The township clerk shall receive nominating petitions up to 4 p.m. of the fifteenth Tuesday before the August primary.',
);
const TOWNSHIP_FEE = cite(
  'MCL 168.349(2)',
  MCL('168-349'),
  "(2) To obtain the printing of the name of a candidate of a political party under the particular party's heading upon the primary election ballots in the various voting precincts of the township, there may be filed by the candidate, in lieu of filing nominating petitions, a nonrefundable filing fee of $100.00 to be paid to the township clerk.",
);
const TOWNSHIP_WITHDRAWAL = cite(
  'MCL 168.351',
  MCL('168-351'),
  'After the filing of a nominating petition or filing fee by or on behalf of a proposed candidate for a township office, the candidate is not permitted to withdraw unless a written notice of withdrawal is served on the township clerk not later than 4 p.m. of the third day after the last day for filing nominating petitions or a filing fee as provided in this act',
);
const SIGNATURE_TABLE = cite(
  'MCL 168.544f',
  MCL('168-544f'),
  'The number of signatures of qualified and registered electors necessary for nominating petitions under this act, based upon the population of the district involved according to the most recent federal census, is as follows:',
);
const QUALIFYING_NO_FEE = cite(
  'MCL 168.590(2)',
  MCL('168-590'),
  'A person may file a qualifying petition for a partisan office or office of justice of the supreme court. A filing fee shall not be tendered instead of a qualifying petition.',
);
const QUALIFYING_DEADLINE = cite(
  'MCL 168.590c(2)',
  MCL('168-590c'),
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
);
const QUALIFYING_WITHDRAWAL = cite(
  'MCL 168.590c(3)',
  MCL('168-590c'),
  'The notice shall be filed not later than 4 p.m. of the third day after the last day for filing a qualifying petition.',
);
const QUALIFYING_WHERE = cite(
  'MCL 168.590c(1)',
  MCL('168-590c'),
  'A qualifying petition for an office shall be filed with the filing officer authorized to receive a partisan nominating petition or a certificate of nomination for that office.',
);
const QUALIFYING_FLOOR = cite(
  'MCL 168.544f; MCL 168.590b(1)',
  MCL('168-590b'),
  'In any case, at least 15 signatures shall be submitted.',
);
const VILLAGE_PETITION = cite(
  'MCL 168.381(4)',
  MCL('168-381'),
  'Nominating petitions for village offices must be filed with the appropriate township clerk by 4 p.m. on the fifteenth Tuesday before the general November election.',
);
const VILLAGE_WITHDRAWAL = cite(
  'MCL 168.381(4)',
  MCL('168-381'),
  'After a nominating petition is filed for a candidate for a village office, the candidate is not permitted to withdraw unless a written withdrawal notice, signed by the candidate, is filed with the appropriate township clerk not later than 4 p.m. of the third day after the last day for filing the nominating petition.',
);
const ODD_YEAR_PETITION = cite(
  'MCL 168.644f(1)',
  MCL('168-644f'),
  'Except as provided in this section and section 644e, nominating petitions for offices to be filled at the odd year general election must be filed by 4 p.m. on the fifteenth Tuesday before the odd year primary election.',
);
const EVEN_YEAR_PETITION = cite(
  'MCL 168.646a(1)',
  MCL('168-646a'),
  'If a state or county primary is being held on the same day, the last day for local candidates to file nominating petitions is the same as the last date to file petitions for state and county offices.',
);
/** The state petition deadline MCL 168.646a(1) makes an even year city's, which states the hour. */
const STATE_PETITION_HOUR = cite(
  'MCL 168.163(1)',
  MCL('168-163'),
  'The secretary of state and the various county clerks shall receive nominating petitions for filing in accordance with this act up to 4 p.m. of the fifteenth Tuesday before the August primary.',
);
const CITY_WITHDRAWAL = cite(
  'MCL 168.322a',
  MCL('168-322a'),
  "After the filing of a nominating petition or filing fees by or in behalf of a proposed candidate for a city office, the candidate shall not be permitted to withdraw unless a written notice of withdrawal is served on the city clerk not later than 4 o'clock, eastern standard time, in the afternoon of the third day after the last day for filing the petition or filing fee as provided in this act or in local charters",
);
const DETROIT_SIGNATURES = cite(
  'Detroit City Charter, sec. 3-109',
  DETROIT_CHARTER,
  'The candidate’s petition shall be signed by a number of voters of the City equal to not more than one percent (1%) nor less than one-fourth percent (1/4%) of the total number of votes cast in the preceding Regular City General Election for the office which the candidate seeks.',
);
const WRITE_IN = cite(
  'MCL 168.737a(1)',
  MCL('168-737a'),
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
);

/**
 * The rows of MCL 168.544f by population: the partisan petition's least and most signatures. The
 * statewide row is not a township's.
 */
const PARTISAN_ROWS: readonly {
  readonly below: number;
  readonly range: readonly [number, number];
}[] = [
  { below: 10_000, range: [3, 10] },
  { below: 25_000, range: [20, 50] },
  { below: 50_000, range: [50, 100] },
  { below: 75_000, range: [100, 200] },
  { below: 100_000, range: [200, 400] },
  { below: 200_000, range: [300, 500] },
  { below: 500_000, range: [500, 1_000] },
  { below: 1_000_000, range: [1_000, 2_000] },
  { below: 2_000_000, range: [2_000, 4_000] },
  { below: 5_000_000, range: [4_000, 8_000] },
];

/** The rows of MCL 168.544f by population: the nonpartisan petition's least and most signatures. */
const NONPARTISAN_ROWS: readonly {
  readonly below: number;
  readonly range: readonly [number, number];
}[] = [
  { below: 10_000, range: [6, 20] },
  { below: 25_000, range: [40, 100] },
  { below: 50_000, range: [100, 200] },
  { below: 75_000, range: [200, 400] },
  { below: 100_000, range: [400, 800] },
  { below: 200_000, range: [600, 1_000] },
  { below: 500_000, range: [1_000, 2_000] },
  { below: 1_000_000, range: [2_000, 4_000] },
  { below: 2_000_000, range: [4_000, 8_000] },
  { below: 5_000_000, range: [6_200, 12_000] },
];

/**
 * The rows of MCL 168.544f by population: the qualifying petition's least and most signatures
 * for a candidate without party affiliation. Under 10,000 people MCL 168.544f lists 9 to 30 while
 * MCL 168.590b(1) sets a floor of at least 15 signatures (so 15 to 30).
 */
const QUALIFYING_ROWS: readonly {
  readonly below: number;
  readonly range: readonly [number, number];
}[] = [
  { below: 10_000, range: [15, 30] },
  { below: 25_000, range: [60, 150] },
  { below: 50_000, range: [150, 300] },
  { below: 75_000, range: [300, 600] },
  { below: 100_000, range: [600, 1_200] },
  { below: 200_000, range: [900, 1_500] },
  { below: 500_000, range: [1_500, 3_000] },
  { below: 1_000_000, range: [3_000, 6_000] },
  { below: 2_000_000, range: [6_000, 12_000] },
  { below: 5_000_000, range: [12_000, 24_000] },
];

/** The Detroit offices whose petition the charter counts from the office's own last vote. */
const DETROIT_OWN_VOTE_KEYS: ReadonlySet<string> = new Set(['detroit-mayor', 'detroit-clerk']);

/** A day the act fixes, moved off a Saturday, Sunday or legal holiday (MCL 168.13). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

function partisanSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const row = PARTISAN_ROWS.find((candidate) => population < candidate.below);
  return row === undefined
    ? null
    : { value: { kind: 'range', min: row.range[0], max: row.range[1] }, citation: SIGNATURE_TABLE };
}

function qualifyingSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const row = QUALIFYING_ROWS.find((candidate) => population < candidate.below);
  if (row === undefined) {
    return null;
  }
  return {
    value: { kind: 'range', min: row.range[0], max: row.range[1] },
    citation: row.below === 10_000 ? QUALIFYING_FLOOR : SIGNATURE_TABLE,
  };
}

function nonpartisanSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const row = NONPARTISAN_ROWS.find((candidate) => population < candidate.below);
  return row === undefined
    ? null
    : { value: { kind: 'range', min: row.range[0], max: row.range[1] }, citation: SIGNATURE_TABLE };
}

/** A filing due by 4 p.m. on a day before the contest, with its withdrawal day. */
function petitionTrack(input: {
  readonly track: TrackKind;
  readonly closesOn: IsoDate;
  readonly deadline: Citation;
  /** The text that states the closing hour, when the deadline's own does not. */
  readonly hour?: Citation;
  readonly withdrawal: Citation;
  readonly whereToFile: string;
  readonly whereCitation: Citation;
  readonly fee: Computed<FeeRule> | null;
  readonly signatures: Computed<SignatureRule> | null;
  readonly alternatives: TrackOut['alternatives'];
  readonly holidays: StateHolidays;
}): TrackOut {
  return {
    track: input.track,
    opensOn: openingNotSet(input.deadline, '2026-12-24', [input.deadline.citation]),
    closesOn: { value: input.closesOn, citation: input.deadline },
    closesTime: { value: FOUR_PM, citation: input.hour ?? input.deadline },
    petitionOpens: null,
    petitionDue: null,
    fee: input.fee,
    signatures: input.signatures,
    alternatives: input.alternatives,
    whereToFile: { value: input.whereToFile, citation: input.whereCitation },
    withdrawalDeadline: {
      value: moved(addDays(input.closesOn, WITHDRAWAL_DAYS_AFTER), input.holidays),
      citation: input.withdrawal,
    },
  };
}

/** A party's township nominating petition, or the $100 fee in its place (MCL 168.349). */
function townshipPetition(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const petition = partisanSignatures(office);
  return petitionTrack({
    track: 'party_primary',
    closesOn: moved(daysBefore(primary, FIFTEEN_TUESDAYS), holidays),
    deadline: TOWNSHIP_PETITION,
    withdrawal: TOWNSHIP_WITHDRAWAL,
    whereToFile: 'the township clerk',
    whereCitation: TOWNSHIP_PETITION,
    fee: { value: { kind: 'fixed', cents: TOWNSHIP_FEE_CENTS }, citation: TOWNSHIP_FEE },
    signatures: { value: { kind: 'none' }, citation: TOWNSHIP_FEE },
    alternatives:
      petition === null ? [] : [{ kind: 'petition_in_lieu_of_fee', signatures: petition }],
    holidays,
  });
}

/** A candidate without party affiliation's qualifying petition for the general (MCL 168.590c). */
function qualifyingPetition(
  office: OfficeRef,
  general: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  return petitionTrack({
    track: 'independent',
    closesOn: moved(daysBefore(general, QUALIFYING_DAYS_BEFORE), holidays),
    deadline: QUALIFYING_DEADLINE,
    withdrawal: QUALIFYING_WITHDRAWAL,
    whereToFile: 'the township clerk, who receives a party nominating petition for the office',
    whereCitation: QUALIFYING_WHERE,
    fee: { value: { kind: 'none' }, citation: QUALIFYING_NO_FEE },
    signatures: qualifyingSignatures(office),
    alternatives: [],
    holidays,
  });
}

/** A nonpartisan nominating petition due on the fifteenth Tuesday before `anchor`. */
function nonpartisanPetition(input: {
  readonly office: OfficeRef;
  readonly anchor: IsoDate;
  readonly deadline: Citation;
  readonly hour?: Citation;
  readonly withdrawal: Citation;
  readonly whereToFile: string;
  readonly holidays: StateHolidays;
}): TrackOut {
  const detroitOwnVote = DETROIT_OWN_VOTE_KEYS.has(input.office.templateKey);
  return petitionTrack({
    track: 'nonpartisan',
    closesOn: moved(daysBefore(input.anchor, FIFTEEN_TUESDAYS), input.holidays),
    deadline: input.deadline,
    ...(input.hour === undefined ? {} : { hour: input.hour }),
    withdrawal: input.withdrawal,
    whereToFile: input.whereToFile,
    whereCitation: input.deadline,
    fee:
      input.deadline === VILLAGE_PETITION
        ? { value: { kind: 'none' }, citation: VILLAGE_PETITION }
        : null,
    signatures: detroitOwnVote
      ? {
          value: { kind: 'percent_of_votes', percent: 0.25, base: 'last_same_office' },
          citation: DETROIT_SIGNATURES,
        }
      : input.deadline === VILLAGE_PETITION
        ? nonpartisanSignatures(input.office)
        : null,
    alternatives: [],
    holidays: input.holidays,
  });
}

/** A write-in candidate's declaration of intent for one election (MCL 168.737a(1)). */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: {
      value: moved(daysBefore(election, SECOND_FRIDAY_BEFORE), holidays),
      citation: WRITE_IN,
    },
    closesTime: { value: FOUR_PM, citation: WRITE_IN },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: WRITE_IN },
    signatures: { value: { kind: 'none' }, citation: WRITE_IN },
    alternatives: [],
    whereToFile: { value: 'the filing official for the elective office', citation: WRITE_IN },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(c.date));
  switch (office.trackSet) {
    case MI_MUNI_TOWNSHIP_PARTISAN:
      if (c.kind === 'primary') {
        return [townshipPetition(office, c.date, holidays), writeIn(c.date, holidays)];
      }
      return c.kind === 'general'
        ? [qualifyingPetition(office, c.date, holidays), writeIn(c.date, holidays)]
        : [];
    case MI_MUNI_VILLAGE_NONPARTISAN:
      return c.kind === 'general'
        ? [
            nonpartisanPetition({
              office,
              anchor: c.date,
              deadline: VILLAGE_PETITION,
              withdrawal: VILLAGE_WITHDRAWAL,
              whereToFile:
                'the clerk of the township conducting the election, or of the township where most of the village electors reside',
              holidays,
            }),
            writeIn(c.date, holidays),
          ]
        : [];
    case MI_MUNI_CITY_ODD_NONPARTISAN:
    case MI_MUNI_CITY_EVEN_NONPARTISAN:
      if (c.kind === 'primary') {
        return [
          nonpartisanPetition({
            office,
            anchor: c.date,
            deadline:
              office.trackSet === MI_MUNI_CITY_ODD_NONPARTISAN
                ? ODD_YEAR_PETITION
                : EVEN_YEAR_PETITION,
            ...(office.trackSet === MI_MUNI_CITY_EVEN_NONPARTISAN
              ? { hour: STATE_PETITION_HOUR }
              : {}),
            withdrawal: CITY_WITHDRAWAL,
            whereToFile: 'the city clerk',
            holidays,
          }),
          writeIn(c.date, holidays),
        ];
      }
      return c.kind === 'general' ? [writeIn(c.date, holidays)] : [];
    default:
      throw new RangeError(`mi municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the board of county canvassers concludes the canvass of a local election
// no later than the fourteenth day after it (MCL 168.822(1)).

const CANVASS = cite(
  'MCL 168.822(1)',
  MCL('168-822'),
  'must conclude the canvass at the earliest possible time and, except as otherwise provided in section 842(2), in every case no later than the fourteenth day after the election.',
);

function certificationDate(c: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (c.kind !== 'general') {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: moved(addDays(c.date, CANVASS_DAYS_AFTER), holidays), citation: CANVASS };
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479).

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * A filer's plan: the petition is the filing, so collecting signatures runs to the filing deadline
 * with the petition's section as its note.
 */
function filerPlan(petition: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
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
  if (!(MI_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < RULES_FROM) {
    return null;
  }
  if (kind === 'write_in') {
    return writeInPlan(WRITE_IN);
  }
  if (TOWNSHIP_TYPES.has(officeTypeId)) {
    if (kind === 'party_primary') {
      return filerPlan(TOWNSHIP_PETITION);
    }
    return kind === 'independent' ? filerPlan(QUALIFYING_DEADLINE) : null;
  }
  // A village's or a city's officer files a nonpartisan nominating petition with the filing itself.
  // The office type does not say which unit's section applies, so the note quotes MCL 168.644f(1),
  // the section of the cities elected at the odd year general election.
  return kind === 'nonpartisan' ? filerPlan(ODD_YEAR_PETITION) : null;
}

/** Michigan's municipal family: townships, villages and the cited home rule cities. */
export const miMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    MI_MUNI_TOWNSHIP,
    MI_MUNI_VILLAGE,
    MI_MUNI_DETROIT,
    MI_MUNI_WARREN,
    MI_MUNI_CITY_ODD_BIENNIAL,
    MI_MUNI_CITY_ODD_2023,
    MI_MUNI_CITY_ODD_2025,
    MI_MUNI_GR_PRESIDENTIAL,
    MI_MUNI_GR_GUBERNATORIAL,
    MI_MUNI_GR_BIENNIAL,
  ],
  trackSets: [
    MI_MUNI_TOWNSHIP_PARTISAN,
    MI_MUNI_VILLAGE_NONPARTISAN,
    MI_MUNI_CITY_ODD_NONPARTISAN,
    MI_MUNI_CITY_EVEN_NONPARTISAN,
  ],
  runPlanOfficeTypes: [...MI_MUNI_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ contest: c }, holidays) => certificationDate(c, holidays),
  runPlan,
};

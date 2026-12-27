// Indiana's municipal family part (D-950): the municipal primary and election of cities and towns,
// held in the odd-numbered year between the non-presidential and presidential general elections,
// and the township offices elected at the general election every fourth even-numbered year. Major
// party candidates file a declaration of candidacy from 118 days to noon 88 days before the
// primary; a town of fewer than 3,500 people outside Marion County nominates at town conventions
// in a municipal year, on declarations filed by noon, August 1. Independent and minor party
// candidates file petitions of nomination (to the county voter registration office by noon, June
// 30; certified, with the county election board by noon, July 15), and write-in candidates declare
// by noon, July 3. A filing deadline on a day the office is closed rolls to noon the next day it is
// open (IC 3-5-4-1.5).
//
// The Indiana Code's own pages (iga.in.gov) answered every request with an empty script shell, so
// every rule is cited to the Election Division's own publication that states it and names the
// section.
import { IN_NO_FEE } from './statewide.ts';
import {
  IN_CITY_EVEN_YEAR_FIRST_YEAR,
  IN_SMALL_TOWN_PRIMARY_UNITS,
  IN_TOWN_CLERK_TREASURER_FIRST_YEAR,
  IN_TOWN_COUNCIL_SCHEDULE,
} from './cycle-data.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

/** The Election Division's 2026 Election Administrator's Manual. */
const MANUAL_2026 =
  'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';
/** The Election Division's 2027 Candidate Guide (the municipal election year). */
const GUIDE_2027 = 'https://www.in.gov/sos/elections/files/2027%20Candidate%20Guide.FINAL.pdf';
/** The Election Division's 2026 Candidate Guide (the township offices' election year). */
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
/** The Election Division's 2026 Election Calendar (even-year township filings). */
const CALENDAR_2026 =
  'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf';

/** Cities: the municipal primary and election. */
export const IN_MUNI_MUNICIPAL = 'in_muni_municipal';
/** Towns: the municipal election, with a primary unless the town nominates at town conventions. */
export const IN_MUNI_TOWN = 'in_muni_town';
/** Township offices: the primary and general election every fourth even-numbered year. */
export const IN_MUNI_TOWNSHIP = 'in_muni_township';
/** Declarations, petitions of nomination and write-in declarations of city and township offices. */
export const IN_MUNI_PARTISAN = 'in_muni_partisan';
/** The same for town offices, with the town convention declaration of a small town. */
export const IN_MUNI_TOWN_PARTISAN = 'in_muni_town_partisan';

/** The first contest year of the texts read (the 2022 calendar is the earliest fixtured). */
const IN_FORCE = '2022-01-01';
/** The petition nominee's July 15 withdrawal is first published for the 2023 election. */
const PETITION_WITHDRAWAL_FROM = '2023-01-01';

const NOON: LocalTime = '12:00';
const MAY = 5;
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;
/** Every fourth year from these: the municipal years and the township offices' years. */
const MUNICIPAL_CYCLE = { first: 2023, every: 4 } as const;
const TOWNSHIP_CYCLE = { first: 2022, every: 4 } as const;
/** Marion County's township boards are next elected in 2028. */
const MARION_BOARD_CYCLE = { first: 2028, every: 4 } as const;
/** Marion County, whose towns hold a primary whatever their population. */
const MARION_COUNTY = '18097';
/** A town of fewer people nominates at town conventions in a municipal year. */
const SMALL_TOWN_POPULATION = 3500;

/** Days before the primary: the first and the last day of a declaration, and its withdrawal. */
const DECLARATION_OPENS = 118;
const DECLARATION_CLOSES = 88;
const DECLARATION_WITHDRAWAL = 81;
/** The month and day of the fixed deadlines. */
const PETITION_DUE = '06-30';
const PETITION_FILED = '07-15';
const WRITE_IN_DUE = '07-03';
const WITHDRAWAL_DUE = '07-15';
const CONVENTION_DECLARATION_DUE = '08-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY = cite(
  'IC 3-10-1-3',
  MANUAL_2026,
  'In Indiana, the primary election is held on the first Tuesday after the first Monday in May.',
);
const MUNICIPAL_ELECTION = cite(
  'IC 3-10-6-5',
  MANUAL_2026,
  'Indiana law requires the municipal election to be held on the first Tuesday after the first Monday in November in odd-numbered years.',
);
const TOWNSHIP_YEARS = cite(
  'IC 3-10-2-13',
  GUIDE_2026,
  'All township officials will be elected in 2026 except for township board members in Marion County, who will be elected in 2028.',
);
const LARGE_TOWN_PRIMARY = cite(
  'IC 3-8-5-2',
  GUIDE_2027,
  'In towns with a population of 3,500 or more, a municipal primary is the method state law provides for nominating major party candidates.',
);
const SMALL_TOWN_PRIMARY_ORDINANCE = cite(
  'IC 3-8-5-2',
  GUIDE_2027,
  'A town with a population of less than 3,500 may adopt an ordinance to provide for a nomination of Democratic and Republican candidates for town office in a primary election (instead of by town convention).',
);
const CITY_EVEN_YEAR_ELECTION = cite(
  'IC 3-10-6.5-1; IC 3-10-6.5-3',
  MANUAL_2026,
  'During the year immediately before a municipal election year (2027, 2031, etc.), the legislative body of a municipality may adopt an ordinance providing that each elected office is elected in an even-numbered year. (IC 3-10-6.5-3)',
);

function inCycle(year: number, cycle: { readonly first: number; readonly every: number }): boolean {
  return Number.isInteger(year) && year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

/** The first Tuesday after the first Monday in May (IC 3-10-1-3). */
export function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, MAY, MONDAY, 1), TUESDAY);
}

/**
 * True when a town under 3,500 outside Marion County has a verified primary ordinance under
 * IC 3-8-5-2 (effective for at least 12 years).
 */
export function hasSmallTownPrimaryOrdinance(office: OfficeRef): boolean {
  const unitKey = office.jurisdictionKey ?? null;
  return unitKey !== null && IN_SMALL_TOWN_PRIMARY_UNITS.has(unitKey);
}

/**
 * A town of fewer than 3,500 people outside Marion County nominates at town conventions in a
 * municipal year unless it has adopted a primary ordinance (IC 3-8-5-2). A town whose population
 * is not known is given the primary.
 */
export function isSmallTown(office: OfficeRef): boolean {
  return (
    office.population !== null &&
    office.population < SMALL_TOWN_POPULATION &&
    office.countyGeoid !== MARION_COUNTY &&
    !hasSmallTownPrimaryOrdinance(office)
  );
}

function townPrimaryCitation(office: OfficeRef, year: number): Citation {
  if (year % 2 === 0) {
    return PRIMARY;
  }
  return hasSmallTownPrimaryOrdinance(office) ? SMALL_TOWN_PRIMARY_ORDINANCE : LARGE_TOWN_PRIMARY;
}

function primaryAndGeneral(
  year: number,
  general: IsoDate,
  generalCitation: Citation,
  primaryCitation: Citation = PRIMARY,
): readonly ContestOut[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: primaryCitation,
      electsOutright: false,
    })),
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: generalCitation,
      electsOutright: false,
    },
  ];
}

function municipalContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const unitKey = office.jurisdictionKey ?? null;
  if (unitKey !== null) {
    const first = IN_CITY_EVEN_YEAR_FIRST_YEAR.get(unitKey);
    if (first !== undefined && year >= 2026) {
      if (year % 2 !== 0 || (year - first) % 4 !== 0) {
        return [];
      }
      return primaryAndGeneral(year, novemberElectionDay(year), CITY_EVEN_YEAR_ELECTION, PRIMARY);
    }
  }
  if (!inCycle(year, MUNICIPAL_CYCLE)) {
    return [];
  }
  return primaryAndGeneral(year, novemberElectionDay(year), MUNICIPAL_ELECTION);
}

const TOWN_GENERAL_ELECTION = cite(
  'IC 3-10-7-2.7(c)(3)',
  MANUAL_2026,
  'The municipal elections for town offices shall be held during a general election.',
);

function townContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const unitKey = office.jurisdictionKey ?? null;
  if (unitKey !== null && office.templateKey === 'town-clerk-treasurer') {
    const first = IN_TOWN_CLERK_TREASURER_FIRST_YEAR.get(unitKey);
    if (first !== undefined) {
      if (year % 2 !== 0 || (year - first) % 4 !== 0) {
        return [];
      }
      return isSmallTown(office)
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: TOWN_GENERAL_ELECTION,
              electsOutright: false,
            },
          ]
        : primaryAndGeneral(year, novemberElectionDay(year), TOWN_GENERAL_ELECTION, PRIMARY);
    }
  }
  if (unitKey !== null && office.templateKey === 'town-council') {
    const schedule = IN_TOWN_COUNCIL_SCHEDULE.get(unitKey);
    if (schedule !== undefined) {
      const electedThisYear =
        (schedule === 'even_2028' && year % 2 === 0 && (year - 2028) % 4 === 0) ||
        (schedule === 'even_2030' && year % 2 === 0 && (year - 2030) % 4 === 0) ||
        (schedule === 'even_2' && year % 2 === 0) ||
        (schedule === 'split_2027_2030' &&
          (inCycle(year, MUNICIPAL_CYCLE) || (year % 2 === 0 && (year - 2030) % 4 === 0)));
      if (!electedThisYear) {
        return [];
      }
      const citation = year % 2 === 0 ? TOWN_GENERAL_ELECTION : MUNICIPAL_ELECTION;
      return isSmallTown(office)
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: citation,
              electsOutright: false,
            },
          ]
        : primaryAndGeneral(
            year,
            novemberElectionDay(year),
            citation,
            townPrimaryCitation(office, year),
          );
    }
  }
  if (!inCycle(year, MUNICIPAL_CYCLE)) {
    return [];
  }
  if (isSmallTown(office)) {
    return [
      {
        date: novemberElectionDay(year),
        kind: 'general',
        party: null,
        dateCitation: MUNICIPAL_ELECTION,
        electsOutright: false,
      },
    ];
  }
  return primaryAndGeneral(
    year,
    novemberElectionDay(year),
    MUNICIPAL_ELECTION,
    townPrimaryCitation(office, year),
  );
}

/** Marion County's township boards (five members under IC 36-6-6-2(b)) are next elected in 2028. */
function isMarionBoard(office: OfficeRef): boolean {
  return office.officeTypeId === 'township-board' && office.countyGeoid === MARION_COUNTY;
}

function townshipContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (isMarionBoard(office)) {
    return inCycle(year, MARION_BOARD_CYCLE)
      ? primaryAndGeneral(year, novemberElectionDay(year), TOWNSHIP_YEARS)
      : [];
  }
  if (!inCycle(year, TOWNSHIP_CYCLE)) {
    return [];
  }
  return primaryAndGeneral(year, novemberElectionDay(year), TOWNSHIP_YEARS);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case IN_MUNI_MUNICIPAL:
      return municipalContests(input.office, input.year);
    case IN_MUNI_TOWN:
      return townContests(input.office, input.year);
    case IN_MUNI_TOWNSHIP:
      return townshipContests(input.office, input.year);
    default:
      throw new RangeError(`in municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const DECLARATION = cite(
  'IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6',
  MANUAL_2026,
  'Current law requires that all candidates affiliated with one of the two major political parties file a declaration of candidacy with the appropriate authority between one hundred eighteen (118) days and noon (prevailing local time), eighty-eight (88) days before the primary election.',
);
const DECLARATION_WITHDRAWN = cite(
  'IC 3-8-2-20',
  MANUAL_2026,
  'The deadline to withdraw a declaration of candidacy is noon (prevailing local time) eighty-one (81) days before the primary election.',
);
const NO_PETITION = cite(
  'IC 3-8-2-6',
  GUIDE_2027,
  'Petitions signed by registered voters are NOT required of Democratic or Republican Party candidates for city offices.',
);
const WHERE_CITY = cite(
  'IC 3-8-2-6',
  GUIDE_2027,
  'A candidate for the nomination for city office by the Democratic or Republican Party or their representative must file a declaration of candidacy with the county election board.',
);
const WHERE_TOWN = cite(
  'IC 3-8-2-5',
  GUIDE_2027,
  'A candidate for the nomination for the office of town council member, town clerk-treasurer, or town judge by the Democratic or Republican Party or their representative must file a statement of economic interest and a declaration of candidacy with the county election board.',
);
const WHERE_TOWNSHIP = cite(
  'IC 3-8-2-6',
  GUIDE_2026,
  'A candidate for the nomination for a township office by the Democratic or Republican Party or their representative must file a statement of economic interest and declaration of candidacy with the county election board.',
);
const PETITION_FIRST_DAY_2026 = cite(
  'IC 3-8-6-10',
  CALENDAR_2026,
  'First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2026 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. (IC 3-8-6-10)',
  '2026-01-01',
  '2026-12-31',
);
const WRITE_IN_FIRST_DAY_2026 = cite(
  'IC 3-8-2-2.5; IC 3-8-2-4',
  CALENDAR_2026,
  'First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.',
  '2026-01-01',
  '2026-12-31',
);
const PETITION_TO_REGISTRATION = cite(
  'IC 3-8-6-10; IC 3-5-4-1.5',
  MANUAL_2026,
  'the deadline for filing petitions with the county voter registration official, which is noon, June 30.',
);
const PETITION_TO_BOARD = cite(
  'IC 3-8-6-12; IC 3-5-4-1.5',
  MANUAL_2026,
  'The deadline to file certified petitions of nomination along with the candidate’s consent and statement of economic interests in noon (local prevailing time), July 15 before the election, pursuant to state law.',
);
const PETITION_WHERE = cite(
  'IC 3-8-6-12',
  MANUAL_2026,
  'Independent and minor party candidates running for local office will file certified petitions and a declaration of candidacy with the county election board.',
);
const PETITION_WITHDRAWN = cite(
  'IC 3-8-6-13.5; IC 3-5-4-1.5',
  MANUAL_2026,
  'A candidate may withdraw a petition of nomination not later than noon (prevailing local time), July 15, before the General or Municipal Election.',
  PETITION_WITHDRAWAL_FROM,
);
const WRITE_IN = cite(
  'IC 3-8-2-4; IC 3-5-4-1.5',
  GUIDE_2027,
  'This deadline rolls over from the noon, July 3 deadline found in statute due to an observed state holiday.',
);
const WRITE_IN_WHERE = cite(
  'IC 3-8-2-2.5',
  MANUAL_2026,
  'For candidates running for local office, the CAN-3 in 2026 or 2028 or CAN-51 in 2027 along with a CAN-12 Statement of Economic Interests, would be filed with the county election board.',
);
const WRITE_IN_WITHDRAWN = cite(
  'IC 3-8-2-2.7; IC 3-5-4-1.5',
  MANUAL_2026,
  'A write-in candidate may withdraw not later than noon (prevailing local time), July 15.',
);
const CONVENTION_DECLARATION = cite(
  'IC 3-8-5-10.5; IC 3-5-4-1.5',
  MANUAL_2026,
  'In odd-numbered years, a “small” town is presumed to nominate Democratic, Libertarian, and Republican candidates at a town convention, if there is a contest for a nomination within that party, unless the town council adopts an ordinance to move to a primary election model in the municipal election year. In this scenario, the Democratic, Libertarian, and Republican Party candidates for “small town” offices will file the CAN-16 declaration of candidacy and the CAN-12 statement of economic interests with the county clerk not later than noon, August 1.',
);

// Explicit dates only. The Election Division's 2027 Candidate Guide confirms
// the January 6 calendar entries for cities (PDF pp. 60–61), towns with a
// primary (72, 74), and small towns without a primary (84, 86–87).
// The earlier manual names a different write-in form for this election.
const MUNICIPAL_DAY_2027 = '2027-11-02';
const OPENS_2027 = '2027-01-06';
const CALENDAR_2027 =
  'https://www.in.gov/sos/elections/files/2027%20Calendar%20Brochure%20(Revised%2011.26).pdf';

function opening2027(section: string, url: string, quote: string): Computed<IsoDate> {
  return computed(OPENS_2027, cite(section, url, quote, '2027-01-01', '2027-12-31'));
}

const CONVENTION_OPEN = opening2027(
  'IC 3-8-5-10.5 (January 6, small town CAN-16, 2027 Candidate Guide, p. 84 of PDF)',
  GUIDE_2027,
  'The first day to file a declaration of candidacy (CAN-16)',
);
const WRITE_IN_OPEN = opening2027(
  'IC 3-8-2-2.5 and 3-8-2-4 (2027 Election Calendar, January 6)',
  CALENDAR_2027,
  'First day to file a declaration of intent to be a write-in candidate for the municipal election.',
);
const WRITE_IN_BOARD_2027 = cite(
  'IC 3-8-2-2.5 (2027 Candidate Guide, pp. 61, 74, 87 of PDF)',
  GUIDE_2027,
  'file the CAN-3 and the applicable statement of economic interests with the county election board',
  '2027-01-01',
  '2027-12-31',
);
const PETITION_TO_REGISTRATION_OPEN = opening2027(
  'IC 3-8-6-10 (2027 Election Desktop Calendar, January 6)',
  'https://www.in.gov/sos/elections/files/2027%20Election%20Desktop%20Calendar.FINAL.pdf',
  'First day an independent or minor party candidate may file a petition of nomination with a county voter registration office',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A deadline on a day the office is closed rolls to the next day it is open (IC 3-5-4-1.5). */
function rolled(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

function onDay(year: number, monthDay: string, holidays: StateHolidays): IsoDate {
  return rolled(`${String(year)}-${monthDay}`, holidays);
}

function whereFor(office: OfficeRef): Citation {
  if (office.jurisdictionKind === 'township') {
    return WHERE_TOWNSHIP;
  }
  return office.schedule === IN_MUNI_TOWN ? WHERE_TOWN : WHERE_CITY;
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  closesTime: Citation,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(NOON, closesTime),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration of candidacy for a major party's primary nomination. */
function declarationTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    ...track(
      'party_primary',
      computed(rolled(daysBefore(primary, DECLARATION_CLOSES), holidays), DECLARATION),
      DECLARATION,
    ),
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS), DECLARATION),
    signatures: computed({ kind: 'none' }, NO_PETITION),
    whereToFile: computed('the county election board', whereFor(office)),
    withdrawalDeadline: computed(
      rolled(daysBefore(primary, DECLARATION_WITHDRAWAL), holidays),
      DECLARATION_WITHDRAWN,
    ),
  };
}

/** A small town's declaration to be nominated at its party's town convention (IC 3-8-5-10.5). */
function conventionTrack(year: number, holidays: StateHolidays): TrackOut {
  const due = onDay(year, CONVENTION_DECLARATION_DUE, holidays);
  return {
    ...track('party_primary', computed(due, CONVENTION_DECLARATION), CONVENTION_DECLARATION),
    signatures: computed({ kind: 'none' }, CONVENTION_DECLARATION),
    whereToFile: computed('the county clerk', CONVENTION_DECLARATION),
    withdrawalDeadline: computed(due, CONVENTION_DECLARATION),
  };
}

function petitionTrack(office: OfficeRef, general: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(general);
  return {
    ...track(
      'independent',
      computed(onDay(year, PETITION_FILED, holidays), PETITION_TO_BOARD),
      PETITION_TO_BOARD,
    ),
    petitionOpens:
      office.jurisdictionKind === 'township' && general === '2026-11-03'
        ? computed(daysBefore(primaryDate(year), DECLARATION_OPENS), PETITION_FIRST_DAY_2026)
        : null,
    petitionDue: computed(onDay(year, PETITION_DUE, holidays), PETITION_TO_REGISTRATION),
    // IC 3-8-6-3: 2% of total votes cast for Secretary of State in the district (not representable).
    signatures: null,
    whereToFile: computed('the county election board', PETITION_WHERE),
    withdrawalDeadline:
      general >= PETITION_WITHDRAWAL_FROM
        ? computed(onDay(year, WITHDRAWAL_DUE, holidays), PETITION_WITHDRAWN)
        : null,
  };
}

function writeInTrack(office: OfficeRef, general: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(general);
  return {
    ...track('write_in', computed(onDay(year, WRITE_IN_DUE, holidays), WRITE_IN), WRITE_IN),
    opensOn:
      office.jurisdictionKind === 'township' && general === '2026-11-03'
        ? computed(daysBefore(primaryDate(year), DECLARATION_OPENS), WRITE_IN_FIRST_DAY_2026)
        : null,
    signatures: computed({ kind: 'none' }, WRITE_IN),
    whereToFile: computed('the county election board', WRITE_IN_WHERE),
    withdrawalDeadline: computed(onDay(year, WITHDRAWAL_DUE, holidays), WRITE_IN_WITHDRAWN),
  };
}

/**
 * A primary takes the declaration; the general election takes the petition of nomination and the
 * write-in declaration, and in a small town's municipal year the town convention declaration.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet !== IN_MUNI_PARTISAN && office.trackSet !== IN_MUNI_TOWN_PARTISAN) {
    throw new RangeError(`in municipal: unknown track set ${office.trackSet}`);
  }
  if (contest.date < IN_FORCE) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [declarationTrack(office, contest.date, holidays)];
  }
  if (contest.kind !== 'general') {
    return [];
  }
  const year = yearOf(contest.date);
  const convention =
    office.trackSet === IN_MUNI_TOWN_PARTISAN && isSmallTown(office) && year % 2 === 1
      ? [conventionTrack(year, holidays)]
      : [];
  const independent = petitionTrack(office, contest.date, holidays);
  const writeIn = writeInTrack(office, contest.date, holidays);
  if (
    contest.date !== MUNICIPAL_DAY_2027 ||
    contest.party !== null ||
    office.jurisdictionKind !== 'city' ||
    !(
      (office.schedule === IN_MUNI_TOWN && office.trackSet === IN_MUNI_TOWN_PARTISAN) ||
      (office.schedule === IN_MUNI_MUNICIPAL && office.trackSet === IN_MUNI_PARTISAN)
    )
  )
    return [...convention, independent, writeIn];
  return [
    ...convention.map((item) => ({ ...item, opensOn: CONVENTION_OPEN })),
    // Like the county track, this opens the submission for signature verification.
    // The subsequent board filing has a separate deadline and no stated first day.
    { ...independent, petitionOpens: PETITION_TO_REGISTRATION_OPEN },
    {
      ...writeIn,
      opensOn: WRITE_IN_OPEN,
      whereToFile: computed('the county election board', WRITE_IN_BOARD_2027),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the circuit court clerk's statement of the votes cast, by noon on the
// second Monday after the election.

const CERTIFICATION = cite(
  'IC 3-12-5-1.5',
  MANUAL_2026,
  'Not later than noon (Indianapolis time), the second Monday after a primary, general, or municipal election, the circuit court clerk must prepare a statement identifying all votes cast at the election.',
);
const ONE_WEEK = 7;

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { kind, date } = input.contest;
  if ((kind !== 'primary' && kind !== 'general') || date < IN_FORCE) {
    return null;
  }
  return computed(addDays(firstWeekdayAfter(date, MONDAY), ONE_WEEK), CERTIFICATION);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

export const IN_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'write_in'];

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
  state: 'IN',
  validFrom: IN_FORCE,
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
    !(IN_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN.validFrom
  ) {
    return null;
  }
  return RUN_PLAN;
}

/** Indiana's municipal family: cities, towns and townships. */
export const inMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [IN_MUNI_MUNICIPAL, IN_MUNI_TOWN, IN_MUNI_TOWNSHIP],
  trackSets: [IN_MUNI_PARTISAN, IN_MUNI_TOWN_PARTISAN],
  runPlanOfficeTypes: [...IN_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

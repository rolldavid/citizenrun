// Minnesota's municipal family part (D-950): the city general election in November of even years
// (Minn. Stat. 205.07), a city's primary on the second Tuesday in August where its council has
// adopted one (205.065), the town general election on the second Tuesday in March (205.075), and the
// affidavits of candidacy filed with the municipal clerk in the periods of 205.13, subd. 1a. A
// home rule charter city whose charter sets its own election years takes no contest here (D-330).
// Write-in requests for city and town offices exist only where the governing body adopts a
// resolution (204B.09, subd. 3), so no write-in track is given.
import { LOCAL_FEE_PETITION } from './fee-petition.ts';
import {
  MN_NOVEMBER_TOWNS,
  MN_NOVEMBER_TOWN_SCHEDULES,
  MN_UNCONFIRMED_DATE_TOWNS,
  isMnAppointedMarchTownOfficer,
  isMnUnconfirmedMarchTreasurer,
} from './november-towns.ts';
import { inOddYearCycle, mnOddYearOfficeCycle } from './odd-year-cities.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

const STATUTES = 'https://www.revisor.mn.gov/statutes/cite/';
const MARCH = 3;
const AUGUST = 8;
const STATUTES_2024 = 'https://www.revisor.mn.gov/statutes/2024/cite/';
/** Every sentence cited from this date reads the same in Minnesota Statutes 2019 and today. */
const IN_FORCE_2019 = '2019-08-01';

/** A city's general election in November of even years (205.07, subd. 1). */
export const MN_MUNI_CITY = 'mn_muni_city';
/** A city that nominates at a primary on the second Tuesday in August (205.065). */
export const MN_MUNI_CITY_WITH_PRIMARY = 'mn_muni_city_with_primary';
/** A home rule charter city whose charter sets its election years: no contest is given. */
export const MN_MUNI_CITY_CHARTER = 'mn_muni_city_charter';
/** A town's general election on the second Tuesday in March (205.075, subd. 1). */
export const MN_MUNI_TOWN_MARCH = 'mn_muni_town_march';
/** Affidavits for a November city election with no primary (205.13, subd. 1a). */
export const MN_MUNI_NO_PRIMARY = 'mn_muni_no_primary';
/** Affidavits before a city primary (205.13, subd. 1a). */
export const MN_MUNI_WITH_PRIMARY = 'mn_muni_with_primary';
/** Affidavits for a town's March election (205.13, subd. 1a). */
export const MN_MUNI_TOWN = 'mn_muni_town';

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

const CITY_GENERAL = cite(
  'Minn. Stat. 205.07, subd. 1',
  `${STATUTES}205.07`,
  'The municipal general election in each city shall be held on the first Tuesday after the first Monday in November in every even-numbered year.',
  IN_FORCE_2019,
);
const CITY_ODD_GENERAL = cite(
  'Minn. Stat. 205.07, subd. 1',
  `${STATUTES}205.07`,
  'Notwithstanding any provision of law to the contrary and subject to the provisions of this section, the governing body of a city may, by ordinance passed at a regular meeting held at least 180 calendar days before the first day to file for candidacy in the next municipal election, decide to hold the election on the first Tuesday after the first Monday in November in either an even- or odd-numbered year.',
  IN_FORCE_2019,
);
const CITY_PRIMARY = cite(
  'Minn. Stat. 205.065, subd. 1',
  `${STATUTES}205.065`,
  'A municipal primary for the purpose of nominating elective officers may be held in any city on the second Tuesday in August of any year in which a municipal general election is to be held for the purpose of electing officers.',
  IN_FORCE_2019,
);
const TOWN_GENERAL = cite(
  'Minn. Stat. 205.075, subd. 1',
  `${STATUTES}205.075`,
  'The general election in a town must be held on the second Tuesday in March, except as provided in subdivision 2 or when moved for bad weather as provided in section 365.51, subdivision 1.',
  IN_FORCE_2019,
);
const TOWN_NOVEMBER_GENERAL = cite(
  'Minn. Stat. 205.075, subd. 2',
  `${STATUTES}205.075`,
  'A town may, by resolution or ordinance, designate the first Tuesday after the first Monday in November of either the even-numbered or the odd-numbered year as the date of the town general election.',
  IN_FORCE_2019,
);
const ST_PAUL_CHARTER_GENERAL = cite(
  'Saint Paul City Charter § 7.01 (2024 Amendment)',
  'https://www.stpaul.gov/department/city-council',
  "Councilmembers were elected to a 4-year term in 2023. The City Charter was changed in 2024 to move City elections to presidential election years, adding an additional year to the councilmembers' term. The current term now runs through the end of 2028.",
  '2025-01-01',
);
const ST_CLOUD_CHARTER_URL = 'https://www.ci.stcloud.mn.us/DocumentCenter/View/518';
const ST_CLOUD_CHARTER_COUNCIL = cite(
  'St. Cloud Home Rule Charter § 2.10',
  ST_CLOUD_CHARTER_URL,
  'Terms of the Council members elected in the regular city election in 2026 shall be for three years to align city elections with odd numbered years. Terms of the Council members elected in the regular city election in 2028 shall be for three years to align city elections with odd numbered years.',
  '2025-01-01',
);
const ST_CLOUD_CHARTER_MAYOR = cite(
  'St. Cloud Home Rule Charter § 3.10',
  ST_CLOUD_CHARTER_URL,
  'The term of office for the Mayor elected at the general election shall be four years, with the exception of the election in 2028. The term of office for the Mayor elected in the regular city election in 2028 shall be for three years, to align city elections with odd numbered years.',
  '2025-01-01',
);
const ST_CLOUD_CHARTER_PRIMARY = cite(
  'St. Cloud Home Rule Charter § 4.10',
  ST_CLOUD_CHARTER_URL,
  'A regular municipal primary election shall be held on the same date as that set for the State primary held in each even numbered year until 2028. Beginning in 2029, a regular municipal primary election shall be held on the same date as that set for the State primary held in each odd numbered year.',
  '2025-01-01',
);

const ST_PAUL_JURISDICTION_KEY = 'census:167605';
const ST_CLOUD_JURISDICTION_KEY = 'census:194666';
const HOPKINS_JURISDICTION_KEY = 'census:194571';
const ST_CLOUD_DISTRICT_RE =
  /^(?:tiger:place:2756896|ward:2756896:|parent_fallback:census:194666:)/u;
const HOPKINS_DISTRICT_RE =
  /^(?:tiger:place:2730140|ward:2730140:|parent_fallback:census:194571:)/u;
const WARD_KEY_RE = /(?:^|:)ward-\d+(?:$|:)|\bward\b/iu;

function officeDistrictKey(office: Pick<OfficeRef, 'districtKey'>): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  return typeof districtKey === 'string' ? districtKey : undefined;
}

function isStPaulOffice(
  office: Pick<OfficeRef, 'templateKey' | 'jurisdictionKey' | 'districtKey'>,
): boolean {
  if (office.templateKey === 'st-paul-mayor' || office.templateKey === 'st-paul-council') {
    return true;
  }
  if (office.jurisdictionKey === ST_PAUL_JURISDICTION_KEY) {
    return true;
  }
  const districtKey = officeDistrictKey(office);
  return districtKey !== undefined && /^tiger:place:2758000$/u.test(districtKey);
}

function isStCloudOffice(
  office: Pick<OfficeRef, 'jurisdictionKey' | 'districtKey'> & {
    readonly slug?: string | null;
  },
): boolean {
  if (office.jurisdictionKey === ST_CLOUD_JURISDICTION_KEY) {
    return true;
  }
  const districtKey = officeDistrictKey(office);
  if (districtKey !== undefined && ST_CLOUD_DISTRICT_RE.test(districtKey)) {
    return true;
  }
  return office.slug?.startsWith('mn-st-cloud-') ?? false;
}

function isHopkinsOffice(
  office: Pick<OfficeRef, 'jurisdictionKey' | 'districtKey'> & {
    readonly slug?: string | null;
  },
): boolean {
  if (office.jurisdictionKey === HOPKINS_JURISDICTION_KEY) {
    return true;
  }
  const districtKey = officeDistrictKey(office);
  if (districtKey !== undefined && HOPKINS_DISTRICT_RE.test(districtKey)) {
    return true;
  }
  return office.slug?.startsWith('mn-hopkins-') ?? false;
}

function isStCloudWardOffice(office: {
  readonly officeTypeId: string;
  readonly districtKey?: string | null;
  readonly title?: string | null;
  readonly slug?: string | null;
}): boolean {
  if (office.officeTypeId !== 'city-council') {
    return false;
  }
  const districtKey = officeDistrictKey(office) ?? '';
  if (WARD_KEY_RE.test(districtKey)) {
    return true;
  }
  const label = `${office.title ?? ''} ${office.slug ?? ''}`;
  return /\bward\b/iu.test(label);
}

/**
 * Charter transition term override for Minnesota charter cities whose voters moved election years:
 * - St. Paul (Charter § 7.01): council elected in 2023 (and 2025 special) and mayor elected in 2025
 *   serve through the end of 2028, with the next regular vote on 2028-11-07.
 * - St. Cloud (Charter §§ 2.10, 3.10): ward council seats elected in 2026 serve a 3-year term (to
 *   Jan 2030, next vote Nov 2029); mayor and at-large council seats elected in 2028 serve a 3-year
 *   term (to Jan 2032, next vote Nov 2031); regular 4-year terms resume on odd-year cycles.
 */
export function mnCharterTermYears(
  office: {
    readonly state?: string;
    readonly templateKey?: string | null;
    readonly jurisdictionKey?: string | null;
    readonly districtKey?: string | null;
    readonly officeTypeId: string;
    readonly title?: string | null;
    readonly slug?: string | null;
  },
  electionYear: number,
  fallbackTermYears: number | null,
): number | null {
  if (office.state !== undefined && office.state !== 'MN') {
    return fallbackTermYears;
  }
  const isStPaul =
    office.templateKey === 'st-paul-mayor' ||
    office.templateKey === 'st-paul-council' ||
    office.jurisdictionKey === ST_PAUL_JURISDICTION_KEY ||
    office.districtKey === 'tiger:place:2758000' ||
    (office.slug?.startsWith('mn-st-paul-') ?? false);
  if (isStPaul) {
    if (office.officeTypeId === 'mayor') {
      if (electionYear === 2025) return 3;
      if (electionYear >= 2028) return 4;
    }
    if (office.officeTypeId === 'city-council') {
      if (electionYear === 2023) return 5;
      if (electionYear === 2025) return 3;
      if (electionYear >= 2028) return 4;
    }
  }
  if (isStCloudOffice(office)) {
    if (office.officeTypeId === 'mayor') {
      if (electionYear === 2028) return 3;
      if (electionYear >= 2031) return 4;
    }
    if (office.officeTypeId === 'city-council') {
      if (isStCloudWardOffice(office)) {
        if (electionYear === 2026) return 3;
        if (electionYear >= 2029) return 4;
      } else {
        if (electionYear === 2028) return 3;
        if (electionYear >= 2031) return 4;
      }
    }
  }
  return fallbackTermYears;
}

function stPaulGeneral(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: ST_PAUL_CHARTER_GENERAL,
    electsOutright: false,
  };
}

function stPaulContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (year >= 2028 && (year - 2028) % 4 === 0) {
    return [stPaulGeneral(year)];
  }
  if (office.officeTypeId === 'mayor' && year === 2025) {
    return [cityOddGeneral(year)];
  }
  if (office.officeTypeId === 'city-council' && year === 2023) {
    return [cityOddGeneral(year)];
  }
  return [];
}

function stCloudContests(
  office: OfficeRef,
  year: number,
  withPrimary: boolean,
): readonly ContestOut[] {
  if (!Number.isInteger(year)) {
    return [];
  }
  const isWard = isStCloudWardOffice(office);
  const isMayor = office.officeTypeId === 'mayor';
  const isCouncil = office.officeTypeId === 'city-council';
  if (!isMayor && !isCouncil) {
    return [];
  }
  // Charter §§ 2.10, 3.10, 4.10: wards transition 2026 (3-yr term) -> 2029, 2033, ...;
  // mayor and at-large council transition 2028 (3-yr term) -> 2031, 2035, ...
  const onCycle = isWard
    ? (year <= 2026 && (2026 - year) % 4 === 0) || (year >= 2029 && (year - 2029) % 4 === 0)
    : (year <= 2028 && (2028 - year) % 4 === 0) || (year >= 2031 && (year - 2031) % 4 === 0);
  if (!onCycle) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: isMayor ? ST_CLOUD_CHARTER_MAYOR : ST_CLOUD_CHARTER_COUNCIL,
    electsOutright: false,
  };
  if (!withPrimary) {
    return [general];
  }
  return [
    {
      date: cityPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: ST_CLOUD_CHARTER_PRIMARY,
      electsOutright: false,
    },
    general,
  ];
}

function isEvenYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 0;
}

/** The second Tuesday in August: a city's primary (205.065, subd. 1). */
export function cityPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, AUGUST, TUESDAY, 2);
}

/** The second Tuesday in March: a town's general election (205.075, subd. 1). */
export function townElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 2);
}

function cityGeneral(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: CITY_GENERAL,
    electsOutright: false,
  };
}

function cityOddGeneral(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: CITY_ODD_GENERAL,
    electsOutright: false,
  };
}

function evenYearCityContests(
  office: OfficeRef,
  year: number,
  withPrimary: boolean,
): readonly ContestOut[] {
  if (!isEvenYear(year)) {
    return [];
  }
  if (office.officeTypeId === 'mayor' && office.termYears === 4) {
    const cycle = cycleOf(office, undefined);
    if (cycle !== undefined && !inCycle(cycle, year)) {
      return [];
    }
  }
  if (!withPrimary) {
    return [cityGeneral(year)];
  }
  return [
    {
      date: cityPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: CITY_PRIMARY,
      electsOutright: false,
    },
    cityGeneral(year),
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case MN_MUNI_CITY: {
      if (isStPaulOffice(input.office)) {
        return stPaulContests(input.office, year);
      }
      if (isStCloudOffice(input.office)) {
        return stCloudContests(input.office, year, false);
      }
      if (isHopkinsOffice(input.office)) {
        // Hopkins voters moved city elections from odd years to even years and adopted four-year
        // mayoral terms on 2025-11-04; hold election dates as unknown until Ordinance 2025-1231 is
        // read so no unconfirmed November 2027 or transition-year vote is emitted.
        return [];
      }
      const oddCycle = mnOddYearOfficeCycle(input.office);
      if (oddCycle !== null) {
        return inOddYearCycle(oddCycle, year) ? [cityOddGeneral(year)] : [];
      }
      return evenYearCityContests(input.office, year, false);
    }
    case MN_MUNI_CITY_WITH_PRIMARY:
      if (isStCloudOffice(input.office)) {
        return stCloudContests(input.office, year, true);
      }
      if (isHopkinsOffice(input.office)) {
        return [];
      }
      return evenYearCityContests(input.office, year, true);
    case MN_MUNI_CITY_CHARTER: {
      if (isStPaulOffice(input.office)) {
        return stPaulContests(input.office, year);
      }
      if (isStCloudOffice(input.office)) {
        return stCloudContests(input.office, year, false);
      }
      if (isHopkinsOffice(input.office)) {
        return [];
      }
      const oddCycle = mnOddYearOfficeCycle(input.office);
      if (oddCycle !== null) {
        return inOddYearCycle(oddCycle, year) ? [cityOddGeneral(year)] : [];
      }
      return [];
    }
    case MN_MUNI_TOWN_MARCH:
      if (
        input.office.jurisdictionKey != null &&
        MN_UNCONFIRMED_DATE_TOWNS.has(input.office.jurisdictionKey)
      ) {
        return [];
      }
      if (
        input.office.jurisdictionKey != null &&
        MN_NOVEMBER_TOWNS.has(input.office.jurisdictionKey)
      ) {
        if (!isEvenYear(year)) {
          return [];
        }
        const schedule = MN_NOVEMBER_TOWN_SCHEDULES.get(input.office.jurisdictionKey);
        if (input.office.templateKey === 'town-clerk') {
          if (schedule?.clerkFirstYear == null || (year - schedule.clerkFirstYear) % 4 !== 0) {
            return [];
          }
        } else if (input.office.templateKey === 'town-treasurer') {
          if (
            schedule?.treasurerFirstYear == null ||
            (year - schedule.treasurerFirstYear) % 4 !== 0
          ) {
            return [];
          }
        }
        return [
          {
            date: novemberElectionDay(year),
            kind: 'general',
            party: null,
            dateCitation: TOWN_NOVEMBER_GENERAL,
            electsOutright: false,
          },
        ];
      }
      if (
        isMnAppointedMarchTownOfficer(input.office.jurisdictionKey, input.office.templateKey) ||
        isMnUnconfirmedMarchTreasurer(input.office.jurisdictionKey, input.office.templateKey)
      ) {
        return [];
      }
      return [
        {
          date: townElectionDate(year),
          kind: 'general',
          party: null,
          dateCitation: TOWN_GENERAL,
          electsOutright: false,
        },
      ];
    default:
      throw new RangeError(`mn municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Affidavits of candidacy (205.13).

type Window = { readonly from: number; readonly to: number; readonly citation: Citation };

/** Laws 2025, chapter 39, article 8, section 77 moved the November period from January 1, 2026. */
const NOVEMBER_PERIOD_CHANGED = '2026-01-01';

const NOVEMBER_PERIOD_OLD = cite(
  'Minn. Stat. 205.13, subd. 1a',
  `${STATUTES_2024}205.13`,
  'In municipalities that do not hold a primary, an affidavit of candidacy must be filed no more than 70 days and not less than 56 days before the municipal general election held in March in any year, or a special election not held in conjunction with another election, and no more than 98 days nor less than 84 days before the municipal general election held in November of any year.',
  '2013-08-01',
  '2025-12-31',
);
const NOVEMBER_PERIOD = cite(
  'Minn. Stat. 205.13, subd. 1a',
  `${STATUTES}205.13`,
  'In municipalities that do not hold a primary, an affidavit of candidacy must be filed no more than 70 days and not less than 56 days before the municipal general election held in March in any year, or a special election not held in conjunction with another election, and no more than 112 days nor less than 98 days before the municipal general election held in November of any year.',
  NOVEMBER_PERIOD_CHANGED,
);
const PRIMARY_PERIOD = cite(
  'Minn. Stat. 205.13, subd. 1a',
  `${STATUTES}205.13`,
  'In a city nominating candidates at a primary, an affidavit of candidacy for a city office voted on in November must be filed no more than 84 days nor less than 70 days before the city primary.',
  IN_FORCE_2019,
);
const CLOSING_HOURS = cite(
  'Minn. Stat. 205.13, subd. 1a',
  `${STATUTES}205.13`,
  "The municipal clerk's office must be open for filing from 1:00 p.m. to 5:00 p.m. on the last day of the filing period.",
  IN_FORCE_2019,
);
const WHERE_TO_FILE = cite(
  'Minn. Stat. 205.13, subd. 1(a)',
  `${STATUTES}205.13`,
  'An individual who is eligible and desires to become a candidate for an office to be voted for at the municipal general election shall file an affidavit of candidacy with the municipal clerk.',
  IN_FORCE_2019,
);
const WITHDRAWAL = cite(
  'Minn. Stat. 205.13, subd. 6',
  `${STATUTES}205.13`,
  'A candidate for a municipal elective office may withdraw from the election by filing an affidavit of withdrawal with the municipal clerk no later than 5:00 p.m. two days after the last day for filing affidavits of candidacy.',
  IN_FORCE_2019,
);
const TOWN_FEE = cite(
  'Minn. Stat. 205.13, subd. 3(a)(3)',
  `${STATUTES}205.13`,
  '(3) in fourth class cities and towns, $2.',
  IN_FORCE_2019,
);

const NOVEMBER_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: NOVEMBER_PERIOD_OLD.validFrom,
    validTo: NOVEMBER_PERIOD_OLD.validTo,
    rule: { from: 98, to: 84, citation: NOVEMBER_PERIOD_OLD },
  },
  {
    validFrom: NOVEMBER_PERIOD_CHANGED,
    validTo: null,
    rule: { from: 112, to: 98, citation: NOVEMBER_PERIOD },
  },
];
const PRIMARY_WINDOW: Window = { from: 84, to: 70, citation: PRIMARY_PERIOD };
// The deadline source sheet prints the quote. Preserve both calendars in
// the same statutory sentence, including the November period in force then.
// Only the March offsets apply to the modeled March contest.
function marchWindow(date: IsoDate): Window {
  return { from: 70, to: 56, citation: selectVersion(NOVEMBER_WINDOWS, date).citation };
}

/** Two days after the close (205.13, subd. 6). */
const WITHDRAWAL_DAYS = 2;
/** The clerk's office is open to 5:00 p.m. on the last day (205.13, subd. 1a). */
const CLOSING_TIME = '17:00';
/** $2 in a town (205.13, subd. 3(a)(3)); a town may not set another amount. */
const TOWN_FEE_CENTS = 200;

/**
 * 645.15: "When the last day of the period falls on Saturday, Sunday, or a legal holiday, that day
 * shall be omitted from the computation." It reaches the last day only, so the closing and the
 * withdrawal deadline move to the next business day and the opening stays where it falls.
 */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = Number(d.slice(0, 4));
  const now = holidays(year);
  return roll(d, 'next_business_day', {
    ...now,
    holidays: [...now.holidays, ...holidays(year + 1).holidays],
  });
}

function affidavitTrack(
  anchor: IsoDate,
  window: Window,
  fee: Computed<{ kind: 'fixed'; cents: number }> | null,
  holidays: StateHolidays,
): TrackOut {
  const closes = lastDay(daysBefore(anchor, window.to), holidays);
  return {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(anchor, window.from), window.citation),
    closesOn: computed(closes, window.citation),
    closesTime: computed(CLOSING_TIME, CLOSING_HOURS),
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: computed<SignatureRule>({ kind: 'none' }, WHERE_TO_FILE),
    alternatives: [],
    whereToFile: computed('the municipal clerk', WHERE_TO_FILE),
    withdrawalDeadline: computed(lastDay(addDays(closes, WITHDRAWAL_DAYS), holidays), WITHDRAWAL),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { contest } = input;
  switch (input.office.trackSet) {
    case MN_MUNI_NO_PRIMARY:
      return contest.kind === 'general'
        ? [
            affidavitTrack(
              contest.date,
              selectVersion(NOVEMBER_WINDOWS, contest.date),
              null,
              holidays,
            ),
          ]
        : [];
    case MN_MUNI_WITH_PRIMARY:
      // The affidavits are filed before the primary; the general takes no papers (205.065, subd. 4).
      return contest.kind === 'primary'
        ? [affidavitTrack(contest.date, PRIMARY_WINDOW, null, holidays)]
        : [];
    case MN_MUNI_TOWN: {
      if (contest.kind !== 'general') {
        return [];
      }
      const isNovember = contest.date.slice(5, 7) === '11';
      return [
        affidavitTrack(
          contest.date,
          isNovember ? selectVersion(NOVEMBER_WINDOWS, contest.date) : marchWindow(contest.date),
          computed({ kind: 'fixed', cents: TOWN_FEE_CENTS }, TOWN_FEE),
          holidays,
        ),
      ];
    }
    default:
      throw new RangeError(`mn municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the last day of each canvass.

/** Laws 2026, chapter 102, section 9 (no effective-date clause: August 1, 2026 by 645.02). */
const CANVASS_CHANGED = '2026-08-01';

const CITY_CANVASS_OLD = cite(
  'Minn. Stat. 205.185, subd. 3(a)',
  `${STATUTES_2024}205.185`,
  'Between the third and tenth days after an election, the governing body of a city conducting any election including a special municipal election, or the governing body of a town conducting the general election in November shall act as the canvassing board, canvass the returns, and declare the results of the election.',
  IN_FORCE_2019,
  '2026-07-31',
);
const CITY_CANVASS = cite(
  'Minn. Stat. 205.185, subd. 3(a)',
  `${STATUTES}205.185`,
  'Between the third and 14th days after an election, the governing body of a city conducting any election including a special municipal election, or the governing body of a town conducting the general election in November shall act as the canvassing board, canvass the returns, and declare the candidate duly elected who received the highest number of votes for each municipal office and the results of any ballot questions.',
  CANVASS_CHANGED,
);
const TOWN_CANVASS_OLD = cite(
  'Minn. Stat. 205.185, subd. 3(a)',
  `${STATUTES_2024}205.185`,
  'The governing body of a town conducting the general election in March shall act as the canvassing board, canvass the returns, and declare the results of the election within two days after an election.',
  IN_FORCE_2019,
  '2026-07-31',
);
const TOWN_CANVASS = cite(
  'Minn. Stat. 205.185, subd. 3(a)',
  `${STATUTES}205.185`,
  'The governing body of a town conducting the general election in March shall act as the canvassing board, canvass the returns, and declare the candidate duly elected who received the highest number of votes for each town office and the results of any ballot question within two days after an election.',
  CANVASS_CHANGED,
);
const PRIMARY_CANVASS = cite(
  'Minn. Stat. 205.065, subd. 5',
  `${STATUTES}205.065`,
  'The canvass may be conducted on either the second or third day after the primary.',
  IN_FORCE_2019,
);

type Canvass = { readonly days: number; readonly citation: Citation };

const CITY_CANVASSES: readonly Versioned<Canvass>[] = [
  {
    validFrom: IN_FORCE_2019,
    validTo: '2026-07-31',
    rule: { days: 10, citation: CITY_CANVASS_OLD },
  },
  { validFrom: CANVASS_CHANGED, validTo: null, rule: { days: 14, citation: CITY_CANVASS } },
];
const TOWN_CANVASSES: readonly Versioned<Canvass>[] = [
  {
    validFrom: IN_FORCE_2019,
    validTo: '2026-07-31',
    rule: { days: 2, citation: TOWN_CANVASS_OLD },
  },
  { validFrom: CANVASS_CHANGED, validTo: null, rule: { days: 2, citation: TOWN_CANVASS } },
];

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { office, contest } = input;
  let canvass: Canvass | null = null;
  if (office.schedule === MN_MUNI_TOWN_MARCH && contest.kind === 'general') {
    canvass =
      contest.date.slice(5, 7) === '11'
        ? selectVersion(CITY_CANVASSES, contest.date)
        : selectVersion(TOWN_CANVASSES, contest.date);
  } else if (
    (office.schedule === MN_MUNI_CITY ||
      office.schedule === MN_MUNI_CITY_WITH_PRIMARY ||
      office.schedule === MN_MUNI_CITY_CHARTER) &&
    contest.kind === 'general'
  ) {
    canvass = selectVersion(CITY_CANVASSES, contest.date);
  } else if (
    (office.schedule === MN_MUNI_CITY_WITH_PRIMARY || office.schedule === MN_MUNI_CITY_CHARTER) &&
    contest.kind === 'primary'
  ) {
    canvass = { days: 3, citation: PRIMARY_CANVASS };
  }
  return canvass === null ? null : computed(addDays(contest.date, canvass.days), canvass.citation);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps, for the affidavit filed with the municipal
// clerk. A petition in place of a fee is optional and does not make signatures
// a general requirement. The auditor is not a default township filing office.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council', 'township-board', 'township-officer'];

type Note = NonNullable<RunPlanTemplate['steps'][number]['note']>;

// Some towns change calendars by local vote and may later return to March.
// No town-specific election date is certified by this statewide provision.
const TOWN_CALENDAR: Note = {
  quote:
    'A town may, by resolution or ordinance, designate the first Tuesday after the first Monday in November of either the even-numbered or the odd-numbered year as the date of the town general election.',
  sourceUrl: TOWN_GENERAL.sourceUrl,
  ruleCitation:
    'Minn. Stat. 205.075, subds. 1–2a — March is the default. Check the town clerk’s filing notice before relying on these dates.',
};

const TOWN_AUTHORIZATION: Note = {
  quote:
    'Subject to the approval of the county auditor, the town clerk may authorize candidates for township offices to file affidavits of candidacy with the county auditor.',
  sourceUrl: WHERE_TO_FILE.sourceUrl,
  ruleCitation: WHERE_TO_FILE.citation,
};

const MUNICIPAL_FEE_OPTION: Note = {
  quote:
    'A candidate for municipal office may file a petition in place of the filing fees specified in subdivision 3. The petition shall meet the requirements of section 204B.11, subdivision 2.',
  sourceUrl: TOWN_FEE.sourceUrl,
  ruleCitation: 'Minn. Stat. 205.13, subd. 4',
};

function municipalPlan(town: boolean): RunPlanTemplate {
  return {
    state: 'MN',
    validFrom: IN_FORCE_2019,
    steps: [
      step('check_eligibility', 'always', null, [], town ? TOWN_CALENDAR : null),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        town ? TOWN_AUTHORIZATION : null,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], MUNICIPAL_FEE_OPTION),
      // Even an unknown local fee hides pay_filing_fee. Keep the condition and
      // formula visible without assigning an amount or a signature count.
      step('file_paperwork', 'always', 'closes_on', [], LOCAL_FEE_PETITION),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const CITY_PLAN = municipalPlan(false);
const TOWN_PLAN = municipalPlan(true);

function step(
  id: RunPlanTemplate['steps'][number]['id'],
  when: RunPlanTemplate['steps'][number]['when'],
  anchor: RunPlanTemplate['steps'][number]['anchor'],
  formKinds: RunPlanTemplate['steps'][number]['formKinds'],
  note: Note | null = null,
): RunPlanTemplate['steps'][number] {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  if (on < IN_FORCE_2019) return null;
  return officeTypeId === 'township-board' || officeTypeId === 'township-officer'
    ? TOWN_PLAN
    : CITY_PLAN;
}

/** Minnesota's municipal family: city and town elections and their affidavits of candidacy. */
export const mnMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MN_MUNI_CITY, MN_MUNI_CITY_WITH_PRIMARY, MN_MUNI_CITY_CHARTER, MN_MUNI_TOWN_MARCH],
  trackSets: [MN_MUNI_NO_PRIMARY, MN_MUNI_WITH_PRIMARY, MN_MUNI_TOWN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

// Kansas's municipal family part (D-950): the elections of city and township officers.
// Every city elects at the municipal primary (the first Tuesday in August of odd-numbered years,
// held only where needed) and general election (the Tuesday succeeding the first Monday in November
// of odd-numbered years), from 2017 (K.S.A. 25-21a01(a)); candidates file a declaration with the
// county election officer by 12 noon, June 1, moved past a Saturday, Sunday or holiday
// (K.S.A. 25-21a03(b)). Township officers are nominated at the August primary of even-numbered years
// (K.S.A. 25-202, 25-203) and elected at the November election, the trustee and the treasurer from
// 1992 and the clerk from 1994, every fourth year (K.S.A. 25-1601). A unified government's and a
// home rule city's terms and election years are set by its own plan or ordinance (K.S.A. 12-344,
// 12-363, 12-184b), which this part gives no contest for.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { ksCountyCertification } from '../statutory-certification.ts';
import { TUESDAY, addDays, novemberElectionDay, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters/';
/** The Legislature's print of the Kansas Statutes as they stood in 2020. */
const LI_2020 = 'https://www.kslegislature.gov/li_2020/s/statute/025_000_0000_chapter/';

/** City offices at the municipal primary and general election of odd-numbered years. */
export const KS_MUNI_CITY = 'ks_muni_city';
/** Offices whose terms and years a unified government's plan or a city's ordinance sets. */
export const KS_MUNI_LOCAL_CYCLE = 'ks_muni_local_cycle';
/** The township trustee and treasurer: 1992 and every fourth year after. */
export const KS_MUNI_TOWNSHIP_TRUSTEE = 'ks_muni_township_trustee';
/** The township clerk: 1994 and every fourth year after. */
export const KS_MUNI_TOWNSHIP_CLERK = 'ks_muni_township_clerk';
/** A city office's declaration of candidacy. */
export const KS_MUNI_CITY_FILING = 'ks_muni_city_filing';
/** A township office's party declaration or petition, and its independent nomination petition. */
export const KS_MUNI_TOWNSHIP_FILING = 'ks_muni_township_filing';

function revisor(chapter: number, file: string): string {
  return `${REVISOR}ch${String(chapter)}/${file}.html`;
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

/** The help Kansas vote act moved municipal elections to the fall of odd-numbered years. */
const MUNICIPAL_FALL_FROM = '2017-01-01';
/** K.S.A. 25-21a03 as amended by L. 2019, ch. 36, § 3, in force April 25, 2019. */
const L2019_CH36 = '2019-04-25';
/** K.S.A. 25-21a01(f) as amended by L. 2016, ch. 55, § 2, in force July 1, 2016. */
const L2016_CH55 = '2016-07-01';
/** K.S.A. 25-205 as amended by L. 2015, ch. 88, § 29, in force July 1, 2015. */
const L2015_CH88 = '2015-07-01';
/** K.S.A. 25-303 and 25-305 as amended by L. 2023, ch. 79, in force July 1, 2023. */
const L2023_CH79 = '2023-07-01';
/** The day before L. 2023, ch. 79 took effect. */
const BEFORE_L2023_CH79 = '2023-06-30';
/** K.S.A. 25-1601 as amended by L. 1992, ch. 161, § 2. */
const L1992_CH161 = '1992-04-30';

// ---------------------------------------------------------------------------------------------
// Contests.

const MUNICIPAL_ELECTIONS = cite(
  'K.S.A. 25-21a01(a)',
  revisor(25, '025_021a_0001'),
  'On and after January 1, 2017, all primary elections for members of the governing body and other elected officials of any municipality shall be held on the first Tuesday in August of 2017 and on such date thereafter of odd-numbered years, and all general elections for members of the governing body and other elected officials of any municipality shall be held on the Tuesday succeeding the first Monday in November of 2017 of odd-numbered years and on such date thereafter.',
  MUNICIPAL_FALL_FROM,
);
const TOWNSHIP_PRIMARY_NOW = cite(
  'K.S.A. 25-203',
  revisor(25, '025_002_0003'),
  'The primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  L2023_CH79,
);
const TOWNSHIP_PRIMARY_BEFORE = cite(
  'K.S.A. 25-203(a)',
  `${LI_2020}025_002_0000_article/025_002_0003_section/025_002_0003_k.pdf`,
  'the primary national, state, county and township election shall be held on the first Tuesday of August in even-numbered years for the nomination of all candidates to be voted for at the next following general election.',
  L1992_CH161,
  BEFORE_L2023_CH79,
);
const TRUSTEE_YEARS = cite(
  'K.S.A. 25-1601',
  revisor(25, '025_016_0001'),
  'At the general election held in November of 1992 and at the general election held in November of each fourth year thereafter, there shall be elected for a term of four years, a township trustee and a treasurer.',
  L1992_CH161,
);
const CLERK_YEARS = cite(
  'K.S.A. 25-1601',
  revisor(25, '025_016_0001'),
  'at the general election held in November of 1994, and at the general election held in November of each fourth year thereafter, there shall be elected for a term of four years, a township clerk.',
  L1992_CH161,
);

/**
 * The parties that nominate at the primary (K.S.A. 25-202(b)): "Democratic and Republican candidates
 * must run in the primary election to secure their party's nomination" (the Secretary of State's
 * candidate information page).
 */
export const KS_PRIMARY_PARTIES = ['democratic', 'republican'] as const;
/** The years of each township schedule: the first year and the cycle (K.S.A. 25-1601). */
const TRUSTEE_CYCLE = { first: 1992, every: 4 } as const;
const CLERK_CYCLE = { first: 1994, every: 4 } as const;

/** The first Tuesday in August (K.S.A. 25-21a01(a), 25-203). */
export function augustPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 1);
}

function inCycle(year: number, cycle: { readonly first: number; readonly every: number }): boolean {
  return Number.isInteger(year) && year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

function cityContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year % 2 === 0 || `${String(year)}-12-31` < MUNICIPAL_FALL_FROM) {
    return [];
  }
  return [
    {
      date: augustPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: MUNICIPAL_ELECTIONS,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: MUNICIPAL_ELECTIONS,
      electsOutright: false,
    },
  ];
}

function primaryCitation(date: IsoDate): Citation {
  return date < L2023_CH79 ? TOWNSHIP_PRIMARY_BEFORE : TOWNSHIP_PRIMARY_NOW;
}

function townshipContests(
  year: number,
  cycle: { readonly first: number; readonly every: number },
  general: Citation,
): readonly ContestOut[] {
  if (!inCycle(year, cycle)) {
    return [];
  }
  const primary = augustPrimaryDate(year);
  return [
    ...KS_PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: primaryCitation(primary),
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

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case KS_MUNI_CITY:
      return cityContests(year);
    // The terms and years are the unified government's plan or the city's ordinance (K.S.A.
    // 12-344(c), 12-363(c), 12-184b(c)), not read: no contest is given (D-923).
    case KS_MUNI_LOCAL_CYCLE:
      return [];
    case KS_MUNI_TOWNSHIP_TRUSTEE:
      return townshipContests(year, TRUSTEE_CYCLE, TRUSTEE_YEARS);
    case KS_MUNI_TOWNSHIP_CLERK:
      return townshipContests(year, CLERK_CYCLE, CLERK_YEARS);
    default:
      throw new RangeError(`ks municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing.

const CITY_DECLARATION = cite(
  'K.S.A. 25-21a03(b)',
  revisor(25, '025_021a_0003'),
  'The declarations for any municipality shall be filed with the county election officer not later than 12 noon, June 1, prior to the primary election in both even-numbered and odd-numbered years, or if such date falls on a Saturday, Sunday or holiday, then before 12 noon of the next day that is not a Saturday, Sunday or holiday.',
  L2019_CH36,
);
const CITY_FEE = cite(
  'K.S.A. 25-21a01(f)',
  revisor(25, '025_021a_0001'),
  '(f) Any person who meets the qualifications for the office sought may become a candidate for municipal office by filing a declaration of intent to become a candidate with the county election officer accompanied by a filing fee of $20.',
  L2016_CH55,
);
const TOWNSHIP_DECLARATION = cite(
  'K.S.A. 25-205(a)',
  revisor(25, '025_002_0005'),
  'They shall have had filed in their behalf, not later than 12 noon, June 1, prior to such primary election, or if such date falls on Saturday, Sunday or a holiday, then before 12 noon of the next following day that is not a Saturday, Sunday or a holiday, nomination petitions, as provided for in this act; or (2) they shall have filed not later than the time for filing nomination petitions, as above provided, with the proper officer a declaration of intention to become a candidate, accompanied by the fee required by law.',
  L2015_CH88,
);
const TOWNSHIP_FEE = cite(
  'K.S.A. 25-206(a)',
  revisor(25, '025_002_0006'),
  'for all township offices, $1.',
  L2015_CH88,
);
const TOWNSHIP_WHERE = cite(
  'K.S.A. 25-208',
  revisor(25, '025_002_0008'),
  '(2) For all county and township officers and precinct committeemen and committeewomen, in the office of the county election officer.',
  L2015_CH88,
);
const INDEPENDENT_BEFORE = cite(
  'K.S.A. 25-305(b)',
  `${LI_2020}025_003_0000_article/025_003_0005_section/025_003_0005_k.pdf`,
  '(b) Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer no later than 12:00 noon on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto, preceding a national, state, county or township general election.',
  L2015_CH88,
  BEFORE_L2023_CH79,
);
const INDEPENDENT_NOW = cite(
  'K.S.A. 25-305(b)',
  revisor(25, '025_003_0005'),
  '(b) Independent nomination petitions for the nomination of candidates for national, state, county and township offices shall be filed with the secretary of state or the county election officer no later than 12:00 noon on the Monday preceding the date fixed for the holding of primary elections in accordance with K.S.A. 25-203, and amendments thereto, preceding a national, state, county or township general election.',
  L2023_CH79,
);
const INDEPENDENT_SIGNERS_BEFORE = cite(
  'K.S.A. 25-303(d)',
  `${LI_2020}025_003_0000_article/025_003_0003_section/025_003_0003_k.pdf`,
  'Independent nominations of candidates for offices to be filled by the voters of a township may be made by nomination papers signed by not less than 5% of the current total of qualified voters of such township, computed as above provided, for each candidate, and in no case to be signed by less than 10 such voters of such township for each candidate.',
  L2015_CH88,
  BEFORE_L2023_CH79,
);
const INDEPENDENT_SIGNERS_NOW = cite(
  'K.S.A. 25-303(e)',
  revisor(25, '025_003_0003'),
  '(e) Independent nominations of candidates for offices to be filled by the voters of a township may be made by nomination papers signed by not less than 5% of the current total of qualified voters of such township, computed as above provided, for each candidate, and in no case to be signed by less than 10 such voters of such township for each candidate.',
  L2023_CH79,
);

const NOON = '12:00';
const JUNE = 6;

function dateOf(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function calendarOf(holidays: StateHolidays, year: number): HolidayCalendar {
  return holidays(year);
}

/** June 1 at noon, moved to the next day that is not a Saturday, Sunday or holiday. */
function juneFirst(year: number, holidays: StateHolidays): IsoDate {
  return roll(dateOf(year, JUNE, 1), 'next_business_day', calendarOf(holidays, year));
}

/** The Monday preceding the August primary (K.S.A. 25-305(b)). */
export function mondayBeforePrimary(year: number): IsoDate {
  return addDays(augustPrimaryDate(year), -1);
}

function baseTrack(
  kind: TrackKind,
  closes: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: openingNotSet(closes.citation, '2026-12-24', [closes.citation.citation]),
    closesOn: closes,
    closesTime: computed(NOON, closes.citation),
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

const TOWNSHIP_PRIMARY_WITHDRAWAL = cite(
  'K.S.A. 25-306a',
  revisor(25, '025_003_0006a'),
  'filed with the secretary of state in the case of national and state offices or with the county election officer in the case of county and township offices not later than 12:00 noon, on the day fixed for the deadline for filing of a petition for nomination or the declaration of intent to become a candidate in accordance with K.S.A. 25-205, and amendments thereto.',
  L1992_CH161,
);
const TOWNSHIP_NOMINATION_WITHDRAWAL = cite(
  'K.S.A. 25-306b(a)',
  revisor(25, '025_003_0006b'),
  'Except as provided by this section, no person who has been nominated by any means for any national, state, county or township office may be withdrawn from nomination after the day of the primary election.',
  L1992_CH161,
);

function cityTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.kind !== 'primary' || contest.date < CITY_DECLARATION.validFrom) {
    return [];
  }
  const closes = computed(juneFirst(yearOf(contest.date), holidays), CITY_DECLARATION);
  return [
    {
      ...baseTrack('nonpartisan', closes),
      fee: computed({ kind: 'fixed', cents: 2000 }, CITY_FEE),
      signatures: computed({ kind: 'none' }, CITY_FEE),
      whereToFile: computed('the county election officer', CITY_DECLARATION),
    },
  ];
}

function townshipTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.kind === 'primary' && contest.party !== null) {
    const closes = computed(juneFirst(year, holidays), TOWNSHIP_DECLARATION);
    return [
      {
        ...baseTrack('party_primary', closes),
        fee: computed({ kind: 'fixed', cents: 100 }, TOWNSHIP_FEE),
        signatures: computed({ kind: 'none' }, TOWNSHIP_FEE),
        whereToFile: computed('the county election officer', TOWNSHIP_WHERE),
        withdrawalDeadline: computed(closes.value, TOWNSHIP_PRIMARY_WITHDRAWAL),
      },
    ];
  }
  if (contest.kind === 'general') {
    const before = contest.date < L2023_CH79;
    const due = computed(mondayBeforePrimary(year), before ? INDEPENDENT_BEFORE : INDEPENDENT_NOW);
    return [
      {
        ...baseTrack('independent', due),
        petitionDue: due,
        fee: computed({ kind: 'none' }, due.citation),
        signatures: computed(
          { kind: 'percent_of_registered', percent: 5 },
          before ? INDEPENDENT_SIGNERS_BEFORE : INDEPENDENT_SIGNERS_NOW,
        ),
        whereToFile: computed('the county election officer', due.citation),
        withdrawalDeadline: computed(augustPrimaryDate(year), TOWNSHIP_NOMINATION_WITHDRAWAL),
      },
    ];
  }
  return [];
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case KS_MUNI_CITY_FILING:
      return cityTracks(input.contest, holidays);
    case KS_MUNI_TOWNSHIP_FILING:
      return townshipTracks(input.contest, holidays);
    default:
      throw new RangeError(`ks municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

/** The office types whose run plan this part answers. */
export const KS_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
] as const;
const CITY_TYPES: readonly string[] = ['mayor', 'city-council', 'city-officer'];
const RUN_PLAN_FROM: IsoDate = L2019_CH36;

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'KS',
    validFrom: RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({ ...step, formKinds: [...step.formKinds] })),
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
  if (kind === null || on < RUN_PLAN_FROM) {
    return null;
  }
  if (CITY_TYPES.includes(officeTypeId)) {
    return kind === 'nonpartisan' ? runPlanTemplate() : null;
  }
  if (officeTypeId === 'township-board' || officeTypeId === 'township-officer') {
    return kind === 'party_primary' || kind === 'independent' ? runPlanTemplate() : null;
  }
  return null;
}

/** Kansas's municipal family: city, unified government and township elections and filings. */
export const ksMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [KS_MUNI_CITY, KS_MUNI_LOCAL_CYCLE, KS_MUNI_TOWNSHIP_TRUSTEE, KS_MUNI_TOWNSHIP_CLERK],
  trackSets: [KS_MUNI_CITY_FILING, KS_MUNI_TOWNSHIP_FILING],
  runPlanOfficeTypes: [...KS_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => ksCountyCertification(contest),
  runPlan,
};

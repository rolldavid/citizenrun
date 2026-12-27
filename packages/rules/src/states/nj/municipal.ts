// New Jersey's municipal family part (D-950): the officers of every borough, city, town and township.
// Municipal officers on a general-law form are elected at the general election in November of every
// year (N.J.S.A. 40:45-1) and nominated at the June primary for the general election (19:13-1); a
// party candidate files a primary petition with the municipal clerk before 4:00 p.m. of the 71st day
// before the primary (19:23-6, 19:23-14), and a candidate nominated directly by petition files with
// the county clerk before 4:00 p.m. of the primary day (19:13-3, 19:13-9). A municipality governed
// by the Uniform Nonpartisan Elections Law elects on the second Tuesday in May (40:45-7), or on
// the day of the general election in November when chosen by ordinance (40:45-7.1), with petitions
// to the municipal clerk on or before the 75th day before (40:45-8). A body whose election day each
// unit sets gets no contest here.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { NJ_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { njLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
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

/** The Division of Elections' compilation of Title 19, chapters 10 to 19 ("copied from NJSA"). */
const TITLE_19_10 = 'https://nj.gov/state/dos-statutes-elections-19-10-19.shtml';
/** The same compilation, Title 19, chapters 1 to 9. */
const TITLE_19_01 = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
/** The same compilation, Title 19, chapters 20 to 29. */
const TITLE_19_20 = 'https://nj.gov/state/dos-statutes-elections-19-20-29.shtml';
/** The same compilation, the election sections of Title 40. */
const TITLE_40 = 'https://nj.gov/state/dos-statutes-elections-40.shtml';
/** P.L.2024, c.107 (the 2025 primary) on the Legislature's site. */
const PL_2024_C107 = 'https://pub.njleg.gov/Bills/2024/PL24/107_.HTM';
/** P.L.2018, c.66 (petitions of nomination) on the Legislature's site. */
const PL_2018_C66 = 'https://pub.njleg.gov/Bills/2018/PL18/66_.HTM';
/** P.L.2025, c.20 (signatures on petitions) on the Legislature's site. */
const PL_2025_C20 = 'https://pub.njleg.gov/Bills/2024/PL25/20_.HTM';

/**
 * The sections cited from the Division's compilation stand as it gives them; the fixtures start in
 * 2023, after their last amendments the compilation lists (2022, c.70 the latest, for 19:23-14), so
 * each is cited from the first day of the first fixtured year.
 */
const IN_FORCE = '2023-01-01';
/** P.L.2018, c.66: "This act shall take effect immediately." Approved July 20, 2018. */
const PL_2018_C66_FROM = '2018-07-20';
/** P.L.2023, c.124: "This act shall take effect immediately." Approved July 20, 2023. */
const PL_2023_C124_FROM = '2023-07-20';
/** P.L.2024, c.107: "This act shall take effect immediately." Approved December 31, 2024. */
const PL_2024_C107_FROM = '2024-12-31';
/** P.L.2025, c.20: "shall be retroactive to January 1, 2025". */
const PL_2025_C20_FROM = '2025-01-01';

/** Partisan municipal offices: the June primary of each party and the November general election. */
export const NJ_MUNI_GENERAL = 'nj_muni_general';
/** Regular municipal elections under the Uniform Nonpartisan Elections Law: May, nonpartisan. */
export const NJ_MUNI_NONPARTISAN = 'nj_muni_nonpartisan';
/** Regular municipal elections under the Uniform Nonpartisan Elections Law moved to November (40:45-7.1). */
export const NJ_MUNI_NONPARTISAN_NOVEMBER = 'nj_muni_nonpartisan_november';
/** A body whose election each unit's own form or charter dates: no contest (D-330). */
export const NJ_MUNI_LOCAL = 'nj_muni_local';
/** Primary petitions to the municipal clerk and direct-nomination petitions to the county clerk. */
export const NJ_MUNI_PARTISAN = 'nj_muni_partisan';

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

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Contests.

const JUNE = 6;
const MAY = 5;
const DECEMBER = 12;
/** The parties that hold primaries: the Democratic and Republican parties are the only recognized ones. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const PRIMARY_DAY = cite(
  'N.J.S.A. 19:2-1',
  TITLE_19_01,
  'Primary elections for delegates and alternates to national conventions of political parties and for the general election shall be held in each year on the Tuesday next after the first Monday in June between the hours of 6:00 A.M. and 8:00 P.M., Standard Time.',
);
const PRIMARY_2025 = cite(
  'P.L.2024, c.107, s.1',
  PL_2024_C107,
  'Notwithstanding the provisions of any law, rule, or regulation to the contrary, the primary election currently scheduled to take place on June 3, 2025 shall be rescheduled to take place on June 10, 2025.',
  PL_2024_C107_FROM,
  '2025-12-31',
);
const PETITIONS_2025 = cite(
  'P.L.2024, c.107, s.1',
  PL_2024_C107,
  'except that the deadlines related to nominating petitions and the drawing for ballot position pursuant to chapter 23 of Title 19 of the Revised Statutes, and the deadlines for mailing vote by mail ballots to voters pursuant to "The Vote By Mail Law," P.L.2009, c.79 (C.19:63-1 et seq.), shall correspond to the original primary election date of June 3, 2025.',
  PL_2024_C107_FROM,
  '2025-12-31',
);
const GENERAL_DAY = cite(
  'N.J.S.A. 40:45-1',
  TITLE_40,
  'Except as hereinafter provided in section 40:45-2 of this title, all municipal or charter elections shall be held and all officers required to be elected in any municipality, except officers first elected in newly created municipalities, shall be voted for and elected on the first Tuesday after the first Monday in November in each year,',
);
const MAY_ELECTION = cite(
  'N.J.S.A. 40:45-7',
  TITLE_40,
  'Except as may otherwise be provided by law for initial elections conducted in a municipality following its adoption of a plan or form of government, or a charter or an amendment thereto, regular municipal elections shall be held in each municipality governed by this act on the second Tuesday in May,',
);
const NOV_NONPARTISAN_ELECTION = cite(
  'N.J.S.A. 40:45-7.1',
  TITLE_40,
  'Any municipality governed by the provisions of the "Uniform Nonpartisan Elections Law," P.L.1981, c.379 (C.40:45-5 et seq.) may, by ordinance, choose to hold regular municipal elections on the day of the general election, the Tuesday after the first Monday in November.',
);
const MAY_RUNOFF_ELECTION = cite(
  'N.J.S.A. 40:45-19',
  TITLE_40,
  'a run-off election in the municipality or ward, as the case may be, shall be held on the fourth Tuesday next following that municipal election; unless in any year that Tuesday shall be the date upon which a primary election shall be held, in which case the run-off election shall be held on the fifth Tuesday next following the municipal election.',
);
const NOV_RUNOFF_ELECTION = cite(
  'N.J.S.A. 40:45-19',
  TITLE_40,
  'Alternatively, the run-off election shall be held at a special election on the subsequent Tuesday next after the first Monday in December in the case of a regular municipal election occurring on the day of the general election in November pursuant to subsection a. of section 1 of P.L.2009, c.196 (C.40:45-7.1).',
);
/** A regular May municipal run-off falls on the fourth Tuesday after the election (28 days), or the fifth Tuesday (35 days) when the fourth is primary day. */
const MAY_RUNOFF_FOURTH_DAYS = 28;
const MAY_RUNOFF_FIFTH_DAYS = 35;

type Primary = {
  /** The primary's date. */
  readonly date: IsoDate;
  readonly dateCitation: Citation;
  /** The date chapter 23's petition deadlines count back from. */
  readonly petitionAnchor: IsoDate;
  readonly petitionCitation: Citation | null;
};

/** The Tuesday next after the first Monday in June (19:2-1). */
function statutoryPrimary(year: number): Primary {
  const date = firstWeekdayAfter(nthWeekdayOfMonth(year, JUNE, MONDAY, 1), TUESDAY);
  return { date, dateCitation: PRIMARY_DAY, petitionAnchor: date, petitionCitation: null };
}

/** Each one-time move of the primary is its own version, chosen by the first day of the year. */
const PRIMARY_VERSIONS: readonly Versioned<(year: number) => Primary>[] = [
  { validFrom: '1900-01-01', validTo: '2024-12-31', rule: statutoryPrimary },
  {
    validFrom: '2025-01-01',
    validTo: '2025-12-31',
    rule: () => ({
      date: '2025-06-10',
      dateCitation: PRIMARY_2025,
      petitionAnchor: '2025-06-03',
      petitionCitation: PETITIONS_2025,
    }),
  },
  { validFrom: '2026-01-01', validTo: null, rule: statutoryPrimary },
];

/** The primary for the general election of `year`. */
export function primaryOf(year: number): Primary {
  return selectVersion(PRIMARY_VERSIONS, `${String(year)}-01-01`)(year);
}

/** The second Tuesday in May (40:45-7). */
export function mayElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MAY, TUESDAY, 2);
}

/** The fourth Tuesday next following the May municipal election, or the fifth when the fourth is primary day (40:45-19). */
export function mayRunoffDay(year: number): IsoDate {
  const election = mayElectionDay(year);
  const fourth = addDays(election, MAY_RUNOFF_FOURTH_DAYS);
  return fourth === primaryOf(year).date ? addDays(election, MAY_RUNOFF_FIFTH_DAYS) : fourth;
}

/** The statutory municipal run-off contest for May nonpartisan municipalities that adopted run-offs (40:45-18, 40:45-19). */
export function mayRunoffContest(year: number): ContestOut {
  return {
    date: mayRunoffDay(year),
    kind: 'general_runoff',
    party: null,
    dateCitation: MAY_RUNOFF_ELECTION,
    electsOutright: false,
  };
}

/** The Tuesday next after the first Monday in December following a November nonpartisan election (40:45-19). */
export function novemberRunoffDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, DECEMBER, MONDAY, 1), TUESDAY);
}

/** The statutory December run-off contest for November nonpartisan municipalities that adopted run-offs (40:45-18, 40:45-19). */
export function novemberRunoffContest(year: number): ContestOut {
  return {
    date: novemberRunoffDay(year),
    kind: 'general_runoff',
    party: null,
    dateCitation: NOV_RUNOFF_ELECTION,
    electsOutright: false,
  };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case NJ_MUNI_GENERAL: {
      const primary = primaryOf(year);
      return [
        ...PRIMARY_PARTIES.map((party): ContestOut => ({
          date: primary.date,
          kind: 'primary',
          party,
          dateCitation: primary.dateCitation,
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
    case NJ_MUNI_NONPARTISAN:
      // A run-off (40:45-19, computed by `mayRunoffDay` / `mayRunoffContest`) is held only where
      // the voters adopted run-offs (40:45-18).
      return [
        {
          date: mayElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: MAY_ELECTION,
          electsOutright: false,
        },
      ];
    case NJ_MUNI_NONPARTISAN_NOVEMBER:
      // A December run-off (40:45-19, computed by `novemberRunoffDay` / `novemberRunoffContest`)
      // is held only where the voters adopted run-offs (40:45-18).
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: NOV_NONPARTISAN_ELECTION,
          electsOutright: false,
        },
      ];
    case NJ_MUNI_LOCAL:
      return [];
    default:
      throw new RangeError(`nj municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Petitions.

const PRIMARY_PETITION_DUE = cite(
  'N.J.S.A. 19:23-14',
  TITLE_19_20,
  'Petitions addressed to the Secretary of State, the county clerks, or the municipal clerks shall be filed with such officers, respectively, before 4:00 p.m. of the 71st day next preceding the day of the holding of the primary election for the general election.',
);
const PRIMARY_PETITION_WHERE = cite(
  'N.J.S.A. 19:23-6',
  TITLE_19_20,
  'All other petitions shall be addressed to the clerks of municipalities.',
);
const DIRECT_PETITION_DUE = cite(
  'N.J.S.A. 19:13-9',
  TITLE_19_10,
  'All such petitions and acceptances thereof shall be filed with the officer or officers to whom they are addressed before 4:00 p.m. of the day of the holding of the primary election for the general election in this Title provided.',
);
const DIRECT_PETITION_WHERE = cite(
  'N.J.S.A. 19:13-3',
  TITLE_19_10,
  'petitions naming candidates to be voted for by all the voters of a single county, or more than a single political division thereof, and all other petitions naming candidates to be voted for at the general election, shall be addressed to the clerks of the respective counties wherein the officers nominated are to be voted for.',
);
const PRIMARY_DECLINATION = cite(
  'N.J.S.A. 19:23-13',
  TITLE_19_20,
  'or in writing filed within three days after the last day for filing such petition with the county clerk or municipal clerk with whom such petition had been filed, decline to stand as a candidate',
);
const DIRECT_DECLINATION = cite(
  'N.J.S.A. 19:13-16',
  TITLE_19_10,
  'When a person nominated as herein provided by direct petition or State convention for election to public office at the general election shall, at least 81 days before the day of the general election, in a writing signed by him and duly acknowledged, notify the officer with whom the original petition or certificate of nomination was filed that he declines the nomination, the nomination shall be void.',
);
const SUNDAY_OR_HOLIDAY = cite(
  'N.J.S.A. 19:11-1',
  TITLE_19_10,
  'Should the day for the filing of any petition, declination, resignation, instrument in writing or other paper or document required to be filed in any office under the provisions of this title, or for the performance of any duty required by this title by any person, candidate or official, fall upon the first day of the week, commonly called Sunday, or any legal holiday, such filing or performance of duty shall be effected upon the next following business day.',
);
const NONPARTISAN_DUE_64 = cite(
  'N.J.S.A. 40:45-8',
  PL_2018_C66,
  'On or before the 64th day prior to a regular municipal election, the names of candidates for all elective offices shall be filed with the municipal clerk,',
  PL_2018_C66_FROM,
  '2023-07-19',
);
const NONPARTISAN_DUE_75 = cite(
  'N.J.S.A. 40:45-8',
  TITLE_40,
  'On or before the 75th day prior to a regular municipal election, the names of candidates for all elective offices shall be filed with the municipal clerk,',
  PL_2023_C124_FROM,
);

/** The partisan primary's signers by the population of the municipality (19:23-8(c)). */
const PRIMARY_SIGNERS = cite(
  'N.J.S.A. 19:23-8(c)',
  PL_2025_C20,
  'The petitions for candidates to be voted for by the voters of a political party throughout a municipality shall in the aggregate be signed by a number of such voters based upon the population of the municipality or ward as ascertained by the last Federal census as follows: (1) at least 100 of such voters in municipalities or wards having a population in excess of 50,000; (2) at least 75 of such voters in municipalities or wards having a population in excess of 25,000 and up to 50,000; (3) at least 50 of such voters in municipalities or wards having a population in excess of 10,000 and up to 25,000;',
  PL_2025_C20_FROM,
);
/** The nonpartisan petition's signers by the population of the municipality (40:45-8(a)). */
const NONPARTISAN_SIGNERS = cite(
  'N.J.S.A. 40:45-8(a)',
  PL_2025_C20,
  'The petition of nomination shall consist of individual certificates equal to a number based upon the population of the municipality or ward as ascertained by the last Federal census, as follows: (1) at least 100 in municipalities or wards having a population in excess of 50,000; (2) at least 75 in municipalities or wards having a population in excess of 25,000 and up to 50,000; (3) at least 50 in municipalities or wards having a population in excess of 10,000 and up to 25,000; (4) at least 25 in municipalities or wards having a population in excess of 5,000 and up to 10,000; (5) at least 10 in municipalities or wards having a population in excess of 2,500 and up to 5,000; and (6) at least five in municipalities or wards having a population up to 2,500.',
  PL_2025_C20_FROM,
);

/** Before 4:00 p.m.: the hour 19:23-14 and 19:13-9 state. */
const FOUR_PM = '16:00';
/** The 71st day before the primary (19:23-14). */
const PRIMARY_PETITION_DAYS = 71;

type Tier = { readonly above: number; readonly count: number };
/** 19:23-8(c)(1) to (3); below 10,001 the count is the lesser of a number and a share of votes. */
const PRIMARY_TIERS: readonly Tier[] = [
  { above: 50_000, count: 100 },
  { above: 25_000, count: 75 },
  { above: 10_000, count: 50 },
];
/** 40:45-8(a)(1) to (6). */
const NONPARTISAN_TIERS: readonly Tier[] = [
  { above: 50_000, count: 100 },
  { above: 25_000, count: 75 },
  { above: 10_000, count: 50 },
  { above: 5_000, count: 25 },
  { above: 2_500, count: 10 },
  { above: 0, count: 5 },
];

/**
 * The signers a municipality-wide office needs, from the population the office reference carries.
 * A ward office's count turns on the ward's population, which the reference does not carry.
 */
function tieredSigners(
  office: OfficeRef,
  contestDate: IsoDate,
  tiers: readonly Tier[],
  citation: Citation,
): Computed<SignatureRule> | null {
  const { population } = office;
  if (
    contestDate < PL_2025_C20_FROM ||
    population === null ||
    office.templateKey.endsWith('-ward')
  ) {
    return null;
  }
  const tier = tiers.find((t) => population > t.above);
  return tier === undefined ? null : computed({ kind: 'fixed', count: tier.count }, citation);
}

/** The calendar of `year` with the holidays of the year after it. */
function rollCalendar(holidays: StateHolidays, year: number): HolidayCalendar {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/** A Title 19 day on a Sunday or a legal holiday moves to the next business day (19:11-1). */
function title19Day(d: IsoDate, holidays: StateHolidays): { date: IsoDate; rolled: boolean } {
  const cal = rollCalendar(holidays, yearOf(d));
  const holiday = cal.holidays.some((h) => h.date === d);
  if (weekdayOf(d) !== SUNDAY && !holiday) {
    return { date: d, rolled: false };
  }
  return { date: roll(d, 'next_business_day', cal), rolled: true };
}

function partyTrack(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const primary = primaryOf(yearOf(contest.date));
  const unrolled = daysBefore(primary.petitionAnchor, PRIMARY_PETITION_DAYS);
  const { date, rolled } = title19Day(unrolled, holidays);
  const citation = rolled ? SUNDAY_OR_HOLIDAY : (primary.petitionCitation ?? PRIMARY_PETITION_DUE);
  const due = computed(date, citation);
  const declined = title19Day(addDays(date, 3), holidays);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(PRIMARY_PETITION_DUE, '2026-12-24', [PRIMARY_PETITION_DUE.citation]),
    closesOn: due,
    closesTime: computed(FOUR_PM, PRIMARY_PETITION_DUE),
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: tieredSigners(office, contest.date, PRIMARY_TIERS, PRIMARY_SIGNERS),
    alternatives: [],
    whereToFile: computed('the municipal clerk', PRIMARY_PETITION_WHERE),
    withdrawalDeadline: computed(
      declined.date,
      declined.rolled ? SUNDAY_OR_HOLIDAY : PRIMARY_DECLINATION,
    ),
  };
}

function directTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const primary = primaryOf(yearOf(contest.date));
  const { date, rolled } = title19Day(primary.date, holidays);
  const due = computed(date, rolled ? SUNDAY_OR_HOLIDAY : DIRECT_PETITION_DUE);
  const declined = title19Day(daysBefore(contest.date, 81), holidays);
  return {
    track: 'independent',
    opensOn: openingNotSet(DIRECT_PETITION_DUE, '2026-12-24', [DIRECT_PETITION_DUE.citation]),
    closesOn: due,
    closesTime: computed(FOUR_PM, DIRECT_PETITION_DUE),
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    // Five percent of the vote for the General Assembly at the last election in the municipality,
    // and no more than 250 (19:13-5): no signature rule expresses that base.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county clerk', DIRECT_PETITION_WHERE),
    withdrawalDeadline: computed(
      declined.date,
      declined.rolled ? SUNDAY_OR_HOLIDAY : DIRECT_DECLINATION,
    ),
  };
}

/** 40:45-8's day before the May election, by the version in force on the election day. */
const NONPARTISAN_DUE: readonly Versioned<{ days: number; citation: Citation }>[] = [
  {
    validFrom: PL_2018_C66_FROM,
    validTo: '2023-07-19',
    rule: { days: 64, citation: NONPARTISAN_DUE_64 },
  },
  { validFrom: PL_2023_C124_FROM, validTo: null, rule: { days: 75, citation: NONPARTISAN_DUE_75 } },
];

function nonpartisanTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const { days, citation } = selectVersion(NONPARTISAN_DUE, contest.date);
  // 40:45-8 moves no day off a weekend or holiday, and states no hour.
  const due = computed(daysBefore(contest.date, days), citation);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(citation, '2026-12-24', [citation.citation]),
    closesOn: due,
    closesTime: null,
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: tieredSigners(office, contest.date, NONPARTISAN_TIERS, NONPARTISAN_SIGNERS),
    alternatives: [],
    whereToFile: computed('the municipal clerk', citation),
    withdrawalDeadline: null,
  };
}

/**
 * A party candidate files a primary petition; a candidate nominated directly files a petition for
 * the general election; a nonpartisan candidate files a petition of nomination. Write-in votes need
 * no filing, so no write-in track is given.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case NJ_MUNI_PARTISAN:
      if (contest.kind === 'primary') {
        return [partyTrack(office, contest, holidays)];
      }
      return contest.kind === 'general' ? [directTrack(contest, holidays)] : [];
    case NJ_MUNI_NONPARTISAN:
      return contest.kind === 'general' ? [nonpartisanTrack(office, contest)] : [];
    case NJ_MUNI_LOCAL:
      return [];
    default:
      throw new RangeError(`nj municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps.

/** The office types whose run plan this part answers. */
export const NJ_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'township-board'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'nonpartisan'];

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(NJ_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < IN_FORCE
  ) {
    return null;
  }
  return {
    state: 'NJ',
    validFrom: IN_FORCE,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** New Jersey's municipal family: the November and May municipal elections and their petitions. */
export const njMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [NJ_MUNI_GENERAL, NJ_MUNI_NONPARTISAN, NJ_MUNI_NONPARTISAN_NOVEMBER, NJ_MUNI_LOCAL],
  trackSets: [NJ_MUNI_PARTISAN, NJ_MUNI_NONPARTISAN, NJ_MUNI_LOCAL],
  runPlanOfficeTypes: [...NJ_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => njLocalCertification(contest),
  runPlan,
};

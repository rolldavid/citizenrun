// New York's school and education boards (D-950, D-951). Independent school districts elect their
// boards at the annual meeting and election on the third Tuesday of May, every year, nominating by
// petition filed with the district (union free, central and common districts) or with the board of
// education (small city school districts). The boards of the city school districts of Buffalo,
// Rochester and Syracuse are elected at the November election in the years their members' terms
// expire, which no source read gives (D-923): they have no generated contest.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { daysBefore, nthWeekdayOfMonth, roll, TUESDAY } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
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

const STATE = 'NY';

/** The annual meeting and election of a school district: the third Tuesday of May, every year. */
export const NY_SCHOOL_ANNUAL = 'ny_school_annual';
/** The November elections of the boards of Buffalo, Rochester and Syracuse (Article 52). */
export const NY_SCHOOL_LARGE_CITY = 'ny_school_large_city';
/** A union free or central school district's nominating petition (Educ. Law § 2018(a)). */
export const NY_SCHOOL_BOARD_PETITION = 'ny_school_board_petition';
/** A small city school district's nominating petition (Educ. Law § 2608(1)). */
export const NY_SCHOOL_CITY_PETITION = 'ny_school_city_petition';
/** Rensselaer's petition (Educ. Law § 2502(9-a)): no track is written, see `noTracks`. */
export const NY_SCHOOL_RENSSELAER = 'ny_school_rensselaer';
/** A common school district's trustees (Educ. Law § 2018(c)): no filing deadline is stated. */
export const NY_SCHOOL_COMMON = 'ny_school_common';

const SCHEDULES = [NY_SCHOOL_ANNUAL, NY_SCHOOL_LARGE_CITY] as const;
const TRACK_SETS = [
  NY_SCHOOL_BOARD_PETITION,
  NY_SCHOOL_CITY_PETITION,
  NY_SCHOOL_RENSSELAER,
  NY_SCHOOL_COMMON,
  NY_SCHOOL_LARGE_CITY,
] as const;

const LAW = 'https://legislation.nysenate.gov/pdf/laws';
const EDN_2002 = `${LAW}/EDN2002/`;
const EDN_2018 = `${LAW}/EDN2018/`;
const EDN_2601_A = `${LAW}/EDN2601-A/`;
const EDN_2608 = `${LAW}/EDN2608/`;
const GCN_25_A = `${LAW}/GCN25-A/`;

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2021-01-01';
/** § 2608(1) as amended: the twentieth day until July 1, 2027, the thirtieth day from it. */
const CITY_THIRTIETH_FROM: IsoDate = '2027-07-01';
const CITY_TWENTIETH_TO: IsoDate = '2027-06-30';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ANNUAL_ELECTION = cite(
  'N.Y. Educ. Law § 2002(1)',
  EDN_2002,
  'The annual meeting and election of each school district shall be held on the third Tuesday of May in each year',
);
const CITY_ANNUAL_ELECTION = cite(
  'N.Y. Educ. Law § 2601-a(2)',
  EDN_2601_A,
  'The annual meeting and election of each such city school district shall be held on the third Tuesday of May in each year',
);
const BOARD_PETITION_DUE = cite(
  'N.Y. Educ. Law § 2018(a)',
  EDN_2018,
  'Each petition shall be filed in the office of the clerk of the district between the hours of nine a.m. and five p.m., not later than the thirtieth day preceding the school meeting or election at which the candidates nominated are to be elected.',
);
const BOARD_PETITION_WHERE = cite(
  'N.Y. Educ. Law § 2018(a)',
  EDN_2018,
  'Each petition shall be directed to the clerk of the school district',
);
const CITY_PETITION_DUE_20 = cite(
  'N.Y. Educ. Law § 2608(1)',
  EDN_2608,
  'Such petitions shall be filed in the office of the clerk of the board of education between the hours of nine a.m. and five p.m., on or before the twentieth day preceding the day of the annual election.',
  FROM,
  CITY_TWENTIETH_TO,
);
const CITY_PETITION_DUE_30 = cite(
  'N.Y. Educ. Law § 2608(1) (effective July 1, 2027)',
  EDN_2608,
  'Such petitions shall be filed in the office of the clerk of the board of education between the hours of nine a.m. and five p.m., on or before the thirtieth day preceding the day of the annual election.',
  CITY_THIRTIETH_FROM,
);
const CITY_SIGNATURES = cite(
  'N.Y. Educ. Law § 2608(1)',
  EDN_2608,
  'Candidates for members of the board of education in a city school district shall be nominated by petition directed to the board of education and signed by at least one hundred persons qualified to vote at school elections in such district.',
);
const NEXT_BUSINESS_DAY = cite(
  'N.Y. Gen. Constr. Law § 25-a(1)',
  GCN_25_A,
  'When any period of time, computed from a certain day, within which or after which or before which an act is authorized or required to be done, ends on a Saturday, Sunday or a public holiday, such act may be done on the next succeeding business day',
);

/** The thirtieth day before the election (§ 2018(a)): always a Sunday before a Tuesday. */
const BOARD_PETITION_DAYS = 30;
const CITY_PETITION_DAYS_BEFORE_2027_07 = 20;
const CITY_PETITION_DAYS_FROM_2027_07 = 30;
const CITY_SIGNATURE_COUNT = 100;
/** "between the hours of nine a.m. and five p.m." */
const CLOSING_HOUR = '17:00';

/** The annual meeting and election of `year`: the third Tuesday of May (Educ. Law § 2002(1)). */
export function annualElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function annualContests(office: OfficeRef, year: number): readonly ContestOut[] {
  return [
    {
      date: annualElection(year),
      kind: 'general',
      party: null,
      dateCitation:
        office.trackSet === NY_SCHOOL_CITY_PETITION ? CITY_ANNUAL_ELECTION : ANNUAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/**
 * The last filing day `days` before the election, moved off a Saturday, Sunday or public holiday
 * to the next business day (General Construction Law § 25-a), cited to the section that sets it or,
 * when it moved, to § 25-a.
 */
function lastDay(
  election: IsoDate,
  days: number,
  rule: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const unrolled = daysBefore(election, days);
  const rolled = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(rolled, rolled === unrolled ? rule : NEXT_BUSINESS_DAY);
}

function boardPetition(election: IsoDate, holidays: StateHolidays): TrackOut {
  const closesOn = lastDay(election, BOARD_PETITION_DAYS, BOARD_PETITION_DUE, holidays);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(BOARD_PETITION_DUE, '2026-12-24', [BOARD_PETITION_DUE.citation]),
    closesOn,
    closesTime: computed(CLOSING_HOUR, BOARD_PETITION_DUE),
    petitionOpens: null,
    petitionDue: closesOn,
    // Petition-only filing; New York Education Law charges no filing fee.
    fee: computed({ kind: 'none' }, BOARD_PETITION_DUE),
    // Twenty-five or two per cent of the last annual election's voters, whichever is greater: the
    // larger number needs the district's poll list, which is not loaded.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the clerk of the school district', BOARD_PETITION_WHERE),
    withdrawalDeadline: null,
  };
}

function cityPetition(election: IsoDate, holidays: StateHolidays): TrackOut {
  const thirtieth = election >= CITY_THIRTIETH_FROM;
  const rule = thirtieth ? CITY_PETITION_DUE_30 : CITY_PETITION_DUE_20;
  const days = thirtieth ? CITY_PETITION_DAYS_FROM_2027_07 : CITY_PETITION_DAYS_BEFORE_2027_07;
  const closesOn = lastDay(election, days, rule, holidays);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(rule, '2026-12-24', [rule.citation]),
    closesOn,
    closesTime: computed(CLOSING_HOUR, rule),
    petitionOpens: null,
    petitionDue: closesOn,
    fee: computed({ kind: 'none' }, rule),
    signatures: computed({ kind: 'fixed', count: CITY_SIGNATURE_COUNT }, CITY_SIGNATURES),
    alternatives: [],
    whereToFile: computed('the clerk of the board of education', rule),
    withdrawalDeadline: null,
  };
}

function checkSchedule(office: OfficeRef): void {
  if (!(SCHEDULES as readonly string[]).includes(office.schedule)) {
    throw new RangeError(`ny schools: unknown schedule ${office.schedule}`);
  }
}

function tracksFor(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (!(TRACK_SETS as readonly string[]).includes(office.trackSet)) {
    throw new RangeError(`ny schools: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'general' || contest.date !== annualElection(yearOf(contest.date))) {
    return [];
  }
  switch (office.trackSet) {
    case NY_SCHOOL_BOARD_PETITION:
      return [boardPetition(contest.date, holidays)];
    case NY_SCHOOL_CITY_PETITION:
      return [cityPetition(contest.date, holidays)];
    default:
      // Rensselaer (§ 2502(9-a)(c) files with the board of elections, its district's own page with
      // the district clerk on another day), common districts (§ 2018(c) states no deadline) and
      // the large cities (no contest): no track is written.
      return [];
  }
}

function generic(validFrom: IsoDate): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    note: null,
  }));
  return {
    state: STATE,
    validFrom,
    steps,
    // No section read sets a notary fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD = 'school-board';
const BOARD_PLAN = generic(FROM);

function boardRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || track !== 'nonpartisan' || on < FROM) {
    return null;
  }
  return BOARD_PLAN;
}

export const nySchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: SCHEDULES,
  trackSets: TRACK_SETS,
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    checkSchedule(office);
    // D-923: the large cities' election years are in no source read.
    return office.schedule === NY_SCHOOL_ANNUAL ? annualContests(office, year) : [];
  },
  filingTracks: ({ office, contest }, holidays) => tracksFor(office, contest, holidays),
  // No canvass or certification section was read for these elections: no computable date (D-322).
  certificationDate: () => null,
  runPlan: boardRunPlan,
};

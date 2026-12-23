// New Jersey's school and education boards (D-950, D-951). Members of the boards of education of
// local and regional school districts are elected at the annual school election, which the statute
// holds on the third Tuesday in April (D-330: a district that moved its election to November holds
// it with the general election, a local exception), and are nominated directly by petition filed
// with the secretary of the board of education. School elections are nonpartisan.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { daysBefore, nthWeekdayOfMonth, TUESDAY } from '../../dates.ts';
import { NJ_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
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

const STATE = 'NJ';

/** The annual school election on the third Tuesday in April (N.J.S.A. 19:60-1(a)). */
export const NJ_SCHOOL_ANNUAL = 'nj_school_annual';
/** A board of education candidate's nominating petition (N.J.S.A. 19:60-7). */
export const NJ_SCHOOL_PETITION = 'nj_school_petition';

const DOS_TITLE_19_60 = 'https://www.nj.gov/state/dos-statutes-elections-19-60-63.shtml';
const PL_2023_C_124 = 'https://pub.njleg.state.nj.us/Bills/2022/PL23/124_.HTM';
const PL_2025_C_20 = 'https://pub.njleg.state.nj.us/Bills/2024/PL25/20_.HTM';

/** The earliest contest this part's rules are fixtured for. */
export const NJ_SCHOOL_FROM: IsoDate = '2024-01-01';
/** P.L.2025, c.20 raised the signatures from 10 to 25, retroactive to January 1, 2025. */
const TWENTY_FIVE_FROM: IsoDate = '2025-01-01';
const TEN_TO: IsoDate = '2024-12-31';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = NJ_SCHOOL_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ANNUAL_ELECTION = cite(
  'N.J.S.A. 19:60-1(a)',
  DOS_TITLE_19_60,
  'Except as otherwise provided in this section, an annual school election shall be held in a Type II district on the third Tuesday in April.',
);
const PETITION_DUE = cite(
  'N.J.S.A. 19:60-7',
  DOS_TITLE_19_60,
  'filed with the secretary of the board of education on or before four p.m. of the 50th day preceding the date of the April school election',
);
const PETITION_WHERE = cite(
  'N.J.S.A. 19:60-5',
  DOS_TITLE_19_60,
  'each nominating petition for a candidate to be voted upon at a school election shall be addressed to the secretary of the board of education',
);
const WITHDRAWAL = cite(
  'N.J.S.A. 19:60-7',
  DOS_TITLE_19_60,
  'Any candidate may withdraw as a candidate in a school election by filing a notice in writing, signed by the candidate, of such withdrawal with the secretary of the board of education before the 44th day before the date of the April election',
);
const SIGNATURES_10 = cite(
  'N.J.S.A. 19:60-7 (as amended by P.L.2023, c.124)',
  PL_2023_C_124,
  'a petition of nomination for such office shall be signed by at least 10 persons, one of whom may be the candidate',
  NJ_SCHOOL_FROM,
  TEN_TO,
);
const SIGNATURES_25 = cite(
  'N.J.S.A. 19:60-7 (as amended by P.L.2025, c.20, retroactive to January 1, 2025)',
  PL_2025_C_20,
  'a petition of nomination for such office shall be signed by at least 25 persons, one of whom may be the candidate',
  TWENTY_FIVE_FROM,
);

/** The 50th day before the election, a Monday; withdrawal before the 44th day, a Saturday. */
const PETITION_DAYS = 50;
const WITHDRAWAL_DAYS = 45;
/** "on or before four p.m." */
const CLOSING_HOUR = '16:00';
const SIGNATURES_BEFORE_2025 = 10;
const SIGNATURES_FROM_2025 = 25;
const APRIL = 4;
const THIRD = 3;

/** The annual school election of `year`: the third Tuesday in April (N.J.S.A. 19:60-1(a)). */
export function annualSchoolElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, THIRD);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function annualContests(year: number): readonly ContestOut[] {
  // No contest before the fixtured years: the 2023 election was held on April 25, a date the
  // Commissioner of Education set in place of the third Tuesday (19:60-1(a)).
  if (year < yearOf(NJ_SCHOOL_FROM)) {
    return [];
  }
  return [
    {
      date: annualSchoolElection(year),
      kind: 'general',
      party: null,
      dateCitation: ANNUAL_ELECTION,
      electsOutright: false,
    },
  ];
}

function petitionTrack(election: IsoDate): TrackOut {
  const closesOn = computed(daysBefore(election, PETITION_DAYS), PETITION_DUE);
  const twentyFive = election >= TWENTY_FIVE_FROM;
  return {
    track: 'nonpartisan',
    // No section read names a first day to circulate or file a petition.
    opensOn: null,
    closesOn,
    closesTime: computed(CLOSING_HOUR, PETITION_DUE),
    petitionOpens: null,
    petitionDue: closesOn,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: computed(
      { kind: 'fixed', count: twentyFive ? SIGNATURES_FROM_2025 : SIGNATURES_BEFORE_2025 },
      twentyFive ? SIGNATURES_25 : SIGNATURES_10,
    ),
    alternatives: [],
    whereToFile: computed('the secretary of the board of education', PETITION_WHERE),
    withdrawalDeadline: computed(daysBefore(election, WITHDRAWAL_DAYS), WITHDRAWAL),
  };
}

function checkSchedule(office: OfficeRef): void {
  if (office.schedule !== NJ_SCHOOL_ANNUAL) {
    throw new RangeError(`nj schools: unknown schedule ${office.schedule}`);
  }
}

function tracksFor(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== NJ_SCHOOL_PETITION) {
    throw new RangeError(`nj schools: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year < yearOf(NJ_SCHOOL_FROM) ||
    contest.date !== annualSchoolElection(year)
  ) {
    return [];
  }
  return [petitionTrack(contest.date)];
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
const BOARD_PLAN = generic(NJ_SCHOOL_FROM);

function boardRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || track !== 'nonpartisan' || on < NJ_SCHOOL_FROM) {
    return null;
  }
  return BOARD_PLAN;
}

export const njSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [NJ_SCHOOL_ANNUAL],
  trackSets: [NJ_SCHOOL_PETITION],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    checkSchedule(office);
    return annualContests(year);
  },
  filingTracks: ({ office, contest }) => tracksFor(office, contest),
  // The county board of canvassers meets 15 days after the election (19:19-1), but no section
  // read dates the certification itself: no computable date (D-322).
  certificationDate: () => null,
  runPlan: boardRunPlan,
};

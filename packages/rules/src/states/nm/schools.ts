// New Mexico's school and education boards (D-950): the local school boards and the community
// college boards, elected at the regular local election of the Local Election Act (the first Tuesday
// after the first Monday in November of each odd-numbered year, one contest of kind `general`), their
// declaration-of-candidacy and write-in filing days and their run plan. The Public Education
// Commission is held (no position item and no readable official roster), and the secretary of public
// education and the university regents are appointed, so this part has no schedule for them.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { daysBefore, novemberElectionDay } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'NM';

/** The regular local election: school boards and community college boards. */
export const NM_SCHOOL_LOCAL_ELECTION = 'nm_school_local_election';
/** The declaration of candidacy on the filing day, and the write-in declaration. */
export const NM_SCHOOL_LOCAL_NONPARTISAN = 'nm_school_local_nonpartisan';

/** The New Mexico Compilation Commission's unannotated Chapter 1 (the Election Code). */
const CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';

/**
 * The earliest contest this part gives: the 2021 regular local election, the first one fixtured.
 * The Act's earlier regular local election (2019) and the school board elections before the Act are
 * not modelled, so no contest is given before 2021.
 */
const FROM: IsoDate = '2021-01-01';
const FIRST_YEAR = 2021;

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: CHAPTER_1, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** NMSA 1978, § 1-22-3(A): the regular local election day. */
export const ELECTION_DAY = cite(
  'NMSA 1978, § 1-22-3(A)',
  'A regular local election shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
);

/** NMSA 1978, § 1-22-7(A): the filing day and its hours. */
export const FILING_DAY = cite(
  'NMSA 1978, § 1-22-7(A)',
  'A candidate for a position that will be filled at a regular local election shall file a declaration of candidacy with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the seventieth day before the date of the regular local election.',
);
const FILING_DAYS_BEFORE = 70;

/** NMSA 1978, § 1-22-8.1(C): the write-in declaration's day and hours. */
export const WRITE_IN_DAY = cite(
  'NMSA 1978, § 1-22-8.1(C)',
  'A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of intent to be a write-in candidate. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third day preceding the date of the election.',
);
const WRITE_IN_DAYS_BEFORE = 63;

/** NMSA 1978, § 1-10-6(D): the last day a withdrawal keeps a name off the ballot. */
export const WITHDRAWAL = cite(
  'NMSA 1978, § 1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election: (1) the candidate files with the proper filing officer a signed and notarized statement of withdrawal as a candidate in that election;",
);
const WITHDRAWAL_DAYS_BEFORE = 63;

/** NMSA 1978, § 1-1-5.9(C): a local candidate files with the county clerk where the candidate resides. */
export const WHERE_TO_FILE = cite(
  'NMSA 1978, § 1-1-5.9(C)',
  'declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const COUNTY_CLERK = 'the county clerk of the county in which the candidate resides';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The regular local election day of an odd-numbered `year`. */
export function localElectionDay(year: number): IsoDate {
  return novemberElectionDay(year);
}

function localContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year % 2 === 0) {
    return [];
  }
  return [
    {
      date: localElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

function localTracks(contest: ContestRef): readonly TrackOut[] {
  // Only the regular local election of an odd year from the first fixtured one has these papers.
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year < FIRST_YEAR ||
    year % 2 === 0 ||
    contest.date !== localElectionDay(year)
  ) {
    return [];
  }
  const filingDay = daysBefore(contest.date, FILING_DAYS_BEFORE);
  const writeInDay = daysBefore(contest.date, WRITE_IN_DAYS_BEFORE);
  return [
    {
      track: 'nonpartisan',
      // One filing day: the declaration is taken from 9:00 a.m. to 5:00 p.m. on it.
      opensOn: computed(filingDay, FILING_DAY),
      closesOn: computed(filingDay, FILING_DAY),
      closesTime: computed('17:00', FILING_DAY),
      petitionOpens: null,
      petitionDue: null,
      // The Local Election Act sets no fee, and Chapter 22 requires no nominating petition of a
      // school board candidate; the Act's petition "if required" is the local body's, not read.
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: computed(COUNTY_CLERK, WHERE_TO_FILE),
      withdrawalDeadline: computed(daysBefore(contest.date, WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
    },
    {
      track: 'write_in',
      opensOn: computed(writeInDay, WRITE_IN_DAY),
      closesOn: computed(writeInDay, WRITE_IN_DAY),
      closesTime: computed('17:00', WRITE_IN_DAY),
      petitionOpens: null,
      petitionDue: null,
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: computed(COUNTY_CLERK, WHERE_TO_FILE),
      withdrawalDeadline: null,
    },
  ];
}

/** The generic steps in the generic order, each with its generic anchor (03b section 4.14). */
function boardTemplate(): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
  }));
  return {
    state: STATE,
    validFrom: FROM,
    steps,
    // The declaration is sworn before a notary (1-22-8), but no section read sets the notary's fee;
    // none sets a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD = 'school-board';
const COLLEGE_BOARD = 'community-college-board';
const RUN_PLAN_TYPES: readonly string[] = [SCHOOL_BOARD, COLLEGE_BOARD];
const BOARD_TEMPLATE = boardTemplate();

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_TYPES.includes(officeTypeId) || on < FROM) {
    return null;
  }
  return track === 'nonpartisan' || track === 'write_in' ? BOARD_TEMPLATE : null;
}

export const nmSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [NM_SCHOOL_LOCAL_ELECTION],
  trackSets: [NM_SCHOOL_LOCAL_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => {
    if (office.schedule !== NM_SCHOOL_LOCAL_ELECTION) {
      throw new RangeError(`nm schools: unknown schedule ${office.schedule}`);
    }
    return localContests(year);
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet !== NM_SCHOOL_LOCAL_NONPARTISAN) {
      throw new RangeError(`nm schools: unknown track set ${office.trackSet}`);
    }
    return localTracks(contest);
  },
  // The state canvassing board's sections were not read for a computable date (D-322).
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};

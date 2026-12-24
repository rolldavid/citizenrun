// Pennsylvania's school and education boards (D-950, D-951): school directors, elected at the
// municipal election of each odd-numbered year and nominated at the municipal primary. A candidate
// for school director may be nominated by more than one party (cross-filing), so each party's
// primary is a contest with its own nomination petition track, and the general election carries the
// nomination papers of independent and minor-party candidates.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  TUESDAY,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { paCountyCertification } from '../statutory-certification.ts';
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

const STATE = 'PA';

/** The municipal primary and the municipal election of each odd-numbered year. */
export const PA_SCHOOL_MUNICIPAL = 'pa_school_municipal';
/** A school director's nomination petition in each party's primary, and nomination papers. */
export const PA_SCHOOL_CROSS_FILE = 'pa_school_cross_file';

/** The parties whose primaries nominate (a minor party nominates by papers, 25 P.S. § 2872.2). */
export const PA_SCHOOL_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
const COMPUTATION_OF_TIME =
  'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/01/00.019.008.000..HTM';
const CALENDAR_2025 =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2021-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MUNICIPAL_PRIMARY = cite(
  '25 P.S. § 2754',
  ELECTION_CODE,
  'There shall be a Municipal primary preceding each municipal election which shall be held on the third Tuesday of May in all odd-numbered years.',
);
const MUNICIPAL_ELECTION = cite(
  '25 P.S. § 2752',
  ELECTION_CODE,
  'The municipal election shall be held biennially on the Tuesday next following the first Monday of November in each odd-numbered year.',
);
const CIRCULATION = cite(
  '25 P.S. § 2868',
  ELECTION_CODE,
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
const PETITION_FILING = cite(
  '25 P.S. § 2873(d)',
  ELECTION_CODE,
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
// Keep both adjoining ten-signature paragraphs for a verifiable excerpt. The rule
// for school directors is the specific one in paragraph (35).
const PETITION_SIGNATURES = cite(
  '25 P.S. § 2872.1(35)',
  ELECTION_CODE,
  '(35) School director: Ten. (36) All other public and party offices: Ten.',
);
const PETITION_NO_FEE = cite(
  '25 P.S. § 2873(b.2)',
  ELECTION_CODE,
  'A filing fee shall not be paid for a nomination petition for any public office for which no compensation is provided by law',
);
const PETITION_WHERE = cite(
  '25 P.S. § 2873(a)',
  ELECTION_CODE,
  'Nomination petitions in all other cases shall be filed with the county boards of election of the respective counties.',
);
const PETITION_WITHDRAWAL = cite(
  '25 P.S. § 2874',
  ELECTION_CODE,
  'in the office of any county board of elections, not later than the ordinary closing hour of said office on the fifteenth day next succeeding the last day for filing nomination petitions in said office.',
);
const PAPERS_OPEN = cite(
  '25 P.S. § 2913(b)',
  ELECTION_CODE,
  'No nomination paper shall be circulated prior to the tenth Wednesday prior to the primary',
);
const PAPERS_CLOSE = cite(
  '25 P.S. §§ 2872.2, 2911 (Department of State, 2025 Municipal Election Calendar)',
  CALENDAR_2025,
  'Friday, August 1, 2025 Deadline to Circulate and File Nomination Papers Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.',
);
const PAPERS_ROLL = cite(
  '1 Pa.C.S. § 1908',
  COMPUTATION_OF_TIME,
  'Whenever the last day of any such period shall fall on Saturday or Sunday, or on any day made a legal holiday by the laws of this Commonwealth or of the United States, such day shall be omitted from the computation.',
);
const PAPERS_WITHDRAWAL = cite(
  '25 P.S. § 2938(b)',
  ELECTION_CODE,
  'Such written withdrawals shall be filed with the Secretary of the Commonwealth or the county board of elections, as the case may be, not later than the ordinary closing hour of said office on the seventh day next succeeding the last day for filing nomination papers for said office.',
);
const PAPERS_FEE = cite(
  '25 P.S. § 2914',
  ELECTION_CODE,
  'Each nomination paper nominating a candidate or a group of candidates for office shall be accompanied by a certified check or money order drawn in the proper amount to cover the filing fees for each candidate nominated therein but in no case less than the sum of five dollars ($5.00)',
);
const PAPERS_WHERE = cite(
  '25 P.S. § 2913(a)',
  ELECTION_CODE,
  'Nomination papers for all other candidates shall be filed with the county boards of elections of the respective counties.',
);

/** 13 and 10 Tuesdays before the primary; the tenth Wednesday before it is 69 days before. */
const PETITION_OPENS_DAYS = 13 * 7;
const PETITION_CLOSES_DAYS = 10 * 7;
const PAPERS_OPEN_DAYS = 10 * 7 - 1;
const WITHDRAWAL_DAYS = 15;
/** The papers' last day: August 1 of the election year. */
const PAPERS_CLOSE_MONTH_DAY = '08-01';
const PAPERS_MIN_FEE_CENTS = 500;

/** The municipal primary of `year`: the third Tuesday of May (25 P.S. § 2754). */
export function municipalPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isOdd(year: number): boolean {
  return Math.abs(year % 2) === 1;
}

function directorContests(year: number): readonly ContestOut[] {
  // School directors are elected only at the municipal election of an odd-numbered year.
  if (!isOdd(year)) {
    return [];
  }
  const primary = municipalPrimary(year);
  return [
    ...PA_SCHOOL_PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: MUNICIPAL_PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: MUNICIPAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/** The state's holidays of the year of `d`: an August date rolls only within its own year. */
function calendarOf(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  return holidays(yearOf(d));
}

function petitionTrack(primary: IsoDate): TrackOut {
  const opens = daysBefore(primary, PETITION_OPENS_DAYS);
  const closes = daysBefore(primary, PETITION_CLOSES_DAYS);
  return {
    track: 'party_primary',
    opensOn: computed(opens, CIRCULATION),
    closesOn: computed(closes, PETITION_FILING),
    // The county board's "ordinary closing hour" states no hour (LR-2).
    closesTime: null,
    petitionOpens: computed(opens, CIRCULATION),
    petitionDue: computed(closes, CIRCULATION),
    fee: computed({ kind: 'none' }, PETITION_NO_FEE),
    signatures: computed({ kind: 'fixed', count: 10 }, PETITION_SIGNATURES),
    alternatives: [],
    whereToFile: computed('the county board of elections', PETITION_WHERE),
    withdrawalDeadline: computed(addDays(closes, WITHDRAWAL_DAYS), PETITION_WITHDRAWAL),
  };
}

function papersTrack(general: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(general);
  const opens = daysBefore(municipalPrimary(year), PAPERS_OPEN_DAYS);
  const unrolled = `${String(year)}-${PAPERS_CLOSE_MONTH_DAY}`;
  const closes = roll(unrolled, 'next_business_day', calendarOf(unrolled, holidays));
  const closesOn = computed(closes, closes === unrolled ? PAPERS_CLOSE : PAPERS_ROLL);
  const unrolledWithdrawal = addDays(closes, 7);
  const withdrawal = roll(
    unrolledWithdrawal,
    'next_business_day',
    calendarOf(unrolledWithdrawal, holidays),
  );
  return {
    track: 'independent',
    opensOn: computed(opens, PAPERS_OPEN),
    closesOn,
    closesTime: null,
    petitionOpens: computed(opens, PAPERS_OPEN),
    petitionDue: closesOn,
    fee: computed({ kind: 'fixed', cents: PAPERS_MIN_FEE_CENTS }, PAPERS_FEE),
    // 25 P.S. § 2911(b): two per cent of the largest vote for an officer of the district at the
    // last election, which no source read gives per district.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county board of elections', PAPERS_WHERE),
    withdrawalDeadline: computed(
      withdrawal,
      withdrawal === unrolledWithdrawal ? PAPERS_WITHDRAWAL : PAPERS_ROLL,
    ),
  };
}

function directorTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (!isOdd(yearOf(contest.date))) {
    return [];
  }
  if (contest.kind === 'primary') {
    const party = contest.party;
    if (party === null || !(PA_SCHOOL_PRIMARY_PARTIES as readonly string[]).includes(party)) {
      return [];
    }
    return [petitionTrack(contest.date)];
  }
  if (contest.kind === 'general') {
    return [papersTrack(contest.date, holidays)];
  }
  return [];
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
const DIRECTOR_PLAN = generic(FROM);
const PLAN_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function directorRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || track === null || !PLAN_TRACKS.has(track) || on < FROM) {
    return null;
  }
  return DIRECTOR_PLAN;
}

function checkSchedule(office: OfficeRef): void {
  if (office.schedule !== PA_SCHOOL_MUNICIPAL) {
    throw new RangeError(`pa schools: unknown schedule ${office.schedule}`);
  }
}

export const paSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [PA_SCHOOL_MUNICIPAL],
  trackSets: [PA_SCHOOL_CROSS_FILE],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    checkSchedule(office);
    return directorContests(year);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet !== PA_SCHOOL_CROSS_FILE) {
      throw new RangeError(`pa schools: unknown track set ${office.trackSet}`);
    }
    return directorTracks(contest, holidays);
  },
  certificationDate: ({ contest }) => paCountyCertification(contest),
  runPlan: directorRunPlan,
};

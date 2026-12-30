// Oklahoma's school and education boards (D-950, D-951). The board of education of every school
// district and technology center school district is elected each year: a primary on the second
// Tuesday in February, which elects any candidate with more than half the votes, and a general
// election on the first Tuesday of April (26 O.S. § 13A-103). Candidates file with the county
// election board from the first Monday in December to the following Wednesday (§ 13A-105). The
// State Superintendent of Public Instruction is a partisan state office elected every fourth year
// (Okla. Const. art. VI, § 4): party primaries in June, runoff primaries in August and the November
// general election, with declarations filed with the State Election Board in April (§§ 1-102,
// 1-103, 5-110), dates that Laws 2023, c. 329 moved from the last to the third Tuesday in June and
// from the second to the first Wednesday of April. Every filing day of this part falls in December
// 1 to 9 or April 1 to 16, where no federal or Oklahoma holiday falls, so no date is rolled. The
// county superintendent was abolished in 1993 (70 O.S. § 4-101); district superintendents, the
// State Board of Education and the boards of regents are appointed.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { okLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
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

const STATE = 'OK';

/** The boards of education: the February primary and the April general election of every year. */
export const OK_SCHOOL_BOARD = 'ok_school_board';
/** The State Superintendent of Public Instruction: party primaries, runoffs and the November election. */
export const OK_SCHOOL_SUPERINTENDENT = 'ok_school_superintendent';
/** A board of education candidate's declaration, filed with the county election board. */
export const OK_SCHOOL_NONPARTISAN = 'ok_school_nonpartisan';
/** The State Superintendent's declaration: as a party's candidate, or as an independent. */
export const OK_SCHOOL_PARTISAN = 'ok_school_partisan';

/** The Oklahoma Statutes as the Legislature publishes each title whole (updated November 12, 2026). */
const OS26 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
/** Enrolled Senate Bill 375 of 2023 (Laws 2023, c. 329), which shows the words it struck. */
const SB375 = 'https://oklegislature.gov/cf_pdf/2023-24%20ENR/SB/SB375%20ENR.PDF';
const BOE_PACKET_2026 =
  'https://oklahoma.gov/content/dam/ok/en/osde/documents/services/school-governance/2026-education-board-candidate-filing-packet.pdf';
const STATE_PACKET_2022 =
  'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2022-candidate-filing-archives/2022-candidate-filing-packets/state-multi-2022.pdf';
const TERMS_2025 =
  'https://oklahoma.gov/content/dam/ok/en/elections/terms-of-office/2025-terms-of-office.pdf';
const PRIMARIES_PAGE =
  'https://oklahoma.gov/elections/elections-results/primary-and-runoff-primary-elections.html';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;
/** The day Laws 2023, c. 329 took effect (emergency clause): the June primary and April filing moved. */
const C329_FROM: IsoDate = '2023-06-06';
const BEFORE_C329: IsoDate = '2023-06-05';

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

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// The boards of education.

const BOARD_GENERAL_DAY = cite(
  '26 O.S. § 13A-103(A)(1)',
  OS26,
  'The general election of members of the board of education of every school district and technology center school district shall be conducted on the first Tuesday of April of each year.',
);
const BOARD_PRIMARY_DAY = cite(
  '26 O.S. §§ 13A-103(A)(2), (4), 20-101(A)',
  OS26,
  'The primary election of members of the board of education of every school district and technology center school district, if necessary, shall be conducted on the second Tuesday in February of each year, except in any year when a Presidential Preferential Primary is held in February',
);
const BOARD_FILING = cite(
  '26 O.S. § 13A-105',
  OS26,
  'Candidates shall file on the first Monday in December through the following Wednesday.',
);
const BOARD_CLOSING_HOUR = cite(
  '26 O.S. § 13A-105; State Election Board, 2026 Board of Education Candidate Filing Packet',
  BOE_PACKET_2026,
  'No Declaration of Candidacy can be accepted if it is received by the County Election Board Secretary later than 5:00 P.M. on the last day of the filing period.',
);
const BOARD_WHERE = computed(
  'the county election board of the county where supervision of the district is located, or of the county where the candidate resides',
  cite(
    '26 O.S. § 13A-105',
    OS26,
    'For school districts and technology center school districts located in more than one county, filing may be either in the county wherein supervision of the district is located or in the county where the candidate resides.',
  ),
);
const BOARD_WITHDRAWAL = cite(
  '26 O.S. § 5-115; State Election Board, 2026 Board of Education Candidate Filing Packet',
  BOE_PACKET_2026,
  'A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
);
const BOARD_COMMITTEE = cite(
  'State Election Board, 2026 Board of Education Candidate Filing Packet',
  BOE_PACKET_2026,
  'A Statement of Organization for a candidate committee may be filed at any time but must be filed within 10 days after a candidate has accepted or spent more than $1,000 for his or her campaign.',
);

/**
 * The board primary: the second Tuesday in February. The statute moves it to a Presidential
 * Preferential Primary held in February, and § 20-101(A) and (B) hold that primary on or after the
 * first Tuesday in March, so the move never happens.
 */
export function boardPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 2, TUESDAY, 2);
}

/** The board general election: the first Tuesday of April. */
export function boardGeneral(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

function boardContests(year: number): readonly ContestOut[] {
  if (year < FIRST_YEAR) {
    return [];
  }
  // A candidate with more than half the primary votes is elected (§ 13A-103(A)(4)).
  return [
    {
      date: boardPrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: BOARD_PRIMARY_DAY,
      electsOutright: true,
    },
    {
      date: boardGeneral(year),
      kind: 'general',
      party: null,
      dateCitation: BOARD_GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function boardTracks(contest: ContestRef): readonly TrackOut[] {
  // One declaration in December puts a candidate on the February primary or, with two candidates,
  // straight on the April ballot; the track is the primary's, as the filing packet dates it.
  const year = yearOf(contest.date);
  if (year < FIRST_YEAR || contest.kind !== 'primary' || contest.date !== boardPrimary(year)) {
    return [];
  }
  const opens = nthWeekdayOfMonth(year - 1, 12, MONDAY, 1);
  const closes = addDays(opens, 2);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, BOARD_FILING),
      closesOn: computed(closes, BOARD_FILING),
      closesTime: computed('17:00', BOARD_CLOSING_HOUR),
      petitionOpens: null,
      petitionDue: null,
      // Declaration-only filing; no filing fee or petition is required for school board candidates.
      fee: computed({ kind: 'none' }, BOARD_FILING),
      signatures: computed({ kind: 'none' }, BOARD_FILING),
      alternatives: [],
      whereToFile: BOARD_WHERE,
      withdrawalDeadline: computed(addDays(closes, 2), BOARD_WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The State Superintendent of Public Instruction.

/** The years the State Election Board's terms of office list puts the office on the ballot. */
const SUPERINTENDENT_TERM = cite(
  'Okla. Const. art. VI, § 4(A); State Election Board, Terms of Office (3/2025)',
  TERMS_2025,
  'Supt. of Public Instruction 4 2026 2nd Monday in January January 11, 2027 (b)',
);
const SUPERINTENDENT_EVERY = 4;
const SUPERINTENDENT_ANCHOR = 2026;

/**
 * The parties that hold primaries: the three recognized parties the State Election Board names for
 * the 2026 and 2027 election years. An earlier year's parties are not read; a later year takes these
 * until a newer list is read.
 */
const PARTIES_FROM_YEAR = 2026;
const PARTIES: readonly string[] = ['democratic', 'libertarian', 'republican'];
export const PARTIES_LISTED = cite(
  'State Election Board, Primary and Runoff Primary Elections',
  PRIMARIES_PAGE,
  'There are three recognized parties in Oklahoma: Republican, Democratic, and Libertarian.',
  '2026-01-01',
);

type PartisanDates = {
  /** The primary: the last (before c. 329) or third Tuesday in June. */
  readonly primaryWeek: -1 | 3;
  readonly primaryDay: Citation;
  /** The filing period: the second (before c. 329) or first Wednesday of April to the Friday. */
  readonly filingWeek: 1 | 2;
  readonly filing: Citation;
};

const PARTISAN_DATES: readonly Versioned<PartisanDates>[] = [
  {
    validFrom: FROM,
    validTo: BEFORE_C329,
    rule: {
      primaryWeek: -1,
      primaryDay: cite(
        '26 O.S. 2021, § 1-102, as Enrolled SB 375 (2023) amends it, striking "last"',
        SB375,
        'A Primary Election shall be held on the last third Tuesday in June of each even-numbered year',
        FROM,
        BEFORE_C329,
      ),
      filingWeek: 2,
      filing: cite(
        '26 O.S. 2021, § 5-110, as Enrolled SB 375 (2023) amends it, striking "second"',
        SB375,
        'no earlier than 8:00 a.m. on the second first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday',
        FROM,
        BEFORE_C329,
      ),
    },
  },
  {
    validFrom: C329_FROM,
    validTo: null,
    rule: {
      primaryWeek: 3,
      primaryDay: cite(
        '26 O.S. § 1-102',
        OS26,
        'A Primary Election shall be held on the third Tuesday in June of each even-numbered year',
        C329_FROM,
      ),
      filingWeek: 1,
      filing: cite(
        '26 O.S. § 5-110',
        OS26,
        'no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday',
        C329_FROM,
      ),
    },
  },
];

const RUNOFF_DAY = cite(
  '26 O.S. § 1-103',
  OS26,
  'at a Runoff Primary Election to be held on the fourth Tuesday of August in the same year',
);
const NOVEMBER_DAY = cite(
  '26 O.S. § 1-101',
  OS26,
  'On the first Tuesday succeeding the first Monday of November, 1976, and every four (4) years thereafter, a General Election shall be held',
);
const STATE_FEE = cite(
  '26 O.S. § 5-112(A)(2)(d)',
  OS26,
  'for candidates for Lieutenant Governor, Corporation Commission, Attorney General, State Auditor and Inspector, State Superintendent of Public Instruction, State Treasurer, Commissioner of Insurance and Commissioner of Labor, One Thousand Dollars ($1,000.00)',
);
const STATE_PETITION = cite(
  '26 O.S. § 5-112(A)(1)',
  OS26,
  "A petition supporting a candidate's filing signed by not fewer than two percent (2%) of the number of registered voters in the district, county or state, as appropriate for the office sought",
);
const STATE_WHERE = computed(
  'the Secretary of the State Election Board',
  cite(
    'State Election Board, 2022 State of Oklahoma Filing Packet',
    STATE_PACKET_2022,
    'Superintendent of Public Instruction, State Auditor and Inspector, Commissioner of Labor, Insurance Commissioner, Corporation Commissioner, State Senator, State Representative, District Attorney, District Judge, and Associate District Judge file Declarations of Candidacy with the Secretary of the State Election Board',
  ),
);
const STATE_WITHDRAWAL = cite(
  '26 O.S. § 5-115',
  OS26,
  'shall be filed on or before 5:00 p.m. on the second business day following the close of the filing period prescribed by law',
);
const STATE_CERTIFICATION = cite(
  '26 O.S. § 7-136',
  OS26,
  'The State Election Board shall use such county returns to certify the results of such election for all state officers and questions after 5 p.m. on Tuesday next succeeding the election.',
);

function partisanDates(year: number): PartisanDates {
  return selectVersion(PARTISAN_DATES, `${String(year)}-06-01`);
}

export function superintendentPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, partisanDates(year).primaryWeek);
}

export function superintendentRunoff(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 4);
}

function superintendentYear(year: number): boolean {
  return year >= FIRST_YEAR && (year - SUPERINTENDENT_ANCHOR) % SUPERINTENDENT_EVERY === 0;
}

function partiesOf(year: number): readonly string[] {
  return year >= PARTIES_FROM_YEAR ? PARTIES : [];
}

function superintendentContests(year: number): readonly ContestOut[] {
  if (!superintendentYear(year)) {
    return [];
  }
  const { primaryDay } = partisanDates(year);
  const parties = partiesOf(year);
  return [
    ...parties.map((party): ContestOut => ({
      date: superintendentPrimary(year),
      kind: 'primary',
      party,
      dateCitation: primaryDay,
      electsOutright: false,
    })),
    ...parties.map((party): ContestOut => ({
      date: superintendentRunoff(year),
      kind: 'primary_runoff',
      party,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: NOVEMBER_DAY,
      electsOutright: false,
    },
  ];
}

function calendarFor(year: number, holidays: StateHolidays): HolidayCalendar {
  return {
    state: STATE,
    year,
    holidays: [...holidays(year - 1).holidays, ...holidays(year).holidays],
  };
}

/** The second business day after `d`. */
function secondBusinessDayAfter(d: IsoDate, holidays: StateHolidays): IsoDate {
  const calendar = calendarFor(yearOf(d), holidays);
  let day = d;
  let count = 0;
  while (count < 2) {
    day = addDays(day, 1);
    if (isBusinessDay(day, calendar)) {
      count += 1;
    }
  }
  return day;
}

const STATE_GENERAL_WITHDRAWAL = cite(
  '26 O.S. § 5-116.1',
  OS26,
  'and shall be filed on or before 5:00 p.m. on the Friday following the date of the Runoff Primary Election.',
  '2022-01-01',
);

function partisanTrack(
  track: TrackKind,
  year: number,
  holidays: StateHolidays,
  withdrawal: Computed<IsoDate>,
): TrackOut {
  const { filingWeek, filing } = partisanDates(year);
  const opens = nthWeekdayOfMonth(year, 4, WEDNESDAY, filingWeek);
  const closes = addDays(opens, 2);
  return {
    track,
    opensOn: computed(opens, filing),
    closesOn: computed(closes, filing),
    closesTime: computed('17:00', filing),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 100_000 }, STATE_FEE),
    // A petition only in place of the fee.
    signatures: computed({ kind: 'none' }, STATE_FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'percent_of_registered', percent: 2 }, STATE_PETITION),
      },
    ],
    whereToFile: STATE_WHERE,
    withdrawalDeadline: withdrawal,
  };
}

function superintendentTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (!superintendentYear(year)) {
    return [];
  }
  const { filingWeek } = partisanDates(year);
  const closes = addDays(nthWeekdayOfMonth(year, 4, WEDNESDAY, filingWeek), 2);
  if (contest.kind === 'primary' && contest.date === superintendentPrimary(year)) {
    return [
      partisanTrack(
        'party_primary',
        year,
        holidays,
        computed(secondBusinessDayAfter(closes, holidays), STATE_WITHDRAWAL),
      ),
    ];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    // 26 O.S. § 5-116.1: Friday following the Runoff Primary Election (fourth Tuesday in August + 3 days).
    const runoffFriday = addDays(nthWeekdayOfMonth(year, 8, TUESDAY, 4), 3);
    return [
      partisanTrack(
        'independent',
        year,
        holidays,
        computed(runoffFriday, STATE_GENERAL_WITHDRAWAL),
      ),
    ];
  }
  // A runoff takes no filing.
  return [];
}

function certification(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== OK_SCHOOL_SUPERINTENDENT) {
    // 26 O.S. § 8-108: county election board certifies local/school elections at 5 p.m. Friday after the vote.
    return okLocalCertification(contest);
  }
  if (!superintendentYear(yearOf(contest.date))) {
    return null;
  }
  // The Tuesday next succeeding a Tuesday election is seven days after it.
  return computed(addDays(contest.date, 7), STATE_CERTIFICATION);
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepChange = { readonly note: Citation; readonly anchor?: RunPlanTemplateStep['anchor'] };

/**
 * The generic steps in the generic order, with a note on the steps the given sections set, and
 * `register_committee` after `prepare_declaration` when a committee rule is given.
 */
function plan(
  changes: Partial<Record<RunPlanTemplateStep['id'], StepChange>>,
  committee: Citation | null,
): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const change = changes[step.id];
    steps.push({
      ...step,
      formKinds: [...step.formKinds],
      anchor: change?.anchor ?? step.anchor,
      note: change === undefined ? null : noteOf(change.note),
    });
    if (step.id === 'prepare_declaration' && committee !== null) {
      steps.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: noteOf(committee),
      });
    }
  }
  return {
    state: STATE,
    validFrom: FROM,
    steps,
    // The board's oath is notarized, but no section read sets a notary's fee; no section read
    // requires a paid notice or names campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const BOARD_PLAN = plan(
  {
    prepare_declaration: { note: BOARD_FILING },
    file_paperwork: { note: BOARD_FILING },
  },
  BOARD_COMMITTEE,
);

/** The petition in place of the fee accompanies the declaration, so it is due when filing closes. */
const PETITION_WITH_DECLARATION = cite(
  '26 O.S. § 5-112(A)',
  OS26,
  'A declaration of candidacy must be accompanied by:',
  C329_FROM,
);

function statePlan(filing: Citation): RunPlanTemplate {
  return plan(
    {
      collect_signatures: { note: PETITION_WITH_DECLARATION, anchor: 'closes_on' },
      prepare_declaration: { note: filing },
      pay_filing_fee: { note: STATE_FEE },
      file_paperwork: { note: filing },
    },
    null,
  );
}

const SUPERINTENDENT_PLAN = statePlan(selectVersion(PARTISAN_DATES, C329_FROM).filing);

const SCHOOL_BOARD = 'school-board';
const STATE_EDUCATION_BOARD = 'state-education-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === SCHOOL_BOARD && track === 'nonpartisan' && on >= FROM) {
    return BOARD_PLAN;
  }
  if (
    officeTypeId === STATE_EDUCATION_BOARD &&
    (track === 'party_primary' || track === 'independent') &&
    on >= C329_FROM
  ) {
    return SUPERINTENDENT_PLAN;
  }
  return null;
}

/** The years citation, for a test that reads where the superintendent's cycle comes from. */
export const OK_SCHOOL_SUPERINTENDENT_TERM: Citation = SUPERINTENDENT_TERM;

export const okSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [OK_SCHOOL_BOARD, OK_SCHOOL_SUPERINTENDENT],
  trackSets: [OK_SCHOOL_NONPARTISAN, OK_SCHOOL_PARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD, STATE_EDUCATION_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule === OK_SCHOOL_BOARD) {
      return boardContests(year);
    }
    if (office.schedule === OK_SCHOOL_SUPERINTENDENT) {
      return superintendentContests(year);
    }
    throw new RangeError(`ok schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === OK_SCHOOL_NONPARTISAN) {
      return boardTracks(contest);
    }
    if (office.trackSet === OK_SCHOOL_PARTISAN) {
      return superintendentTracks(contest, holidays);
    }
    throw new RangeError(`ok schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office, contest }) => certification(office, contest),
  runPlan: schoolRunPlan,
};

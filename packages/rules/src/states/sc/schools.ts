// South Carolina's school and education boards (D-950). School district trustees elected at the
// general election on a nonpartisan ballot qualify by statement of candidacy, filed by noon on 15
// August or, when it falls on a weekend, the following Monday (S.C. Code § 7-13-352), unless the
// district's own act provides otherwise (§ 7-11-15(H)). The State Superintendent of Education is
// elected with the Governor every fourth year (S.C. Const. art. VI, § 7) after the June party
// primaries (§§ 7-13-40, 7-13-50); party candidates file in March (§ 7-11-15, whose window 2026
// Act 137 changes from 1 January 2027) and petition candidates by noon on 15 July (§ 7-13-351).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { scLocalCertification } from '../statutory-certification.ts';
import {
  SATURDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'SC';

/** School district trustees elected on the nonpartisan ballot of the November general election. */
export const SC_SCHOOL_GENERAL = 'sc_school_general';
/** A nonpartisan trustee's statement of candidacy (§ 7-13-352). */
export const SC_SCHOOL_STATEMENT = 'sc_school_statement';
/**
 * A partisan school office, as schedule and track set: the June party primaries, their runoffs and
 * the general election of each even year, with the party filing and the nominating petition. Which
 * even years an office is elected in follows from its template's stagger group.
 */
export const SC_SCHOOL_PARTISAN = 'sc_school_partisan';

const T07C011 = 'https://www.scstatehouse.gov/code/t07c011';
const T07C013 = 'https://www.scstatehouse.gov/code/t07c013';
const RESULTS_DEM_2022 = 'https://electionhistory.scvotes.gov/contest/3153';
const RESULTS_REP_2022 = 'https://electionhistory.scvotes.gov/contest/3154';

/** The first election year whose published calendar this part was read against. */
const FIRST_YEAR = 2018;
/** 2018 Act No. 142: the text of § 7-11-15 in force from 15 March 2018. */
const ACT_142_FROM: IsoDate = '2018-03-15';
/** 2026 Act No. 137: the text of § 7-11-15 in force from 1 January 2027. */
const ACT_137_FROM: IsoDate = '2027-01-01';
const BEFORE_ACT_137: IsoDate = '2026-12-31';
/** 2000 Act No. 236: §§ 7-13-351 and 7-13-352 as they read today. */
const ACT_236_FROM: IsoDate = '2000-03-07';

const NOON: LocalTime = '12:00';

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

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isWeekend(d: IsoDate): boolean {
  const weekday = weekdayOf(d);
  return weekday === SATURDAY || weekday === SUNDAY;
}

/** "If [the day] falls on Saturday or Sunday, ... on the following Monday" (§§ 7-13-351, 7-13-352). */
function followingMonday(d: IsoDate): IsoDate {
  const weekday = weekdayOf(d);
  if (weekday === SATURDAY) {
    return addDays(d, 2);
  }
  return weekday === SUNDAY ? addDays(d, 1) : d;
}

/** A day on a Saturday or Sunday moves to the next business day (§ 7-11-15). */
function weekendToBusinessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  if (!isWeekend(d)) {
    return d;
  }
  const year = yearOf(d);
  return roll(d, 'next_business_day', {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  });
}

/** A month and day of `year` as an ISO date. */
function onDay(year: number, month: number, day: number): IsoDate {
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Dates of the elections.

const GENERAL_DAY = cite(
  'S.C. Code § 7-13-10',
  T07C013,
  'General elections for Federal, State and county officers in this State shall be held on the first Tuesday following the first Monday in November in each even-numbered year',
  '2000-01-01',
);
const PRIMARY_DAY = cite(
  'S.C. Code § 7-13-40',
  T07C013,
  'a party primary must be held by the party and conducted by the State Election Commission and the respective county boards of voter registration and elections on the second Tuesday in June of each general election year, and a second and third primary each two weeks successively thereafter, if necessary.',
  '2013-06-25',
);
const RUNOFF_DAY = cite(
  'S.C. Code § 7-13-50',
  T07C013,
  'A second primary, when necessary, must be held two weeks after the first and is subject to the rules governing the first primary.',
  '1992-02-19',
);

/**
 * The parties that nominated the State Superintendent of Education by primary: the State Election
 * Commission's results list a Democratic and a Republican primary for the office in 2022. A later
 * year takes the same parties until a newer list is read.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];
const PARTIES_LISTED = cite(
  'S.C. State Election Commission, election history: 2022 primaries, State Superintendent of Public Education',
  RESULTS_DEM_2022,
  '2022 Jun 14 • Democratic Primary • State Superintendent of Public Education • State of South Carolina',
  '2022-01-01',
);

/** The second Tuesday in June of an even year (§ 7-13-40). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

function generalContests(year: number): readonly ContestOut[] {
  return year >= FIRST_YEAR && year % 2 === 0 ? [general(year)] : [];
}

function partisanContests(year: number): readonly ContestOut[] {
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  const runoff = addDays(primary, 14);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: runoff,
      kind: 'primary_runoff',
      party,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    })),
    general(year),
  ];
}

// ---------------------------------------------------------------------------------------------
// The nonpartisan trustee's statement of candidacy (§ 7-13-352).

const STATEMENT = cite(
  'S.C. Code § 7-13-352',
  T07C013,
  "Any candidate for a nonpartisan office, multi-county district, countywide, or less than countywide, including municipal offices, to be voted on at the time of the general election, who qualifies by statement of candidacy shall file the statement of candidacy with the authority responsible by law for conducting the election not later than twelve o'clock noon on August fifteenth or, if August fifteenth falls on Saturday or Sunday, not later than twelve o'clock noon on the following Monday.",
  ACT_236_FROM,
);
const WITHDRAWAL = cite(
  'S.C. Code § 7-13-390',
  T07C013,
  'After the proper officer, board of voter registration and elections or other authority has been notified of the nomination, as hereinbefore specified, of any candidate for office, he shall not withdraw such nomination unless upon the written request of the candidate so nominated made at least thirty days before the day of election.',
  ACT_236_FROM,
);

function statementTracks(contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.kind !== 'general' || contest.date !== novemberElectionDay(year)) {
    return [];
  }
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(STATEMENT, '2026-12-24', [STATEMENT.citation]),
      closesOn: computed(followingMonday(onDay(year, 8, 15)), STATEMENT),
      closesTime: computed(NOON, STATEMENT),
      petitionOpens: null,
      petitionDue: null,
      // Nonpartisan statement of candidacy under S.C. Code § 7-13-352 carries no statewide filing fee.
      fee: computed({ kind: 'none' }, STATEMENT),
      signatures: computed({ kind: 'none' }, STATEMENT),
      alternatives: [],
      whereToFile: computed(
        'the authority responsible by law for conducting the election',
        STATEMENT,
      ),
      withdrawalDeadline: computed(addDays(contest.date, -30), WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The partisan school office: the party filing (§ 7-11-15) and the petition (§§ 7-11-70, 7-13-351).

type PartyWindow = {
  readonly opensMonthDay: readonly [number, number];
  readonly closesMonthDay: readonly [number, number];
  /** Whether an opening day on a weekend moves to the next business day. */
  readonly opensRolls: boolean;
  readonly window: Citation;
  readonly fee: Citation;
  readonly statewide: Citation;
  readonly county: Citation;
};

const PARTY_WINDOWS: readonly Versioned<PartyWindow>[] = [
  {
    validFrom: ACT_142_FROM,
    validTo: BEFORE_ACT_137,
    rule: {
      opensMonthDay: [3, 16],
      closesMonthDay: [3, 30],
      opensRolls: false,
      window: cite(
        'S.C. Code § 7-11-15(A) (before 2026 Act No. 137)',
        T07C011,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March thirtieth as provided in this section. If March thirtieth is on a Saturday or Sunday, the time for filing extends to the next regular business day.',
        ACT_142_FROM,
        BEFORE_ACT_137,
      ),
      fee: cite(
        'S.C. Code § 7-13-40',
        T07C013,
        'The filing fee for each office is one percent of the total salary for the term of that office or one hundred dollars, whichever amount is greater.',
        ACT_142_FROM,
        BEFORE_ACT_137,
      ),
      statewide: cite(
        'S.C. Code § 7-11-15(A)(1) (before 2026 Act No. 137)',
        T07C011,
        '(1) Except as otherwise provided in this section, candidates seeking nomination for a statewide, congressional, or district office that includes more than one county must file their statements of intention of candidacy, and party pledge and submit any filing fees with the State Election Commission.',
        ACT_142_FROM,
        BEFORE_ACT_137,
      ),
      county: cite(
        'S.C. Code § 7-11-15(A)(3) (before 2026 Act No. 137)',
        T07C011,
        '(3) Candidates seeking nomination for a countywide or less than countywide office shall file their statements of intention of candidacy and party pledge and submit any filing fees with the county board of voter registration and elections in the county of their residence.',
        ACT_142_FROM,
        BEFORE_ACT_137,
      ),
    },
  },
  {
    validFrom: ACT_137_FROM,
    validTo: null,
    rule: {
      opensMonthDay: [3, 16],
      closesMonthDay: [3, 25],
      opensRolls: true,
      window: cite(
        'S.C. Code § 7-11-15(A)',
        T07C011,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March twenty-fifth as provided in this section. If March sixteenth is on a Saturday or Sunday, then the time for filing begins at noon on the next business day. If March twenty-fifth is on a Saturday or Sunday, then the time for filing extends to noon on the next business day.',
        ACT_137_FROM,
      ),
      fee: cite(
        'S.C. Code § 7-11-15(B)',
        T07C011,
        'All candidates seeking nomination by political party primary or political party convention for a general election or special election must pay a filing fee equal to one percent of the total salary for the term of the applicable office, or one hundred dollars, whichever is greater.',
        ACT_137_FROM,
      ),
      statewide: cite(
        'S.C. Code § 7-11-15(A)(1)',
        T07C011,
        '(1) Except as otherwise provided in this section, candidates seeking nomination for a statewide, congressional, or district office that includes more than one county must file their statements of intention of candidacy, and party pledge and submit any filing fees with the State Election Commission.',
        ACT_137_FROM,
      ),
      county: cite(
        'S.C. Code § 7-11-15(A)(3)',
        T07C011,
        '(3) Candidates seeking nomination for a countywide or less than countywide office shall file their statements of intention of candidacy and party pledge and submit any filing fees with the county board of voter registration and elections in the county of their residence.',
        ACT_137_FROM,
      ),
    },
  },
];

const PETITION_DUE = cite(
  'S.C. Code § 7-13-351',
  T07C013,
  "Any nominee by petition for one or more of the national, state, circuit, multi-county district, countywide, or less than countywide offices, to be voted on in the general election must be placed upon the appropriate ballot by the officer, commissioners, or other authority charged by law with preparing the ballot if the petition is submitted to the officer, commissioner, or other authority, as the case may be, for general elections held under Section 7-13-10, not later than twelve o'clock noon on July fifteenth or, if July fifteenth falls on Saturday or Sunday, not later than twelve o'clock noon on the following Monday.",
  ACT_236_FROM,
);
const PETITION_SIGNERS = cite(
  'S.C. Code § 7-11-70',
  T07C011,
  "A candidate's nominating petition for any office in this State shall contain the signatures of at least five percent of the qualified registered electors of the geographical area of the office for which he offers as a candidate; provided, that no petition candidate is required to furnish the signatures of more than ten thousand qualified registered electors for any office.",
  '1984-05-24',
);
const PETITION_STATEWIDE = cite(
  'S.C. Code § 7-11-70',
  T07C011,
  'The petition must be certified to the State Election Commission in the case of national, state, circuit, and multicounty district offices; with the county board of voter registration and elections in the case of countywide or less than countywide offices with the exception of municipal offices',
  '1984-05-24',
);
const PETITION_NO_FEE = cite(
  'South Carolina Election Commission, Candidates',
  'https://scvotes.gov/candidates/',
  'Generally, there are no filing fees for petition candidates. However, it is possible for a local jurisdiction, such as a municipality, to require a filing fee in addition to a petition.',
  ACT_142_FROM,
);

function isStatewide(office: OfficeRef): boolean {
  return office.jurisdictionKind === 'state';
}

function primaryFee(office: OfficeRef, citation: Citation): Computed<FeeRule> | null {
  if (
    office.termYears === null ||
    !Number.isSafeInteger(office.termYears) ||
    office.termYears <= 0
  ) {
    return null;
  }
  return computed(
    { kind: 'percent_of_annual_pay', percent: office.termYears, minimumCents: 10_000 },
    citation,
  );
}

function partyPrimaryTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  const window = selectVersion(PARTY_WINDOWS, contest.date);
  const [openMonth, openDay] = window.opensMonthDay;
  const [closeMonth, closeDay] = window.closesMonthDay;
  const opens = onDay(year, openMonth, openDay);
  return {
    track: 'party_primary',
    opensOn: computed(
      window.opensRolls ? weekendToBusinessDay(opens, holidays) : opens,
      window.window,
    ),
    closesOn: computed(
      weekendToBusinessDay(onDay(year, closeMonth, closeDay), holidays),
      window.window,
    ),
    closesTime: computed(NOON, window.window),
    petitionOpens: null,
    petitionDue: null,
    fee: primaryFee(office, window.fee),
    signatures: computed({ kind: 'none' }, window.window),
    alternatives: [],
    whereToFile: isStatewide(office)
      ? computed('the State Election Commission', window.statewide)
      : computed('the county board of voter registration and elections', window.county),
    withdrawalDeadline: null,
  };
}

function independentTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const due = computed(followingMonday(onDay(yearOf(contest.date), 7, 15)), PETITION_DUE);
  return {
    track: 'independent',
    opensOn: openingNotSet(PETITION_DUE, '2026-12-24', [PETITION_DUE.citation]),
    closesOn: due,
    closesTime: computed(NOON, PETITION_DUE),
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, PETITION_NO_FEE),
    // Five percent of the registered electors, at most ten thousand (the cap is in the citation).
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_registered', percent: 5 },
      PETITION_SIGNERS,
    ),
    alternatives: [],
    whereToFile: isStatewide(office)
      ? computed('the State Election Commission', PETITION_STATEWIDE)
      : computed('the county board of voter registration and elections', PETITION_STATEWIDE),
    withdrawalDeadline: computed(addDays(contest.date, -30), WITHDRAWAL),
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary' && contest.date === primaryDay(year)) {
    return [partyPrimaryTrack(office, contest, holidays)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [independentTrack(office, contest)];
  }
  // A runoff is a contest, not a track: no paper is filed for one.
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The trustee's plan: a statement of candidacy, no petition and no fee in the sections read. */
const STATEMENT_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: ACT_236_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(STATEMENT)),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', [], note(STATEMENT)),
    step('confirm_on_ballot', 'always', null, []),
  ],
  // No section read requires a notarized statement or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The party filer's or the petition filer's plan under the § 7-11-15 text in force on `on`. */
function partisanPlan(
  filer: 'party_primary' | 'independent',
  version: Versioned<PartyWindow>,
): RunPlanTemplate {
  const { window } = version.rule;
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: version.validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, [], note(independent ? PETITION_DUE : window)),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? note(PETITION_SIGNERS) : null,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        independent ? null : note(window),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], note(independent ? PETITION_DUE : window)),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === 'school-board') {
    return track === 'nonpartisan' && on >= ACT_236_FROM ? STATEMENT_PLAN : null;
  }
  if (officeTypeId !== 'state-education-board') {
    return null;
  }
  if (track !== 'party_primary' && track !== 'independent') {
    return null;
  }
  const version = PARTY_WINDOWS.find(
    (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
  );
  return version === undefined ? null : partisanPlan(track, version);
}

/** The parties citation, for a test that reads where the party list comes from. */
export const SC_SCHOOL_PRIMARY_PARTIES: Computed<readonly string[]> = computed(
  PRIMARY_PARTIES,
  PARTIES_LISTED,
);
/** The Republican primary of the same list, for the record. */
export const SC_SCHOOL_REPUBLICAN_LISTED: Citation = cite(
  'S.C. State Election Commission, election history: 2022 Republican Primary, State Superintendent of Public Education',
  RESULTS_REP_2022,
  '2022 Jun 14 • Republican Primary • State Superintendent of Public Education • State of South Carolina',
  '2022-01-01',
);

export const scSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [SC_SCHOOL_GENERAL, SC_SCHOOL_PARTISAN],
  trackSets: [SC_SCHOOL_STATEMENT, SC_SCHOOL_PARTISAN],
  runPlanOfficeTypes: ['school-board', 'state-education-board'],
  contests: ({ office, year }) => {
    if (office.schedule === SC_SCHOOL_GENERAL) {
      return generalContests(year);
    }
    if (office.schedule === SC_SCHOOL_PARTISAN) {
      return partisanContests(year);
    }
    throw new RangeError(`sc schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === SC_SCHOOL_STATEMENT) {
      return statementTracks(contest);
    }
    if (office.trackSet === SC_SCHOOL_PARTISAN) {
      return partisanTracks(office, contest, holidays);
    }
    throw new RangeError(`sc schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ contest }) => scLocalCertification(contest),
  runPlan: runPlanFor,
};

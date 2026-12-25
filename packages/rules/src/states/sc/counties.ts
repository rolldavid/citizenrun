// South Carolina's counties family part (D-950, D-951): the contests, filing tracks and run plans of
// the county offices the constitution and the code make elective (S.C. Const. art. V, sec. 24;
// S.C. Code 4-9-60, 4-9-90) and of the circuit solicitors. A party's candidate files a statement of
// intention of candidacy and party pledge in the March filing period of every general election
// year (7-11-15), for the June primary (7-13-15(B)), its two-week runoff (7-13-50) and the November
// general (7-13-10); a petition candidate files by noon on July 15 (7-13-351). Which even years an
// office is elected in follows from its template's stagger groups (PIPE-expand step 8). An office
// whose election year each county sets, and no text read gives, takes sc_county_local, which gives
// no contest (D-330). County officers' pay is each county council's, so the part gives no countyPay
// (D-317). Write-in candidates file nothing, so there is no write_in track.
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
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const SC_COUNTY_PARTISAN = 'sc_county_partisan';
export const SC_COUNTY_LOCAL = 'sc_county_local';

const STATE = 'SC';

// The General Assembly's own copies of the Code of Laws, and the State Election Commission's
// candidate page.
const T07C011 = 'https://www.scstatehouse.gov/code/t07c011';
const T07C013 = 'https://www.scstatehouse.gov/code/t07c013';
const SEC_CANDIDATES = 'https://scvotes.gov/candidates/';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** 2026 Act No. 137 rewrote 7-11-15 with effect from 1 January 2027. */
const ACT_137_FROM: IsoDate = '2027-01-01';
const BEFORE_ACT_137: IsoDate = '2026-12-31';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PETITION_NO_FEE = cite(
  'South Carolina Election Commission, Candidates',
  SEC_CANDIDATES,
  'Generally, there are no filing fees for petition candidates. However, it is possible for a local jurisdiction, such as a municipality, to require a filing fee in addition to a petition.',
);

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  'S.C. Code § 7-13-15(B)',
  T07C013,
  'the following primaries must be conducted by the State Election Commission and the county boards of voter registration and elections on the second Tuesday in June of each general election year',
);
const RUNOFF_DAY = cite(
  'S.C. Code § 7-13-50',
  T07C013,
  'A second primary, when necessary, must be held two weeks after the first and is subject to the rules governing the first primary.',
);
const GENERAL_DAY = cite(
  'S.C. Code § 7-13-10',
  T07C013,
  'General elections for Federal, State and county officers in this State shall be held on the first Tuesday following the first Monday in November in each even-numbered year',
);

/**
 * The parties that nominate by primary, as the State Election Commission names them; the others
 * nominate by convention and have no primary contest.
 */
export const SC_PRIMARY_PARTIES_CITATION = cite(
  'S.C. Code § 7-13-40, as the State Election Commission applies it',
  SEC_CANDIDATES,
  'The Democratic and Republican parties nominate candidates by primary.',
);
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

// The filing period of 7-11-15(A), in its two versions.
type FilingPeriod = {
  readonly opensMonthDay: string;
  readonly closesMonthDay: string;
  /** Whether a Saturday or Sunday opening moves to noon on the next business day. */
  readonly opensRolls: boolean;
  readonly period: Citation;
  readonly fee: Citation;
  readonly closeRoll: Citation;
  readonly openRoll: Citation | null;
};

const FEE_UNTIL_2026 = cite(
  'S.C. Code § 7-13-40',
  T07C013,
  'The filing fee for each office is one percent of the total salary for the term of that office or one hundred dollars, whichever amount is greater.',
  SERVED_FROM,
  BEFORE_ACT_137,
);
const FEE_FROM_2027 = cite(
  'S.C. Code § 7-11-15(B)',
  T07C011,
  'All candidates seeking nomination by political party primary or political party convention for a general election or special election must pay a filing fee equal to one percent of the total salary for the term of the applicable office, or one hundred dollars, whichever is greater.',
  ACT_137_FROM,
);

const PERIOD_UNTIL_2026 = cite(
  'S.C. Code § 7-11-15(A)',
  T07C011,
  'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March thirtieth as provided in this section.',
  SERVED_FROM,
  BEFORE_ACT_137,
);
const CLOSE_ROLL_UNTIL_2026 = cite(
  'S.C. Code § 7-11-15(A)',
  T07C011,
  'If March thirtieth is on a Saturday or Sunday, the time for filing extends to the next regular business day. For purposes of this section and Section 7-13-45, "next regular business day" means a day that is not a Saturday, Sunday, or legal holiday.',
  SERVED_FROM,
  BEFORE_ACT_137,
);
const PERIOD_FROM_2027 = cite(
  'S.C. Code § 7-11-15(A), as amended by 2026 Act No. 137',
  T07C011,
  'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March twenty-fifth as provided in this section.',
  ACT_137_FROM,
);
const OPEN_ROLL_FROM_2027 = cite(
  'S.C. Code § 7-11-15(A), as amended by 2026 Act No. 137',
  T07C011,
  'If March sixteenth is on a Saturday or Sunday, then the time for filing begins at noon on the next business day.',
  ACT_137_FROM,
);
const CLOSE_ROLL_FROM_2027 = cite(
  'S.C. Code § 7-11-15(A), as amended by 2026 Act No. 137',
  T07C011,
  'If March twenty-fifth is on a Saturday or Sunday, then the time for filing extends to noon on the next business day.',
  ACT_137_FROM,
);

const FILING_PERIODS: readonly Versioned<FilingPeriod>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACT_137,
    rule: {
      opensMonthDay: '03-16',
      closesMonthDay: '03-30',
      opensRolls: false,
      period: PERIOD_UNTIL_2026,
      fee: FEE_UNTIL_2026,
      closeRoll: CLOSE_ROLL_UNTIL_2026,
      openRoll: null,
    },
  },
  {
    validFrom: ACT_137_FROM,
    validTo: null,
    rule: {
      opensMonthDay: '03-16',
      closesMonthDay: '03-25',
      opensRolls: true,
      period: PERIOD_FROM_2027,
      fee: FEE_FROM_2027,
      closeRoll: CLOSE_ROLL_FROM_2027,
      openRoll: OPEN_ROLL_FROM_2027,
    },
  },
];

const PETITION_DUE = cite(
  'S.C. Code § 7-13-351',
  T07C013,
  "not later than twelve o'clock noon on July fifteenth or, if July fifteenth falls on Saturday or Sunday, not later than twelve o'clock noon on the following Monday.",
);
const WITHDRAWAL = cite(
  'S.C. Code § 7-13-390',
  T07C013,
  'After the proper officer, board of voter registration and elections or other authority has been notified of the nomination, as hereinbefore specified, of any candidate for office, he shall not withdraw such nomination unless upon the written request of the candidate so nominated made at least thirty days before the day of election.',
);

// Where a candidate files: 7-11-15(A)(1) and (3) for the statement of intention of candidacy, 7-11-70
// for a nominating petition.
const FILE_WITH_SEC = cite(
  'S.C. Code § 7-11-15(A)(1)',
  T07C011,
  'candidates seeking nomination for a statewide, congressional, or district office that includes more than one county must file their statements of intention of candidacy, and party pledge and submit any filing fees with the State Election Commission.',
);
const FILE_WITH_COUNTY = cite(
  'S.C. Code § 7-11-15(A)(3)',
  T07C011,
  'Candidates seeking nomination for a countywide or less than countywide office shall file their statements of intention of candidacy and party pledge and submit any filing fees with the county board of voter registration and elections in the county of their residence.',
);
const PETITION_WHERE = cite(
  'S.C. Code § 7-11-70',
  T07C011,
  'The petition must be certified to the State Election Commission in the case of national, state, circuit, and multicounty district offices; with the county board of voter registration and elections in the case of countywide or less than countywide offices with the exception of municipal offices;',
);

const STATE_ELECTION_COMMISSION = 'State Election Commission';
const COUNTY_BOARD = 'county board of voter registration and elections';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`sc counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`sc counties: unknown ${kind} ${id}`);
  }
}

function isWeekend(d: IsoDate): boolean {
  const weekday = weekdayOf(d);
  return weekday === SATURDAY || weekday === SUNDAY;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, [SC_COUNTY_PARTISAN, SC_COUNTY_LOCAL], 'schedule');
  if (office.schedule === SC_COUNTY_LOCAL || year % 2 !== 0) {
    return [];
  }
  const primary = nthWeekdayOfMonth(year, 6, TUESDAY, 2);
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
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** A circuit solicitor is a `statewide` entry on its circuit's county union; every other office is a county's. */
function filesWithState(office: OfficeRef): boolean {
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

/**
 * The party candidates' filing period of the general election year: noon on March 16 to noon on
 * March 30 (to March 25 from 2027), the close moved to the next business day when it falls on a
 * Saturday or Sunday, and from 2027 the opening too (7-11-15(A)).
 */
function partyPrimaryTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const period = selectVersion(FILING_PERIODS, contest.date);
  const opens: IsoDate = `${String(year)}-${period.opensMonthDay}`;
  const closes: IsoDate = `${String(year)}-${period.closesMonthDay}`;
  const opensOn =
    period.opensRolls && period.openRoll !== null && isWeekend(opens)
      ? computed(roll(opens, 'next_business_day', holidays(year)), period.openRoll)
      : computed(opens, period.period);
  const closesOn = isWeekend(closes)
    ? computed(roll(closes, 'next_business_day', holidays(year)), period.closeRoll)
    : computed(closes, period.period);
  return {
    track: 'party_primary',
    opensOn,
    closesOn,
    closesTime: computed('12:00', period.period),
    petitionOpens: null,
    petitionDue: null,
    fee: primaryFee(office, period.fee),
    signatures: computed({ kind: 'none' }, period.period),
    alternatives: [],
    whereToFile: filesWithState(office)
      ? computed(STATE_ELECTION_COMMISSION, FILE_WITH_SEC)
      : computed(COUNTY_BOARD, FILE_WITH_COUNTY),
    withdrawalDeadline: null,
  };
}

/** The petition of the general election: noon on July 15, or the following Monday after a weekend (7-13-351). */
function independentTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const unmoved: IsoDate = `${String(year)}-07-15`;
  const weekday = weekdayOf(unmoved);
  const due =
    weekday === SATURDAY ? addDays(unmoved, 2) : weekday === SUNDAY ? addDays(unmoved, 1) : unmoved;
  const dueOn = computed(due, PETITION_DUE);
  return {
    track: 'independent',
    opensOn: openingNotSet(PETITION_DUE, '2026-12-24', [PETITION_DUE.citation]),
    closesOn: dueOn,
    closesTime: computed('12:00', PETITION_DUE),
    petitionOpens: null,
    petitionDue: dueOn,
    fee: computed({ kind: 'none' }, PETITION_NO_FEE),
    // S.C. Code § 7-11-70: 5% of registered electors, capped at 10,000 signers (stated cap).
    signatures: computed({ kind: 'fixed', count: 10_000 }, PETITION_DUE),
    alternatives: [],
    whereToFile: computed(
      filesWithState(office) ? STATE_ELECTION_COMMISSION : COUNTY_BOARD,
      PETITION_WHERE,
    ),
    withdrawalDeadline: computed(addDays(contest.date, -30), WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, [SC_COUNTY_PARTISAN], 'track set');
  assertServed(Number(contest.date.slice(0, 4)));
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, contest)];
  }
  // A runoff takes no filing: its candidates are the primary's (7-13-50).
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
// A petition candidate's petition is the filing itself, due at the track's close, so the signature
// step is anchored to closes_on with the rule that sets it. No section read gives the State Ethics
// Commission's campaign registration a deadline relative to a filing date, so the plan has no
// register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const NOMINATION_METHODS = cite(
  'S.C. Code § 7-11-10(A)',
  T07C011,
  'Nominations for candidates for the offices to be voted on in a general or special election may be by political party primary, by political party convention, or by petition',
);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? note(NOMINATION_METHODS) : null,
      ),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(PETITION_DUE)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices and solicitors of its fragment. */
export const SC_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(SC_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const scCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [SC_COUNTY_PARTISAN, SC_COUNTY_LOCAL],
  trackSets: [SC_COUNTY_PARTISAN],
  runPlanOfficeTypes: SC_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => scLocalCertification(contest),
  runPlan,
};

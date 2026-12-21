// Nevada's statewide family part (PIPE-rules-api; D-950): the Governor, the Lieutenant Governor,
// the Secretary of State, the State Treasurer, the State Controller and the Attorney General, the
// Senate and the Assembly, and the federal offices. The primary and general elections (NRS 293.175,
// 293.12755), the declaration of candidacy in the March period (293.177) with its fees (293.193),
// the independent candidate's declaration and petition of candidacy (293.200), the withdrawal
// period (293.202), the next business day of 293.1275 and the run plans. Nevada allows no write-in
// votes (293.270), so no write-in track exists; no Nevada election has a runoff. The holidays are
// those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATE = 'NV';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor, Lieutenant Governor, Secretary of State, Treasurer, Controller, Attorney General. */
export const NV_EXECUTIVE = 'nv_executive';
/** The Senate (half every even year) and the Assembly (every even year). */
export const NV_LEGISLATURE = 'nv_legislature';
/** The members of Congress: every even year. */
export const NV_FEDERAL = 'nv_federal';

/** A major party's primary by declaration of candidacy; the independent candidate's petition. */
export const NV_PARTISAN = 'nv_partisan';

const OWN_SCHEDULES: readonly string[] = [NV_EXECUTIVE, NV_LEGISLATURE, NV_FEDERAL];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves. */
const TEXT_FROM: IsoDate = '2022-01-01';
/** The first election year whose primary's parties an official page read names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/** A section of the Nevada Revised Statutes, cited to its chapter's page on the Legislature's host. */
function statute(section: string, quote: string): Citation {
  const chapter = section.replace(/^NRS /, '').split('.')[0] ?? '';
  return {
    citation: section,
    sourceUrl: `https://www.leg.state.nv.us/NRS/NRS-${chapter}.html`,
    quote,
    validFrom: TEXT_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = statute(
  'NRS 293.175(1)',
  'The primary election must be held on the second Tuesday in June of each even-numbered year.',
);
const GENERAL_DAY = statute(
  'NRS 293.12755',
  'A general election must be held throughout the State on the first Tuesday after the first Monday of November in each even-numbered year.',
);

/** The second Tuesday in June (NRS 293.175(1)). */
export function nvPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

/**
 * The major political parties whose candidates are nominated at the primary (NRS 293.175(2)), as
 * Clark County's 2026 calendar names them: "No person may be a candidate of a major political party
 * for partisan office in 2026 if he or she changed political affiliation to Democratic or
 * Republican". No official page read names the parties of an earlier primary, so a primary before
 * 2026 is not given.
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/** Each major party's primary and the general (D-322). */
function partisanContests(year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    return [general(year)];
  }
  const primary = nvPrimaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general(year),
  ];
}

/** The executive officers: "chosen at the general election of 1866, and every 4th year thereafter". */
const EXECUTIVE_FIRST_YEAR = 2026;
const EXECUTIVE_TERM = 4;

/**
 * The Senate's halves (Nev. Const. art. 17, § 10; Statutes of Nevada 2021, 33rd Special Session,
 * chapter 1, § 16): the districts whose senators were elected on November 3, 2020 (group B) are
 * elected in 2024 and every fourth year; the others (group A) in 2022 and every fourth year.
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);
const SENATE_TERM = 4;

function legislatureContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  // The Assembly every even year (art. 4, § 3(1)); a senator's group gives the year, and with no
  // group the office's stagger decides (PIPE-expand step 8).
  const group = office.officeTypeId === 'state-senate' ? office.staggerGroup : null;
  if (group === null) {
    return partisanContests(year);
  }
  const first = SENATE_GROUP_FIRST_YEAR.get(group);
  return first !== undefined && mod(year - first, SENATE_TERM) === 0 ? partisanContests(year) : [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case NV_EXECUTIVE:
      return mod(year - EXECUTIVE_FIRST_YEAR, EXECUTIVE_TERM) === 0 ? partisanContests(year) : [];
    case NV_LEGISLATURE:
      return legislatureContests(office, year);
    case NV_FEDERAL:
      // NRS 293.12755: every even year; a Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (NRS 293.177, 293.185, 293.193, 293.200, 293.202, 293.1275).

const DECLARATION = statute(
  'NRS 293.177(1)(b)',
  'For all other candidates, the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
);
const NO_PETITION = statute(
  'NRS 293.177(1)',
  'a name may not be printed on a ballot to be used at a primary election unless the person named has filed a declaration of candidacy with the appropriate filing officer and paid the filing fee required by NRS 293.193',
);
const INDEPENDENT_DECLARATION = statute(
  'NRS 293.200(11)',
  'An independent candidate for partisan office must file a declaration of candidacy with the appropriate filing officer and pay the filing fee required by NRS 293.193 not earlier than the first Monday in March of the year in which the election is held and not later than 5 p.m. on the second Friday after the first Monday in March.',
);
const PETITION = statute(
  'NRS 293.200(4)',
  'Petitions of candidacy must be filed not earlier than the first Monday in March preceding the general election and not later than 5 p.m. on the third Friday in June.',
);
const PETITION_SIGNATURES = statute(
  'NRS 293.200(1)(b)(2)',
  'A petition of candidacy signed by 250 registered voters if the candidate is a candidate for statewide office, or signed by 100 registered voters if the candidate is a candidate for any office other than a statewide office.',
);
const WITHDRAWAL = statute(
  'NRS 293.202(1)',
  'A withdrawal of candidacy for office must be in writing and must be presented by the candidate in person, within 7 days, excluding Saturdays, Sundays and holidays, after the last day for filing, to the officer whose duty it is to receive filings for candidacy for that office.',
);
const WITHDRAWAL_WORKING_DAYS = 7;
const WITH_SECRETARY = statute(
  'NRS 293.185(1)',
  'For United States Senator, Representative in Congress, statewide offices, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising more than one county, and all other offices whose districts comprise more than one county, with the Secretary of State.',
);
const WITH_CLERK = statute(
  'NRS 293.185(2)',
  'For Representative in Congress and district offices voted for wholly within one county, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising but one or part of one county, county and township officers, with the county clerk.',
);

type OfficeRules = {
  readonly feeCents: number;
  readonly fee: Citation;
  /** The petition of candidacy's fixed count of NRS 293.200(1)(b)(2). */
  readonly petitionSignatures: number;
  /** Statewide offices file with the Secretary of State; district offices by their counties. */
  readonly statewideFiling: boolean;
};

function feeRow(row: string): Citation {
  return statute('NRS 293.193(1)', row);
}

const FEE_200 = feeRow(
  'Any state office, other than Governor or justice of the Supreme Court....... 200',
);
const LEGISLATOR_FEES: ReadonlyMap<string, Citation> = new Map([
  [
    'state-senate',
    feeRow(
      'State Senator............................................................................................................ 100',
    ),
  ],
  [
    'state-house',
    feeRow(
      'Assemblyman or Assemblywoman..................................................................... 100',
    ),
  ],
]);

function statewideOffice(cents: number, fee: Citation): OfficeRules {
  return { feeCents: cents, fee, petitionSignatures: 250, statewideFiling: true };
}

/** By template key for the executive offices, by office type for the others. */
const OFFICE_RULES: ReadonlyMap<string, OfficeRules> = new Map([
  [
    'governor',
    statewideOffice(
      30000,
      feeRow(
        'Governor.................................................................................................................. 300',
      ),
    ),
  ],
  ['lieutenant-governor', statewideOffice(20000, FEE_200)],
  ['secretary-of-state', statewideOffice(20000, FEE_200)],
  ['state-treasurer', statewideOffice(20000, FEE_200)],
  ['state-controller', statewideOffice(20000, FEE_200)],
  ['attorney-general', statewideOffice(20000, FEE_200)],
  [
    'us-senate',
    statewideOffice(
      50000,
      feeRow(
        'United States Senator............................................................................................. 500',
      ),
    ),
  ],
  [
    'us-house',
    {
      feeCents: 30000,
      fee: feeRow(
        'Representative in Congress................................................................................... 300',
      ),
      petitionSignatures: 100,
      statewideFiling: false,
    },
  ],
  ...[...LEGISLATOR_FEES].map(([type, fee]): [string, OfficeRules] => [
    type,
    { feeCents: 10000, fee, petitionSignatures: 100, statewideFiling: false },
  ]),
]);

/** The executive offices are keyed by template key (two share `state-treasurer`). */
const KEYED_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
]);

function officeRules(office: OfficeRef): OfficeRules | null {
  const key = KEYED_TYPES.has(office.officeTypeId) ? office.templateKey : office.officeTypeId;
  return OFFICE_RULES.get(key) ?? null;
}

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the years around it, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR - 1 && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/** A last day for filing that is not a business day moves to the next one (NRS 293.1275(2)). */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

/** The `count`th day after `date` that is not a Saturday, a Sunday or a holiday. */
function workingDaysAfter(date: IsoDate, count: number, holidays: StateHolidays): IsoDate {
  const calendar = calendarAround(date, holidays);
  let day = date;
  let left = count;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, calendar)) {
      left -= 1;
    }
  }
  return day;
}

/** The March period of the election year (NRS 293.177(1)(b), 293.200(11)). */
function marchPeriod(year: number, holidays: StateHolidays) {
  const opens = nthWeekdayOfMonth(year, 3, MONDAY, 1);
  return { opens, closes: due(addDays(opens, 11), holidays) };
}

function fee(rules: OfficeRules | null): Computed<FeeRule> | null {
  return rules === null ? null : computed({ kind: 'fixed', cents: rules.feeCents }, rules.fee);
}

function whereToFile(rules: OfficeRules | null): Computed<string> | null {
  if (rules === null) {
    return null;
  }
  return rules.statewideFiling
    ? computed('the Secretary of State', WITH_SECRETARY)
    : computed(
        'the county clerk for a district within one county; the Secretary of State for a district of more than one county',
        WITH_CLERK,
      );
}

function withdrawal(closes: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  return computed(workingDaysAfter(closes, WITHDRAWAL_WORKING_DAYS, holidays), WITHDRAWAL);
}

/** A major party candidate's declaration of candidacy for the primary (NRS 293.177). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const rules = officeRules(ctx.office);
  const { opens, closes } = marchPeriod(yearOf(ctx.contest.date), ctx.holidays);
  return {
    track: 'party_primary',
    opensOn: computed(opens, DECLARATION),
    closesOn: computed(closes, DECLARATION),
    closesTime: computed('17:00', DECLARATION),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(rules),
    signatures: computed({ kind: 'none' }, NO_PETITION),
    alternatives: [],
    whereToFile: whereToFile(rules),
    withdrawalDeadline: withdrawal(closes, ctx.holidays),
  };
}

/**
 * An independent candidate's declaration in the March period (NRS 293.200(11)) and petition of
 * candidacy, filed from the first Monday in March to 5 p.m. on the third Friday in June
 * (293.200(4)); 293.200(1)(b) lets the petition carry either 1 percent of the last vote for the
 * office or the fixed count, so the fixed count is the most any candidate needs.
 */
function independent(ctx: FilingContext): TrackOut {
  const rules = officeRules(ctx.office);
  const year = yearOf(ctx.contest.date);
  const { opens, closes } = marchPeriod(year, ctx.holidays);
  return {
    track: 'independent',
    opensOn: computed(opens, INDEPENDENT_DECLARATION),
    closesOn: computed(closes, INDEPENDENT_DECLARATION),
    closesTime: computed('17:00', INDEPENDENT_DECLARATION),
    petitionOpens: computed(opens, PETITION),
    petitionDue: computed(due(nthWeekdayOfMonth(year, 6, FRIDAY, 3), ctx.holidays), PETITION),
    fee: fee(rules),
    signatures:
      rules === null
        ? null
        : computed({ kind: 'fixed', count: rules.petitionSignatures }, PETITION_SIGNATURES),
    alternatives: [],
    whereToFile: whereToFile(rules),
    withdrawalDeadline: withdrawal(closes, ctx.holidays),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== NV_PARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx)];
    case 'general':
      return [independent(ctx)];
    // No runoff exists in Nevada; special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The justices of the Supreme Court canvass the general election's vote for
// these offices on the fourth Tuesday of November (NRS 293.395(2)); the primary's nominees are
// certified "Not later than 15 days after the primary election" (293.190), a deadline and not a day.

const CANVASS = statute(
  'NRS 293.395(2)',
  'On the fourth Tuesday of November after each general election, the justices of the Supreme Court, or a majority thereof, shall meet with the Secretary of State, and shall open and canvass the vote for the number of presidential electors to which this State may be entitled, United States Senator, Representative in Congress, members of the Legislature, state officers who are elected statewide or by district, district judges, or district officers whose districts include area in more than one county and for and against any question submitted.',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (!OWN_SCHEDULES.includes(office.schedule) || contest.kind !== 'general') {
    return null;
  }
  return computed(nthWeekdayOfMonth(yearOf(contest.date), 11, TUESDAY, 4), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order with their
// anchors, and the candidate's separate campaign account of NRS 294A.130 after the declaration.
// The section runs from the first $100 received, not from a filing date, so that step has no
// anchor.

/** The office types of this family whose run plan the part answers. */
export const NV_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

const ACCOUNT = statute(
  'NRS 294A.130(1)',
  'Every candidate shall, not later than 1 week after receiving minimum contributions of $100, open and maintain a separate account in a financial institution located in the United States for the deposit of any contributions received.',
);

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function filerPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('register_committee', 'always', null, ['finance_registration'], note(ACCOUNT)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANNED_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  null,
  'party_primary',
  'independent',
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !NV_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return PLANNED_TRACKS.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const nvStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [NV_PARTISAN],
  runPlanOfficeTypes: NV_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

// Nebraska's statewide family part (PIPE-rules-api; D-950, D-951): the executive officers, the Public
// Service Commission, the one-house Legislature and the federal offices. The statewide primary and
// general elections (Neb. Rev. Stat. 32-401, 32-403), the incumbent and other filing periods of
// 32-606, the write-in affidavit of 32-615, the petitions of 32-617 and 32-618, the filing fee of
// 32-608, the 5 p.m. deadline and next-business-day rule of 32-206(3), the canvass of 32-1037 and
// 32-1039, and the run plan. The holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const STATE = 'NE';
const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
/** The text of 32-607 and 32-617 as Laws 2024, LB287 left it, before Laws 2025, LB521. */
const LB287 = 'https://nebraskalegislature.gov/FloorDocs/108/PDF/Slip/LB287.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** Governor, Secretary of State, Attorney General, State Treasurer, Auditor of Public Accounts. */
export const NE_STATE_EXECUTIVE = 'ne_state_executive';
/** The Lieutenant Governor: chosen by the Governor's nominee, elected jointly at the general. */
export const NE_RUNNING_MATE = 'ne_running_mate';
/** The five public service commissioners, each district in its own years. */
export const NE_PUBLIC_SERVICE_COMMISSION = 'ne_public_service_commission';
/** The members of the Legislature, on the nonpartisan ballot. */
export const NE_LEGISLATURE = 'ne_legislature';
/** The United States Senators and Representatives. */
export const NE_FEDERAL = 'ne_federal';

/** A partisan office's tracks: incumbent, other filers, write-in, and petition for the general. */
export const NE_PARTISAN = 'ne_partisan';
/** A nonpartisan office's tracks: incumbent, other filers, write-in, and petition for the general. */
export const NE_NONPARTISAN = 'ne_nonpartisan';
/** No filing: the Lieutenant Governor files a written consent, not a candidate filing form. */
export const NE_NO_FILING = 'ne_no_filing';

const OWN_SCHEDULES: readonly string[] = [
  NE_STATE_EXECUTIVE,
  NE_RUNNING_MATE,
  NE_PUBLIC_SERVICE_COMMISSION,
  NE_LEGISLATURE,
  NE_FEDERAL,
];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first election year whose recognized parties an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;
/** The first day of the earliest election year the part serves under the quoted texts. */
const TEXT_FROM: IsoDate = '2022-01-01';
/**
 * The first day of the filing period of the first election held under Laws 2025, LB521's text of
 * 32-607 and 32-617 (the 2026 official election calendar: "August 1 (2025 Update - LB521)").
 */
const LB521_FROM: IsoDate = '2026-01-05';
const BEFORE_LB521: IsoDate = '2026-01-04';
/**
 * Laws 2022, LB843, § 25 moved the first day of a write-in affidavit from December 1 to January 5
 * during the 2022 cycle; the opening day is given from the 2023 contests on.
 */
const WRITE_IN_OPENING_FROM: IsoDate = '2023-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function statute(
  section: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `Neb. Rev. Stat. ${section}`,
    sourceUrl: `${STATUTE}${section.replace(/\(.*$/, '')}`,
    quote,
    validFrom,
    validTo,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const dayIn = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = statute(
  '32-401',
  'The statewide primary election shall be held on the first Tuesday after the second Monday in May in even-numbered years.',
);
const GENERAL_DAY = statute(
  '32-403',
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
);

/** The first Tuesday after the second Monday in May (32-401). */
export function nePrimaryDay(year: number): IsoDate {
  const secondMonday = addDays(firstWeekdayAfter(dayIn(year, '04-30'), MONDAY), 7);
  return firstWeekdayAfter(secondMonday, TUESDAY);
}

/** The first Tuesday following the first Monday in November (32-403). */
function generalDay(year: number): IsoDate {
  return firstWeekdayAfter(firstWeekdayAfter(dayIn(year, '10-31'), MONDAY), TUESDAY);
}

/**
 * The parties recognized for the 2026 primary, as the Secretary of State's page "How nonpartisan
 * voting works in Nebraska primary elections" lists them: "The recognized political parties in
 * Nebraska are Republican, Democratic, Libertarian and Legal Marijuana NOW." Each holds its own
 * primary for every partisan office (32-401). No official page read lists the parties of an earlier
 * primary, so a partisan primary before 2026 is not given.
 */
const PRIMARY_PARTIES = ['republican', 'democratic', 'libertarian', 'legal_marijuana_now'] as const;

function partyPrimaries(year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    throw new RangeError(`${STATE}: no list of the parties holding a primary in ${String(year)}`);
  }
  return PRIMARY_PARTIES.map((party) => ({
    date: nePrimaryDay(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  return {
    date: generalDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

function partisanContests(year: number): readonly ContestOut[] {
  return [...partyPrimaries(year), general(year)];
}

/** The executive officers' years: 1994 and each four years thereafter (32-506, 32-507). */
const isGubernatorialYear = (year: number): boolean => mod(year - 1994, 4) === 0;

/**
 * The public service commissioners' first years by template key (32-509(2)): districts one and
 * three in 1994, four and five in 1992, two in 1996, "and each six years thereafter".
 */
const COMMISSIONER_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['public-service-commissioner-district-1', 1994],
  ['public-service-commissioner-district-2', 1996],
  ['public-service-commissioner-district-3', 1994],
  ['public-service-commissioner-district-4', 1992],
  ['public-service-commissioner-district-5', 1992],
]);
const COMMISSIONER_TERM = 6;

/**
 * The Legislature's groups as the template's district groups name them (32-508): the even-numbered
 * districts (A) in 1994 and each four years thereafter, the odd-numbered (B) in 1996.
 */
const LEGISLATURE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 1994],
  ['B', 1996],
]);
const LEGISLATURE_TERM = 4;

/** The nonpartisan primary (no party; Neb. Const. art. III, sec. 7) and the general. */
function nonpartisanContests(year: number): readonly ContestOut[] {
  return [
    {
      date: nePrimaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
    general(year),
  ];
}

function legislatureContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  // A member's group gives the year; with no group the office's stagger decides (PIPE-expand
  // step 8), so every even year is a year of the chamber.
  const group = office.staggerGroup;
  if (group === null) {
    return nonpartisanContests(year);
  }
  const first = LEGISLATURE_GROUP_FIRST_YEAR.get(group);
  return first !== undefined && mod(year - first, LEGISLATURE_TERM) === 0
    ? nonpartisanContests(year)
    : [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case NE_STATE_EXECUTIVE:
      return isGubernatorialYear(year) ? partisanContests(year) : [];
    case NE_RUNNING_MATE:
      // Not nominated at the primary: the Governor's nominee chooses the candidate (32-619.01).
      return isGubernatorialYear(year) ? [general(year)] : [];
    case NE_PUBLIC_SERVICE_COMMISSION: {
      const first = COMMISSIONER_FIRST_YEAR.get(office.templateKey);
      if (first === undefined) {
        // A district with no cited years: its derived cycle's even years (D-942), else none (D-923).
        const cycle = cycleOf(office, undefined);
        return cycle !== undefined && isEven(year) && inCycle(cycle, year)
          ? partisanContests(year)
          : [];
      }
      return mod(year - first, COMMISSIONER_TERM) === 0 ? partisanContests(year) : [];
    }
    case NE_LEGISLATURE:
      return legislatureContests(office, year);
    case NE_FEDERAL:
      // 32-502 and 32-503: the Senators and the Representatives at the statewide general election;
      // a Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (32-206, 32-606, 32-607, 32-608, 32-615, 32-617, 32-618, 32-622).

const FIVE_PM = statute(
  '32-206(3)',
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
);
const INCUMBENT_PERIOD = statute(
  '32-606(1)',
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and February 15 prior to the date of the primary election.',
);
const OTHER_PERIOD = statute(
  '32-606(1)',
  'All other candidates shall file for office between January 5 and March 1 prior to the date of the primary election.',
);
const DECLINE_BY_MARCH_1 = statute(
  '32-622(1)',
  'If any person who has filed for elective office pursuant to subsection (1) of section 32-606 notifies the filing officer in writing duly acknowledged by March 1 before the primary election that he or she declines to be a candidate, the name shall not be printed on the primary election ballot, but no declination shall be effective after such date.',
);
const WRITE_IN_DUE = statute('32-615(1)', 'no later than the second Friday prior to the election.');
const WRITE_IN_OPENS = statute(
  '32-615(1)',
  'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
  WRITE_IN_OPENING_FROM,
);
const FEE_ONE_PERCENT = statute(
  '32-608(2)(a)',
  '(a) For the office of United States Senator, state officers, including members of the Legislature, Representatives in Congress, county officers, and city or village officers, except the mayor or council members of cities having a home rule charter, a sum equal to one percent of the annual salary as of November 30 of the year preceding the election for the office for which he or she files as a candidate;',
);
const FEE_WRITE_IN = statute(
  '32-608(3)',
  '(3) All declared write-in candidates shall pay the filing fees that are required for the office at the time that they present the write-in affidavit to the filing officer.',
);
const FEE_PETITION = statute(
  '32-617(1)',
  'No petition for nomination shall be filed unless there is attached thereto a receipt showing the payment of the filing fee required pursuant to section 32-608.',
);
const STATEWIDE_SIGNATURES = statute(
  '32-618(2)(a)',
  '(a) For each partisan office to be filled by the registered voters of the entire state, at least four thousand, and at least seven hundred fifty signatures shall be obtained in each congressional district in the state;',
);

type PetitionDue = {
  readonly partisan: string;
  readonly nonpartisan: string;
  readonly citation: Citation;
};

/** The petition deadline of 32-617(1), before and after Laws 2025, LB521, § 42 (D-330). */
const PETITION_DUE: readonly Versioned<PetitionDue>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_LB521,
    rule: {
      partisan: '09-01',
      nonpartisan: '09-01',
      citation: {
        citation: 'Neb. Rev. Stat. 32-617(1) (as amended by Laws 2024, LB287, § 33)',
        sourceUrl: LB287,
        quote: 'Such petitions shall be filed by September 1 in the year of the general election',
        validFrom: TEXT_FROM,
        validTo: BEFORE_LB521,
      },
    },
  },
  {
    validFrom: LB521_FROM,
    validTo: null,
    rule: {
      partisan: '08-01',
      nonpartisan: '09-01',
      citation: statute(
        '32-617(1)',
        'Except as provided in section 32-621, such petitions shall be filed by August 1 in the year of the general election for partisan offices and September 1 in the year of the general election for nonpartisan offices, and all signed petitions not filed with the filing officer by such date shall become invalid.',
        LB521_FROM,
      ),
    },
  },
];

/** Where the offices of this family file (32-607): the Secretary of State, before and after LB521. */
const WITH_THE_SECRETARY: readonly Versioned<Citation>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_LB521,
    rule: {
      citation: 'Neb. Rev. Stat. 32-607 (as amended by Laws 2024, LB287, § 28)',
      sourceUrl: LB287,
      quote:
        'For candidates for national, state, or congressional office, directors of public power and irrigation districts, directors of reclamation districts, directors of natural resources districts, directors of metropolitan utilities districts, members of the boards of educational service units, members of governing boards of community colleges, delegates to national conventions, and other offices filled by election held in more than one county and judges desiring retention, in the office of the Secretary of State;',
      validFrom: TEXT_FROM,
      validTo: BEFORE_LB521,
    },
  },
  {
    validFrom: LB521_FROM,
    validTo: null,
    rule: statute(
      '32-607(2)(a)',
      '(a) For candidates for national, state, or congressional office, directors of public power and irrigation districts, directors of reclamation districts, directors of natural resources districts, directors of metropolitan utilities districts, members of the boards of educational service units, members of governing boards of community colleges, and other offices filled by election held in more than one county and judges desiring retention, in the office of the Secretary of State;',
      LB521_FROM,
    ),
  },
];

/** The office types whose candidates file a 32-618(2)(a) petition signed across the state. */
const FILLED_BY_THE_ENTIRE_STATE: ReadonlySet<string> = new Set([
  'governor',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'statewide-executive-other',
  'us-senate',
]);

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the next year's, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** A day 32-206(3) moves to the next business day when it is a Saturday, Sunday or legal holiday. */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

function whereToFile(contest: ContestRef): Computed<string> {
  return computed('the Secretary of State', selectVersion(WITH_THE_SECRETARY, contest.date));
}

const ONE_PERCENT: FeeRule = { kind: 'percent_of_annual_pay', percent: 1 };

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  contest: ContestRef,
): Omit<TrackOut, 'fee' | 'signatures'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed('17:00', FIVE_PM),
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    whereToFile: whereToFile(contest),
    withdrawalDeadline: null,
  };
}

/** The candidate filing form of 32-606(1) for the primary: incumbents, or every other candidate. */
function primaryFiling(ctx: FilingContext, kind: TrackKind, incumbent: boolean): TrackOut {
  const year = yearOf(ctx.contest.date);
  const period = incumbent ? INCUMBENT_PERIOD : OTHER_PERIOD;
  const closes = due(dayIn(year, incumbent ? '02-15' : '03-01'), ctx.holidays);
  return {
    ...track(kind, computed(closes, period), ctx.contest),
    opensOn: computed(dayIn(year, '01-05'), period),
    fee: computed(ONE_PERCENT, FEE_ONE_PERCENT),
    signatures: computed<SignatureRule>({ kind: 'none' }, period),
    withdrawalDeadline: computed(due(dayIn(year, '03-01'), ctx.holidays), DECLINE_BY_MARCH_1),
  };
}

/** The second Friday before the election (32-615(1)), moved by 32-206(3). */
function writeIn(ctx: FilingContext): TrackOut {
  const election = ctx.contest.date;
  const lastFriday = daysBefore(election, ((weekdayOf(election) - FRIDAY + 6) % 7) + 1);
  const closes = due(daysBefore(lastFriday, 7), ctx.holidays);
  return {
    ...track('write_in', computed(closes, WRITE_IN_DUE), ctx.contest),
    opensOn:
      election >= WRITE_IN_OPENING_FROM
        ? computed(dayIn(yearOf(election), '01-05'), WRITE_IN_OPENS)
        : null,
    fee: computed(ONE_PERCENT, FEE_WRITE_IN),
    signatures: computed<SignatureRule>({ kind: 'none' }, WRITE_IN_DUE),
  };
}

/** A petition for the general election ballot (32-616, 32-617, 32-618). */
function petition(ctx: FilingContext, partisan: boolean): TrackOut {
  const rule = selectVersion(PETITION_DUE, ctx.contest.date);
  const closes = computed(
    due(dayIn(yearOf(ctx.contest.date), partisan ? rule.partisan : rule.nonpartisan), ctx.holidays),
    rule.citation,
  );
  const signatures: Computed<SignatureRule> | null =
    partisan && FILLED_BY_THE_ENTIRE_STATE.has(ctx.office.officeTypeId)
      ? computed({ kind: 'fixed', count: 4000 }, STATEWIDE_SIGNATURES)
      : null;
  return {
    ...track('independent', closes, ctx.contest),
    petitionDue: closes,
    fee: computed(ONE_PERCENT, FEE_PETITION),
    signatures,
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  const { office, contest } = ctx;
  const partisan = office.trackSet === NE_PARTISAN;
  if (!partisan && office.trackSet !== NE_NONPARTISAN) {
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      return [
        primaryFiling(ctx, 'incumbent', true),
        primaryFiling(ctx, partisan ? 'party_primary' : 'nonpartisan', false),
        writeIn(ctx),
      ];
    case 'general':
      return [petition(ctx, partisan), writeIn(ctx)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322).

const STATE_CANVASS = statute(
  '32-1037',
  'on the fourth Monday after each statewide primary and general election for the sole purpose of canvassing the votes cast for all officers and issues certified to the election commissioner or county clerk by the Secretary of State.',
);

/** The general election votes the Legislature canvasses at its next regular session (32-1039). */
const CANVASSED_BY_THE_LEGISLATURE: readonly string[] = [
  NE_STATE_EXECUTIVE,
  NE_RUNNING_MATE,
  NE_PUBLIC_SERVICE_COMMISSION,
];

/**
 * The board of state canvassers meets on the fourth Monday after each statewide primary and general
 * election (32-1037). The general election votes for the executive officers and the public service
 * commissioners are canvassed by the Legislature at its next regular session (32-1039), a day no
 * statute read fixes, so those have none.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (!OWN_SCHEDULES.includes(office.schedule)) {
    return null;
  }
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  if (contest.kind === 'general' && CANVASSED_BY_THE_LEGISLATURE.includes(office.schedule)) {
    return null;
  }
  return computed(addDays(firstWeekdayAfter(contest.date, MONDAY), 21), STATE_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// Election Act's words where a step needs them, and the candidate committee of the Nebraska
// Political Accountability and Disclosure Act after the declaration. The committee is formed on
// raising, receiving or spending more than five thousand dollars in a calendar year (49-1445(1)), a
// day the data does not hold, so that step has no anchor.

/** The office types of this family whose run plan the part answers. */
export const NE_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'utility-commission',
  'state-senate',
];

/** The opening of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-05';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string): Note {
  return {
    quote,
    sourceUrl: `${STATUTE}${section.replace(/\(.*$/, '')}`,
    ruleCitation: `Neb. Rev. Stat. ${section}`,
  };
}

const ELIGIBLE = note(
  '32-607(1)(a)',
  'All candidate filing forms shall contain the following statement: I hereby swear that I will abide by the laws of the State of Nebraska regarding the results of the primary and general elections, that I am a registered voter and qualified to be elected, and that I will serve if elected.',
);
const NOMINATED_BY_PETITION = note(
  '32-616(1)',
  'Any registered voter who was not a candidate in the primary election and who was not registered to vote with a party affiliation on or after March 1 and before the general election in the calendar year of the general election may have his or her name placed on the general election ballot for a partisan office by filing petitions as prescribed in sections 32-617 to 32-621 or by nomination by political party convention or committee pursuant to section 32-627 or 32-710.',
);
const FILING_FORM = note(
  '32-606(1)',
  'Any candidate may place his or her name on the primary election ballot by filing a candidate filing form prescribed by the Secretary of State as provided in section 32-607.',
);
const PAUPER = note(
  '32-608(5)',
  'No filing fee shall be required of any candidate completing an affidavit requesting to file for elective office in forma pauperis.',
);
const COMMITTEE = note(
  '49-1445(1)',
  '(1) A candidate shall form a candidate committee upon raising, receiving, or expending more than five thousand dollars in a calendar year.',
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function neRunPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], NOMINATED_BY_PETITION),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], FILING_FORM),
      step('register_committee', 'always', null, ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', [], PAUPER),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // A write-in affidavit is notarized (32-615(1)) at a cost no statute states; no paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(officeTypeId: string, on: IsoDate): RunPlanTemplate | null {
  if (!NE_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  return neRunPlan();
}

// ---------------------------------------------------------------------------------------------
// The part.

export const neStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [NE_PARTISAN, NE_NONPARTISAN, NE_NO_FILING],
  runPlanOfficeTypes: NE_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, _track, on) => runPlan(officeTypeId, on),
};

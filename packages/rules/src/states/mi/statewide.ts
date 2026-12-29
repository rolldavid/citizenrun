// Michigan's statewide family part (D-950): the Governor, the Lieutenant Governor, the Secretary of
// State, the Attorney General, both houses of the Legislature, the state's seats in Congress, and
// the officer and employee members of the Municipal Employees' Retirement System's board.
// The Democratic and Republican parties nominate the Governor, the legislators and the members of
// Congress at the general primary on the Tuesday after the first Monday in August (MCL 168.534); a
// candidate files a nominating petition by 4 p.m. of the fifteenth Tuesday before it (MCL 168.53,
// 168.93, 168.133, 168.163), a legislative candidate may pay $100 in its place (MCL 168.163(2)), and
// may withdraw until 4 p.m. of the third day after (MCL 168.54, 168.94, 168.134, 168.164). The
// Lieutenant Governor, the Secretary of State and the Attorney General are nominated by the parties'
// fall state conventions (Const. 1963, art. V, § 21; MCL 168.72), with no primary and no paper filed
// by the candidate for the nomination. A candidate without party affiliation files a qualifying
// petition by 4 p.m. of the 110th day before the November election (MCL 168.590c); a write-in
// candidate files a declaration of intent by 4 p.m. on the second Friday before the election
// (MCL 168.737a). A deadline that falls on a Saturday, Sunday or legal holiday moves to the next
// secular day (MCL 168.13). The board of state canvassers announces its determination not later
// than the twentieth day after the election (MCL 168.842(1)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** The Governor and the State Senate: the August primary and the general of each gubernatorial year. */
export const MI_GUBERNATORIAL = 'mi_gubernatorial';
/** The State House and the seats in Congress: the August primary and the general of every even year. */
export const MI_AUGUST_PRIMARY = 'mi_august_primary';
/** The convention-nominated executive officers: the general of each gubernatorial year, no primary. */
export const MI_CONVENTION_EXECUTIVE = 'mi_convention_executive';
/** The retirement board members the delegates elect at the system's annual meeting: no contest. */
export const MI_PENSION_BOARD = 'mi_pension_board';
/** A party's nominating petition (or fee), an independent's qualifying petition, a write-in declaration. */
export const MI_PARTISAN = 'mi_partisan';
/** The convention-nominated offices: no party paper; an independent's petition and a write-in declaration. */
export const MI_CONVENTION = 'mi_convention';

/** The parties that nominate at the August primary; the others nominate by caucus or convention. */
export const MI_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const MI_STATEWIDE_RUN_PLAN_TYPES = [
  'us-house',
  'us-senate',
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-senate',
  'state-house',
] as const;
/** The office types a party's fall state convention nominates (MCL 168.72). */
export const MI_CONVENTION_TYPES: readonly string[] = [
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
];

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const GUBERNATORIAL_FIRST = 2022;
const EVERY_FOURTH = 4;
const AUGUST = 8;
const FIFTEEN_TUESDAYS = 105;
const QUALIFYING_DAYS_BEFORE = 110;
const SECOND_FRIDAY_BEFORE = 11;
const WITHDRAWAL_DAYS_AFTER = 3;
const CANVASS_DAYS_AFTER = 20;
const FOUR_PM = '16:00';
const LEGISLATIVE_FEE_CENTS = 10_000;
const RULES_FROM: IsoDate = '2022-01-01';

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: RULES_FROM, validTo: null };
}

const PRIMARY = cite(
  'MCL 168.534',
  MCL('168-534'),
  'A general primary of all political parties except as provided in sections 532 and 685 must be held in every election precinct in this state on the Tuesday after the first Monday in August before every general November election',
);
const GENERAL = cite(
  'MCL 168.641(1)(c)',
  MCL('168-641'),
  '(c) The November regular election date, which is the first Tuesday after the first Monday in November.',
);
/** The executive officers' and the senators' years: each alternate even-numbered year. */
const GUBERNATORIAL_YEARS = cite(
  'Mich. Const. 1963, art. V, § 21',
  MCL('Article-V-21'),
  'The governor, lieutenant governor, secretary of state and attorney general shall be elected for four-year terms at the general election in each alternate even-numbered year.',
);
/** MCL 168.72: the fall state convention nominates; no candidate's paper. */
export const MI_CONVENTION_SECTION = cite(
  'MCL 168.72',
  MCL('168-72'),
  'At its fall state convention, each political party may nominate a candidate for each of the offices of lieutenant governor, secretary of state and attorney general.',
);

/** The nominating petition's section of each office type: its deadline, withdrawal and filing officer. */
type PetitionRule = {
  readonly deadline: Citation;
  readonly withdrawal: Citation;
  readonly whereToFile: string;
};

const LEGISLATIVE_WHERE =
  'the Secretary of State for a district of more than one county; the county clerk for a district of one county or less';
const LEGISLATIVE: PetitionRule = {
  deadline: cite(
    'MCL 168.163(1)',
    MCL('168-163'),
    'The secretary of state and the various county clerks shall receive nominating petitions for filing in accordance with this act up to 4 p.m. of the fifteenth Tuesday before the August primary.',
  ),
  withdrawal: cite(
    'MCL 168.164',
    MCL('168-164'),
    "not later than 4 o'clock, eastern standard time, in the afternoon of the third day after the last day for filing such petition.",
  ),
  whereToFile: LEGISLATIVE_WHERE,
};

const PETITIONS: ReadonlyMap<string, PetitionRule> = new Map([
  [
    'governor',
    {
      deadline: cite(
        'MCL 168.53',
        MCL('168-53'),
        'Beginning January 1, 2014, nominating petitions shall be received by the secretary of state for filing in accordance with this act up to 4 p.m. of the fifteenth Tuesday before the August primary.',
      ),
      withdrawal: cite(
        'MCL 168.54',
        MCL('168-54'),
        'not later than 4 p.m., eastern standard time, of the third day after the last day for filing such petitions.',
      ),
      whereToFile: 'Secretary of State',
    },
  ],
  [
    'us-senate',
    {
      deadline: cite(
        'MCL 168.93',
        MCL('168-93'),
        'Beginning January 1, 2014, the nominating petition shall be filed with the secretary of state no later than 4 p.m. of the fifteenth Tuesday before the August primary.',
      ),
      withdrawal: cite(
        'MCL 168.94',
        MCL('168-94'),
        "not later than 4 o'clock, eastern standard time, in the afternoon of the third day after the last day for filing such petitions.",
      ),
      whereToFile: 'Secretary of State',
    },
  ],
  [
    'us-house',
    {
      deadline: cite(
        'MCL 168.133',
        MCL('168-133'),
        'Beginning January 1, 2014, if the congressional district comprises more than 1 county, the nominating petition shall be filed with the secretary of state no later than 4 p.m. of the fifteenth Tuesday before the August primary.',
      ),
      withdrawal: cite(
        'MCL 168.134',
        MCL('168-134'),
        "not later than 4 o'clock, eastern standard time, in the afternoon of the third day after the last day for filing such petitions.",
      ),
      whereToFile: LEGISLATIVE_WHERE,
    },
  ],
  ['state-senate', LEGISLATIVE],
  ['state-house', LEGISLATIVE],
]);

const LEGISLATIVE_FEE = cite(
  'MCL 168.163(2)',
  MCL('168-163'),
  '(2) In lieu of filing a nominating petition, a nonrefundable filing fee of $100.00 may be paid to the county clerk or, for a candidate in a district comprising more than 1 county, to the secretary of state.',
);
const SIGNATURE_TABLE = cite(
  'MCL 168.544f',
  MCL('168-544f'),
  'The number of signatures of qualified and registered electors necessary for nominating petitions under this act, based upon the population of the district involved according to the most recent federal census, is as follows:',
);
const QUALIFYING_NO_FEE = cite(
  'MCL 168.590(2)',
  MCL('168-590'),
  'A person may file a qualifying petition for a partisan office or office of justice of the supreme court. A filing fee shall not be tendered instead of a qualifying petition.',
);
const QUALIFYING_DEADLINE = cite(
  'MCL 168.590c(2)',
  MCL('168-590c'),
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
);
const QUALIFYING_WITHDRAWAL = cite(
  'MCL 168.590c(3)',
  MCL('168-590c'),
  'The notice shall be filed not later than 4 p.m. of the third day after the last day for filing a qualifying petition.',
);
const QUALIFYING_WHERE = cite(
  'MCL 168.590c(1)',
  MCL('168-590c'),
  'A qualifying petition for an office shall be filed with the filing officer authorized to receive a partisan nominating petition or a certificate of nomination for that office.',
);
const WRITE_IN = cite(
  'MCL 168.737a(1)',
  MCL('168-737a'),
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
);
const CANVASS = cite(
  'MCL 168.842(1)',
  MCL('168-842'),
  "the board shall complete the canvass and announce the board's determination not later than the twentieth day after the election.",
);

/**
 * The rows of MCL 168.544f by population: the partisan petition's and the qualifying petition's
 * least and most signatures. The statewide row is the last.
 */
const SIGNATURE_ROWS: readonly {
  readonly below: number;
  readonly partisan: readonly [number, number];
  readonly qualifying: readonly [number, number];
}[] = [
  { below: 10_000, partisan: [3, 10], qualifying: [9, 30] },
  { below: 25_000, partisan: [20, 50], qualifying: [60, 150] },
  { below: 50_000, partisan: [50, 100], qualifying: [150, 300] },
  { below: 75_000, partisan: [100, 200], qualifying: [300, 600] },
  { below: 100_000, partisan: [200, 400], qualifying: [600, 1_200] },
  { below: 200_000, partisan: [300, 500], qualifying: [900, 1_500] },
  { below: 500_000, partisan: [500, 1_000], qualifying: [1_500, 3_000] },
  { below: 1_000_000, partisan: [1_000, 2_000], qualifying: [3_000, 6_000] },
  { below: 2_000_000, partisan: [2_000, 4_000], qualifying: [6_000, 12_000] },
  { below: 5_000_000, partisan: [4_000, 8_000], qualifying: [12_000, 24_000] },
];
const STATEWIDE_PARTISAN: readonly [number, number] = [15_000, 30_000];
const STATEWIDE_TYPES: ReadonlySet<string> = new Set(['governor', 'us-senate']);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/**
 * The August primary of a year: the Tuesday after the first Monday in August (MCL 168.534).
 * Verified on 2026-12-29 that 2025-SB-0691 (proposing a May primary starting in 2028) was
 * presented to the Governor on 2026-12-21 and had not been signed into law; August stands.
 */
export function miPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function gubernatorialYear(year: number): boolean {
  return mod(year - GUBERNATORIAL_FIRST, EVERY_FOURTH) === 0;
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each party's August primary, then the general. */
function primaryCycle(year: number): readonly ContestOut[] {
  const primary = miPrimary(year);
  return [
    ...MI_PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, PRIMARY)),
    contest(novemberElectionDay(year), 'general', null, GENERAL),
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MI_GUBERNATORIAL:
      assertServed(year);
      return gubernatorialYear(year) ? primaryCycle(year) : [];
    case MI_AUGUST_PRIMARY:
      assertServed(year);
      return mod(year, 2) === 0 ? primaryCycle(year) : [];
    case MI_CONVENTION_EXECUTIVE:
      assertServed(year);
      return gubernatorialYear(year)
        ? [contest(novemberElectionDay(year), 'general', null, GUBERNATORIAL_YEARS)]
        : [];
    case MI_PENSION_BOARD:
      // The board's delegates elect at the annual meeting the board calls (MCL 38.1545).
      return [];
    default:
      return [];
  }
}

/** A day the act fixes, moved off a Saturday, Sunday or legal holiday (MCL 168.13). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

/** The MCL 168.544f row of a district's population, or null when it is not known. */
function signatureRow(
  office: OfficeRef,
  column: 'partisan' | 'qualifying',
): readonly [number, number] | null {
  if (STATEWIDE_TYPES.has(office.officeTypeId)) {
    return column === 'partisan' ? STATEWIDE_PARTISAN : null;
  }
  const population = office.population;
  if (population === null) {
    return null;
  }
  const row = SIGNATURE_ROWS.find((candidate) => population < candidate.below);
  return row === undefined ? null : row[column];
}

function signatures(
  office: OfficeRef,
  column: 'partisan' | 'qualifying',
): Computed<SignatureRule> | null {
  const row = signatureRow(office, column);
  return row === null
    ? null
    : { value: { kind: 'range', min: row[0], max: row[1] }, citation: SIGNATURE_TABLE };
}

/** A party's nominating petition for the August primary, or the $100 fee in its place. */
function nominatingPetition(
  office: OfficeRef,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut | null {
  const rule = PETITIONS.get(office.officeTypeId);
  if (rule === undefined) {
    return null;
  }
  const closesOn = moved(daysBefore(primary, FIFTEEN_TUESDAYS), holidays);
  const petition = signatures(office, 'partisan');
  const feeAllowed = rule === LEGISLATIVE;
  const fee: Computed<FeeRule> = feeAllowed
    ? { value: { kind: 'fixed', cents: LEGISLATIVE_FEE_CENTS }, citation: LEGISLATIVE_FEE }
    : { value: { kind: 'none' }, citation: rule.deadline };
  return {
    track: 'party_primary',
    opensOn: openingNotSet(rule.deadline, '2026-12-24', [rule.deadline.citation]),
    closesOn: { value: closesOn, citation: rule.deadline },
    closesTime: { value: FOUR_PM, citation: rule.deadline },
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: feeAllowed ? { value: { kind: 'none' }, citation: LEGISLATIVE_FEE } : petition,
    alternatives:
      feeAllowed && petition !== null
        ? [{ kind: 'petition_in_lieu_of_fee', signatures: petition }]
        : [],
    whereToFile: { value: rule.whereToFile, citation: rule.deadline },
    withdrawalDeadline: {
      value: moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      citation: rule.withdrawal,
    },
  };
}

/** A candidate without party affiliation's qualifying petition for the general (MCL 168.590c). */
function qualifyingPetition(
  office: OfficeRef,
  general: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const closesOn = moved(daysBefore(general, QUALIFYING_DAYS_BEFORE), holidays);
  return {
    track: 'independent',
    opensOn: openingNotSet(QUALIFYING_DEADLINE, '2026-12-24', [QUALIFYING_DEADLINE.citation]),
    closesOn: { value: closesOn, citation: QUALIFYING_DEADLINE },
    closesTime: { value: FOUR_PM, citation: QUALIFYING_DEADLINE },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: QUALIFYING_NO_FEE },
    signatures: signatures(office, 'qualifying'),
    alternatives: [],
    whereToFile: {
      value: 'the filing officer who receives a party nominating petition for the office',
      citation: QUALIFYING_WHERE,
    },
    withdrawalDeadline: {
      value: moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      citation: QUALIFYING_WITHDRAWAL,
    },
  };
}

/** A write-in candidate's declaration of intent for one election (MCL 168.737a(1)). */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: {
      value: moved(daysBefore(election, SECOND_FRIDAY_BEFORE), holidays),
      citation: WRITE_IN,
    },
    closesTime: { value: FOUR_PM, citation: WRITE_IN },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: WRITE_IN },
    signatures: { value: { kind: 'none' }, citation: WRITE_IN },
    alternatives: [],
    whereToFile: { value: 'the filing official for the elective office', citation: WRITE_IN },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MI_PARTISAN && office.trackSet !== MI_CONVENTION) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (office.trackSet === MI_CONVENTION) {
    // The convention nominates (MCL 168.72); the Lieutenant Governor runs jointly with the
    // Governor (Const. 1963, art. V, § 21) and files nothing of his own.
    if (c.kind !== 'general' || office.officeTypeId === 'statewide-executive-other') {
      return [];
    }
    return [qualifyingPetition(office, c.date, holidays), writeIn(c.date, holidays)];
  }
  if (c.kind === 'primary') {
    const petition = nominatingPetition(office, c.date, holidays);
    return petition === null ? [writeIn(c.date, holidays)] : [petition, writeIn(c.date, holidays)];
  }
  if (c.kind === 'general') {
    return [qualifyingPetition(office, c.date, holidays), writeIn(c.date, holidays)];
  }
  return [];
}

/**
 * The board of state canvassers' determination of a general election (MCL 168.842(1)). A
 * legislative district of one county is canvassed by its county's board (MCL 168.841(1)), so the
 * legislature's offices get none here.
 */
function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (
    (office.trackSet !== MI_PARTISAN && office.trackSet !== MI_CONVENTION) ||
    office.officeTypeId === 'state-senate' ||
    office.officeTypeId === 'state-house' ||
    c.kind !== 'general'
  ) {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: moved(addDays(c.date, CANVASS_DAYS_AFTER), holidays), citation: CANVASS };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * A filer's plan: the petition is the filing, so collecting signatures runs to the filing deadline
 * with the petition's section as its note.
 */
function filerPlan(petition: Citation, federal: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // State campaign registration does not supply federal committee instructions.
      ...(federal ? [] : [step('register_committee', 'always', null, ['finance_registration'])]),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * A convention office's plan: no paper is filed for the nomination, so the steps tied to a track
 * have no deadline, and choosing the ballot line carries the convention section.
 */
function conventionPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, [], noteOf(MI_CONVENTION_SECTION)),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      step('register_committee', 'always', null, ['finance_registration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(MI_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RULES_FROM
  ) {
    return null;
  }
  if (kind === 'write_in' && officeTypeId !== 'statewide-executive-other') {
    return writeInPlan(WRITE_IN);
  }
  const federal = officeTypeId === 'us-house' || officeTypeId === 'us-senate';
  const convention = MI_CONVENTION_TYPES.includes(officeTypeId);
  if (kind === null) {
    return convention ? conventionPlan() : null;
  }
  if (kind === 'party_primary') {
    const petition = PETITIONS.get(officeTypeId);
    return convention || petition === undefined ? null : filerPlan(petition.deadline, federal);
  }
  if (kind === 'independent' && officeTypeId !== 'statewide-executive-other') {
    return filerPlan(QUALIFYING_DEADLINE, federal);
  }
  return null;
}

export const miStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [MI_GUBERNATORIAL, MI_AUGUST_PRIMARY, MI_CONVENTION_EXECUTIVE, MI_PENSION_BOARD],
  trackSets: [MI_PARTISAN, MI_CONVENTION, MI_PENSION_BOARD],
  runPlanOfficeTypes: [...MI_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};

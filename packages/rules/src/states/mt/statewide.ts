// Montana's statewide family part (PIPE-rules-api; D-950): the Governor and the lieutenant
// governor, the secretary of state, the attorney general, the state auditor, the Public Service
// Commission by district, the clerk of the supreme court, the Legislature and the federal offices.
// The primary and general elections (MCA 13-1-107, 13-1-104), the declaration for nomination of
// 13-10-201 with its fee (13-10-202), the independent petition of 13-10-501 to 13-10-503, the
// write-in declaration of 13-10-211, the day an act falling on a holiday or a Saturday moves to
// (1-1-307) and the run plans. Chapter 643, Laws of 2025 changed the filing window, the write-in
// deadline and the petition's signatures; it took effect on passage and approval in 2025, a year in
// which no office of this family is elected, so the texts are versioned by contest year (D-330).
// The holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  roll,
  selectVersion,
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

const STATE = 'MT';
const MCA = 'https://mca.legmt.gov/bills/mca/';
const MCA_2023 = 'https://mca.legmt.gov/bills/2023/mca/';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor and lieutenant governor, secretary of state, attorney general and state auditor. */
export const MT_EXECUTIVE = 'mt_executive';
/** The five Public Service Commission districts, each in its own years (by template key). */
export const MT_PSC = 'mt_psc';
/** The clerk of the supreme court: a six-year term. */
export const MT_CLERK = 'mt_clerk';
/** The Senate (by stagger group) and the House of Representatives. */
export const MT_LEGISLATURE = 'mt_legislature';
/** The members of Congress: every even year. */
export const MT_FEDERAL = 'mt_federal';

/** A party's primary by declaration for nomination; independent petition; write-in declaration. */
export const MT_PARTISAN = 'mt_partisan';

const OWN_SCHEDULES: readonly string[] = [
  MT_EXECUTIVE,
  MT_PSC,
  MT_CLERK,
  MT_LEGISLATURE,
  MT_FEDERAL,
];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves under the 2023 texts. */
const TEXT_FROM: IsoDate = '2022-01-01';
/** The last day under the texts before Ch. 643, L. 2025 (the 2024 elections were the last). */
const BEFORE_CH643: IsoDate = '2024-12-31';
/** The first day of the first year after Ch. 643, L. 2025 took effect on passage and approval. */
const CH643_FROM: IsoDate = '2025-01-01';
/** The first election year whose primary's party ballots an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/** The page of an MCA section of the current edition, or of the 2023 edition. */
function sectionUrl(section: string, base: string = MCA): string {
  const [title = '', chapter = '', number = ''] = section.split('-');
  const pad = (n: number): string => `${String(n).padStart(3, '0')}0`;
  const t = pad(Number(title));
  const c = pad(Number(chapter));
  const p = pad(Math.floor(Number(number) / 100));
  const s = pad(Number(number) % 100);
  return `${base}title_${t}/chapter_${c}/part_${p}/section_${s}/${t}-${c}-${p}-${s}.html`;
}

function statute(
  section: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `MCA ${section}`,
    sourceUrl: sectionUrl(section.replace(/\(.*$/, '')),
    quote,
    validFrom,
    validTo,
  };
}

/** A section as the 2023 edition of the Code printed it, before Ch. 643, L. 2025. */
function before2025(section: string, quote: string): Citation {
  return {
    citation: `MCA ${section} (2023)`,
    sourceUrl: sectionUrl(section.replace(/\(.*$/, ''), MCA_2023),
    quote,
    validFrom: TEXT_FROM,
    validTo: BEFORE_CH643,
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
  '13-1-107(1)',
  '(1) On the first Tuesday after the first Monday in June preceding a general election held in an even-numbered year, a primary election must be held throughout the state.',
);
const GENERAL_DAY = statute(
  '13-1-104',
  '(1) A general election must be held throughout the state on the first Tuesday after the first Monday in November.',
);

/** The first Tuesday after the first Monday in June (13-1-107 (1)). */
export function mtPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(firstWeekdayAfter(dayIn(year, '05-31'), MONDAY), TUESDAY);
}

/**
 * The parties whose primary ballots the 2026 primary had, as Wheatland County's election office
 * published them: "This election has three party ballots, Democratic, Libertarian and Republican."
 * A party nominates its candidates at the primary (13-10-601 (1)). No official page read names
 * the party ballots of an earlier primary, so a primary before 2026 is not given.
 */
const PRIMARY_PARTIES = ['democratic', 'libertarian', 'republican'] as const;

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/** Each party's primary and the general (D-322). */
function partisanContests(year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    return [general(year)];
  }
  const primary = mtPrimaryDay(year);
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

/**
 * The executive officers' four-year terms (Mont. Const. art. VI, § 1 (2)), elected with the
 * presidential elections: 2024, 2028 and every four years.
 */
const EXECUTIVE_FIRST_YEAR = 2024;
const EXECUTIVE_TERM = 4;

/**
 * The commission's districts by template key, with the first year each elects a commissioner in the
 * part's window. The Secretary of State's 2022 list of offices put districts 1 and 5 on the 2022
 * ballot; each commissioner serves four years (69-1-105 (1)), so districts 2, 3 and 4 elect in the
 * other even years.
 */
const PSC_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['public-service-commissioner-district-1', 2022],
  ['public-service-commissioner-district-2', 2024],
  ['public-service-commissioner-district-3', 2024],
  ['public-service-commissioner-district-4', 2024],
  ['public-service-commissioner-district-5', 2022],
]);
const PSC_TERM = 4;

/** The clerk's six-year term (3-2-401); the clerk was elected in November 2018 and 2024. */
const CLERK_FIRST_YEAR = 2024;
const CLERK_TERM = 6;

/**
 * The Senate's two groups: the 25 senators the Districting and Apportionment Commission assigned
 * as holdovers for 2025-2026 (group B) are elected in 2026, the other 25 (group A) were elected in
 * 2024. One-half of the senators are elected every two years (Mont. Const. art. V, § 3).
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2024],
  ['B', 2026],
]);
const SENATE_TERM = 4;

function legislatureContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  // The House every even year (art. V, § 3); a senator's group gives the year, and with no group
  // the office's stagger decides (PIPE-expand step 8).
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
    case MT_EXECUTIVE:
      return mod(year - EXECUTIVE_FIRST_YEAR, EXECUTIVE_TERM) === 0 ? partisanContests(year) : [];
    case MT_PSC: {
      const first = PSC_FIRST_YEAR.get(office.templateKey);
      return first !== undefined && mod(year - first, PSC_TERM) === 0 ? partisanContests(year) : [];
    }
    case MT_CLERK:
      return mod(year - CLERK_FIRST_YEAR, CLERK_TERM) === 0 ? partisanContests(year) : [];
    case MT_LEGISLATURE:
      return legislatureContests(office, year);
    case MT_FEDERAL:
      // 13-1-104 (2)(b): federal officers at the general election of every even-numbered year; a
      // Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (1-1-307, 13-10-201, 13-10-202, 13-10-211, 13-10-501 to 13-10-503).

type DeclarationRule = {
  /** Days before the primary the window opens and closes. */
  readonly opensDays: number;
  readonly closesDays: number;
  readonly window: Citation;
};

/** The declaration for nomination's window of 13-10-201 (7), before and after Ch. 643, L. 2025. */
const DECLARATION: readonly Versioned<DeclarationRule>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_CH643,
    rule: {
      opensDays: 145,
      closesDays: 85,
      window: before2025(
        '13-10-201(7)',
        "a candidate's declaration for nomination must be filed no sooner than 145 days before the election in which the office first appears on the ballot and no later than 5 p.m., 85 days before the date of the primary election.",
      ),
    },
  },
  {
    validFrom: CH643_FROM,
    validTo: null,
    rule: {
      opensDays: 105,
      closesDays: 90,
      window: statute(
        '13-10-201(7)',
        "a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
        CH643_FROM,
      ),
    },
  },
];

type PetitionRule = {
  readonly closes: Citation;
  readonly petitionDue: Citation;
  readonly percent: number;
  readonly signatures: Citation;
  readonly legislativeSignatures: Citation;
};

/** The independent petition of 13-10-501 to 13-10-503, before and after Ch. 643, L. 2025. */
const PETITION: readonly Versioned<PetitionRule>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_CH643,
    rule: {
      closes: before2025(
        '13-10-503(2)',
        'each petition for nomination and the required filing fee must be filed before the scheduled primary election',
      ),
      petitionDue: before2025(
        '13-10-503(1)',
        'Petitions must be submitted, at least 1 week before the deadline for filing, to the election administrator in the county where the signer resides',
      ),
      percent: 5,
      signatures: before2025(
        '13-10-502(2)',
        '(2) The number of signatures must be 5% or more of the total vote cast for the successful candidate for the same office at the last general election.',
      ),
      legislativeSignatures: before2025(
        '13-10-502(2)',
        '(2) The number of signatures must be 5% or more of the total vote cast for the successful candidate for the same office at the last general election.',
      ),
    },
  },
  {
    validFrom: CH643_FROM,
    validTo: null,
    rule: {
      closes: statute(
        '13-10-503(2)',
        'each petition for nomination must be filed before the scheduled primary election',
        CH643_FROM,
      ),
      petitionDue: statute(
        '13-10-503(1)(a)',
        'Petitions must be submitted, at least 1 week before the deadline for filing, to the election administrator in the county where the signer resides',
        CH643_FROM,
      ),
      percent: 4,
      signatures: statute(
        '13-10-502(2)(a)',
        '(2) (a) For statewide and federal offices, the number of signatures must be 4% or more of the total vote cast for the successful candidate for the same office at the last general election.',
        CH643_FROM,
      ),
      legislativeSignatures: statute(
        '13-10-502(2)(b)',
        '(b) For legislative districts and other races not included in subsection (2)(a), the number of signatures must be 4% or more of the total vote cast for the successful candidate for the same office at the last general election.',
        CH643_FROM,
      ),
    },
  },
];

/**
 * The write-in declaration of 13-10-211 (1) as Ch. 643, L. 2025 amended it. Before it, the
 * deadline counted back from "the earliest date established under 13-13-205 on which a ballot must
 * be available", and 13-13-205 names several such dates; that version is not given (no track).
 */
const WRITE_IN = statute(
  '13-10-211(1)',
  'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  CH643_FROM,
);
const DECLARATION_ONLY = statute(
  '13-10-201(3)',
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
);
const INDIGENT_PETITION = statute(
  '13-10-203(2)(b)',
  '(2) from a candidate for nomination, a statement that the candidate is unable to pay the filing fee and a written petition for nomination as a candidate that meets the following requirements: ... (b) the petition contains signatures numbering 5% or more of the total vote cast for the successful candidate for the same office at the last general election;',
);
const WITHDRAWAL = statute(
  '13-10-325(1)(b)',
  '(b) A candidate may not withdraw after the candidate filing deadline established in 13-10-201(7).',
);

const WHERE_TO_FILE = statute(
  '13-10-201(2)(a)',
  '(a) the secretary of state for placement of a name on the ballot for the presidential preference primary, a congressional office, a state or district office to be voted for in more than one county, a member of the legislature, or a judge of the district court; or',
);
const LEGISLATIVE_FEE = statute(
  '13-10-202(1)',
  '(1) for offices having an annual salary of $2,500 or less and candidates for the legislature, $15;',
);
const SALARIED_FEE = statute(
  '13-10-202(4)',
  '(4) for other offices having an annual salary of more than $2,500, 1% of the total annual salary;',
);

const LEGISLATIVE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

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

/** A day 1-1-307 moves off a holiday or a Saturday to the next business day. */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

/** The filing fee of 13-10-202: $15 for the legislature, 1% of the salary for the other offices. */
function fee(office: OfficeRef): Computed<FeeRule> {
  return LEGISLATIVE_TYPES.has(office.officeTypeId)
    ? computed({ kind: 'fixed', cents: 1500 }, LEGISLATIVE_FEE)
    : computed({ kind: 'percent_of_annual_pay', percent: 1 }, SALARIED_FEE);
}

/** A party candidate's declaration for nomination at the primary (13-10-201). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const primary = ctx.contest.date;
  const rule = selectVersion(DECLARATION, primary);
  const closes = due(daysBefore(primary, rule.closesDays), ctx.holidays);
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, rule.opensDays), rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: computed('17:00', rule.window),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(ctx.office),
    signatures: computed({ kind: 'none' }, DECLARATION_ONLY),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_votes', percent: 5, base: 'last_same_office' },
          INDIGENT_PETITION,
        ),
      },
    ],
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    withdrawalDeadline: computed(closes, WITHDRAWAL),
  };
}

/**
 * An independent candidate's petition for nomination (13-10-501 to 13-10-503): filed before the
 * primary, so its last day is the day before; its signatures go to the county election
 * administrators at least a week before that last day.
 */
function independent(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const primary = mtPrimaryDay(year);
  const rule = selectVersion(PETITION, ctx.contest.date);
  const closes = due(daysBefore(primary, 1), ctx.holidays);
  const signatures: SignatureRule = {
    kind: 'percent_of_votes',
    percent: rule.percent,
    base: 'last_same_office',
  };
  const legislative = LEGISLATIVE_TYPES.has(ctx.office.officeTypeId);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(closes, rule.closes),
    closesTime: null,
    petitionOpens: null,
    petitionDue: computed(due(daysBefore(closes, 7), ctx.holidays), rule.petitionDue),
    fee: fee(ctx.office),
    signatures: computed(signatures, legislative ? rule.legislativeSignatures : rule.signatures),
    alternatives: [],
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

/** A write-in candidate's declaration of intent (13-10-211), from Ch. 643, L. 2025. */
function writeIn(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.contest.date < CH643_FROM) {
    return [];
  }
  return [
    {
      track: 'write_in',
      opensOn: null,
      closesOn: computed(due(daysBefore(ctx.contest.date, 90), ctx.holidays), WRITE_IN),
      closesTime: computed('17:00', WRITE_IN),
      petitionOpens: null,
      petitionDue: null,
      fee: fee(ctx.office),
      signatures: computed({ kind: 'none' }, WRITE_IN),
      alternatives: [],
      whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
      withdrawalDeadline: null,
    },
  ];
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== MT_PARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx), ...writeIn(ctx)];
    case 'general':
      return [independent(ctx), ...writeIn(ctx)];
    // Special elections are never generated (P8-20); no runoff exists for these offices.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The board of state canvassers meets "Within 27 days after the election, or
// sooner if the returns are all received" (13-15-502), so no day is fixed: none is given.

function certificationDate(): Computed<IsoDate> | null {
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order with their
// anchors, and the campaign treasurer's certification of 13-37-201 after the declaration. The
// certification is due "within 5 days after becoming a candidate", a day the data does not hold, so
// that step has no anchor.

/** The office types of this family whose run plan the part answers. */
export const MT_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'utility-commission',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

const COMMITTEE = statute(
  '13-37-201(2)(a)',
  '(2) (a) A candidate shall file the certification within 5 days after becoming a candidate.',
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
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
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
  'write_in',
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !MT_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return PLANNED_TRACKS.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const mtStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [MT_PARTISAN],
  runPlanOfficeTypes: MT_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: () => certificationDate(),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

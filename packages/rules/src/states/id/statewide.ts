// Idaho's statewide family part (PIPE-rules-api; D-950): the Governor, the lieutenant governor, the
// secretary of state, the state controller, the state treasurer and the attorney general, the
// Legislature and the federal offices. The primary and general elections (Idaho Code 34-601), the
// declaration of candidacy of 34-704 with its fees (34-604 to 34-614) and the petition in lieu of
// the fee (34-626), the independent candidate's declaration and petition (34-708), the write-in
// declaration of intent (34-702A), the withdrawal deadlines (34-717), the next business day of
// 73-110 and the run plans. Chapter 113, Laws of 2025 (in force on July 1, 2025) moved the filing
// window and rewrote the write-in and withdrawal deadlines; no office of this family was elected
// between the act and the 2026 primary, so the texts are versioned by contest date (D-330). The
// holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'ID';
const STATUTES = 'https://legislature.idaho.gov/statutesrules/idstat/';
/** House Bill 278 of 2025 (Ch. 113), which prints the sections it amended as they stood before. */
const HB278 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor, lieutenant governor, secretary of state, controller, treasurer, attorney general. */
export const ID_EXECUTIVE = 'id_executive';
/** The Senate and the House of Representatives: every member every even year. */
export const ID_LEGISLATURE = 'id_legislature';
/** The members of Congress: every even year. */
export const ID_FEDERAL = 'id_federal';

/** A party's primary by declaration of candidacy; independent declaration; write-in declaration. */
export const ID_PARTISAN = 'id_partisan';

const OWN_SCHEDULES: readonly string[] = [ID_EXECUTIVE, ID_LEGISLATURE, ID_FEDERAL];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves. */
const TEXT_FROM: IsoDate = '2022-01-01';
/** The last day under the texts before Ch. 113, L. 2025. */
const BEFORE_CH113: IsoDate = '2025-06-30';
/** The day Ch. 113, L. 2025 took effect ("on and after July 1, 2025"). */
const CH113_FROM: IsoDate = '2025-07-01';
/** The first election year whose primary's parties an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/** The page of a section of the Idaho Code: `34-704` is Title 34, chapter 7. */
function sectionUrl(section: string): string {
  const [title = '', number = ''] = section.split('-');
  const chapter = Math.floor(Number.parseInt(number, 10) / 100);
  return `${STATUTES}Title${title}/T${title}CH${String(chapter)}/SECT${section}/`;
}

function statute(
  section: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `Idaho Code § ${section}`,
    sourceUrl: sectionUrl(section.replace(/\(.*$/, '')),
    quote,
    validFrom,
    validTo,
  };
}

/** A section as it stood before Ch. 113, L. 2025, printed in House Bill 278 of 2025. */
function before2025(section: string, quote: string): Citation {
  return {
    citation: `Idaho Code § ${section} (before Ch. 113, L. 2025)`,
    sourceUrl: HB278,
    quote,
    validFrom: TEXT_FROM,
    validTo: BEFORE_CH113,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days (34-601).

const PRIMARY_DAY = statute(
  '34-601(1)',
  '(1) A primary election shall be held on the third Tuesday in May, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
);
const GENERAL_DAY = statute(
  '34-601(2)',
  '(2) A general election shall be held on the first Tuesday after the first Monday of November, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
);

/** The third Tuesday in May (34-601 (1)). */
export function idPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/**
 * The four registered parties, as the Secretary of State's voter registration page names them:
 * "The State of Idaho has four registered political parties: Constitution Party Democratic Party
 * Libertarian Party Republican Party". A party nominates at the primary (34-102). No official page
 * read names the parties of an earlier primary, so a primary before 2026 is not given.
 */
const PRIMARY_PARTIES = ['constitution', 'democratic', 'libertarian', 'republican'] as const;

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
  const primary = idPrimaryDay(year);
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

/** The executive officers: "At the general election, 1974, and every four (4) years thereafter". */
const EXECUTIVE_FIRST_YEAR = 2026;
const EXECUTIVE_TERM = 4;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case ID_EXECUTIVE:
      return mod(year - EXECUTIVE_FIRST_YEAR, EXECUTIVE_TERM) === 0 ? partisanContests(year) : [];
    case ID_LEGISLATURE:
      // 34-614 (1): "At the general election, 1972, and every alternate year thereafter"; every
      // member serves two years (Idaho Const. art. III, § 3).
      return isEven(year) ? partisanContests(year) : [];
    case ID_FEDERAL:
      // 34-605 (1) and 34-604 (1); a Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (34-604 to 34-614, 34-626, 34-702A, 34-704, 34-705, 34-708, 34-717, 73-110).

type DeclarationRule = {
  /** Days before the primary (a Tuesday) the window opens (a Monday) and closes (a Friday). */
  readonly opensDays: number;
  readonly closesDays: number;
  readonly window: Citation;
};

/**
 * The declaration window: from 8 a.m. on the twelfth Monday (78 days) to 5 p.m. on the tenth Friday
 * (67 days) before the primary until Ch. 113, L. 2025; from the thirteenth Monday (85 days) to the
 * twelfth Friday (81 days) since.
 */
const DECLARATION: readonly Versioned<DeclarationRule>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_CH113,
    rule: {
      opensDays: 78,
      closesDays: 67,
      window: before2025(
        '34-704(1)',
        'Each political party candidate for precinct, state, district or county office shall file his declaration of candidacy in the proper office between 8:00 a.m. on the twelfth Monday preceding the primary election and 5:00 p.m. on the tenth Friday preceding the primary election.',
      ),
    },
  },
  {
    validFrom: CH113_FROM,
    validTo: null,
    rule: {
      opensDays: 85,
      closesDays: 81,
      window: statute(
        '34-704(2)',
        'Each political party candidate for federal, state, or legislative district office shall file a declaration of candidacy with the secretary of state’s office between 8:00 a.m. on the thirteenth Monday before the primary election and 5:00 p.m. on the twelfth Friday before the primary election.',
        CH113_FROM,
      ),
    },
  },
];

/** 34-702A (2) since Ch. 113, L. 2025: the eleventh Friday (74 days) before the primary. */
const WRITE_IN = statute(
  '34-702A(2)',
  '(2) The declaration of intent for write-in candidates for federal, state, or legislative district offices shall be filed with the secretary of state no later than 5:00 p.m. on the eleventh Friday before the primary election.',
  CH113_FROM,
);
const WRITE_IN_FEE = statute(
  '34-702(2)',
  '(2) Candidates who are required to file with the secretary of state shall pay the filing fee required for that office no later than the deadline for filing a declaration of intent pursuant to section 34-702A, Idaho Code, or shall file a petition pursuant to section 34-626, Idaho Code.',
  CH113_FROM,
);
const NO_PETITION = statute(
  '34-626',
  'In lieu of paying the filing fee, candidates may qualify for the offices mentioned in section 34-604 through section 34-623, Idaho Code, by filing a declaration of candidacy and a nominating petition.',
);
const WRITE_IN_DAYS = 74;

/**
 * 34-717 (2) since Ch. 113, L. 2025: the eleventh Friday (74 days) before a primary, the ninth
 * Friday (60 days) before a general. The text before the act is not given.
 */
const WITHDRAWAL = statute(
  '34-717(2)',
  '(2) A candidate for federal, state, or legislative district office may not withdraw later than 5:00 p.m. on the eleventh Friday before a primary election or 5:00 p.m. on the ninth Friday before a general election.',
  CH113_FROM,
);
const WITHDRAW_BEFORE_PRIMARY = 74;
const WITHDRAW_BEFORE_GENERAL = 60;

const WHERE_TO_FILE = statute(
  '34-705(1)',
  'All candidates for district, state and federal offices shall file their declarations of candidacy with the secretary of state.',
);

const INDEPENDENT_PERIOD = statute(
  '34-708(2)',
  'In order to be recognized as an independent candidate, each such candidate must file with the proper officer as provided by section 34-705, Idaho Code, a declaration of candidacy as an independent candidate, during the period specified in section 34-704, Idaho Code.',
);

type OfficeRules = {
  readonly feeCents: number;
  readonly fee: Citation;
  /** The petition in lieu of the fee (34-626) and the independent's petition (34-708 (2)). */
  readonly inLieu: number;
  readonly inLieuCitation: Citation;
  readonly independent: number;
  readonly independentCitation: Citation;
};

const STATEWIDE_IN_LIEU = statute(
  '34-626(a)',
  '(a) One thousand (1,000) for any statewide office;',
);
const CONGRESS_IN_LIEU = statute(
  '34-626(b)',
  '(b) Five hundred (500) for any congressional district office (all signatures within proper district);',
);
const LEGISLATIVE_IN_LIEU = statute(
  '34-626(d)',
  '(d) Fifty (50) for any legislative district office (all signatures within proper district);',
);
const STATEWIDE_INDEPENDENT = statute(
  '34-708(2)(a)',
  '(a) One thousand (1,000) for any statewide office;',
);
const CONGRESS_INDEPENDENT = statute(
  '34-708(2)(b)',
  '(b) Five hundred (500) for any congressional district office;',
);
const LEGISLATIVE_INDEPENDENT = statute(
  '34-708(2)(c)',
  '(c) Fifty (50) for any legislative district office; or',
);

function statewideOffice(cents: number, fee: Citation): OfficeRules {
  return {
    feeCents: cents,
    fee,
    inLieu: 1000,
    inLieuCitation: STATEWIDE_IN_LIEU,
    independent: 1000,
    independentCitation: STATEWIDE_INDEPENDENT,
  };
}

const FEE_200 = (section: string): Citation =>
  statute(
    `${section}(4)`,
    '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of two hundred dollars ($200) which shall be deposited in the general fund.',
  );

/** By template key for the executive offices, by office type for the others. */
const OFFICE_RULES: ReadonlyMap<string, OfficeRules> = new Map([
  [
    'governor',
    statewideOffice(
      30000,
      statute(
        '34-607(4)',
        '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of three hundred dollars ($300) which shall be deposited in the general fund.',
      ),
    ),
  ],
  ['lieutenant-governor', statewideOffice(20000, FEE_200('34-608'))],
  ['secretary-of-state', statewideOffice(20000, FEE_200('34-609'))],
  ['state-controller', statewideOffice(20000, FEE_200('34-610'))],
  ['state-treasurer', statewideOffice(20000, FEE_200('34-611'))],
  ['attorney-general', statewideOffice(20000, FEE_200('34-612'))],
  [
    'us-senate',
    statewideOffice(
      50000,
      statute(
        '34-604(4)',
        '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of five hundred dollars ($500) which shall be deposited in the general fund.',
      ),
    ),
  ],
  [
    'us-house',
    {
      feeCents: 30000,
      fee: statute(
        '34-605(4)',
        '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of three hundred dollars ($300) which shall be deposited in the general fund.',
      ),
      inLieu: 500,
      inLieuCitation: CONGRESS_IN_LIEU,
      independent: 500,
      independentCitation: CONGRESS_INDEPENDENT,
    },
  ],
  ...(['state-senate', 'state-house'] as const).map((type): [string, OfficeRules] => [
    type,
    {
      feeCents: 3000,
      fee: statute(
        '34-614(4)',
        '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of thirty dollars ($30.00) which shall be deposited in the general fund.',
      ),
      inLieu: 50,
      inLieuCitation: LEGISLATIVE_IN_LIEU,
      independent: 50,
      independentCitation: LEGISLATIVE_INDEPENDENT,
    },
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

/** A last day that falls on a holiday moves to the next business day (73-109, 73-110). */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

function fee(rules: OfficeRules | null): Computed<FeeRule> | null {
  return rules === null ? null : computed({ kind: 'fixed', cents: rules.feeCents }, rules.fee);
}

function inLieu(rules: OfficeRules | null): TrackOut['alternatives'] {
  return rules === null
    ? []
    : [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed({ kind: 'fixed', count: rules.inLieu }, rules.inLieuCitation),
        },
      ];
}

/** The window of the year's primary, whichever election the filing is for. */
function window(year: number, holidays: StateHolidays, contestDate: IsoDate) {
  const primary = idPrimaryDay(year);
  const rule = selectVersion(DECLARATION, contestDate);
  return {
    rule,
    opens: daysBefore(primary, rule.opensDays),
    closes: due(daysBefore(primary, rule.closesDays), holidays),
  };
}

/** The withdrawal deadline of 34-717 (2), from Ch. 113, L. 2025. */
function withdrawal(ctx: FilingContext): Computed<IsoDate> | null {
  if (ctx.contest.date < CH113_FROM) {
    return null;
  }
  const days = ctx.contest.kind === 'primary' ? WITHDRAW_BEFORE_PRIMARY : WITHDRAW_BEFORE_GENERAL;
  return computed(due(daysBefore(ctx.contest.date, days), ctx.holidays), WITHDRAWAL);
}

/** A party candidate's declaration of candidacy for the primary (34-704). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const rules = officeRules(ctx.office);
  const { rule, opens, closes } = window(yearOf(ctx.contest.date), ctx.holidays, ctx.contest.date);
  return {
    track: 'party_primary',
    opensOn: computed(opens, rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: computed('17:00', rule.window),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(rules),
    signatures: computed({ kind: 'none' }, NO_PETITION),
    alternatives: inLieu(rules),
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    withdrawalDeadline: withdrawal(ctx),
  };
}

/**
 * An independent candidate's declaration with its petition (34-708 (2)), filed during the window
 * of 34-704: the petition accompanies the declaration, so it is due when the window closes.
 */
function independent(ctx: FilingContext): TrackOut {
  const rules = officeRules(ctx.office);
  const { rule, opens, closes } = window(yearOf(ctx.contest.date), ctx.holidays, ctx.contest.date);
  return {
    track: 'independent',
    opensOn: computed(opens, rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: computed('17:00', rule.window),
    petitionOpens: null,
    petitionDue: computed(closes, INDEPENDENT_PERIOD),
    fee: fee(rules),
    signatures:
      rules === null
        ? null
        : computed({ kind: 'fixed', count: rules.independent }, rules.independentCitation),
    alternatives: inLieu(rules),
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    withdrawalDeadline: withdrawal(ctx),
  };
}

/**
 * A write-in candidate's declaration of intent (34-702A), from Ch. 113, L. 2025: one deadline before
 * the primary, which (1) makes the condition of a counted write-in vote at the primary and at the
 * general alike. The text before the act ("no later than the ninth Friday before the day of
 * election", with no hour) is not given.
 */
function writeIn(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.contest.date < CH113_FROM) {
    return [];
  }
  const rules = officeRules(ctx.office);
  const primary = idPrimaryDay(yearOf(ctx.contest.date));
  return [
    {
      track: 'write_in',
      opensOn: null,
      closesOn: computed(due(daysBefore(primary, WRITE_IN_DAYS), ctx.holidays), WRITE_IN),
      closesTime: computed('17:00', WRITE_IN),
      petitionOpens: null,
      petitionDue: null,
      fee: fee(rules),
      signatures: computed({ kind: 'none' }, WRITE_IN_FEE),
      alternatives: inLieu(rules),
      whereToFile: computed('the Secretary of State', WRITE_IN),
      withdrawalDeadline: withdrawal(ctx),
    },
  ];
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== ID_PARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx), ...writeIn(ctx)];
    case 'general':
      return [independent(ctx), ...writeIn(ctx)];
    // 34-708 (1): no independent candidate at the primary. Special elections are never generated
    // (P8-20); no runoff exists for these offices.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The state board of canvassers "shall meet within twenty-one (21) days after
// the primary election and within twenty-one (21) days after the general election" (34-1211), so
// no day is fixed: none is given.

function certificationDate(): Computed<IsoDate> | null {
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order with their
// anchors, and the political treasurer of 67-6603 after the declaration. The section fixes no day
// (no contribution may be taken before the appointment), so that step has no anchor.

/** The office types of this family whose run plan the part answers. */
export const ID_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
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

const COMMITTEE = statute(
  '67-6603(a)',
  '(a) Each candidate and political committee shall appoint a political treasurer and certify the full name and complete address of the political treasurer to the secretary of state.',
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
  if (on < RUN_PLAN_FROM || !ID_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return PLANNED_TRACKS.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const idStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [ID_PARTISAN],
  runPlanOfficeTypes: ID_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: () => certificationDate(),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

// Rhode Island's statewide family part (D-950): the party primaries on the eighth Tuesday before
// the general election (the Wednesday when that Tuesday follows Labor Day, from P.L. 2026, ch. 13)
// and the November general election of the general officers, the General Assembly and the federal
// offices; the declaration of candidacy in the last Monday, Tuesday and Wednesday of June, for a
// party primary or as an independent candidate, and the nomination papers that follow it; the
// member-elected seats of the state retirement board; and the run plans of the family's office
// types. A filing deadline on a Saturday, Sunday or holiday falls on the next business day (R.I.
// Gen. Laws § 17-1-7, D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

const STATE = 'RI';

/** The party primaries and the general election of even years: the federal offices. */
export const RI_PRIMARY_GENERAL = 'ri_primary_general';
/** The general officers' primaries and general election, every four years from 1994. */
export const RI_STATEWIDE = 'ri_statewide';
/** The General Assembly's primaries and general election, every even year. */
export const RI_LEGISLATURE = 'ri_legislature';
/** The member-elected seats of the retirement board: the board gives each election. */
export const RI_PENSION_BOARD = 'ri_pension_board';
/** The declaration of candidacy and nomination papers, for a party primary or as an independent. */
export const RI_PARTISAN = 'ri_partisan';

/** The office types whose run plan this part answers. */
export const RI_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
];

const STATUTES = 'https://webserver.rilegislature.gov/Statutes/TITLE17';
const SECTION_17_1_7 = `${STATUTES}/17-1/17-1-7.htm`;
const SECTION_17_4_4 = `${STATUTES}/17-4/17-4-4.htm`;
const SECTION_17_12_4 = `${STATUTES}/17-12/17-12-4.htm`;
const SECTION_17_14_1 = `${STATUTES}/17-14/17-14-1.htm`;
const SECTION_17_14_4 = `${STATUTES}/17-14/17-14-4.htm`;
const SECTION_17_14_7 = `${STATUTES}/17-14/17-14-7.htm`;
const SECTION_17_14_11 = `${STATUTES}/17-14/17-14-11.htm`;
const SECTION_17_14_15 = `${STATUTES}/17-14/17-14-15.htm`;
const SECTION_17_15_1 = `${STATUTES}/17-15/17-15-1.htm`;
const CONSTITUTION_IV = 'https://rilegislature.gov/riconstitution/Constitution/C04.aspx';

/**
 * Texts the module serves from 2022 whose quoted words were in force on this day and are unchanged
 * since; the day each first took effect was not read.
 */
const IN_FORCE_BY: IsoDate = '2021-01-01';
/** P.L. 2019, ch. 202, § 3: the eighth-Tuesday primary takes effect on 1 January 2020. */
const EIGHTH_TUESDAY_FROM: IsoDate = '2020-01-01';
/** P.L. 2026, ch. 13 and 14, effective on passage, 20 April 2026: the Wednesday after Labor Day. */
export const LABOR_DAY_RULE_FROM: IsoDate = '2026-04-20';
/** P.L. 2024, ch. 122 and 123: § 17-14-4 as read, effective 1 January 2025. */
const PAPERS_PREPARED_FROM: IsoDate = '2025-01-01';

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The general officers are elected in 1994 and every four years after it (Const. art. IV, § 1). */
const GENERAL_OFFICERS_FIRST = 1994;

function gl(
  url: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `R.I. Gen. Laws § ${section}`, sourceUrl: url, quote, validFrom, validTo };
}

const EIGHTH_TUESDAY_QUOTE =
  'A primary election for the nomination of candidates for each political party shall be held in each voting district in the manner provided in this chapter on the eighth Tuesday preceding biennial state elections.';

/** The primary: the eighth Tuesday before the general election (§ 17-15-1). */
type PrimaryRule = { readonly laborDayWednesday: boolean; readonly citation: Citation };
const PRIMARY: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: EIGHTH_TUESDAY_FROM,
    validTo: '2026-04-19',
    rule: {
      laborDayWednesday: false,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        EIGHTH_TUESDAY_QUOTE,
        EIGHTH_TUESDAY_FROM,
        '2026-04-19',
      ),
    },
  },
  {
    validFrom: LABOR_DAY_RULE_FROM,
    validTo: null,
    rule: {
      laborDayWednesday: true,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        `${EIGHTH_TUESDAY_QUOTE} Provided, however, that if the eighth Tuesday is the day after Labor Day, then the primary election shall be held on the next day, the Wednesday, and in such occurrence, the dates for the primary candidate nomination, challenge, objection, hearing, withdrawal, vacancy, and certification processes established by §§ 17-14-11, 17-14-12, 17-15-38, and 17-19-7, including any ensuing statutory deadlines tied to those dates, shall be calculated as if the primary election were still held on the Tuesday.`,
        LABOR_DAY_RULE_FROM,
      ),
    },
  },
];

const GENERAL_OFFICERS_DAY: Citation = {
  citation: 'R.I. Const. art. IV, § 1',
  sourceUrl: CONSTITUTION_IV,
  quote:
    'The governor, lieutenant governor, secretary of state, attorney general and general treasurer shall be elected on the Tuesday after the first Monday in November, quadrennially commencing A.D. 1994, and every four (4) years thereafter',
  validFrom: IN_FORCE_BY,
  validTo: null,
};
const GENERAL_ASSEMBLY_DAY: Citation = {
  citation: 'R.I. Const. art. IV, § 1',
  sourceUrl: CONSTITUTION_IV,
  quote:
    'The senators and representatives in the general assembly shall be elected on the Tuesday after the first Monday in November, biennially in even numbered years',
  validFrom: IN_FORCE_BY,
  validTo: null,
};
const CONGRESS_DAY = gl(
  SECTION_17_4_4,
  '17-4-4',
  'The election of representatives in congress shall be held on the Tuesday next after the first Monday in November in each even numbered year.',
  IN_FORCE_BY,
);

const DECLARATION_PERIOD = gl(
  SECTION_17_14_1,
  '17-14-1',
  'During the last consecutive Monday, Tuesday, and Wednesday in June in the even years',
  IN_FORCE_BY,
);
const FOUR_PM = gl(
  SECTION_17_14_1,
  '17-14-1',
  'file a declaration of their candidacy not later than four o’clock (4:00) p.m. of the last day for the filing',
  IN_FORCE_BY,
);
const PAPERS_DUE = gl(
  SECTION_17_14_11,
  '17-14-11(a)',
  'Each nomination paper for party and independent candidates shall be submitted before four o’clock (4:00) p.m. on the sixtieth (60th) day before the primary to the local board of the city or town where the signers appear to be voters',
  EIGHTH_TUESDAY_FROM,
);
const PAPERS_PREPARED = gl(
  SECTION_17_14_4,
  '17-14-4(a)',
  'Upon receipt of the declarations referred to in § 17-14-1, within two (2) business days of the final date for filing endorsements, the secretary of state for statewide candidates and the local board for general assembly and local candidates shall prepare nomination papers for each person who has filed a declaration of candidacy as provided in § 17-14-1.',
  PAPERS_PREPARED_FROM,
);
/** The last day for filing endorsements: the state committee's (§ 17-12-4). */
export const ENDORSEMENTS_DUE = gl(
  SECTION_17_12_4,
  '17-12-4',
  'The endorsement shall be filed with the secretary of state not later than four o’clock (4:00) p.m. on the second day after the final day for filing declarations of candidacy.',
  IN_FORCE_BY,
);
const WITHDRAWAL = gl(
  SECTION_17_14_15,
  '17-14-15',
  'The certificate of withdrawal shall be filed in the office where the nomination papers were filed within the time prescribed by § 17-14-13 for filing objections to nomination papers',
  IN_FORCE_BY,
);
/** The filing-day rule of the election code. */
export const LAST_DAY_RULE = gl(
  SECTION_17_1_7,
  '17-1-7',
  'If any filing deadline falls on a Saturday, Sunday, or holiday, the deadline shall be construed to fall on the next subsequent business day',
  IN_FORCE_BY,
);

/** The kind of office a filing rule distinguishes. */
type Level = 'top' | 'congress' | 'general' | 'senate' | 'house';

function levelOf(office: OfficeRef): Level {
  switch (office.officeTypeId) {
    case 'governor':
    case 'us-senate':
      return 'top';
    case 'us-house':
      return 'congress';
    case 'state-senate':
      return 'senate';
    case 'state-house':
      return 'house';
    default:
      return 'general';
  }
}

const SIGNERS: Readonly<Record<Level, { count: number; paragraph: string; quote: string }>> = {
  top: {
    count: 1_000,
    paragraph: '(a)',
    quote:
      'The nomination papers of a candidate for the party nomination or an independent candidate for presidential elector, United States senator, or governor shall be signed, in the aggregate, by at least one thousand (1,000) voters.',
  },
  congress: {
    count: 500,
    paragraph: '(b)',
    quote:
      'The nomination papers of a candidate for the party nomination or an independent candidate for representative in Congress shall be signed, in the aggregate, by at least five hundred (500) voters.',
  },
  general: {
    count: 500,
    paragraph: '(c)',
    quote:
      'The nomination papers of a candidate for the party nomination or an independent candidate for any of the general offices of the state, excluding governor, shall be signed, in the aggregate, by at least five hundred (500) voters.',
  },
  senate: {
    count: 100,
    paragraph: '(d)',
    quote:
      'The nomination papers of a candidate for a party nomination or independent candidate for senator in any senatorial district shall be signed, in the aggregate, by at least one hundred (100) voters of the senatorial district.',
  },
  house: {
    count: 50,
    paragraph: '(e)',
    quote:
      'The nomination papers of a candidate for party nomination or an independent candidate for a member of the house of representatives from any representative district shall be signed, in the aggregate, by at least fifty (50) voters of the representative district.',
  },
};

const DEPARTMENT_OF_STATE = 'Rhode Island Department of State, Elections Division';
const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';
const WHERE_TO_FILE_QUOTE =
  'with the secretary of state for congressional and statewide general offices, or with the local board of the place of the candidate’s voting residence for general assembly';

/**
 * The parties of each primary: the Democratic and Republican parties, the parties whose primaries
 * the State Board of Elections' 2024 statewide primary results hold.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number, what: string): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${what} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The eighth Tuesday before the general election: the day the deadlines count from. */
function primaryTuesday(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -56);
}

/**
 * The day of the party primaries of an even year: the eighth Tuesday before the general election
 * or, from P.L. 2026, ch. 13, the next day when that Tuesday is the day after Labor Day.
 */
export function riPrimaryDate(year: number): IsoDate {
  assertServed(year, 'primary');
  const tuesday = primaryTuesday(year);
  const rule = selectVersion(PRIMARY, tuesday);
  const dayAfterLaborDay = addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1);
  return rule.laborDayWednesday && tuesday === dayAfterLaborDay ? addDays(tuesday, 1) : tuesday;
}

function contestsOf(year: number, generalCitation: Citation): readonly ContestOut[] {
  assertServed(year, 'contest');
  if (year % 2 !== 0) {
    return [];
  }
  const citation = selectVersion(PRIMARY, primaryTuesday(year)).citation;
  const date = riPrimaryDate(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind: 'primary',
      party,
      dateCitation: citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: generalCitation,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case RI_PRIMARY_GENERAL:
      return contestsOf(year, CONGRESS_DAY);
    case RI_LEGISLATURE:
      return contestsOf(year, GENERAL_ASSEMBLY_DAY);
    case RI_STATEWIDE:
      assertServed(year, 'contest');
      return (year - GENERAL_OFFICERS_FIRST) % 4 === 0
        ? contestsOf(year, GENERAL_OFFICERS_DAY)
        : [];
    default:
      // RI_PENSION_BOARD: § 36-8-4(c)(2) leaves each election to the retirement board.
      return [];
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A filing deadline, moved off a Saturday, Sunday or holiday (§ 17-1-7). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

/** The business day `n` business days after `date`. */
function businessDaysAfter(date: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let day = date;
  let left = n;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, holidays(yearOf(day)))) {
      left -= 1;
    }
  }
  return day;
}

/** The declaration period: the last Monday, Tuesday and Wednesday in June that are all in June. */
function declarationPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  const closes = nthWeekdayOfMonth(year, 6, WEDNESDAY, -1);
  return { opens: addDays(closes, -2), closes };
}

const FOUR_PM_TIME = '16:00';

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const kind: TrackKind | null =
    contest.kind === 'primary'
      ? 'party_primary'
      : contest.kind === 'general'
        ? 'independent'
        : null;
  if (kind === null) {
    return [];
  }
  const year = yearOf(contest.date);
  assertServed(year, RI_PARTISAN);
  const period = declarationPeriod(year);
  const closes = lastDay(period.closes, holidays, DECLARATION_PERIOD);
  // The deadlines count from the eighth Tuesday even when the primary is held the next day
  // (§ 17-15-1 as P.L. 2026, ch. 13 left it).
  const tuesday = primaryTuesday(year);
  const papersDue = lastDay(addDays(tuesday, -60), holidays, PAPERS_DUE);
  // Objections, and with them withdrawals, close on the next business day after the last day for
  // filing state candidates' nomination papers with the secretary of state, 54 days before the
  // primary (§§ 17-14-12, 17-14-13, 17-14-15).
  const papersFiled = roll(addDays(tuesday, -54), 'next_business_day', holidays(year));
  const withdrawal = computed(businessDaysAfter(papersFiled, 1, holidays), WITHDRAWAL);
  const endorsements = addDays(closes.value, 2);
  const petitionOpens =
    contest.date >= PAPERS_PREPARED_FROM
      ? computed(businessDaysAfter(endorsements, 2, holidays), PAPERS_PREPARED)
      : null;
  const level = levelOf(office);
  const signers = SIGNERS[level];
  const local = level === 'senate' || level === 'house';
  return [
    {
      track: kind,
      opensOn: computed(period.opens, DECLARATION_PERIOD),
      closesOn: closes,
      closesTime: computed(FOUR_PM_TIME, FOUR_PM),
      petitionOpens,
      petitionDue: papersDue,
      // Declaration and nomination papers only; chapter 17-14 charges no filing fee.
      fee: computed({ kind: 'none' }, DECLARATION_PERIOD),
      signatures: computed(
        { kind: 'fixed', count: signers.count },
        gl(SECTION_17_14_7, `17-14-7${signers.paragraph}`, signers.quote, IN_FORCE_BY),
      ),
      alternatives: [],
      whereToFile: computed(
        local ? LOCAL_BOARD : DEPARTMENT_OF_STATE,
        gl(SECTION_17_14_1, '17-14-1', WHERE_TO_FILE_QUOTE, IN_FORCE_BY),
      ),
      withdrawalDeadline: withdrawal,
    },
  ];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const RUN_PLAN_FROM: IsoDate = PAPERS_PREPARED_FROM;

const PAPERS_FILED_AFTER_DECLARATION: Note = {
  quote: PAPERS_DUE.quote,
  sourceUrl: SECTION_17_14_11,
  ruleCitation: 'R.I. Gen. Laws § 17-14-11(a)',
};

function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  // The declaration closes in June; the nomination papers the secretary of state or the local
  // board prepares after it are the last paper filed, with the local boards.
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'petition_due', [], PAPERS_FILED_AFTER_DECLARATION),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !RI_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track === null ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const riStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [RI_PRIMARY_GENERAL, RI_STATEWIDE, RI_LEGISLATURE, RI_PENSION_BOARD],
  trackSets: [RI_PARTISAN, RI_PENSION_BOARD],
  runPlanOfficeTypes: RI_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === RI_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  // §§ 17-22-5 and 17-22-6 have the state board certify "immediately" once the count is done, and
  // § 17-15-31 waits on the recount period; none gives a computable day.
  certificationDate: () => null,
  runPlan,
};

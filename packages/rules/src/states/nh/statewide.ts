// New Hampshire's statewide family part (D-950): the state primary and the state general election
// of the Governor, the Executive Council, both chambers and the federal offices; the declaration of
// candidacy with its administrative assessment or primary petitions in lieu of it; the declaration
// of intent with nomination papers; and the run plans of the family's office types. A last day on a
// Saturday, Sunday or official state holiday moves to the following business day (RSA 652:18, II,
// D-330). From 1 January 2028 (2026, 44) the primary moves to June and the filing period to March.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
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

const STATE = 'NH';

const MARCH = 3;
const JUNE = 6;
const SEPTEMBER = 9;

/** The state primary and the state general election of even years. */
export const NH_STATE = 'nh_state';
/** The tracks of an office nominated at the state primary or by nomination papers. */
export const NH_PARTISAN = 'nh_partisan';

/** The office types whose run plan this part answers. */
export const NH_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'state-senate',
  'state-house',
];

const CHAPTER_652 = 'https://gc.nh.gov/rsa/html/LXIII/652/652-mrg.htm';
const CHAPTER_653 = 'https://gc.nh.gov/rsa/html/LXIII/653/653-mrg.htm';
const CHAPTER_655 = 'https://gc.nh.gov/rsa/html/LXIII/655/655-mrg.htm';
const CHAPTER_664 = 'https://gc.nh.gov/rsa/html/LXIII/664/664-mrg.htm';

/** 2026, 44 takes effect on this day: the June primary and the March filing period. */
export const JUNE_PRIMARY_FROM: IsoDate = '2028-01-01';
const SEPTEMBER_PRIMARY_TO: IsoDate = '2027-12-31';

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function rsa(
  url: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `RSA ${section}`, sourceUrl: url, quote, validFrom, validTo };
}

const GENERAL_DAY = rsa(
  CHAPTER_653,
  '653:7',
  'The state general election shall be held on the first Tuesday following the first Monday in November of every even-numbered year.',
  '1979-07-01',
);

/** The state primary: the second Tuesday of its month (RSA 653:8). */
type PrimaryRule = { readonly month: number; readonly citation: Citation };
const PRIMARY: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: '1979-07-01',
    validTo: SEPTEMBER_PRIMARY_TO,
    rule: {
      month: SEPTEMBER,
      citation: rsa(
        CHAPTER_653,
        '653:8',
        'The state primary election shall be held on the second Tuesday in September of every even-numbered year.',
        '1979-07-01',
        SEPTEMBER_PRIMARY_TO,
      ),
    },
  },
  {
    validFrom: JUNE_PRIMARY_FROM,
    validTo: null,
    rule: {
      month: JUNE,
      citation: rsa(
        CHAPTER_653,
        '653:8 (2026, 44:1)',
        'The state primary election shall be held on the second Tuesday in June of every even-numbered year.',
        JUNE_PRIMARY_FROM,
      ),
    },
  },
];

/**
 * The deadlines that 2026, 44 moved: the filing period (RSA 655:14) opens on `opensWeekday` of
 * `opensMonth` and closes on the Friday of the following week; nomination papers go to the
 * supervisors of the checklist on `papersWeekday` 5 weeks before the primary (RSA 655:41, I) and to
 * the Secretary of State on that weekday one week before it (RSA 655:43, I).
 */
type FilingRule = {
  readonly opensMonth: number;
  readonly opensWeekday: 3 | 5;
  readonly papersWeekday: 3 | 5;
  readonly period: Citation;
  readonly supervisors: Citation;
  readonly papers: Citation;
};
const FILING: readonly Versioned<FilingRule>[] = [
  {
    validFrom: '2011-08-07',
    validTo: SEPTEMBER_PRIMARY_TO,
    rule: {
      opensMonth: JUNE,
      opensWeekday: WEDNESDAY,
      papersWeekday: WEDNESDAY,
      period: rsa(
        CHAPTER_655,
        '655:14',
        'he or she shall file with the appropriate official between the first Wednesday in June and the Friday of the following week a declaration of candidacy as provided in RSA 655:17.',
        '2011-08-07',
        SEPTEMBER_PRIMARY_TO,
      ),
      supervisors: rsa(
        CHAPTER_655,
        '655:41, I',
        'Each nomination paper shall be submitted to the supervisors of the checklist no later than 5:00 p.m. on the Wednesday 5 weeks before the primary.',
        '2001-08-28',
        SEPTEMBER_PRIMARY_TO,
      ),
      papers: rsa(
        CHAPTER_655,
        '655:43, I',
        'Nomination papers shall be filed with the secretary of state no later than 5:00 p.m. on the Wednesday one week before the primary.',
        '2009-09-13',
        SEPTEMBER_PRIMARY_TO,
      ),
    },
  },
  {
    validFrom: JUNE_PRIMARY_FROM,
    validTo: null,
    rule: {
      opensMonth: MARCH,
      opensWeekday: FRIDAY,
      papersWeekday: FRIDAY,
      period: rsa(
        CHAPTER_655,
        '655:14 (2026, 44:4)',
        'he or she shall file with the appropriate official between the first Friday in March and the Friday of the following week a declaration of candidacy as provided in RSA 655:17.',
        JUNE_PRIMARY_FROM,
      ),
      supervisors: rsa(
        CHAPTER_655,
        '655:41, I (2026, 44:10)',
        'Each nomination paper shall be submitted to the supervisors of the checklist no later than 5:00 p.m. on the Friday 5 weeks before the primary.',
        JUNE_PRIMARY_FROM,
      ),
      papers: rsa(
        CHAPTER_655,
        '655:43, I (2026, 44:11)',
        'Nomination papers shall be filed with the secretary of state no later than 5:00 p.m. on the Friday one week before the primary.',
        JUNE_PRIMARY_FROM,
      ),
    },
  },
];

const DECLARATION_OF_INTENT = rsa(
  CHAPTER_655,
  '655:14-a',
  'Every candidate for state or federal office who intends to have his name placed on the ballot for the state general election by means other than nomination by party primary shall file a declaration of intent with the secretary of state as provided in RSA 655:17-a or RSA 655:17-b during the same time period in which party candidates file a declaration under RSA 655:14.',
  '1991-07-02',
);
/** The filing-day rule of the election code. */
export const LAST_DAY_RULE = rsa(
  CHAPTER_652,
  '652:18, II',
  'However, when the last day for performing any act under the election laws is a Saturday, Sunday or official state holiday, the act required shall be deemed to be duly performed if it is performed on the following business day.',
  '1985-05-31',
);
const END_OF_DAY = rsa(
  CHAPTER_652,
  '652:20',
  "Whenever the election laws require a filing with or an action by an official, such filing or action shall be performed before 5 o'clock in the afternoon of the stipulated day.",
  '1994-05-27',
);
const WITHDRAWAL = rsa(
  CHAPTER_655,
  '655:30',
  'When a party candidate has duly filed according to law for nomination at a primary election, or other candidate has submitted nomination papers, no withdrawal or declination of the candidate shall be accepted by the secretary of state subsequent to the last dates for filing a declaration of candidacy or the filing of nomination papers except as provided in RSA 655:31 and 655:34.',
  '1985-07-19',
);

/** RSA 655:19-c as 2021, 168:1 left it (effective 28 September 2021). */
const ASSESSMENT_FROM: IsoDate = '2021-09-28';
/** RSA 655:42 as 2025, 102:1 left it (effective 17 June 2025); its earlier text was not read. */
const PAPERS_COUNT_FROM: IsoDate = '2025-06-17';
/** RSA 655:15 as 2025, 47:1 left it (effective 28 July 2025); its earlier text was not read. */
const FILING_OFFICIAL_FROM: IsoDate = '2025-07-28';

const PETITIONS_IN_LIEU = rsa(
  CHAPTER_655,
  '655:19-c, III',
  'The number of primary petitions to be filed for each office shall be as follows: for governor and United States senator, 200; for representative in Congress, 100; for executive councilor and county officer, 50; for state senator, 20; for state representative, 5.',
  ASSESSMENT_FROM,
);

/** The kind of office a filing rule distinguishes. */
type Level = 'top' | 'congress' | 'council' | 'senate' | 'house';

function levelOf(office: OfficeRef): Level {
  switch (office.officeTypeId) {
    case 'us-house':
      return 'congress';
    case 'statewide-executive-other':
      return 'council';
    case 'state-senate':
      return 'senate';
    case 'state-house':
      return 'house';
    default:
      return 'top';
  }
}

type LevelRow = {
  readonly feeCents: number;
  readonly feeQuote: string;
  readonly petitions: number;
  readonly papers: number;
  readonly papersParagraph: 'I' | 'II';
  readonly papersQuote: string;
};

const PAPERS_I =
  'It shall require the names of 3,000 registered voters, 1,500 from each United States congressional district in the state, to nominate by nomination papers a candidate for president, United States senator, or governor.';
const PAPERS_II =
  'It shall require the names of 1,500 voters registered in the district to nominate by nomination papers a candidate for United States representative; 750 to nominate a candidate for councilor or state senator; and 150 to nominate a candidate for state representative or county officer.';

const LEVELS: Readonly<Record<Level, LevelRow>> = {
  top: {
    feeCents: 10_000,
    feeQuote: '(a) For governor and United States senator, $100.',
    petitions: 200,
    papers: 3_000,
    papersParagraph: 'I',
    papersQuote: PAPERS_I,
  },
  congress: {
    feeCents: 5_000,
    feeQuote: '(b) For representative to Congress, $50.',
    petitions: 100,
    papers: 1_500,
    papersParagraph: 'II',
    papersQuote: PAPERS_II,
  },
  council: {
    feeCents: 2_500,
    feeQuote: '(c) For executive councilor, $25.',
    petitions: 50,
    papers: 750,
    papersParagraph: 'II',
    papersQuote: PAPERS_II,
  },
  senate: {
    feeCents: 1_000,
    feeQuote: '(d) For state senator, $10.',
    petitions: 20,
    papers: 750,
    papersParagraph: 'II',
    papersQuote: PAPERS_II,
  },
  house: {
    feeCents: 200,
    feeQuote: '(f) For state representative, $2.',
    petitions: 5,
    papers: 150,
    papersParagraph: 'II',
    papersQuote: PAPERS_II,
  },
};

const SECRETARY_OF_STATE = 'Secretary of State';
const FILING_OFFICIAL: Readonly<Record<Level, { text: string; citation: Citation }>> = {
  top: {
    text: SECRETARY_OF_STATE,
    citation: rsa(
      CHAPTER_655,
      '655:15, I',
      'I. For the offices of governor, United States senator, representative in Congress, councilor, state senator and county office, the secretary of state.',
      FILING_OFFICIAL_FROM,
    ),
  },
  congress: {
    text: SECRETARY_OF_STATE,
    citation: rsa(
      CHAPTER_655,
      '655:15, I',
      'I. For the offices of governor, United States senator, representative in Congress, councilor, state senator and county office, the secretary of state.',
      FILING_OFFICIAL_FROM,
    ),
  },
  council: {
    text: SECRETARY_OF_STATE,
    citation: rsa(
      CHAPTER_655,
      '655:15, I',
      'I. For the offices of governor, United States senator, representative in Congress, councilor, state senator and county office, the secretary of state.',
      FILING_OFFICIAL_FROM,
    ),
  },
  senate: {
    text: SECRETARY_OF_STATE,
    citation: rsa(
      CHAPTER_655,
      '655:15, I',
      'I. For the offices of governor, United States senator, representative in Congress, councilor, state senator and county office, the secretary of state.',
      FILING_OFFICIAL_FROM,
    ),
  },
  house: {
    text: 'The town or city clerk, or the Secretary of State',
    citation: rsa(
      CHAPTER_655,
      '655:15, II',
      'II. For state representative in a representative district containing one town or ward and for delegate to a state party convention, the clerk of the town or city in which the officer is to be chosen or the secretary of state.',
      FILING_OFFICIAL_FROM,
    ),
  },
};

/**
 * The parties of each primary: the Democratic and Republican parties, as the Secretary of State's
 * announcement of the 2026 filing period and its primary winners lists name them.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${NH_STATE} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const firstOfYear = (year: number): IsoDate => `${String(year)}-01-01`;

function primaryRule(year: number): PrimaryRule {
  return selectVersion(PRIMARY, firstOfYear(year));
}

function filingRule(year: number): FilingRule {
  return selectVersion(FILING, firstOfYear(year));
}

/** The second Tuesday in September (to 2027) or in June (from 2028) of an even year. */
export function nhPrimaryDate(year: number): IsoDate {
  assertServed(year);
  return nthWeekdayOfMonth(year, primaryRule(year).month, TUESDAY, 2);
}

/** The first day of the filing period and its last day, the Friday of the following week. */
function filingPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  const rule = filingRule(year);
  const opens = nthWeekdayOfMonth(year, rule.opensMonth, rule.opensWeekday, 1);
  // The Friday of the week after the first day: 9 days after a Wednesday, 7 after a Friday.
  const closes = addDays(opens, rule.opensWeekday === WEDNESDAY ? 9 : 7);
  return { opens, closes };
}

/**
 * The papers weekday `weeks` weeks before the primary: that weekday of the primary's own week (a
 * Tuesday), less `weeks` weeks. The Secretary of State's calendars read the Wednesday so: the
 * 8 September 2026 primary gives 5 August and 2 September.
 */
function weekdayWeeksBefore(primary: IsoDate, weekday: 3 | 5, weeks: number): IsoDate {
  return addDays(primary, weekday - TUESDAY - 7 * weeks);
}

/** The two separate deadlines for nomination papers, including county officers. */
export function nominationDeadlines(year: number, holidays: StateHolidays) {
  const primary = nhPrimaryDate(year);
  const rule = filingRule(year);
  return {
    supervisors: lastDay(
      weekdayWeeksBefore(primary, rule.papersWeekday, 5),
      holidays,
      rule.supervisors,
    ),
    secretary: lastDay(weekdayWeeksBefore(primary, rule.papersWeekday, 1), holidays, rule.papers),
  };
}

function primaryGeneralContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const citation = primaryRule(year).citation;
  const primaries: ContestOut[] = PRIMARY_PARTIES.map((party) => ({
    date: nhPrimaryDate(year),
    kind: 'primary',
    party,
    dateCitation: citation,
    electsOutright: false,
  }));
  return [
    ...primaries,
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A last day, moved off a Saturday, Sunday or official state holiday (RSA 652:18, II). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FIVE_PM = '17:00';

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, END_OF_DAY),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
    ...rest,
  };
}

function assessment(level: Level) {
  const row = LEVELS[level];
  return computed(
    { kind: 'fixed' as const, cents: row.feeCents },
    rsa(CHAPTER_655, '655:19-c, I', row.feeQuote, ASSESSMENT_FROM),
  );
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  const rule = filingRule(year);
  const period = filingPeriod(year);
  const level = levelOf(office);
  const row = LEVELS[level];
  if (contest.kind === 'primary') {
    const closes = lastDay(period.closes, holidays, rule.period);
    const official = FILING_OFFICIAL[level];
    return [
      track('party_primary', closes, {
        opensOn: computed(period.opens, rule.period),
        fee: assessment(level),
        signatures: computed({ kind: 'none' }, assessment(level).citation),
        alternatives: [
          {
            kind: 'petition_in_lieu_of_fee',
            signatures: computed({ kind: 'fixed', count: row.petitions }, PETITIONS_IN_LIEU),
          },
        ],
        whereToFile:
          contest.date >= official.citation.validFrom
            ? computed(official.text, official.citation)
            : null,
        withdrawalDeadline: computed(closes.value, WITHDRAWAL),
      }),
    ];
  }
  if (contest.kind === 'general') {
    const { supervisors, secretary } = nominationDeadlines(year, holidays);
    const closes = lastDay(period.closes, holidays, DECLARATION_OF_INTENT);
    const papersCitation = rsa(
      CHAPTER_655,
      `655:42, ${row.papersParagraph}`,
      row.papersQuote,
      PAPERS_COUNT_FROM,
    );
    return [
      track('independent', closes, {
        opensOn: computed(period.opens, DECLARATION_OF_INTENT),
        petitionDue: supervisors,
        fee: assessment(level),
        signatures:
          contest.date >= PAPERS_COUNT_FROM
            ? computed({ kind: 'fixed', count: row.papers }, papersCitation)
            : null,
        whereToFile: computed(SECRETARY_OF_STATE, DECLARATION_OF_INTENT),
        withdrawalDeadline: computed(secretary.value, WITHDRAWAL),
      }),
    ];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const RUN_PLAN_FROM: IsoDate = '2025-01-01';

const TREASURER: Note = {
  quote:
    'As part of the declaration of candidacies filed by candidates for governor, councilor, state senator, state representative, and county officer , every such candidate shall designate some individual, who may be the individual candidate , as the treasurer for the purpose of the primary and general election campaign.',
  sourceUrl: CHAPTER_664,
  ruleCitation: 'RSA 664:12',
};

const PETITIONS_WITH_DECLARATION: Note = {
  quote:
    'Any person otherwise qualified to run for office who chooses not to pay the administrative assessment as prescribed in paragraph I may have his name printed on the primary ballot of any party by filing with the appropriate official the requisite number of primary petitions made by members of the party, together with one written assent to candidacy.',
  sourceUrl: CHAPTER_655,
  ruleCitation: 'RSA 655:19-c, III',
};

/** The generic steps in the generic order, with the treasurer's designation after the declaration. */
function steps(track: TrackKind): RunPlanTemplateStep[] {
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
  // Primary petitions in lieu of the assessment are filed with the declaration in the filing
  // period; nomination papers go to the supervisors of the checklist by their own day.
  const signatures =
    track === 'party_primary'
      ? step(
          'collect_signatures',
          'signatures',
          'closes_on',
          ['petition'],
          PETITIONS_WITH_DECLARATION,
        )
      : step('collect_signatures', 'signatures', 'petition_due', ['petition']);
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    signatures,
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('register_committee', 'always', 'closes_on', ['finance_registration'], TREASURER),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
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
    !NH_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track === null ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(track),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const nhStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [NH_STATE],
  trackSets: [NH_PARTISAN],
  runPlanOfficeTypes: NH_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    office.schedule === NH_STATE ? primaryGeneralContests(year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === NH_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  // RSA 659 declares the result when every return is in and RSA 660 allows recounts on application;
  // neither gives a computable day.
  certificationDate: () => null,
  runPlan,
};

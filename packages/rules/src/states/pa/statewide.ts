// Pennsylvania's statewide family part (D-950, D-951): the even-year general primary and general
// election of the statewide executive offices, both chambers and the federal offices; the
// nomination petition window from the 13th to the 10th Tuesday before the primary, and the
// nomination papers of political bodies and minor parties, which close on August 1 and move off a
// weekend or a holiday under 1 Pa.C.S. § 1908 (D-330); the member-elected seats of the Public School
// Employees' Retirement Board, which have no public contest; and the run plans of the family's
// office types.
import { paCountyCertification } from '../statutory-certification.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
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
import { PA_COMPUTATION_OF_TIME } from './holidays.ts';

const STATE = 'PA';

/** The schedule of the even-year general primary and general election. */
export const PA_PRIMARY_GENERAL = 'pa_primary_general';
/** The member-elected seats of a retirement board: the board conducts the election, no public contest. */
export const PA_PENSION_BOARD = 'pa_pension_board';
/** The tracks of a partisan office: a party's nomination petition, and political-body nomination papers. */
export const PA_PARTISAN = 'pa_partisan';
/** The retirement board seats: no track the Election Code provides. */
export const PA_PENSION_BOARD_TRACKS = 'pa_pension_board';

/** The office types whose run plan this part answers. */
export const PA_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
];

const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
const CONSTITUTION = 'https://www.legis.state.pa.us/WU01/LI/LI/CT/HTM/00/00.HTM';
const ACT_12_OF_2020 = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/2020/0/0012..HTM';
const CALENDAR_2026 =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf';

/**
 * The part serves the elections of 2018 and later. Each section cited was last amended before
 * 2018 in the words quoted (sections 908 and 912.1 were amended in 2018 and 2019 in other words,
 * which the amending acts show), so each text applies from the first day of 2018.
 */
const SERVED_FROM: IsoDate = '2018-01-01';
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

const GENERAL_PRIMARY = cite(
  '25 P.S. § 2753(a) (Election Code § 603(a))',
  ELECTION_CODE,
  'There shall be a General primary preceding each general election which shall be held on the third Tuesday of May in all even-numbered years, except in the year of the nomination of a President of the United States, in which year the General primary shall be held on the fourth Tuesday of April.',
);
/** The 2020 general primary, moved by an article that expired on 3 July 2020. */
const PRIMARY_2020: Citation = {
  citation: 'Election Code § 1804-B(a) (Act 12 of 2020)',
  sourceUrl: ACT_12_OF_2020,
  quote:
    'Notwithstanding section 603 or any law of this Commonwealth, the general primary election shall occur throughout this Commonwealth on June 2, 2020.',
  validFrom: '2020-03-27',
  validTo: '2020-07-03',
};
const GENERAL_ELECTION = cite(
  'Pa. Const. art. VII, § 2',
  CONSTITUTION,
  'The general election shall be held biennially on the Tuesday next following the first Monday of November in each even-numbered year',
);
const PETITION_WINDOW = cite(
  '25 P.S. § 2868 (Election Code § 908)',
  ELECTION_CODE,
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
const PETITION_FILED = cite(
  '25 P.S. § 2873(d) (Election Code § 913(d))',
  ELECTION_CODE,
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
const PETITION_HOUR = cite(
  '25 P.S. § 2873 (Election Code § 913)',
  ELECTION_CODE,
  "Petitions to be filed in the office of the Secretary of the Commonwealth shall be received in said office not later than 5 o'clock P.M. on the last day for filing same",
);
const PETITION_PLACE = cite(
  '25 P.S. § 2873(a) (Election Code § 913(a))',
  ELECTION_CODE,
  'Nomination petitions in the case of candidates for the office of President of the United States, United States Senator, Representative in Congress and for all State offices, including senators, representatives and judges of courts of record, for the office of delegate or alternate delegate to National party conventions, and for the office of a member of a State or National committee, shall be filed with the Secretary of the Commonwealth.',
);
const WITHDRAWAL = cite(
  '25 P.S. § 2874 (Election Code § 914)',
  ELECTION_CODE,
  "Such withdrawals, to be effective, must be received in the office of the Secretary of the Commonwealth not later than 5 o'clock P. M. on the fifteenth day next succeeding the last day for filing nomination petitions in said office",
);
const PAPERS_CIRCULATED = cite(
  '25 P.S. § 2913(b) (Election Code § 953(b))',
  ELECTION_CODE,
  'No nomination paper shall be circulated prior to the tenth Wednesday prior to the primary',
);
const PAPERS_PLACE = cite(
  '25 P.S. § 2913(a) (Election Code § 953(a))',
  ELECTION_CODE,
  'Nomination papers for candidates for presidential electors, United States Senators, Representatives in Congress, and State offices, including senators, representatives and judges of courts of record, shall be filed with the Secretary of the Commonwealth.',
);
/**
 * The August 1 day for nomination papers is the Department of State's, printed in each year's
 * calendar under sections 912.2 and 951; section 953(c)'s day is not the one the Department uses.
 */
const PAPERS_DUE = cite(
  'Pennsylvania Department of State, 2026 General Election Calendar (25 P.S. §§ 2872.2 and 2911)',
  CALENDAR_2026,
  'Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911. … (Due to August 1 being a Saturday, deadline moves to August 3.)',
);
const PAPERS_HOUR = cite(
  'Pennsylvania Department of State, 2026 General Election Calendar (25 P.S. §§ 2872.2 and 2911)',
  CALENDAR_2026,
  'Papers must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth, or no later than the ordinary closing hour of any county board of elections office, as the case may be.',
);
const PAPERS_WITHDRAWAL = cite(
  '25 P.S. § 2938(b) (Election Code § 978(b))',
  ELECTION_CODE,
  'Such written withdrawals shall be filed with the Secretary of the Commonwealth or the county board of elections, as the case may be, not later than the ordinary closing hour of said office on the seventh day next succeeding the last day for filing nomination papers for said office.',
);
const PAPERS_FEE = cite(
  '25 P.S. § 2914 (Election Code § 954)',
  ELECTION_CODE,
  'The same filing fee shall be paid for each candidate nominated by a nomination paper as required in section 913 for the filing of nomination petitions by candidates for nomination to the same office.',
);

/** 25 P.S. § 2873(b.1) (Election Code § 913(b.1)): the fee of a nomination petition, by office type. */
const STATEWIDE_FEE = cite(
  '25 P.S. § 2873(b.1)(1) (Election Code § 913(b.1)1)',
  ELECTION_CODE,
  'If for the office of President of the United States, or for any public office to be filled by the electors of the State at large, the sum of two hundred dollars ($200.00).',
);
const CONGRESS_FEE = cite(
  '25 P.S. § 2873(b.1)(2) (Election Code § 913(b.1)2)',
  ELECTION_CODE,
  'If for the office of Representative in Congress, the sum of one hundred fifty dollars ($150.00).',
);
const ASSEMBLY_FEE = cite(
  '25 P.S. § 2873(b.1)(4) (Election Code § 913(b.1)4)',
  ELECTION_CODE,
  'If for the offices of Senator or Representative in the General Assembly, for any office to be filled by the electors of an entire county, for the office of district councilman in a city of the first class and for any office other than school district office to be filled by the electors of an entire city, the sum of one hundred dollars ($100.00), except as provided in paragraph 4.1.',
);
const FEES: ReadonlyMap<string, { readonly cents: number; readonly citation: Citation }> = new Map([
  ['governor', { cents: 20_000, citation: STATEWIDE_FEE }],
  ['statewide-executive-other', { cents: 20_000, citation: STATEWIDE_FEE }],
  ['attorney-general', { cents: 20_000, citation: STATEWIDE_FEE }],
  ['state-treasurer', { cents: 20_000, citation: STATEWIDE_FEE }],
  ['us-senate', { cents: 20_000, citation: STATEWIDE_FEE }],
  ['us-house', { cents: 15_000, citation: CONGRESS_FEE }],
  ['state-senate', { cents: 10_000, citation: ASSEMBLY_FEE }],
  ['state-house', { cents: 10_000, citation: ASSEMBLY_FEE }],
]);

/** 25 P.S. § 2872.1 (Election Code § 912.1): the signatures of a nomination petition, by office. */
function signers(paragraph: string, quote: string): Citation {
  return cite(
    `25 P.S. § 2872.1(${paragraph}) (Election Code § 912.1(${paragraph}))`,
    ELECTION_CODE,
    quote,
  );
}
/** By template key first (the offices sharing `statewide-executive-other`), then by office type. */
const SIGNATURES: ReadonlyMap<string, { readonly count: number; readonly citation: Citation }> =
  new Map([
    [
      'governor',
      {
        count: 2000,
        citation: signers(
          '3',
          'Governor: Two thousand including at least one hundred from each of at least ten counties.',
        ),
      },
    ],
    [
      'lieutenant-governor',
      {
        count: 1000,
        citation: signers(
          '4',
          'Lieutenant Governor: One thousand including at least one hundred from each of at least five counties.',
        ),
      },
    ],
    [
      'state-treasurer',
      {
        count: 1000,
        citation: signers(
          '5',
          'Treasurer: One thousand including at least one hundred from each of at least five counties.',
        ),
      },
    ],
    [
      'auditor-general',
      {
        count: 1000,
        citation: signers(
          '6',
          'Auditor General: One thousand including at least one hundred from each of at least five counties.',
        ),
      },
    ],
    [
      'attorney-general',
      {
        count: 1000,
        citation: signers(
          '7',
          'Attorney General: One thousand including at least one hundred from each of at least five counties.',
        ),
      },
    ],
    ['us-senate', { count: 2000, citation: signers('2', 'United States Senate: Two thousand.') }],
    [
      'us-house',
      { count: 1000, citation: signers('12', 'Representative in Congress: One thousand.') },
    ],
    [
      'state-senate',
      { count: 500, citation: signers('13', 'Senator in the General Assembly: Five hundred.') },
    ],
    [
      'state-house',
      {
        count: 300,
        citation: signers('14', 'Representative in the General Assembly: Three hundred.'),
      },
    ],
  ]);

/** The parties with primaries (Election Code § 603); every year the part serves has the two. */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

const SECRETARY = 'Secretary of the Commonwealth';
const FIVE_PM = '17:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${PA_PRIMARY_GENERAL} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const dateIn = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/**
 * The general primary of section 603(a): the fourth Tuesday of April in a year divisible by four
 * (a presidential nomination year), the third Tuesday of May in the other even years. Every
 * deadline of the nomination process counts from this date, 2020 included: Act 12 of 2020 moved
 * that year's primary but "shall not be construed to apply to the nominating petition process".
 */
function statutoryPrimary(year: number): IsoDate {
  return year % 4 === 0
    ? nthWeekdayOfMonth(year, 4, TUESDAY, 4)
    : nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/** The day the primary is held: section 603(a)'s, except 2 June 2020. */
function primaryDay(year: number): Computed<IsoDate> {
  return year === 2020
    ? { value: '2020-06-02', citation: PRIMARY_2020 }
    : { value: statutoryPrimary(year), citation: GENERAL_PRIMARY };
}

function primaryGeneralContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A last day moved off a Saturday, a Sunday or a legal holiday (1 Pa.C.S. § 1908). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  const moved = roll(date, 'next_business_day', holidays(yearOf(date)));
  return computed(
    moved,
    moved === date
      ? citation
      : {
          ...citation,
          citation: `${citation.citation}; ${PA_COMPUTATION_OF_TIME.citation}`,
          quote: `${citation.quote} … ${PA_COMPUTATION_OF_TIME.quote}`,
        },
  );
}

function fee(office: OfficeRef): Computed<FeeRule> | null {
  const row = FEES.get(office.officeTypeId);
  return row === undefined ? null : computed({ kind: 'fixed', cents: row.cents }, row.citation);
}

function feeOfPapers(office: OfficeRef): Computed<FeeRule> | null {
  const row = FEES.get(office.officeTypeId);
  return row === undefined
    ? null
    : computed(
        { kind: 'fixed', cents: row.cents },
        {
          ...row.citation,
          citation: `${PAPERS_FEE.citation}; ${row.citation.citation}`,
          quote: `${PAPERS_FEE.quote} … ${row.citation.quote}`,
        },
      );
}

function petitionSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const row = SIGNATURES.get(office.templateKey) ?? SIGNATURES.get(office.officeTypeId);
  return row === undefined ? null : computed({ kind: 'fixed', count: row.count }, row.citation);
}

/** A party's nomination petition: the 13th to the 10th Tuesday before the primary, at 5 p.m. */
function partyPrimary(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const anchor = statutoryPrimary(yearOf(contest.date));
  const opens = computed(daysBefore(anchor, 13 * 7), PETITION_WINDOW);
  const closes = computed(daysBefore(anchor, 10 * 7), PETITION_FILED);
  return {
    track: 'party_primary',
    opensOn: opens,
    closesOn: closes,
    closesTime: computed(FIVE_PM, PETITION_HOUR),
    petitionOpens: opens,
    petitionDue: computed(closes.value, PETITION_WINDOW),
    fee: fee(office),
    signatures: petitionSignatures(office),
    alternatives: [],
    whereToFile: computed(SECRETARY, PETITION_PLACE),
    withdrawalDeadline: lastDay(addDays(closes.value, 15), holidays, WITHDRAWAL),
  };
}

/**
 * Political-body and minor-party nomination papers: from the tenth Wednesday before the primary to
 * 5 p.m. on August 1, moved to the next business day, with withdrawal on the seventh day after
 * (25 P.S. § 2938(b)). Their signature count (two per cent of a prior vote, section 951(b)) has no
 * `SignatureRule` kind.
 */
function independent(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const opens = computed(daysBefore(statutoryPrimary(year), 10 * 7 - 1), PAPERS_CIRCULATED);
  const closes = lastDay(dateIn(year, 8, 1), holidays, PAPERS_DUE);
  return {
    track: 'independent',
    opensOn: opens,
    closesOn: closes,
    closesTime: computed(FIVE_PM, PAPERS_HOUR),
    petitionOpens: opens,
    petitionDue: closes,
    fee: feeOfPapers(office),
    signatures: null,
    alternatives: [],
    whereToFile: computed(SECRETARY, PAPERS_PLACE),
    withdrawalDeadline: lastDay(addDays(closes.value, 7), holidays, PAPERS_WITHDRAWAL),
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimary(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independent(office, contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'Any political committee which receives contributions in an aggregate amount of two hundred fifty dollars ($250) or more shall file a registration statement, designed by the Secretary of the Commonwealth, with the appropriate supervisor within twenty (20) days after the date on which it receives such amount.',
  sourceUrl: ELECTION_CODE,
  ruleCitation: '25 P.S. § 3244(a) (Election Code § 1624(a))',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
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
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Twenty days from the day the committee reaches $250, a date the data does not hold: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !PA_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const paStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [PA_PRIMARY_GENERAL, PA_PENSION_BOARD],
  trackSets: [PA_PARTISAN, PA_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: PA_RUN_PLAN_OFFICE_TYPES,
  // The retirement board conducts its own elections (24 Pa.C.S. § 8501(a)): no public contest.
  contests: ({ office, year }) =>
    office.schedule === PA_PRIMARY_GENERAL ? primaryGeneralContests(year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === PA_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  certificationDate: ({ contest }) => paCountyCertification(contest),
  runPlan,
};

/** Exported for the family test: section 603(a)'s general primary of `year`. */
export const paStatutoryPrimary = (year: number): IsoDate => {
  assertServed(year);
  return statutoryPrimary(year);
};

// Tennessee's statewide family part (D-950): the Governor, the General Assembly and the state's
// seats in Congress. Their primaries are held at the August election and their general in
// November of every even year; the Senate's odd- and even-numbered districts are elected in
// alternate even years. A candidate files one nominating petition with the county election
// commission by noon on the qualifying deadline, for a party's primary or as an independent for
// the general. The Tennessee Code's own host refuses automated reading, so each rule cites the
// constitution, a county election commission's guide or the Division of Elections' key dates as a
// county election commission republishes them; 2022 and 2024 are the dates those
// key dates published, and the rule from 2026 is the one the 2026 key dates state.
import type { StateRulesPart } from '../../compose.ts';
import { THURSDAY, TUESDAY, addDays, nthWeekdayOfMonth, novemberElectionDay } from '../../dates.ts';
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

const STATE = 'TN';

/** The August primary and November general of every even year. */
export const TN_STATE_FEDERAL = 'tn_state_federal';
/** The same contests, only in the years the office's Senate group is elected. */
export const TN_SENATE = 'tn_senate';
/** One nominating petition: a party's primary, or the general as an independent. */
export const TN_PARTISAN = 'tn_partisan';

/** The parties whose primaries the key dates name. */
export const TN_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const TN_STATEWIDE_RUN_PLAN_TYPES = ['governor', 'state-senate', 'state-house'] as const;

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** The Senate's groups as the fragment's `district_groups` write them (Tenn. Const. art. II, § 3). */
const SENATE_GROUP_FIRST: Readonly<Record<string, number>> = { A: 2022, B: 2024 };
const SENATE_CYCLE = 4;

const CONSTITUTION = 'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf';
const GUIDE = 'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
const KEY_DATES_2022 = 'https://marionvotes.com/wp-content/uploads/2022/01/Key-Dates-2022.pdf';
const KEY_DATES_2024 =
  'https://www.greenecountytngov.com/wp-content/uploads/2023/08/2024-Key-Dates.pdf';
const KEY_DATES_2026_RULES =
  'https://elect.hamiltontn.gov/Portals/12/Archives/2026/Key%20Dates%20for%20the%202026%20Election%20Cycle.pdf';
const SHELBY_AUGUST_2026 =
  'https://www.electionsshelbytn.gov/wp-content/uploads/2026/05/Key-Dates-and-Offices-to-be-Elected-August-2026-UPDATED-5.11.26-inter.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const AUGUST_ELECTION = cite(
  'Tenn. Const. art. VII, § 5',
  CONSTITUTION,
  'Elections for judicial and other civil officers shall be held on the first Thursday in August',
  '2022-01-01',
);
const NOVEMBER_ELECTION = cite(
  'Tenn. Const. art. II, § 7',
  CONSTITUTION,
  'elections for members of the General Assembly shall be held once in two years, on the first Tuesday after the first Monday in November.',
  '2022-01-01',
);

/** The qualifying deadline as the 2026 key dates state its rule (Tenn. Code Ann. § 2-5-101). */
const RULE_FROM = '2025-01-01';
const QUALIFYING_RULE = cite(
  'Tenn. Code Ann. § 2-5-101',
  KEY_DATES_2026_RULES,
  'Qualifying Deadline Tuesday, March 10, 2026, 12:00 Noon (2nd Tuesday in March)',
  RULE_FROM,
);
// The Code Commission's 2026 reenactment volume, p.25, identifies the
// nominating petition itself as the qualifying filing for both ballot lines.
// Preserve published past cycles, including the special 2026 House window.
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const NOVEMBER_PETITION_DUE = cite(
  'Tenn. Code Ann. § 2-5-101(a)(2)',
  CODE_2026,
  'Independent and primary candidates for any office to be filled at the regular November election for which a primary is required to be held at the regular August election shall qualify by filing such candidates’ nominating petitions no later than twelve o’clock (12:00) noon, prevailing time, on the second Tuesday in March.',
  '2027-01-01',
);
const WHERE_STATEWIDE = cite(
  'Tenn. Code Ann. § 2-5-103(a)',
  CODE_2026,
  "Each independent or primary candidate for an office elected by the voters of the entire state shall file the candidate's original nominating petition in the office of the state election commission and a certified duplicate with the coordinator of elections and with the chair of the party's state executive committee in the case of primary candidates.",
  '2022-01-01',
);
const WHERE_CONGRESS = cite(
  'Tenn. Code Ann. § 2-5-104(b)',
  CODE_2026,
  "(1) Each independent or primary candidate for the office of representative to the United States congress shall file the candidate's nominating petitions as a candidate for an office elected by the voters of the entire state would file the candidate's nominating petitions under § 2-5-103. (2) However, any independent and primary candidate for the office of representative to the United States congress from a district located entirely in one (1) county shall file the candidate's nominating petitions under this section.",
  '2022-01-01',
);
const WHERE_DISTRICT = cite(
  'Tenn. Code Ann. § 2-5-104(a)',
  CODE_2026,
  "Each independent or primary candidate, other than those filing under § 2-5-103, and those filing under subsection (b) or subsection (c), shall file the candidate's original nominating petition with the chair or the administrator of elections of the county election commission in the county in which the candidate is a resident and shall file certified duplicates of the nominating petition with the chairs or administrators of the county election commissions in all counties wholly or partially within the area served by the office which the candidate seeks.",
  '2022-01-01',
);
const PETITIONS_RULE = cite(
  'Tenn. Code Ann. § 2-5-102',
  KEY_DATES_2026_RULES,
  'First Day to Pick Up Petitions Friday, January 9, 2026 (60 days prior to qualifying deadline)',
  RULE_FROM,
);
const NOON_RULE = cite(
  'Tenn. Code Ann. § 2-5-101',
  GUIDE,
  'All nominating petitions and any required supporting documents must be filed before 12:00 Noon on the date of the Qualifying Deadline',
  RULE_FROM,
);
const WITHDRAWAL_RULE = cite(
  'Tenn. Code Ann. § 2-5-204(b)(1)',
  GUIDE,
  'The general withdrawal deadline is 12:00 noon on the seventh day after the qualifying deadline (T.C.A. § 2-5-204(b)(1)).',
  RULE_FROM,
);
const NO_FEE = cite(
  'Tenn. Code Ann. § 2-5-101',
  GUIDE,
  'The State of Tennessee does not use filing fees.',
  '2022-01-01',
);
const SIGNERS = cite(
  'Tenn. Code Ann. § 2-5-101(b)',
  GUIDE,
  'Requires 25 valid signatures (excluding the candidate) of eligible voters.',
  '2022-01-01',
);
const SIGNERS_REQUIRED = 25;
const PETITION_DAYS_BEFORE = 60;
const WITHDRAWAL_DAYS_AFTER = 7;
const NOON = '12:00';

/** The dates of one year's papers, each with the text that states it. */
type Papers = {
  readonly petitionOpens: Computed<IsoDate> | null;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<string>;
  readonly withdrawal: Computed<IsoDate> | null;
  /** The independent's papers follow the primary's, as the key dates say. */
  readonly independent: Citation;
  readonly fee: Computed<{ kind: 'none' }> | null;
  readonly signatures: Computed<{ kind: 'fixed'; count: number }> | null;
};

function published(
  sourceUrl: string,
  year: number,
  dates: {
    readonly petitionOpens: readonly [IsoDate, string];
    readonly closesOn: readonly [IsoDate, string];
    readonly withdrawal: readonly [IsoDate, string];
    readonly independent: string;
  },
): Papers {
  const from = `${String(year)}-01-01`;
  const to = `${String(year)}-12-31`;
  const at = (quote: string) =>
    cite(`Key Dates for the ${String(year)} Election Cycle`, sourceUrl, quote, from, to);
  return {
    petitionOpens: { value: dates.petitionOpens[0], citation: at(dates.petitionOpens[1]) },
    closesOn: { value: dates.closesOn[0], citation: at(dates.closesOn[1]) },
    closesTime: { value: NOON, citation: at(dates.closesOn[1]) },
    withdrawal: { value: dates.withdrawal[0], citation: at(dates.withdrawal[1]) },
    independent: at(dates.independent),
    fee: { value: { kind: 'none' }, citation: NO_FEE },
    signatures: { value: { kind: 'fixed', count: SIGNERS_REQUIRED }, citation: SIGNERS },
  };
}

/** The years before the 2026 rule: the dates the Division of Elections' key dates published. */
const PUBLISHED: ReadonlyMap<number, Papers> = new Map([
  [
    2022,
    published(KEY_DATES_2022, 2022, {
      petitionOpens: ['2022-02-07', 'First Day to Pick Up Petitions Monday, February 7, 2022*'],
      closesOn: ['2022-04-07', 'Qualifying Deadline Thursday, April 7, 2022, 12:00 Noon'],
      withdrawal: ['2022-04-14', 'Withdrawal Deadline Thursday, April 14, 2022, 12:00 Noon'],
      independent:
        'All candidates (including independents) for Governor, U.S. House of Representatives, Tennessee Senate (odd-numbered districts), and Tennessee House of Representatives must follow the qualifying dates for the August election.',
    }),
  ],
  [
    2024,
    published(KEY_DATES_2024, 2024, {
      petitionOpens: ['2024-02-05', 'First Day to Pick Up Petitions Monday, February 5, 2024'],
      closesOn: ['2024-04-04', 'Qualifying Deadline Thursday, April 4, 2024, 12:00 Noon'],
      withdrawal: ['2024-04-11', 'Withdrawal Deadline Thursday, April 11, 2024, 12:00 Noon'],
      independent:
        'All candidates (including independents) for U.S. Senate, U.S. House of Representatives, Tennessee Senate (even-numbered districts), and Tennessee House of Representatives must follow the qualifying dates for the August election.',
    }),
  ],
]);

/** From 2026: noon on the second Tuesday in March, petitions from 60 days before it. */
function byRule(year: number): Papers {
  const closesOn = nthWeekdayOfMonth(year, 3, TUESDAY, 2);
  return {
    petitionOpens: {
      value: addDays(closesOn, -PETITION_DAYS_BEFORE),
      citation: PETITIONS_RULE,
    },
    closesOn: { value: closesOn, citation: QUALIFYING_RULE },
    closesTime: { value: NOON, citation: NOON_RULE },
    withdrawal: { value: addDays(closesOn, WITHDRAWAL_DAYS_AFTER), citation: WITHDRAWAL_RULE },
    independent: cite(
      'Key Dates for the 2026 Election Cycle',
      'https://www.greenecountytngov.com/wp-content/uploads/2025/07/Key-Dates-2026_0.pdf',
      'This qualifying deadline applies to primary and independent candidates for the offices on the August primary ballot.',
      RULE_FROM,
    ),
    fee: { value: { kind: 'none' }, citation: NO_FEE },
    signatures: { value: { kind: 'fixed', count: SIGNERS_REQUIRED }, citation: SIGNERS },
  };
}

/**
 * The special qualifying period the revised congressional districts opened in 2026, which the
 * Shelby County Election Commission's key dates publish for the August primary.
 */
const US_HOUSE_2026_SPECIAL = cite(
  'Key Dates, August 6, 2026 (Shelby County Election Commission)',
  SHELBY_AUGUST_2026,
  'Special Qualifying Deadline Friday, May 15, 2026, 12:00 Noon',
  '2026-01-01',
  '2026-12-31',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** Each party's primary at the August election, then the November general. */
function evenYearContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const august = nthWeekdayOfMonth(year, 8, THURSDAY, 1);
  return [
    ...TN_PRIMARY_PARTIES.map((party): ContestOut => ({
      date: august,
      kind: 'primary',
      party,
      dateCitation: AUGUST_ELECTION,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: NOVEMBER_ELECTION,
      electsOutright: false,
    },
  ];
}

/** A Senate office's contests in its group's years; with no group, every even year's. */
function senateContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const contests = evenYearContests(year);
  const first = office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST[office.staggerGroup];
  if (office.staggerGroup === null) {
    return contests;
  }
  if (first === undefined) {
    throw new RangeError(`${STATE}: no Senate group ${office.staggerGroup}`);
  }
  return (year - first) % SENATE_CYCLE === 0 ? contests : [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case TN_STATE_FEDERAL:
      return evenYearContests(year);
    case TN_SENATE:
      return senateContests(office, year);
    default:
      return [];
  }
}

function whereToFile(office: OfficeRef): Computed<string> | null {
  switch (office.officeTypeId) {
    case 'governor':
    case 'us-senate':
      return {
        value:
          'the State Election Commission (original) and the Coordinator of Elections (certified duplicate)',
        citation: WHERE_STATEWIDE,
      };
    case 'us-house':
      return {
        value:
          'the State Election Commission (or the county election commission for a single-county district)',
        citation: WHERE_CONGRESS,
      };
    case 'state-senate':
    case 'state-house':
      return {
        value:
          'the county election commission of the county of residence, with certified duplicates in each county of the district',
        citation: WHERE_DISTRICT,
      };
    default:
      return null;
  }
}

function track(
  office: OfficeRef,
  kind: TrackKind,
  papers: Papers,
  closesOn: Computed<IsoDate>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: papers.closesTime,
    petitionOpens: papers.petitionOpens,
    petitionDue:
      closesOn.value >= NOVEMBER_PETITION_DUE.validFrom
        ? { value: closesOn.value, citation: NOVEMBER_PETITION_DUE }
        : null,
    fee: papers.fee,
    signatures: papers.signatures,
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: papers.withdrawal,
  };
}

/**
 * The papers of a contest of the August primary or the November general: a party's primary
 * candidate and an independent file by the same deadline. The Senate's 2022 deadline was moved
 * for the reapportionment and two county election commissions publish different dates, so that
 * year's Senate tracks are not given.
 */
function filingTracks(office: OfficeRef, c: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== TN_PARTISAN || (c.kind !== 'primary' && c.kind !== 'general')) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0 || (office.officeTypeId === 'state-senate' && year === 2022)) {
    return [];
  }
  const papers = PUBLISHED.get(year) ?? (year >= 2026 ? byRule(year) : null);
  if (papers === null) {
    return [];
  }
  if (c.kind === 'general') {
    if (office.officeTypeId === 'us-house' && year === 2026) {
      // The special period's papers for an independent are not published.
      return [];
    }
    return [
      track(office, 'independent', papers, {
        value: papers.closesOn.value,
        citation: papers.independent,
      }),
    ];
  }
  if (office.officeTypeId === 'us-house' && year === 2026) {
    return [
      {
        ...track(office, 'party_primary', papers, {
          value: '2026-05-15',
          citation: US_HOUSE_2026_SPECIAL,
        }),
        closesTime: { value: NOON, citation: US_HOUSE_2026_SPECIAL },
        petitionOpens: null,
        withdrawalDeadline: null,
      },
    ];
  }
  return [track(office, 'party_primary', papers, papers.closesOn)];
}

/** The run-plan template of a party-primary or an independent filer, both one petition. */
const RUN_PLAN_FROM = '2022-01-01';
const PETITION_IS_THE_FILING = {
  quote:
    'All nominating petitions and any required supporting documents must be filed before 12:00 Noon on the date of the Qualifying Deadline in the Hamilton County Election Commission Office to appear on the upcoming ballot.',
  sourceUrl: GUIDE,
  ruleCitation: 'Tenn. Code Ann. § 2-5-101',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function petitionPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The nominating petition is the qualifying paper, filed by the qualifying deadline.
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], PETITION_IS_THE_FILING),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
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
    !(TN_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return petitionPlan();
}

export const tnStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [TN_STATE_FEDERAL, TN_SENATE],
  trackSets: [TN_PARTISAN],
  runPlanOfficeTypes: [...TN_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }) => filingTracks(office, c),
  // The canvass and certification sections could not be read, so no date is given (D-322).
  certificationDate: () => null,
  runPlan,
};

// Delaware's statewide family part (D-950, D-951): the September primary and the November general
// election of the Governor, the Lieutenant Governor and the Insurance Commissioner (every four
// years from 2024), of the Attorney General, the State Treasurer and the Auditor of Accounts (every
// four years from 2022), of the Senate (in the years 29 Del. C. § 806 gives each district), of the
// House and of the federal offices (every even year); the notification of candidacy of a major
// party's candidate, the declaration and nominating petition of an unaffiliated candidate, and the
// write-in declaration; and the run plans of the family's office types.
//
// A minor party nominates at its convention and files a certificate of nomination (15 Del. C.
// § 3301(e)); the candidate files no paper for that nomination, and no track kind is that route.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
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
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { DE_COMPUTATION_OF_TIME } from './holidays.ts';

const STATE = 'DE';

/** The federal offices: the September primary and the November general of every even year. */
export const DE_PRIMARY_GENERAL = 'de_primary_general';
/** The Governor, the Lieutenant Governor and the Insurance Commissioner: every four years from 2024. */
export const DE_STATEWIDE = 'de_statewide';
/** The Attorney General, the State Treasurer and the Auditor of Accounts: every four years from 2022. */
export const DE_STATE_OFFICERS = 'de_state_officers';
/** The Senate: each district in the years 29 Del. C. § 806 gives it. */
export const DE_SENATE = 'de_senate';
/** The House: every even year. */
export const DE_HOUSE = 'de_house';
/** A partisan office's tracks: the notification of candidacy, the unaffiliated petition, the write-in. */
export const DE_PARTISAN = 'de_partisan';

/** The office types whose run plan this part answers. */
export const DE_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
  'insurance-commissioner',
  'state-senate',
  'state-house',
];

const CODE = 'https://delcode.delaware.gov';
const ARTICLE_III = `${CODE}/constitution/constitution-04.shtml`;
const ARTICLE_V = `${CODE}/constitution/constitution-06.shtml`;
const TITLE_15_CHAPTER_30 = `${CODE}/title15/c030/index.html`;
const TITLE_15_CHAPTER_31 = `${CODE}/title15/c031/sc01/index.html`;
const TITLE_15_CHAPTER_34 = `${CODE}/title15/c034/index.html`;
const TITLE_15_CHAPTER_80 = `${CODE}/title15/c080/sc01/index.html`;
const TITLE_18_CHAPTER_3 = `${CODE}/title18/c003/index.html`;
const TITLE_29_CHAPTER_8 = `${CODE}/title29/c008/sc01/index.html`;

/** Contests and tracks serve 2022 and later: the text read is the law in force for those years. */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;
const LAST_YEAR = 2100;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

const GENERAL_DAY = cite(
  'Del. Const. art. V, § 1',
  ARTICLE_V,
  'The general election shall be held biennially on the Tuesday next after the first Monday in the month of November, and shall be by ballot;',
);
const GOVERNOR_CYCLE = cite(
  'Del. Const. art. III, § 2',
  ARTICLE_III,
  'The Governor shall be chosen by the qualified electors of this State, once in every 4 years, at the general election.',
);
const OFFICERS_CYCLE = cite(
  'Del. Const. art. III, § 21',
  ARTICLE_III,
  'The terms of office of the Attorney General, the Insurance Commissioner, the Auditor of Accounts, and the State Treasurer shall be 4 years. These officers shall be chosen by the qualified electors of this State at general elections and be commissioned by the Governor.',
);
const INSURANCE_CYCLE = cite(
  '18 Del. C. § 301(b)',
  TITLE_18_CHAPTER_3,
  'The Commissioner shall be elected by the qualified electors of the State at a general election for a term of 4 years and shall be commissioned by the Governor.',
);
const SENATE_GROUP_A = cite(
  '29 Del. C. § 806(a)',
  TITLE_29_CHAPTER_8,
  'The Senators from the 1st, 5th, 7th, 8th, 9th, 12th, 13th, 14th, 15th, 19th and 20th Senatorial Districts shall be elected for 4-year terms in 2022 and 2026 and for a 2-year term in 2030.',
);
const SENATE_GROUP_B = cite(
  '29 Del. C. § 806(b)',
  TITLE_29_CHAPTER_8,
  'The Senators from the 2nd, 3rd, 4th, 6th, 10th, 11th, 16th, 17th, 18th and 21st Senatorial Districts shall be elected for a 2-year term in 2022 and for 4-year terms in 2024 and 2028.',
);
const PRIMARY_DAY = cite(
  '15 Del. C. § 3101(3)',
  TITLE_15_CHAPTER_31,
  'Primary elections for all political parties shall be conducted on the second Tuesday after the first Monday in September.',
);
const NOTIFICATION_DAY = cite(
  '15 Del. C. § 3101(1)',
  TITLE_15_CHAPTER_31,
  'Notification of candidacy shall be on or before 12:00 noon of the second Tuesday in July.',
);
const WITHDRAWAL_DAY = cite(
  '15 Del. C. § 3101(2)',
  TITLE_15_CHAPTER_31,
  'Such notification of candidacy may be withdrawn on or before 4:30 p.m. on the first Friday after the second Tuesday in July. In the event the first Friday after the second Tuesday in July is a legal holiday, then the final day to withdraw is the next day which is not a Saturday, Sunday, or a legal holiday.',
);
const INDIGENCY_PETITION = cite(
  '15 Del. C. § 3103(d)',
  TITLE_15_CHAPTER_31,
  'A person who establishes indigency to the Commissioner may, in lieu of the filing fee, present a nomination petition by the deadline for notification of candidacy, in a form prescribed by the State Election Commissioner, bearing the signatures, in the manner hereinafter prescribed, of 1% of the persons who, at the time such petition is presented, are registered voters in all of the election districts in which such candidate would appear on the ballot.',
);
const STATE_NOTICE_PLACE = cite(
  '15 Del. C. § 3106(a)(1)',
  TITLE_15_CHAPTER_31,
  'Any statewide candidate shall notify the chair of the state committee of that statewide candidate’s respective political party, or the chair’s designee in writing, on forms prescribed by the State Election Commissioner on or before the deadline set forth in § 3101(1) of this title.',
);
const DISTRICT_NOTICE_PLACE = cite(
  '15 Del. C. § 3106(a)(2)',
  TITLE_15_CHAPTER_31,
  'All candidates for county or countywide office, members of the General Assembly, or municipal office for any municipality holding its election at the time of the general election shall notify the county chair, or the county chair’s designee, in writing, or the city chair, or the city chair’s designee, if applicable for municipal candidates, of their respective political party in their county of residence on forms prescribed by the State Election Commissioner on or before the deadline under § 3101(1) of this title.',
);

const UNAFFILIATED_DAY = cite(
  '15 Del. C. § 3002(b)',
  TITLE_15_CHAPTER_30,
  'A candidate may not be listed as an unaffiliated candidate on any general election ballot unless the candidate files, on forms promulgated by the State Election Commissioner, on or before the close of the official business day on September 1 of the general election year, a sworn declaration with the State Election Commissioner, if a statewide candidate, or the Department office for the county where the candidate resides, if a nonstatewide candidate, stating that the candidate has not been affiliated with any political party for at least 90 days before the filing of the declaration, as required by this title.',
);
const UNAFFILIATED_SIGNATURES = cite(
  '15 Del. C. § 3002(b)',
  TITLE_15_CHAPTER_30,
  'By September 1 of a general election year, the candidate shall file nominating petitions, as prescribed in this chapter, signed by not less than 1% of the total number of voters registered, as of December 31 of the year immediately preceding the general election year in the State, or if a nonstatewide candidate, of those voters registered to vote for that office which such individual seeks.',
);
const PETITION_CIRCULATION = cite(
  '15 Del. C. § 3002(d)',
  TITLE_15_CHAPTER_30,
  'Such petition shall be circulated and executed between January 1 and July 15 of the year in which the general election is held.',
);

const WRITE_IN_DAY = cite(
  '15 Del. C. § 3402(c)',
  TITLE_15_CHAPTER_34,
  'A person shall declare as a write-in candidate for an office by filing a Write-in Candidate Declaration with the State Election Commissioner for a statewide office or the Department office for the county in which the election is to be held for General Assembly, county, or City of Wilmington offices no later than 4:30 p.m. on September 20 in the year of a general election. If September 20 is a Saturday, Sunday, or holiday, the declaration must be filed no later than 4:30 p.m. on the next day that is not a Saturday, Sunday, or holiday.',
);
const WRITE_IN_WITHDRAWAL = cite(
  '15 Del. C. § 3402(i)',
  TITLE_15_CHAPTER_34,
  'A declared write-in candidate may withdraw that candidate’s candidacy by filing a withdrawal form with the office at which that candidate filed the candidate’s Write-in Candidate Declaration no later than 15 days prior to the date of the election.',
);

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/**
 * The major parties (15 Del. C. § 101: at least 5 percent of the registered voters), whose
 * nominations are made by direct primary (§ 3101A): the Department of Elections' official results
 * of the 2026 primary list the Democratic Party's and the Republican Party's contests.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** § 3101(3): the second Tuesday after the first Monday in September. */
export function dePrimaryDay(year: number): IsoDate {
  assertServed(year);
  return addDays(firstWeekdayAfter(nthWeekdayOfMonth(year, 9, MONDAY, 1), TUESDAY), 7);
}

/**
 * The years of each Senate group under 29 Del. C. § 806: group A (districts 1, 5, 7, 8, 9, 12, 13,
 * 14, 15, 19 and 20) in 2022, 2026 and 2030, group B (the other ten) in 2022, 2024 and 2028. The
 * General Assembly redistricts for the general election of 2032 (§ 805), so no later year is known.
 */
const SENATE_YEARS: ReadonlyMap<string, readonly number[]> = new Map([
  ['A', [2022, 2026, 2030]],
  ['B', [2022, 2024, 2028]],
]);

/** The year's general-election cycle of a schedule, with the citation that elects in it, or null. */
function cycleOf(office: OfficeRef, year: number): Citation | null {
  if (year % 2 !== 0) {
    return null;
  }
  switch (office.schedule) {
    case DE_PRIMARY_GENERAL:
    case DE_HOUSE:
      return GENERAL_DAY;
    case DE_STATEWIDE:
      if ((year - 2024) % 4 !== 0) {
        return null;
      }
      return office.officeTypeId === 'insurance-commissioner' ? INSURANCE_CYCLE : GOVERNOR_CYCLE;
    case DE_STATE_OFFICERS:
      return (year - 2022) % 4 === 0 ? OFFICERS_CYCLE : null;
    case DE_SENATE: {
      const group = office.staggerGroup;
      const years = group === null ? undefined : SENATE_YEARS.get(group);
      if (years === undefined || !years.includes(year)) {
        return null;
      }
      return group === 'A' ? SENATE_GROUP_A : SENATE_GROUP_B;
    }
    default:
      return null;
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  const cycle = cycleOf(office, year);
  if (cycle === null) {
    return [];
  }
  const primary = dePrimaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: cycle,
      // § 5703: a plurality or the highest number of votes makes a choice.
      electsOutright: true,
    },
  ];
}

/** Whether a candidate files with the state's officers (statewide) or with a county's (a district of the General Assembly). */
const DISTRICT_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);
const isDistrict = (office: OfficeRef): boolean => DISTRICT_TYPES.has(office.officeTypeId);

const NOON = '12:00';
const HALF_PAST_FOUR = '16:30';

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Pick<TrackOut, 'fee' | 'signatures' | 'whereToFile'> &
    Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...rest,
  };
}

/** The notification of candidacy of a major party's candidate (§§ 3101, 3103, 3106). */
function notification(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const deadline = nthWeekdayOfMonth(year, 7, TUESDAY, 2);
  // § 3101(2): the first Friday after the second Tuesday in July, or the next day that is not a
  // Saturday, Sunday or legal holiday.
  const withdraw = roll(addDays(deadline, FRIDAY - TUESDAY), 'next_business_day', holidays(year));
  return track('party_primary', computed(deadline, NOTIFICATION_DAY), {
    closesTime: computed(NOON, NOTIFICATION_DAY),
    // The party's state or county chair sets the fee, at most 1% of the term's salary (§ 3103(b)):
    // no amount the code fixes.
    fee: null,
    signatures: computed(
      { kind: 'none' },
      isDistrict(office) ? DISTRICT_NOTICE_PLACE : STATE_NOTICE_PLACE,
    ),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'percent_of_registered', percent: 1 }, INDIGENCY_PETITION),
      },
    ],
    whereToFile: isDistrict(office)
      ? computed(
          'The county chair of the candidate’s party in the county of residence, with the filing fee to the Department of Elections office for that county',
          DISTRICT_NOTICE_PLACE,
        )
      : computed(
          'The chair of the state committee of the candidate’s party, with the filing fee to the State Election Commissioner',
          STATE_NOTICE_PLACE,
        ),
    withdrawalDeadline: computed(withdraw, WITHDRAWAL_DAY),
  });
}

/** The unaffiliated candidate's declaration and nominating petitions (§ 3002), moved by § 102. */
function unaffiliated(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const day = `${String(year)}-09-01`;
  const last = roll(day, 'next_business_day', holidays(year));
  const moved = last !== day;
  const citation = moved ? DE_COMPUTATION_OF_TIME : UNAFFILIATED_DAY;
  return track('independent', computed(last, citation), {
    // The section names no hour; § 102 moves a deadline "to the next official business day at
    // 4:30 p.m.".
    closesTime: moved ? computed(HALF_PAST_FOUR, DE_COMPUTATION_OF_TIME) : null,
    petitionOpens: computed(`${String(year)}-01-01`, PETITION_CIRCULATION),
    petitionDue: computed(last, citation),
    fee: computed({ kind: 'none' }, UNAFFILIATED_DAY),
    signatures: computed({ kind: 'percent_of_registered', percent: 1 }, UNAFFILIATED_SIGNATURES),
    whereToFile: computed(
      isDistrict(office)
        ? 'The Department of Elections office for the county where the candidate resides'
        : 'The State Election Commissioner',
      UNAFFILIATED_DAY,
    ),
  });
}

/** The write-in declaration (§ 3402(c)), with its own move off a Saturday, Sunday or holiday. */
function writeIn(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const last = roll(`${String(year)}-09-20`, 'next_business_day', holidays(year));
  return track('write_in', computed(last, WRITE_IN_DAY), {
    closesTime: computed(HALF_PAST_FOUR, WRITE_IN_DAY),
    fee: computed({ kind: 'none' }, WRITE_IN_DAY),
    signatures: computed({ kind: 'none' }, WRITE_IN_DAY),
    whereToFile: computed(
      isDistrict(office)
        ? 'The Department of Elections office for the county in which the election is held'
        : 'The State Election Commissioner',
      WRITE_IN_DAY,
    ),
    withdrawalDeadline: computed(daysBefore(contest.date, 15), WRITE_IN_WITHDRAWAL),
  });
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
    return [notification(office, year, holidays)];
  }
  if (contest.kind === 'general') {
    return [unaffiliated(office, year, holidays), writeIn(office, contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'A candidate shall establish a candidate committee. There shall only be 1 candidate committee for any candidate, although such candidate committee may have subcommittees.',
  sourceUrl: TITLE_15_CHAPTER_80,
  ruleCitation: '15 Del. C. § 8003(a)',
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
    // Section 8003 sets no day for the committee: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent', 'write_in'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !DE_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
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

const ELECTION_SCHEDULES: readonly string[] = [
  DE_PRIMARY_GENERAL,
  DE_STATEWIDE,
  DE_STATE_OFFICERS,
  DE_SENATE,
  DE_HOUSE,
];

const DE_2026_GENERAL_CERTIFICATION: Citation = {
  citation: 'Delaware Department of Elections, 2026 General Election Official Results (GE2026)',
  sourceUrl: 'https://elections.delaware.gov/results/enr/Election_StatewideResults_ID_GE2026.json',
  quote:
    '"Election Id":"GE2026","Election Name":"2026 General Election","Election Date":"2026-11-03","Results Type":"OFFICIAL RESULTS","ReportTime":"2026-11-10T13:49:42.721-05:00"',
  validFrom: '2026-11-03',
  validTo: '2026-11-03',
};

export function deCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.date === '2026-11-03' && contest.kind === 'general') {
    return computed('2026-11-10', DE_2026_GENERAL_CERTIFICATION);
  }
  return null;
}

export const deStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: ELECTION_SCHEDULES,
  trackSets: [DE_PARTISAN],
  runPlanOfficeTypes: DE_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    ELECTION_SCHEDULES.includes(office.schedule) ? contests(office, year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === DE_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  // The Superior Court convenes as the board of canvass on the second day after the general
  // election and certifies once it has tabulated every district (15 Del. C. § 5701(a)): return
  // verified official certification dates where published and null otherwise.
  certificationDate: ({ contest }) => deCertificationDate(contest),
  runPlan,
};

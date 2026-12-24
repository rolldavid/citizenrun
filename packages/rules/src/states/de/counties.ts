// Delaware's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county offices the counties fragment writes: New Castle County's Executive, Council President
// and council districts, Kent County's Levy Court, Sussex County's council districts, and each
// county's sheriff, recorder of deeds, register of wills and clerk of the peace.
//
// Every county office has a four-year term, elected at the general election in one of two cycles:
// de_county_midterm_year gives the even years that are not presidential (2022, 2026, 2030) and
// de_county_presidential_year the presidential years (2024, 2028), as the Department of Elections'
// schedule of elections and 9 Del. C. §§ 1166, 4103(a) and 7002(w) place each office. Party
// candidates give notice of candidacy by noon on the second Tuesday in July (15 Del. C. § 3101(1));
// unaffiliated candidates file a declaration and petitions by September 1 (15 Del. C. § 3002(b));
// write-in candidates declare by 4:30 p.m. on September 20 (15 Del. C. § 3402(c)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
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
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const DE_COUNTY_MIDTERM_YEAR = 'de_county_midterm_year';
export const DE_COUNTY_PRESIDENTIAL_YEAR = 'de_county_presidential_year';
export const DE_COUNTY_PARTISAN = 'de_county_partisan';

const STATE = 'DE';
const CODE = 'https://delcode.delaware.gov/';
const PRIMARIES = `${CODE}title15/c031/sc01/index.html`;
const BALLOT = `${CODE}title15/c030/index.html`;
const NOMINATIONS = `${CODE}title15/c033/index.html`;
const WRITE_IN = `${CODE}title15/c034/index.html`;
const DEFINITIONS = `${CODE}title15/c001/index.html`;
const HOLIDAYS = `${CODE}title1/c005/index.html`;
const CONSTITUTION_V = `${CODE}constitution/constitution-06.shtml`;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  '15 Del. C. § 3101(3)',
  PRIMARIES,
  'Primary elections for all political parties shall be conducted on the second Tuesday after the first Monday in September.',
);
const GENERAL_DAY = cite(
  'Del. Const. art. V, § 1',
  CONSTITUTION_V,
  'The general election shall be held biennially on the Tuesday next after the first Monday in the month of November',
);

const NOTICE_DUE = cite(
  '15 Del. C. § 3101(1)',
  PRIMARIES,
  'Notification of candidacy shall be on or before 12:00 noon of the second Tuesday in July.',
);
const NOTICE_WITHDRAWAL = cite(
  '15 Del. C. § 3101(2)',
  PRIMARIES,
  'Such notification of candidacy may be withdrawn on or before 4:30 p.m. on the first Friday after the second Tuesday in July. In the event the first Friday after the second Tuesday in July is a legal holiday, then the final day to withdraw is the next day which is not a Saturday, Sunday, or a legal holiday.',
);
const WRITTEN_NOTICE = cite(
  '15 Del. C. § 3106(a)(2)a.',
  PRIMARIES,
  'All candidates for county or countywide office, members of the General Assembly, or municipal office for any municipality holding its election at the time of the general election shall notify the county chair, or the county chair’s designee, in writing',
);
const FEE_CHECK = cite(
  '15 Del. C. § 3106(a)(2)b.',
  PRIMARIES,
  'each candidate shall tender the required filing fee, if any, by giving a check to the Department office for the county in which the candidate resides, payable to the county committee of the candidate’s political party',
);

const NOTICE_WHERE = cite(
  '15 Del. C. § 3106(a)(2)a. and b.',
  PRIMARIES,
  WRITTEN_NOTICE.quote + ' … ' + FEE_CHECK.quote,
);
const INDIGENCY_PETITION = cite(
  '15 Del. C. § 3103(d)',
  PRIMARIES,
  'A person who establishes indigency to the Commissioner may, in lieu of the filing fee, present a nomination petition by the deadline for notification of candidacy, in a form prescribed by the State Election Commissioner, bearing the signatures, in the manner hereinafter prescribed, of 1% of the persons who, at the time such petition is presented, are registered voters in all of the election districts in which such candidate would appear on the ballot.',
);

const UNAFFILIATED_DUE = cite(
  '15 Del. C. § 3002(b); 1 Del. C. § 501(a)(11)',
  BALLOT,
  'A candidate may not be listed as an unaffiliated candidate on any general election ballot unless the candidate files, on forms promulgated by the State Election Commissioner, on or before the close of the official business day on September 1 of the general election year',
);
const UNAFFILIATED_PETITIONS = cite(
  '15 Del. C. § 3002(d)',
  BALLOT,
  'Such petition shall be circulated and executed between January 1 and July 15 of the year in which the general election is held.',
);
const UNAFFILIATED_SIGNATURES = cite(
  '15 Del. C. § 3002(b)',
  BALLOT,
  'By September 1 of a general election year, the candidate shall file nominating petitions, as prescribed in this chapter, signed by not less than 1% of the total number of voters registered, as of December 31 of the year immediately preceding the general election year in the State, or if a nonstatewide candidate, of those voters registered to vote for that office which such individual seeks.',
);
const UNAFFILIATED_WHERE = cite(
  '15 Del. C. § 3002(b)',
  BALLOT,
  'a sworn declaration with the State Election Commissioner, if a statewide candidate, or the Department office for the county where the candidate resides, if a nonstatewide candidate',
);

const WRITE_IN_DUE = cite(
  '15 Del. C. § 3402(c)',
  WRITE_IN,
  'A person shall declare as a write-in candidate for an office by filing a Write-in Candidate Declaration with the State Election Commissioner for a statewide office or the Department office for the county in which the election is to be held for General Assembly, county, or City of Wilmington offices no later than 4:30 p.m. on September 20 in the year of a general election. If September 20 is a Saturday, Sunday, or holiday, the declaration must be filed no later than 4:30 p.m. on the next day that is not a Saturday, Sunday, or holiday.',
);
const WRITE_IN_WITHDRAWAL = cite(
  '15 Del. C. § 3402(i)',
  WRITE_IN,
  'A declared write-in candidate may withdraw that candidate’s candidacy by filing a withdrawal form with the office at which that candidate filed the candidate’s Write-in Candidate Declaration no later than 15 days prior to the date of the election.',
);

/**
 * The major political parties (15 Del. C. § 101): those with at least 5 percent of the State's
 * registered voters, whose nominations are made by primary (§ 3101A). The Department of Elections
 * lists the Democratic and Republican county committees' filing fees for every cycle the part
 * reproduces.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`de counties: no rules for ${String(year)}`);
  }
}

/** The second Tuesday after the first Monday in September (15 Del. C. § 3101(3)). */
function primaryDate(year: number): IsoDate {
  const firstMonday = nthWeekdayOfMonth(year, 9, MONDAY, 1);
  return addDays(firstWeekdayAfter(firstMonday, TUESDAY), 7);
}

function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  if (office.schedule === DE_COUNTY_PRESIDENTIAL_YEAR) {
    return year % 4 === 0;
  }
  if (office.schedule === DE_COUNTY_MIDTERM_YEAR) {
    return year % 4 === 2;
  }
  throw new RangeError(`de counties: unknown schedule ${office.schedule}`);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryDate(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      // The plurality winner is the party's nominee (15 Del. C. § 3107), not the officer.
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** `date`, moved past a Saturday, Sunday or legal holiday to the next business day. */
function nextBusinessDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(Number(date.slice(0, 4))));
}

/** The second Tuesday in July (15 Del. C. § 3101(1)). */
function noticeDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 7, TUESDAY, 2);
}

function partyPrimaryTrack(year: number, holidays: StateHolidays): TrackOut {
  const notice = noticeDay(year);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(NOTICE_DUE, '2026-12-24', [NOTICE_DUE.citation]),
    closesOn: computed(notice, NOTICE_DUE),
    closesTime: computed('12:00', NOTICE_DUE),
    petitionOpens: null,
    petitionDue: null,
    // Each party's county committee sets its own fee, at most 1% of the term's salary (15 Del. C.
    // § 3103(a)(2), (b)); no amount is law, so none is given.
    fee: null,
    signatures: computed({ kind: 'none' }, WRITTEN_NOTICE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'percent_of_registered', percent: 1 }, INDIGENCY_PETITION),
      },
    ],
    whereToFile: computed(
      'Notify the county party chair or designee in writing. Deliver any filing fee by check to the Department of Elections office in your county of residence, payable to your party’s county committee.',
      NOTICE_WHERE,
    ),
    withdrawalDeadline: computed(
      nextBusinessDay(firstWeekdayAfter(notice, FRIDAY), holidays),
      NOTICE_WITHDRAWAL,
    ),
  };
}

function unaffiliatedTrack(year: number, holidays: StateHolidays): TrackOut {
  // September 1 on a Saturday (a legal holiday, 1 Del. C. § 501(a)(11)), a Sunday or a holiday
  // moves to the next business day, as the Department's calendars publish it (2018, 2024).
  const due = computed(nextBusinessDay(`${String(year)}-09-01`, holidays), UNAFFILIATED_DUE);
  return {
    track: 'independent',
    opensOn: openingNotSet(UNAFFILIATED_DUE, '2026-12-24', [UNAFFILIATED_DUE.citation]),
    closesOn: due,
    // "The close of the official business day": the section states no hour.
    closesTime: null,
    petitionOpens: computed(`${String(year)}-01-01`, UNAFFILIATED_PETITIONS),
    petitionDue: due,
    fee: computed({ kind: 'none' }, UNAFFILIATED_SIGNATURES),
    signatures: computed({ kind: 'percent_of_registered', percent: 1 }, UNAFFILIATED_SIGNATURES),
    alternatives: [],
    whereToFile: computed(
      'the Department of Elections office for the county where the candidate resides',
      UNAFFILIATED_WHERE,
    ),
    // Withdrawal runs from the day the petitions are submitted, which no calendar fixes.
    withdrawalDeadline: null,
  };
}

function writeInTrack(year: number, general: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN_DUE, '2026-12-24', [WRITE_IN_DUE.citation]),
    closesOn: computed(nextBusinessDay(`${String(year)}-09-20`, holidays), WRITE_IN_DUE),
    closesTime: computed('16:30', WRITE_IN_DUE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN_DUE),
    signatures: computed({ kind: 'none' }, WRITE_IN_DUE),
    alternatives: [],
    whereToFile: computed(
      'the Department of Elections office for the county in which the election is to be held',
      WRITE_IN_DUE,
    ),
    withdrawalDeadline: computed(addDays(general, -15), WRITE_IN_WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== DE_COUNTY_PARTISAN) {
    throw new RangeError(`de counties: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year, holidays)];
  }
  if (contest.kind === 'general') {
    return [unaffiliatedTrack(year, holidays), writeInTrack(year, contest.date, holidays)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps in the generic order, each with its
// generic `when`, anchor and form kinds. No campaign finance registration step: its section was not
// read (no `register_committee`).
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PRIMARY_NOMINATES = note(
  cite(
    '15 Del. C. § 3107',
    PRIMARIES,
    'Any candidate for party nomination to any office who receives a plurality of the votes cast in that candidate’s party’s primary election for that office shall be the nominee of that candidate’s party for such office.',
  ),
);
const PRIMARY_NOTICE = note(WRITTEN_NOTICE);
const PRIMARY_FEE = note(FEE_CHECK);
const PRIMARY_FILED = note(
  cite(
    '15 Del. C. § 3106(f)',
    PRIMARIES,
    'At the time of the filing of the notice required by this section, as well as at the time of the primary election, the person filing such notice shall be a registered member of the party whose nomination such person seeks, as shown on the voter rolls of the Department.',
  ),
);
const UNAFFILIATED_SIGNERS = note(UNAFFILIATED_PETITIONS);
const UNAFFILIATED_DECLARATION = note(
  cite(
    '15 Del. C. § 3002(b)',
    BALLOT,
    'a sworn declaration with the State Election Commissioner, if a statewide candidate, or the Department office for the county where the candidate resides, if a nonstatewide candidate, stating that the candidate has not been affiliated with any political party for at least 90 days before the filing of the declaration, as required by this title.',
  ),
);
const UNAFFILIATED_FILED = note(UNAFFILIATED_DUE);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const primary = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], primary ? PRIMARY_NOMINATES : null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        primary ? null : UNAFFILIATED_SIGNERS,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        primary ? PRIMARY_NOTICE : UNAFFILIATED_DECLARATION,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], primary ? PRIMARY_FEE : null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        primary ? PRIMARY_FILED : UNAFFILIATED_FILED,
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a paid notice of candidacy; the notarized residency affidavit of
    // 15 Del. C. § 3114(a)(1) states no cost.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const DE_COUNTY_RUN_PLAN_TYPES = [
  'county-executive',
  'county-commission',
  'sheriff',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(DE_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

/** Where the section of the major-party definition is read (for the family record). */
export const DE_COUNTY_PARTY_DEFINITION = cite(
  '15 Del. C. § 101',
  DEFINITIONS,
  '“Major political party” means any political party which, as of December 31 of the year immediately preceding any general election year, has registered in the name of that party voters equal to at least 5 percent of the total number of voters registered in the State.',
);
/** The holiday section that makes Saturdays legal holidays. */
export const DE_COUNTY_SATURDAYS = cite('1 Del. C. § 501(a)(11)', HOLIDAYS, '(11) Saturdays.');
/** Certificates of nomination filed on a Sunday or holiday move to the next business day. */
export const DE_COUNTY_NOMINATION_ROLL = cite(
  '15 Del. C. § 3303(a)(2)',
  NOMINATIONS,
  'If September 1 is a Sunday or legal holiday, a certificate of nomination under paragraph (a)(1) of this section must be filed on the next official business day.',
);

export const deCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [DE_COUNTY_MIDTERM_YEAR, DE_COUNTY_PRESIDENTIAL_YEAR],
  trackSets: [DE_COUNTY_PARTISAN],
  runPlanOfficeTypes: DE_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The Superior Court convenes as the board of canvass on the second day after the general
  // election (15 Del. C. § 5701(a)(1)a.); no section read fixes the day results are final (D-322).
  certificationDate: () => null,
  runPlan,
};

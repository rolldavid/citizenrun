// South Carolina's statewide family part (D-950): the Governor and Lieutenant Governor, the other
// constitutional officers the voters elect, the General Assembly and the state's seats in Congress.
// Their party primaries are held on the second Tuesday in June of every general election year, a
// second primary two weeks later where no candidate has a majority, and the general on the first
// Tuesday after the first Monday in November. A party candidate files a statement of intention of
// candidacy and party pledge in the March filing period; a petition candidate submits a nominating
// petition by noon on July fifteenth. The Lieutenant Governor is chosen by the Governor's candidate
// and elected jointly with the Governor, so that office files no paper of its own.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  SATURDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

const STATE = 'SC';

/** The June party primaries, their second primaries and the November general of every even year. */
export const SC_STATE_FEDERAL = 'sc_state_federal';
/** The same contests, only in the years the constitutional officers are elected. */
export const SC_STATE_OFFICERS = 'sc_state_officers';
/** The general only, in the constitutional officers' years: elected jointly with the Governor. */
export const SC_LIEUTENANT_GOVERNOR = 'sc_lieutenant_governor';
/** The same contests as `sc_state_federal`, only in the years the Senate is elected. */
export const SC_SENATE = 'sc_senate';
/** A party's primary (statement of intention of candidacy and party pledge) or a petition. */
export const SC_PARTISAN = 'sc_partisan';
/** No paper: the Governor's candidate designates the running mate. */
export const SC_RUNNING_MATE = 'sc_running_mate';

/** The parties that nominate by primary, as the Election Commission names them. */
export const SC_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

// State offices use the State Ethics Commission step. Congressional filing has its
// own scope under § 7-11-15(A)(1) and separate federal campaign reporting.
const CONGRESSIONAL_OFFICES = ['us-house', 'us-senate'] as const;
export const SC_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
] as const;

const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;

/** The Governor is elected every other even-numbered year after 1970 (S.C. Const. art. IV, § 3). */
const OFFICERS_FROM = 1970;
const OFFICERS_EVERY = 4;
/** The Senate's group as the fragment's `district_groups` writes it: every seat, 2024 and every four years. */
const SENATE_FIRST = 2024;
const SENATE_EVERY = 4;

const CODE_T7C11 = 'https://www.scstatehouse.gov/code/t07c011';
const CODE_T7C13 = 'https://www.scstatehouse.gov/code/t07c013';
const CODE_T7C17 = 'https://www.scstatehouse.gov/code/t07c017.php';
const CODE_T8C13 = 'https://www.scstatehouse.gov/code/t08c013.php';
const CONSTITUTION_A04 = 'https://www.scstatehouse.gov/scconstitution/A04.pdf';

const SERVED_FROM: IsoDate = '2018-01-01';
/** 2026 Act No. 137 rewrote § 7-11-15 for contests from 1 January 2027. */
const ACT_137_FROM: IsoDate = '2027-01-01';
const BEFORE_ACT_137: IsoDate = '2026-12-31';
const NOON = '12:00';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY_DAY = cite(
  'S.C. Code § 7-13-40',
  CODE_T7C13,
  'a party primary must be held by the party and conducted by the State Election Commission and the respective county boards of voter registration and elections on the second Tuesday in June of each general election year, and a second and third primary each two weeks successively thereafter, if necessary.',
);
const SECOND_PRIMARY = cite(
  'S.C. Code §§ 7-13-50, 7-17-600',
  CODE_T7C13,
  'A second primary, when necessary, must be held two weeks after the first and is subject to the rules governing the first primary.',
);
const GENERAL_DAY = cite(
  'S.C. Code § 7-13-10',
  CODE_T7C13,
  'General elections for Federal, State and county officers in this State shall be held on the first Tuesday following the first Monday in November in each even-numbered year',
);
const JOINT_ELECTION = cite(
  'S.C. Const. art. IV, § 8(C)',
  CONSTITUTION_A04,
  'All candidates for the offices of Governor and Lieutenant Governor must be elected jointly in a manner prescribed by law so that each voter casts a single vote to elect a candidate for the office of Governor and Lieutenant Governor.',
);

/** The filing period of party candidates, as § 7-11-15 states it in each version. */
type FilingPeriod = {
  readonly opens: { readonly month: number; readonly day: number; readonly rolls: boolean };
  readonly closes: { readonly month: number; readonly day: number };
  readonly citation: Citation;
  readonly fee: Citation;
  readonly statewideOffice: Citation;
  readonly legislativeOffice: Citation;
};

const PERIODS: readonly Versioned<FilingPeriod>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_ACT_137,
    rule: {
      // The opening is not moved; a closing on a Saturday or Sunday extends to the next regular
      // business day.
      opens: { month: 3, day: 16, rolls: false },
      closes: { month: 3, day: 30 },
      citation: cite(
        'S.C. Code § 7-11-15(A)',
        CODE_T7C11,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March thirtieth as provided in this section. If March thirtieth is on a Saturday or Sunday, the time for filing extends to the next regular business day. For purposes of this section and Section 7-13-45, "next regular business day" means a day that is not a Saturday, Sunday, or legal holiday.',
        SERVED_FROM,
        BEFORE_ACT_137,
      ),
      fee: cite(
        'S.C. Code § 7-13-40',
        CODE_T7C13,
        'The filing fee for each office is one percent of the total salary for the term of that office or one hundred dollars, whichever amount is greater.',
        SERVED_FROM,
        BEFORE_ACT_137,
      ),
      statewideOffice: cite(
        'S.C. Code § 7-11-15(A)(1)',
        CODE_T7C11,
        'Except as otherwise provided in this section, candidates seeking nomination for a statewide, congressional, or district office that includes more than one county must file their statements of intention of candidacy, and party pledge and submit any filing fees with the State Election Commission.',
        SERVED_FROM,
        BEFORE_ACT_137,
      ),
      legislativeOffice: cite(
        'S.C. Code § 7-11-15(A)(2)',
        CODE_T7C11,
        'Candidates seeking nomination for the State Senate or House of Representatives must file their statements of intention of candidacy and party pledge and submit any filing fees with the State Election Commission or county board of voter registration and elections in the county of their residence.',
        SERVED_FROM,
        BEFORE_ACT_137,
      ),
    },
  },
  {
    validFrom: ACT_137_FROM,
    validTo: null,
    rule: {
      // Both ends move off a Saturday or Sunday to noon on the next business day.
      opens: { month: 3, day: 16, rolls: true },
      closes: { month: 3, day: 25 },
      citation: cite(
        'S.C. Code § 7-11-15(A)',
        CODE_T7C11,
        'all candidates seeking nomination by political party primary or political party convention must file a statement of intention of candidacy and party pledge and submit any filing fees between noon on March sixteenth and noon on March twenty-fifth as provided in this section. If March sixteenth is on a Saturday or Sunday, then the time for filing begins at noon on the next business day. If March twenty-fifth is on a Saturday or Sunday, then the time for filing extends to noon on the next business day. For purposes of this section and Section 7-13-45, "business day" means a day that is not a Saturday, Sunday, or legal holiday.',
        ACT_137_FROM,
      ),
      fee: cite(
        'S.C. Code § 7-11-15(B)',
        CODE_T7C11,
        'All candidates seeking nomination by political party primary or political party convention for a general election or special election must pay a filing fee equal to one percent of the total salary for the term of the applicable office, or one hundred dollars, whichever is greater.',
        ACT_137_FROM,
      ),
      statewideOffice: cite(
        'S.C. Code § 7-11-15(A)(1)',
        CODE_T7C11,
        'Except as otherwise provided in this section, candidates seeking nomination for a statewide, congressional, or district office that includes more than one county must file their statements of intention of candidacy, and party pledge and submit any filing fees with the State Election Commission.',
        ACT_137_FROM,
      ),
      legislativeOffice: cite(
        'S.C. Code § 7-11-15(A)(2)',
        CODE_T7C11,
        'Candidates seeking nomination for the State Senate or House of Representatives must file their statements of intention of candidacy and party pledge and submit any filing fees with the State Election Commission or county board of voter registration and elections in the county of their residence.',
        ACT_137_FROM,
      ),
    },
  },
];

const PETITION_DUE = cite(
  'S.C. Code § 7-13-351',
  CODE_T7C13,
  "for general elections held under Section 7-13-10, not later than twelve o'clock noon on July fifteenth or, if July fifteenth falls on Saturday or Sunday, not later than twelve o'clock noon on the following Monday.",
);
const PETITION_SIGNERS = cite(
  'S.C. Code § 7-11-70',
  CODE_T7C11,
  "A candidate's nominating petition for any office in this State shall contain the signatures of at least five percent of the qualified registered electors of the geographical area of the office for which he offers as a candidate; provided, that no petition candidate is required to furnish the signatures of more than ten thousand qualified registered electors for any office.",
);
const PETITION_FILED_WITH = cite(
  'S.C. Code § 7-11-70',
  CODE_T7C11,
  'The petition must be certified to the State Election Commission in the case of national, state, circuit, and multicounty district offices;',
);
const SEC_CANDIDATES = 'https://scvotes.gov/candidates/';
const PETITION_NO_FEE = cite(
  'South Carolina Election Commission, Candidates',
  SEC_CANDIDATES,
  'Generally, there are no filing fees for petition candidates. However, it is possible for a local jurisdiction, such as a municipality, to require a filing fee in addition to a petition.',
);
const PETITION_LEGISLATIVE_WHERE = cite(
  'South Carolina Election Commission, Candidates',
  SEC_CANDIDATES,
  'All petition candidates for State Senate, State House of Representatives, and Solicitor file with the State Election Commission, regardless of whether they are multi-county or not.',
);
const WITHDRAWAL = cite(
  'S.C. Code § 7-13-390',
  CODE_T7C13,
  'After the proper officer, board of voter registration and elections or other authority has been notified of the nomination, as hereinbefore specified, of any candidate for office, he shall not withdraw such nomination unless upon the written request of the candidate so nominated made at least thirty days before the day of election.',
);
const PRIMARY_CANVASS = cite(
  'S.C. Code § 7-17-510',
  CODE_T7C17,
  "The Board of State Canvassers shall convene a meeting scheduled through the office of the State Election Commission and shall canvass the vote and declare the results of the primaries and the runoffs no later than twelve o'clock noon on the Saturday next following the primary in the State for state offices, federal offices, and offices involving more than one county.",
);
const GENERAL_CANVASS = cite(
  'S.C. Code § 7-17-220',
  CODE_T7C17,
  'the Board of State Canvassers shall convene a meeting scheduled through the office of the Election Commission within ten days after any general election for the purpose of canvassing the vote for all officers voted for at such election',
);
const GENERAL_CANVASS_DAYS = 10;
const RUNOFF_DAYS = 14;
const PETITION_PERCENT = 5;
const FEE_PERCENT_PER_TERM_YEAR = 1;
const PRIMARY_MONTH = 6;
const PRIMARY_WEEK = 2;
const PETITION_MONTH = 7;
const PETITION_DAY = 15;

/** The legislative office types: their districts file where the candidate lives (§ 7-11-15(A)(2)). */
const LEGISLATIVE: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

const pad = (n: number) => String(n).padStart(2, '0');
const onDay = (year: number, month: number, day: number): IsoDate =>
  `${String(year)}-${pad(month)}-${pad(day)}`;

function isWeekend(date: IsoDate): boolean {
  const weekday = weekdayOf(date);
  return weekday === SATURDAY || weekday === SUNDAY;
}

/** A date the statute moves only off a Saturday or Sunday, to the next business day. */
function offWeekend(date: IsoDate, holidays: StateHolidays): IsoDate {
  return isWeekend(date) ? roll(date, 'next_business_day', holidays(yearOf(date))) : date;
}

/** Each party's primary, each party's second primary two weeks later, then the general. */
function evenYearContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = nthWeekdayOfMonth(year, PRIMARY_MONTH, TUESDAY, PRIMARY_WEEK);
  const party = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    SC_PRIMARY_PARTIES.map((name): ContestOut => ({
      date,
      kind,
      party: name,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...party(primary, 'primary', PRIMARY_DAY),
    ...party(addDays(primary, RUNOFF_DAYS), 'primary_runoff', SECOND_PRIMARY),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function officersYear(year: number): boolean {
  return (year - OFFICERS_FROM) % OFFICERS_EVERY === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case SC_STATE_FEDERAL:
      return evenYearContests(year);
    case SC_STATE_OFFICERS:
      return officersYear(year) ? evenYearContests(year) : [];
    case SC_LIEUTENANT_GOVERNOR:
      assertServed(year);
      return officersYear(year)
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: JOINT_ELECTION,
              electsOutright: false,
            },
          ]
        : [];
    case SC_SENATE:
      return (year - SENATE_FIRST) % SENATE_EVERY === 0 ? evenYearContests(year) : [];
    default:
      return [];
  }
}

function fee(office: OfficeRef, citation: Citation): Computed<FeeRule> | null {
  // One percent of the salary for the whole term: the term's years in percent of a year's pay.
  if (
    office.termYears === null ||
    !Number.isSafeInteger(office.termYears) ||
    office.termYears <= 0
  ) {
    return null;
  }
  return {
    value: {
      kind: 'percent_of_annual_pay',
      percent: FEE_PERCENT_PER_TERM_YEAR * office.termYears,
      minimumCents: 10_000,
    },
    citation,
  };
}

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  hour: Citation,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: { value: NOON, citation: hour },
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

function partyPrimaryTrack(office: OfficeRef, c: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(c.date);
  const period = selectVersion(PERIODS, c.date);
  const opening = onDay(year, period.opens.month, period.opens.day);
  const closing = onDay(year, period.closes.month, period.closes.day);
  const legislative = LEGISLATIVE.has(office.officeTypeId);
  return {
    ...emptyTrack(
      'party_primary',
      { value: offWeekend(closing, holidays), citation: period.citation },
      period.citation,
    ),
    opensOn: {
      value: period.opens.rolls ? offWeekend(opening, holidays) : opening,
      citation: period.citation,
    },
    fee: fee(office, period.fee),
    signatures: { value: { kind: 'none' }, citation: period.citation },
    whereToFile: legislative
      ? {
          value:
            'The State Election Commission, or the county board of voter registration and elections in the county of the candidate’s residence',
          citation: period.legislativeOffice,
        }
      : { value: 'The State Election Commission', citation: period.statewideOffice },
  };
}

function petitionTrack(office: OfficeRef, c: ContestRef): TrackOut {
  const nominal = onDay(yearOf(c.date), PETITION_MONTH, PETITION_DAY);
  const weekday = weekdayOf(nominal);
  // Saturday or Sunday: the following Monday.
  const due =
    weekday === SATURDAY ? addDays(nominal, 2) : weekday === SUNDAY ? addDays(nominal, 1) : nominal;
  const legislative = LEGISLATIVE.has(office.officeTypeId);
  // A legislative district's five percent never reaches the ten-thousand cap; a statewide or
  // congressional office's can, and a percentage alone would overstate it.
  const signatures: Computed<SignatureRule> | null = legislative
    ? {
        value: { kind: 'percent_of_registered', percent: PETITION_PERCENT },
        citation: PETITION_SIGNERS,
      }
    : null;
  return {
    ...emptyTrack('independent', { value: due, citation: PETITION_DUE }, PETITION_DUE),
    petitionDue: { value: due, citation: PETITION_DUE },
    fee: { value: { kind: 'none' }, citation: PETITION_NO_FEE },
    signatures,
    whereToFile: legislative
      ? { value: 'The State Election Commission', citation: PETITION_LEGISLATIVE_WHERE }
      : { value: 'The State Election Commission', citation: PETITION_FILED_WITH },
    withdrawalDeadline: { value: addDays(c.date, -30), citation: WITHDRAWAL },
  };
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== SC_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  switch (c.kind) {
    case 'primary':
      return [partyPrimaryTrack(office, c, holidays)];
    case 'general':
      return [petitionTrack(office, c)];
    case 'primary_runoff':
    case 'general_runoff':
      // A second primary is a contest, never a filing (D-322).
      return [];
    case 'retention':
    case 'special':
      return [];
  }
}

function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule !== SC_STATE_FEDERAL &&
    office.schedule !== SC_STATE_OFFICERS &&
    office.schedule !== SC_LIEUTENANT_GOVERNOR &&
    office.schedule !== SC_SENATE
  ) {
    return null;
  }
  switch (c.kind) {
    case 'primary':
    case 'primary_runoff': {
      // The Saturday next following the contest.
      const toSaturday = (SATURDAY - weekdayOf(c.date) + 7) % 7 || 7;
      return { value: addDays(c.date, toSaturday), citation: PRIMARY_CANVASS };
    }
    case 'general':
      return { value: addDays(c.date, GENERAL_CANVASS_DAYS), citation: GENERAL_CANVASS };
    case 'general_runoff':
    case 'retention':
    case 'special':
      return null;
  }
}

/** The run-plan template of a party candidate or a petition candidate. */
const COMMITTEE_RULE = {
  quote:
    'a candidate or committee required to file a statement of organization pursuant to Section 8-13-1304(A) must file an initial certified campaign report within ten days of these initial receipts or expenditures.',
  sourceUrl: CODE_T8C13,
  ruleCitation: 'S.C. Code § 8-13-1308(A)',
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

function plan(congressionalFiling: Citation | null, certification: boolean): RunPlanTemplate {
  const declaration = congressionalFiling && {
    quote: congressionalFiling.quote,
    sourceUrl: congressionalFiling.sourceUrl,
    ruleCitation: congressionalFiling.citation,
  };
  // An optional party charge is separate from the statutory filing fee.
  const partyCharge = certification
    ? {
        quote:
          'Political parties may charge a certification fee of up to one hundred dollars to candidates seeking nomination for a general election.',
        sourceUrl: CODE_T7C11,
        ruleCitation: 'S.C. Code § 7-11-15(C)',
      }
    : null;
  return {
    state: STATE,
    validFrom: certification ? ACT_137_FROM : SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      // The report is due ten days after the first five hundred dollars, a date no filing anchors.
      ...(congressionalFiling
        ? []
        : [step('register_committee', 'always', null, ['finance_registration'], COMMITTEE_RULE)]),
      step('pay_filing_fee', 'fee', 'closes_on', [], partyCharge),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    // No section read states a notarization fee, a required paid notice or childcare spending.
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
  if (on < SERVED_FROM) return null;
  if ((CONGRESSIONAL_OFFICES as readonly string[]).includes(officeTypeId)) {
    // A petition nominee does not file the party pledge.
    if (kind !== 'party_primary') return null;
    return plan(selectVersion(PERIODS, on).statewideOffice, on >= ACT_137_FROM);
  }
  if (
    !(SC_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent')
  )
    return null;
  return plan(null, kind === 'party_primary' && on >= ACT_137_FROM);
}

export const scStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [SC_STATE_FEDERAL, SC_STATE_OFFICERS, SC_LIEUTENANT_GOVERNOR, SC_SENATE],
  trackSets: [SC_PARTISAN, SC_RUNNING_MATE],
  runPlanOfficeTypes: [...SC_STATEWIDE_RUN_PLAN_TYPES, ...CONGRESSIONAL_OFFICES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan,
};

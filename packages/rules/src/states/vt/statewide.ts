// Vermont's statewide family part (D-950): the August primary and the November general of the
// statewide officers, both chambers and the federal offices; the primary petition, the independent
// candidate's statement of nomination and the write-in registration; certification; the member-
// elected pension trustees, whose elections the boards set; and the run plans of the family's
// office types. A last filing day on a Saturday, Sunday or legal holiday moves to the next day that
// is none of them (17 V.S.A. § 2103(13), D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'VT';

/** The August primary and the November general of even years. */
export const VT_PRIMARY_GENERAL = 'vt_primary_general';
/** The tracks of an office nominated at the primary or by statement of nomination. */
export const VT_PARTISAN = 'vt_partisan';
/** The member-elected pension trustees: the boards set the elections, so no contest and no track. */
export const VT_PENSION_BOARD = 'vt_pension_board';

/** The office types whose run plan this part answers. */
export const VT_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

const CHAPTER_41 = 'https://legislature.vermont.gov/statutes/fullchapter/17/041';
const CHAPTER_49 = 'https://legislature.vermont.gov/statutes/fullchapter/17/049';
const CHAPTER_51 = 'https://legislature.vermont.gov/statutes/fullchapter/17/051';
const CHAPTER_61 = 'https://legislature.vermont.gov/statutes/fullchapter/17/061';

/** The sections cited here serve the elections of 2020 and later. */
const SERVED_FROM: IsoDate = '2020-01-01';
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
/** The write-in registration applies from 2025, No. 70's effective day. */
export const WRITE_IN_FROM: IsoDate = '2025-06-25';

function title17(url: string, citation: string, quote: string, validFrom = SERVED_FROM): Citation {
  return { citation: `17 V.S.A. § ${citation}`, sourceUrl: url, quote, validFrom, validTo: null };
}

const PRIMARY_DAY = title17(
  CHAPTER_49,
  '2351',
  'A primary election shall be held on the second Tuesday in August in each even-numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election',
);
const GENERAL_DAY = title17(
  CHAPTER_41,
  '2103(15)',
  '“General election” means the election held on the first Tuesday after the first Monday in November, in even-numbered years.',
);
/** The filing-day rule of the election code. */
export const FILING_DAY_RULE = title17(
  CHAPTER_41,
  '2103(13)',
  'If the last day for filing petitions, consent forms, or other documents or reports falls on a Saturday, Sunday, or legal holiday, then the deadline shall be extended to 5:00 p.m. on the next day that is not a Saturday, Sunday, or legal holiday.',
);
const PRIMARY_PETITION = title17(
  CHAPTER_49,
  '2356(a)',
  'Primary petitions for major party candidates shall be filed not earlier than the fourth Monday in April and not later than 5:00 p.m. on the fourth Thursday after the first Monday in May preceding the primary election prescribed by section 2351 of this chapter',
);
const PRIMARY_PETITION_NO_FEE = title17(
  CHAPTER_49,
  '2353(a)',
  'The name of any person shall be printed upon the primary ballot as a candidate for nomination by any major political party for the office indicated, if a petition containing the requisite number of signatures made by registered voters, in substantially the following form, is filed with the proper official, together with the person’s written consent to having his or her name printed on the ballot',
);
const PRIMARY_PETITION_PLACE = title17(
  CHAPTER_49,
  '2357(a)',
  'Primary petitions and consent forms shall be filed as follows: (1) For State and congressional officers, with the Secretary of State; (2) For county officers with the county clerk; (3) For State Senator, with the senatorial district clerk; (4) For Representative to the General Assembly, with the representative district clerk.',
);
const STATEMENT_OF_NOMINATION = title17(
  CHAPTER_49,
  '2402(d)(1)(C)',
  'in the case of any other independent candidate, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the Thursday preceding the primary election prescribed by section 2351 of this chapter',
);
const STATEMENT_PLACE = title17(
  CHAPTER_49,
  '2401(a)',
  'A person may be nominated and have the person’s name printed on the general election ballot for any office by filing a consent similar in form to the consent prescribed by section 2361 of this title and a statement of nomination with the Secretary of State.',
);
const WITHDRAWAL = title17(
  CHAPTER_49,
  '2412(a)(1)',
  'A candidate who has been validly nominated by one of the methods prescribed in this chapter shall have a right to withdraw his or her candidacy up until 5:00 p.m. on the tenth day following the primary',
);
const PRIMARY_WRITE_IN = title17(
  CHAPTER_49,
  '2370(a)(1)',
  'In order to have votes listed for a write-in candidate under section 2587 of this title, not later than 5:00 p.m. on the Thursday preceding the primary election, a write-in candidate for the General Assembly, any State office, or any federal office shall complete a form of the Secretary of State’s design affirming that the candidate wants to have received votes listed under subdivision 2587(e)(3) of this title.',
  WRITE_IN_FROM,
);
const GENERAL_WRITE_IN = title17(
  CHAPTER_51,
  '2472(b)(5)(A)',
  'In order to have votes listed for a write-in candidate under section 2587 of this title, not later than 5:00 p.m. on the Thursday preceding the election, a write-in candidate for the General Assembly, any State office, or any federal office shall complete a form of the Secretary of State’s design affirming that the candidate wants to have received votes listed under subdivision 2587(e)(3) of this title.',
  WRITE_IN_FROM,
);
const PRIMARY_CANVASS_STATE = title17(
  CHAPTER_49,
  '2368(1)',
  'The canvassing committee for State and national offices and statewide public questions shall meet at 10:00 a.m. one week after the day of the election.',
);
const PRIMARY_CANVASS_SENATE = title17(
  CHAPTER_49,
  '2368(2)',
  'The canvassing committee for county offices, countywide public questions, and State Senator shall meet at 10:00 a.m. on the third day following the election.',
);
const GENERAL_CANVASS = title17(
  CHAPTER_51,
  '2592(g)',
  'In the case of general or special elections, each canvassing committee shall meet at 10:00 a.m. one week after the day of the election and proceed to canvass the votes',
);

const PRIMARY_SIGNATURES = (paragraph: string, quote: string): Citation =>
  title17(CHAPTER_49, `2355(${paragraph})`, quote);
const STATEMENT_SIGNATURES = (paragraph: string, quote: string): Citation =>
  title17(CHAPTER_49, `2402(b)(1)(${paragraph})`, quote);

type Signatures = { readonly count: number; readonly citation: Citation };

const STATE_AND_CONGRESS: Signatures = {
  count: 500,
  citation: PRIMARY_SIGNATURES('1', 'for State and congressional officers, 500;'),
};
const STATE_SENATOR: Signatures = {
  count: 100,
  citation: PRIMARY_SIGNATURES('2', 'for county officers or State senator, 100; and'),
};
const REPRESENTATIVE: Signatures = {
  count: 50,
  citation: PRIMARY_SIGNATURES('3', 'for Representative to the General Assembly, 50.'),
};
const STATEMENT_STATE_AND_CONGRESS: Signatures = {
  count: 500,
  citation: STATEMENT_SIGNATURES('B', 'for State and congressional offices, 500;'),
};
const STATEMENT_SENATOR: Signatures = {
  count: 100,
  citation: STATEMENT_SIGNATURES('C', 'for county officers or State Senators, 100;'),
};
const STATEMENT_REPRESENTATIVE: Signatures = {
  count: 50,
  citation: STATEMENT_SIGNATURES('D', 'for Representative to the General Assembly, 50;'),
};

/** The kind of office a filing rule distinguishes: State or congressional, Senator, Representative. */
type Level = 'state' | 'senate' | 'house';

function levelOf(office: OfficeRef): Level {
  if (office.officeTypeId === 'state-senate') {
    return 'senate';
  }
  return office.officeTypeId === 'state-house' ? 'house' : 'state';
}

const PRIMARY_SIGNATURES_BY_LEVEL: Readonly<Record<Level, Signatures>> = {
  state: STATE_AND_CONGRESS,
  senate: STATE_SENATOR,
  house: REPRESENTATIVE,
};
const STATEMENT_SIGNATURES_BY_LEVEL: Readonly<Record<Level, Signatures>> = {
  state: STATEMENT_STATE_AND_CONGRESS,
  senate: STATEMENT_SENATOR,
  house: STATEMENT_REPRESENTATIVE,
};
const PRIMARY_FILING_OFFICE: Readonly<Record<Level, string>> = {
  state: 'Secretary of State',
  senate: 'Senatorial district clerk',
  house: 'Representative district clerk',
};

/**
 * The major parties of each primary: the Democratic, Progressive and Republican parties, as the
 * Secretary of State's 2024 primary announcement and its parties page (2026) list them.
 */
const MAJOR_PARTIES: readonly string[] = ['democratic', 'progressive', 'republican'];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${VT_PRIMARY_GENERAL} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The second Tuesday in August. */
export function vtPrimaryDate(year: number): IsoDate {
  assertServed(year);
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** The fourth Monday in April: the first day of filing for both routes. */
function fourthMondayInApril(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, MONDAY, 4);
}

/** The fourth Thursday after the first Monday in May. */
function primaryPetitionDay(year: number): IsoDate {
  return addDays(firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), THURSDAY), 21);
}

/** The Thursday preceding an election held on a Tuesday. */
function thursdayBefore(election: IsoDate): IsoDate {
  return daysBefore(election, 5);
}

function primaryGeneralContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primaries: ContestOut[] = MAJOR_PARTIES.map((party) => ({
    date: vtPrimaryDate(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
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

/** A last filing day, moved off a Saturday, Sunday or legal holiday (17 V.S.A. § 2103(13)). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FIVE_PM = '17:00';

function signatures(table: Readonly<Record<Level, Signatures>>, office: OfficeRef) {
  const row = table[levelOf(office)];
  const rule: SignatureRule = { kind: 'fixed', count: row.count };
  return computed(rule, row.citation);
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, closesOn.citation),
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

const WRITE_IN_OFFICE = 'The town clerks of the district, or the Secretary of State electronically';

/** The write-in registration of a primary or a general from 25 June 2025. */
function writeIn(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.date < WRITE_IN_FROM) {
    return [];
  }
  const citation = contest.kind === 'primary' ? PRIMARY_WRITE_IN : GENERAL_WRITE_IN;
  return [
    track('write_in', lastDay(thursdayBefore(contest.date), holidays, citation), {
      fee: computed({ kind: 'none' }, citation),
      signatures: computed({ kind: 'none' }, citation),
      whereToFile: computed(WRITE_IN_OFFICE, citation),
    }),
  ];
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind === 'primary') {
    const closes = lastDay(primaryPetitionDay(year), holidays, PRIMARY_PETITION);
    return [
      track('party_primary', closes, {
        opensOn: computed(fourthMondayInApril(year), PRIMARY_PETITION),
        petitionDue: closes,
        fee: computed({ kind: 'none' }, PRIMARY_PETITION_NO_FEE),
        signatures: signatures(PRIMARY_SIGNATURES_BY_LEVEL, office),
        whereToFile: computed(PRIMARY_FILING_OFFICE[levelOf(office)], PRIMARY_PETITION_PLACE),
      }),
      ...writeIn(contest, holidays),
    ];
  }
  if (contest.kind === 'general') {
    const primary = vtPrimaryDate(year);
    const closes = lastDay(thursdayBefore(primary), holidays, STATEMENT_OF_NOMINATION);
    return [
      track('independent', closes, {
        opensOn: computed(fourthMondayInApril(year), STATEMENT_OF_NOMINATION),
        petitionDue: closes,
        fee: computed({ kind: 'none' }, STATEMENT_PLACE),
        signatures: signatures(STATEMENT_SIGNATURES_BY_LEVEL, office),
        whereToFile: computed('Secretary of State', STATEMENT_PLACE),
        withdrawalDeadline: lastDay(addDays(primary, 10), holidays, WITHDRAWAL),
      }),
      ...writeIn(contest, holidays),
    ];
  }
  return [];
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== VT_PRIMARY_GENERAL) {
    return null;
  }
  if (contest.kind === 'general') {
    return computed(addDays(contest.date, 7), GENERAL_CANVASS);
  }
  if (contest.kind !== 'primary') {
    return null;
  }
  const level = levelOf(office);
  if (level === 'senate') {
    return computed(addDays(contest.date, 3), PRIMARY_CANVASS_SENATE);
  }
  // A Representative's primary canvass is the day after or the third day after, by whether the
  // district is one town or several, which the office ref does not say.
  return level === 'state' ? computed(addDays(contest.date, 7), PRIMARY_CANVASS_STATE) : null;
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'Each candidate who files a consent to the printing of the candidate’s name on the ballot, as provided in section 2361, 2370, 2385, or 2402 of this title, shall register with the Secretary of State prior to filing the consent',
  sourceUrl: CHAPTER_61,
  ruleCitation: '17 V.S.A. § 2921(a)(1)',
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
    // Registration comes before the consent is filed, so by the day the filing closes.
    step('register_committee', 'always', 'closes_on', ['finance_registration'], REGISTRATION),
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
    !VT_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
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

export const vtStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [VT_PRIMARY_GENERAL, VT_PENSION_BOARD],
  trackSets: [VT_PARTISAN, VT_PENSION_BOARD],
  runPlanOfficeTypes: VT_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    office.schedule === VT_PRIMARY_GENERAL ? primaryGeneralContests(year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === VT_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

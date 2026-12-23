// Arizona's statewide family part (PIPE-rules-api; D-950, D-951): the executive officers, the State
// Mine Inspector, the Corporation Commission, both houses of the Legislature and the federal
// offices. The primary (A.R.S. 16-201, with the dates Laws 2024, ch. 1 and Laws 2026, ch. 1 set)
// and general (16-211) elections; the party candidate's nomination paper and petitions
// (16-311(A), 16-314(A)), the nomination other than by primary (16-341(C)) and the write-in
// nomination paper (16-312(B)); the canvass (16-648(A)); and the run plan. The holidays are
// those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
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
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'AZ';
const AZLEG = 'https://www.azleg.gov';

/** A section of the Arizona Revised Statutes as the Legislature publishes it. */
function arsUrl(title: number, section: string): string {
  return `${AZLEG}/ars/${String(title)}/${section}.htm`;
}

/** Laws 2019, chapter 246 (SB 1154), which set the primary on the first Tuesday in August. */
export const LAWS_2019_CH_246 = `${AZLEG}/legtext/54leg/1R/laws/0246.htm`;
/** Laws 2021, chapter 318 (HB 2181), the write-in text in force to 2025. */
export const LAWS_2021_CH_318 = `${AZLEG}/legtext/55leg/1R/laws/0318.htm`;
/** Laws 2024, chapter 1 (HB 2785), which set the 2024 primary on 30 July 2024. */
export const LAWS_2024_CH_1 = `${AZLEG}/legtext/56leg/2R/laws/0001.htm`;

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/**
 * The Governor, Lieutenant Governor, Secretary of State, Attorney General, State Treasurer and State
 * Mine Inspector, elected at the general election every fourth year from 1970.
 */
export const AZ_STATE_EXECUTIVE = 'az_state_executive';
/** The Corporation Commission, five commissioners on staggered four-year terms. */
export const AZ_CORP_COMM = 'az_corp_comm';
/** The senators and representatives of the Legislature. */
export const AZ_LEGISLATURE = 'az_legislature';
/** The United States Senators and Representatives. */
export const AZ_FEDERAL = 'az_federal';
/**
 * A partisan office's tracks: the party candidate's nomination paper and petition
 * (`party_primary`), the nomination other than by primary (`independent`) and the write-in
 * nomination paper.
 */
export const AZ_PARTISAN = 'az_partisan';

const SCHEDULES: readonly string[] = [AZ_STATE_EXECUTIVE, AZ_CORP_COMM, AZ_LEGISLATURE, AZ_FEDERAL];

/** The first contest year the part serves: the earliest fixtured contest year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function ars(
  title: number,
  section: string,
  subsection: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `A.R.S. ${section}${subsection}`,
    sourceUrl: arsUrl(title, (section.split('-')[1] ?? '').padStart(5, '0')),
    quote,
    validFrom,
    validTo,
  };
}

function law(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days.

/** Laws 2026, ch. 1 (HB 2022) amended 16-201 as an emergency measure, approved 6 February 2026. */
const PRIMARY_JULY_FROM: IsoDate = '2026-02-06';

const PRIMARY_AUGUST = law(
  'A.R.S. 16-201 (Laws 2019, ch. 246, sec. 2)',
  LAWS_2019_CH_246,
  'A primary election shall be held On the first Tuesday in August in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  SERVED_FROM,
  '2026-02-05',
);
const PRIMARY_2024 = law(
  'Laws 2024, ch. 1, sec. 20',
  LAWS_2024_CH_1,
  'Notwithstanding section 16-204, Arizona Revised Statutes, as amended by this act, and any other law, the 2024 primary election shall be held on July 30, 2024.',
  '2024-02-09',
  '2024-12-31',
);
const PRIMARY_JULY = ars(
  16,
  '16-201',
  '',
  'A primary election shall be held on the second to last Tuesday in July in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  PRIMARY_JULY_FROM,
);

const GENERAL_DAY = ars(
  16,
  '16-211',
  '',
  'On the first Tuesday after the first Monday in November of every even-numbered year, a general election shall be held for the election of representatives in Congress, members of the legislature, and state, county and precinct officers whose terms expire at the end of the year in which the election is being held or in the following year.',
  SERVED_FROM,
);

/**
 * The primary of `year` with the text that dates it: the second to last Tuesday in July from 2026
 * (16-201 as Laws 2026, ch. 1 amended it), 30 July 2024 (Laws 2024, ch. 1, sec. 20), and otherwise
 * the first Tuesday in August (16-201 as Laws 2019, ch. 246 amended it).
 */
export function azPrimary(year: number): Computed<IsoDate> {
  if (year >= 2026) {
    const lastTuesday = nthWeekdayOfMonth(year, 7, TUESDAY, -1);
    return computed(daysBefore(lastTuesday, 7), PRIMARY_JULY);
  }
  if (year === 2024) {
    return computed('2024-07-30', PRIMARY_2024);
  }
  return computed(nthWeekdayOfMonth(year, 8, TUESDAY, 1), PRIMARY_AUGUST);
}

/**
 * The parties holding a primary. The Citizens Clean Elections Commission's 2024 and 2026 primary
 * guides list the Democratic, Green, Libertarian, No Labels and Republican ballots; no list of the
 * 2022 primary's parties was read, so 2022 carries the Democratic and Republican ballots only.
 */
const PRIMARY_PARTIES: readonly Versioned<readonly string[]>[] = [
  { validFrom: SERVED_FROM, validTo: '2023-12-31', rule: ['democratic', 'republican'] },
  {
    validFrom: '2024-01-01',
    validTo: null,
    rule: ['democratic', 'green', 'libertarian', 'no_labels', 'republican'],
  },
];

function partyPrimaries(year: number): readonly ContestOut[] {
  const primary = azPrimary(year);
  return selectVersion(PRIMARY_PARTIES, primary.value).map((party) => ({
    date: primary.value,
    kind: 'primary',
    party,
    dateCitation: primary.citation,
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

function partisanContests(year: number): readonly ContestOut[] {
  return [...partyPrimaries(year), general(year)];
}

/**
 * The executive officers hold office for four years from the first Monday of January 1971, after
 * the general election of 1970 (Ariz. Const. art. 5, sec. 1(A)), so they are elected in 1970 and
 * each fourth year after: 2022, 2026 and so on. The Mine Inspector's four-year terms run from the
 * general election of 1994 (art. 19): the same years.
 */
const isExecutiveYear = (year: number): boolean => mod(year - 2026, 4) === 0;

/**
 * The Lieutenant Governor, an office first filled at the 2026 general election, is named by the
 * governor nominee and elected on the governor's ticket (Ariz. Const. art. 5, sec. 1(C)); a
 * candidate for governor by nomination petition names the running mate too (16-341(L)).
 */
const RUNNING_MATE_KEY = 'lieutenant-governor';
const FIRST_RUNNING_MATE_YEAR = 2026;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case AZ_STATE_EXECUTIVE:
      if (!isExecutiveYear(year)) {
        return [];
      }
      if (office.templateKey === RUNNING_MATE_KEY) {
        return year >= FIRST_RUNNING_MATE_YEAR ? [general(year)] : [];
      }
      return partisanContests(year);
    case AZ_CORP_COMM:
      // Five commissioners on four-year terms (art. 15, sec. 1(B)) in two groups, one elected
      // every even year; the seats up come from the office's stagger (PIPE-expand step 10).
      return isEven(year) ? partisanContests(year) : [];
    case AZ_LEGISLATURE:
      // Two-year terms (art. 4, pt. 2, sec. 21): both houses every even year (16-211).
      return isEven(year) ? partisanContests(year) : [];
    case AZ_FEDERAL:
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Days and business days (1-243, 1-303).

/** The holidays of the date's year with the years around it, so a roll finds them all. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter((y) => y >= 2021 && y <= LAST_SERVED_YEAR);
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/** The next business day on or after `date` (1-303). */
function nextBusinessDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function blankTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The party candidate's nomination paper and petition (16-311(A), 16-314(A)).

const PARTY_WINDOW = ars(
  16,
  '16-311',
  '(A)',
  "Any person desiring to become a candidate at a primary election for a political party and to have the person's name printed on the official ballot shall be a qualified elector of the party and, not less than one hundred twenty nor more than one hundred fifty days before the primary election, shall sign and cause to be filed a nomination paper",
  SERVED_FROM,
);
const STATE_FILING_HOUR = ars(
  16,
  '16-311',
  '(E)',
  'The nomination paper of a candidate for the office of United States senator or representative in Congress, for the office of presidential elector or for a state office, including a member of the legislature, or for any other office for which the electors of the entire state or a subdivision of the state greater than a county are entitled to vote, shall be filed with the secretary of state not later than 5:00 p.m. on the last date for filing.',
  SERVED_FROM,
);
// The independent petition goes to the primary filing officer (§ 16-341(C));
// write-ins follow § 16-311 (§ 16-312(C)). Cite the subsection that names
// the actual recipient, without transferring the party filing hour.
function stateFiler(office: OfficeRef): boolean {
  return (
    office.jurisdictionKind === 'state' &&
    SCHEDULES.includes(office.schedule) &&
    (AZ_STATEWIDE_RUN_PLAN_TYPES.includes(office.officeTypeId) ||
      office.officeTypeId === 'us-house' ||
      office.officeTypeId === 'us-senate')
  );
}

function destination(
  office: OfficeRef,
  via: '16-341(C)' | '16-312(C)' | null,
): Computed<string> | null {
  if (!stateFiler(office)) return null;
  const citation =
    via === null
      ? STATE_FILING_HOUR
      : { ...STATE_FILING_HOUR, citation: `A.R.S. 16-311(E) via ${via}` };
  return computed('the secretary of state', citation);
}

const PETITION_WITH_PAPER = ars(
  16,
  '16-314',
  '(A)',
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
  SERVED_FROM,
);

type Window = { readonly opens: IsoDate; readonly closes: IsoDate };

/**
 * The 150th to the 120th day before the primary. The 150th day before a Tuesday is a Saturday; the
 * newest published calendar (2026) gives the first day as the next business day (D-962), as the
 * 2022 calendar did; the 2024 calendar printed the Saturday. The 120th day is a Monday, kept on the
 * next business day when it is a holiday (1-303).
 */
function primaryWindow(year: number, holidays: StateHolidays): Window {
  const primary = azPrimary(year).value;
  return {
    opens: nextBusinessDay(daysBefore(primary, 150), holidays),
    closes: nextBusinessDay(daysBefore(primary, 120), holidays),
  };
}

/**
 * One `party_primary` track: the nomination paper and the nomination petition are filed together
 * with the Secretary of State by 5:00 p.m. on the last day (16-311(A), (E); 16-314(A)). The
 * signature count is a share of the qualified signers of the state or district (16-322), which
 * `SignatureRule` cannot state, so it is null; no filing fee is charged.
 */
function partyPrimary(ctx: FilingContext): TrackOut {
  const window = primaryWindow(yearOf(ctx.contest.date), ctx.holidays);
  const closes = computed(window.closes, PARTY_WINDOW);
  return {
    ...blankTrack('party_primary', closes),
    whereToFile: destination(ctx.office, null),
    opensOn: computed(window.opens, PARTY_WINDOW),
    closesTime: computed('17:00', STATE_FILING_HOUR),
    petitionDue: computed(window.closes, PETITION_WITH_PAPER),
    signatures: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The nomination other than by primary (16-341(C)).

const INDEPENDENT_WINDOW = ars(
  16,
  '16-341',
  '(C)',
  'Except for candidates for the office of presidential elector filed pursuant to this section, the petition shall be filed not less than one hundred twenty days nor more than one hundred fifty days before the primary election.',
  SERVED_FROM,
);

/**
 * The candidate who is not a member of a recognized party files the nomination petition for the
 * general election ballot in the primary's window (16-341(C)); the section states no hour. The
 * count is three percent of the voters who are not members of a recognized party (16-341(E)),
 * which `SignatureRule` cannot state.
 */
function independent(ctx: FilingContext): TrackOut {
  const window = primaryWindow(yearOf(ctx.contest.date), ctx.holidays);
  const closes = computed(window.closes, INDEPENDENT_WINDOW);
  return {
    ...blankTrack('independent', closes),
    whereToFile: destination(ctx.office, '16-341(C)'),
    opensOn: computed(window.opens, INDEPENDENT_WINDOW),
    petitionDue: closes,
    signatures: null,
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in nomination paper (16-312(B)).

type WriteInRule = { readonly days: number; readonly citation: Citation };

/** Laws 2025, ch. 18 (SB 1153), approved 31 March 2025, moved the last day to the sixtieth. */
const WRITE_IN_SIXTY_FROM: IsoDate = '2025-03-31';

const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2025-03-30',
    rule: {
      days: 40,
      citation: law(
        'A.R.S. 16-312(B) (Laws 2021, ch. 318, sec. 1)',
        LAWS_2021_CH_318,
        'A write-in candidate shall file the nomination paper not later than 5:00 p.m. on the fortieth day before the election, except that:',
        SERVED_FROM,
        '2025-03-30',
      ),
    },
  },
  {
    validFrom: WRITE_IN_SIXTY_FROM,
    validTo: null,
    rule: {
      days: 60,
      citation: ars(
        16,
        '16-312',
        '(B)',
        'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the sixtieth day before the election, except that:',
        WRITE_IN_SIXTY_FROM,
      ),
    },
  },
];

/** The fortieth (to 2025) or sixtieth day before the contest, by 5:00 p.m. (16-312(B)). */
function writeIn(ctx: FilingContext): TrackOut {
  const rule = selectVersion(WRITE_IN, ctx.contest.date);
  const closes = computed(
    nextBusinessDay(daysBefore(ctx.contest.date, rule.days), ctx.holidays),
    rule.citation,
  );
  return {
    ...blankTrack('write_in', closes),
    // § 16-312(B), ordinary state filings. The Secretary's 2026 guide
    // (https://azsos.gov/elections/candidates/candidate-filing) distinguishes
    // the Saturday online opening from Monday counter service. Older text
    // in this family's version table proves only the close.
    opensOn:
      stateFiler(ctx.office) && ctx.contest.date >= '2026-01-01'
        ? computed(daysBefore(ctx.contest.date, 150), rule.citation)
        : null,
    closesTime: computed('17:00', rule.citation),
    signatures: computed({ kind: 'none' }, rule.citation),
    whereToFile: destination(ctx.office, '16-312(C)'),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== AZ_PARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  // The running mate files nothing of its own: the governor nominee names it (art. 5, sec. 1(C)).
  if (ctx.office.templateKey === RUNNING_MATE_KEY) {
    return [];
  }
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx), writeIn(ctx)];
    case 'general':
      return [independent(ctx), writeIn(ctx)];
    // No runoff is held: the person with the most votes is nominated (16-645(A)) or elected
    // (art. 5, sec. 1(B); 16-650); special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the Secretary of State canvasses the offices filed with that office on the
// third Monday following the general election (16-648(A) as Laws 2024, ch. 1 amended it, from
// 9 February 2024). The primary's canvass is due "on or before" a day (16-645(B)), which fixes no
// day, so none is given.

const CANVASS_FROM: IsoDate = '2024-02-09';
const CANVASS = ars(
  16,
  '16-648',
  '(A)',
  'On the third Monday following a general election, the secretary of state, in the presence of the governor and the attorney general, shall canvass all offices for which the nominees filed nominating petitions and papers with the secretary of state pursuant to section 16-311, subsection E.',
  CANVASS_FROM,
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general' || contest.date < CANVASS_FROM) {
    return null;
  }
  return computed(addDays(firstWeekdayAfter(contest.date, MONDAY), 14), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// election code's words where a step needs them. No committee step: the registration sections
// were not read for this part.

/** The office types of this family whose run plan the part answers. */
export const AZ_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'utility-commission',
  'state-senate',
  'state-house',
];

/** The day the primary date the plans follow came into force (16-201, Laws 2026, ch. 1). */
const RUN_PLAN_FROM: IsoDate = PRIMARY_JULY_FROM;

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const ELIGIBLE: Note = {
  quote:
    'Every person elected or appointed to any elective office of trust or profit under the authority of the state, or any political division or any municipality thereof, shall be a qualified elector of the political division or municipality in which such person shall be elected.',
  sourceUrl: `${AZLEG}/const/7/15.htm`,
  ruleCitation: 'Ariz. Const. art. 7, sec. 15',
};
const OTHER_THAN_PRIMARY = note(
  ars(
    16,
    '16-341',
    '(A)',
    'Any qualified elector who is not a registered member of a political party that is recognized pursuant to this title may be nominated as a candidate for public office otherwise than by primary election or by party committee pursuant to this section.',
    SERVED_FROM,
  ),
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function azRunPlan(track: TrackKind | null): RunPlanTemplate {
  const independentFiler = track === 'independent';
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        independentFiler ? OTHER_THAN_PRIMARY : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(independentFiler ? INDEPENDENT_WINDOW : PETITION_WITH_PAPER),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No notary or paid notice cost is stated by a section read here.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!AZ_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  return azRunPlan(track);
}

// ---------------------------------------------------------------------------------------------
// The part.

export const azStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: SCHEDULES,
  trackSets: [AZ_PARTISAN],
  runPlanOfficeTypes: AZ_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

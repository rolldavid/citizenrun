// Wyoming's counties family part (PIPE-rules-api; D-950): the board of county commissioners, elected
// in part at every general election (W.S. 22-2-105(a)(ii), 18-3-501), and the county officers
// elected with the governor in 1974 and every fourth year after (22-2-105(a)(ii)): the clerk,
// treasurer, assessor, sheriff, coroner, clerk of the district court and the county and
// prosecuting attorney or the district attorney. Each is nominated at the August primary by an
// application filed with the county clerk (22-5-206(b), 22-5-209) or by an independent petition
// (22-5-301 to 22-5-307), and the county canvass certifies the vote (22-16-103(c)(i)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATE = 'WY';
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The board of county commissioners: members at every general election. */
export const WY_COUNTY_COMMISSION = 'wy_county_commission';
/** The county officers of 22-2-105(a)(ii): 1974 and every fourth year after. */
export const WY_COUNTY_OFFICERS = 'wy_county_officers';
/** A party's primary by application for nomination; the independent petition. */
export const WY_COUNTY_PARTISAN = 'wy_county_partisan';

const OWN_SCHEDULES: readonly string[] = [WY_COUNTY_COMMISSION, WY_COUNTY_OFFICERS];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves; the texts quoted stood then. */
const TEXT_FROM: IsoDate = '2022-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no county rules for ${String(year)}`);
  }
}

function statute(section: string, quote: string): Citation {
  return {
    citation: `W.S. ${section}`,
    sourceUrl: TITLE_22,
    quote,
    validFrom: TEXT_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days (22-2-104) and years (22-2-105).

const PRIMARY_DAY = statute(
  '22-2-104(b)',
  '(b) A primary election shall be held at the regular polling places for each precinct on the first Tuesday after the third Monday in August in general election years for the nomination of candidates for partisan and nonpartisan offices to be filled at the succeeding general election and for the election of major party precinct committeemen and committeewomen.',
);
// A general's date is 22-2-104(a)'s (the Tuesday next following the first Monday in November of
// each even-numbered year); its citation is the section that elects the office at it.
const COMMISSIONERS_EACH_GENERAL = statute(
  '22-2-105(a)(ii)',
  'At every general election there shall be elected the necessary member or members of the Wyoming senate and county commissioners.',
);
const OFFICERS_EVERY_FOURTH = statute(
  '22-2-105(a)(ii)',
  '(ii) Four Year Term. - At the general election in 1974 and in every fourth (4th) year thereafter, there shall be elected the following officers: one (1) governor, one (1) secretary of state, one (1) state treasurer, one (1) state auditor, one (1) superintendent of public instruction, county clerks, county treasurers, county assessors, county coroners, county and prosecuting attorneys, district attorneys, sheriffs, clerks of the district court.',
);

/** The first Tuesday after the third Monday in August (22-2-104(b)). */
export function wyCountyPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 3), TUESDAY);
}

/** The Tuesday next following the first Monday in November (22-2-104(a)). */
export function wyCountyGeneralDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

/**
 * The major parties whose primary ballots each primary had: the Secretary of State's "Total Ballots
 * Cast" summaries of the 2022, 2024 and 2026 primaries count Republican and Democratic ballots.
 * From 2027 the Secretary of State's list of political parties names the Republican, Democratic
 * and Constitution parties as major parties, and every major party takes part in the primary
 * (22-5-202).
 */
const PUBLISHED_PRIMARY_PARTIES = ['democratic', 'republican'] as const;
const CURRENT_MAJOR_PARTIES = ['constitution', 'democratic', 'republican'] as const;
const LAST_PUBLISHED_PRIMARY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return year <= LAST_PUBLISHED_PRIMARY_YEAR ? PUBLISHED_PRIMARY_PARTIES : CURRENT_MAJOR_PARTIES;
}

/** Each major party's primary and the general (D-322); the plurality elects (22-2-117(a)). */
function partisanContests(year: number, general: Citation): readonly ContestOut[] {
  const primary = wyCountyPrimaryDay(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: wyCountyGeneralDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

const OFFICERS_FIRST_YEAR = 1974;
const OFFICERS_TERM = 4;

/**
 * The commission's contests are every general election's (22-2-105(a)(ii)); which seats are up
 * comes from the template: the statute's three-member board elects two in 1978 and every fourth
 * year and one in 1980 and every fourth year (18-3-501(a), the entry's stagger groups), and a
 * five-member board's split is the county's (18-3-501(b), the entry's `elected_in_part`).
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isEven(year)) {
    return [];
  }
  switch (office.schedule) {
    case WY_COUNTY_COMMISSION:
      return partisanContests(year, COMMISSIONERS_EACH_GENERAL);
    case WY_COUNTY_OFFICERS:
      return mod(year - OFFICERS_FIRST_YEAR, OFFICERS_TERM) === 0
        ? partisanContests(year, OFFICERS_EVERY_FOURTH)
        : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (22-2-110, 22-5-204 to 22-5-209, 22-5-301 to 22-5-307).

const WINDOW = statute(
  '22-5-209',
  'An application for nomination shall be filed not more than ninety-six (96) days and not later than eighty-one (81) days next preceding the primary election.',
);
/** The application's window in days before the primary: always a Thursday and a Friday. */
const OPENS_DAYS = 96;
const CLOSES_DAYS = 81;

const INDEPENDENT_DUE = statute(
  '22-5-307',
  'Petitions filed with the secretary of state and with the county clerk shall be filed not less than seventy (70) days before a general election.',
);
/**
 * 22-2-110(b)(ii): '"Not less than" is computed by counting the prescribed number of days and adding
 * one (1) additional day to the computed time.' Seventy days plus one before the general.
 */
const INDEPENDENT_DAYS = 71;
const PETITION_CIRCULATION = statute(
  '22-5-305(a)',
  '(a) A petition shall be circulated for signatures only during the calendar year in which the election for the office sought is to be held.',
);

const WHERE_TO_FILE = statute(
  '22-5-206(b)',
  '(b) Applications for other offices that are to appear on the ballot in the county, including district attorneys, shall be filed in the office of the county clerk of the county in which the person filing for nomination resides.',
);
const INDEPENDENT_WHERE = statute(
  '22-5-306(a)',
  '(a) Petitions for nomination of independent candidates shall be filed in the office prescribed for nomination by primary election for such office.',
);
const COUNTY_FEE = statute(
  '22-5-208(a)(i)',
  '(i) One hundred dollars ($100.00) for the offices of state senator, state representative, district attorney and for the offices to be voted for by electors wholly within a county;',
);
const INDEPENDENT_FEE = statute(
  '22-5-306(b)',
  '(b) Petitions must be accompanied by the same fee required for the same office of candidates seeking nomination by primary election. A petition not accompanied by the fee is not valid.',
);

const COUNTY_CLERK = 'the county clerk';

type FilingContext = {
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

/**
 * 22-2-110(a): the first day of a period that falls on a Saturday, Sunday or full legal holiday
 * moves to the preceding day that is none of them; the last day to the next.
 */
function firstDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'previous_business_day', calendarAround(date, holidays));
}
function lastDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

const fee = (citation: Citation): Computed<FeeRule> =>
  computed({ kind: 'fixed', cents: 10_000 }, citation);

/** A party candidate's application for nomination at the primary (22-5-204, 22-5-209). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const primary = ctx.contest.date;
  return {
    track: 'party_primary',
    opensOn: computed(firstDay(daysBefore(primary, OPENS_DAYS), ctx.holidays), WINDOW),
    closesOn: computed(lastDay(daysBefore(primary, CLOSES_DAYS), ctx.holidays), WINDOW),
    closesTime: computed('17:00', {
      citation: 'Wyoming Secretary of State, 2025-2026 Election Calendar (W.S. 22-5-209)',
      sourceUrl: 'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf',
      quote:
        'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
      validFrom: TEXT_FROM,
      validTo: null,
    }),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(COUNTY_FEE),
    signatures: computed({ kind: 'none' }, WINDOW),
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, WHERE_TO_FILE),
    // 22-5-220 lets a candidate withdraw before the primary and fixes no day of its own.
    withdrawalDeadline: null,
  };
}

/**
 * An independent candidate's petition (22-5-301 to 22-5-307): circulated from January 1 of the
 * election year and filed with the county clerk not less than seventy days before the general.
 * A countywide office's signatures are 2% of the county's last vote for representative in
 * Congress (22-5-304(b)), a base the signature rule cannot state, so they are not given.
 */
function independent(ctx: FilingContext): TrackOut {
  const general = ctx.contest.date;
  const year = yearOf(general);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(
      lastDay(daysBefore(general, INDEPENDENT_DAYS), ctx.holidays),
      INDEPENDENT_DUE,
    ),
    closesTime: null,
    petitionOpens: computed(`${String(year)}-01-01`, PETITION_CIRCULATION),
    petitionDue: null,
    fee: fee(INDEPENDENT_FEE),
    signatures: null,
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, INDEPENDENT_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, ctx: FilingContext): readonly TrackOut[] {
  if (office.trackSet !== WY_COUNTY_PARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      return [partyPrimary(ctx)];
    case 'general':
      return [independent(ctx)];
    // A write-in files nothing before the election (22-16-106); no runoff exists (22-2-117(a));
    // special elections are never generated.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the county canvassing board meets "no later than the first Friday
// following the election" (22-16-103(c)(i)). The 2022 calendar dates the general's county abstracts
// Friday 11 November 2022, Veterans Day, so the day is not moved.

const COUNTY_CANVASS = statute(
  '22-16-103(c)(i)',
  'The board shall meet at a time and place designated by the county clerk, but no later than the first Friday following the election;',
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  return computed(firstWeekdayAfter(contest.date, FRIDAY), COUNTY_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order, with the campaign
// committee's statement of formation after the declaration. An independent's petition is filed with
// the county clerk on the petition's last day (22-5-307), so the signatures step anchors there.

/** The office types of this family whose run plan the part answers. */
export const WY_COUNTY_RUN_PLAN_TYPES: readonly string[] = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'sheriff',
  'district-attorney',
  'county-row-other',
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = TEXT_FROM;

const COMMITTEE = statute(
  '22-25-101(b)',
  "(b) A political action committee and a candidate's campaign committee, except those formed under federal law, shall file a statement of formation within ten (10) days after formation.",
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
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(INDEPENDENT_DUE)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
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
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !WY_COUNTY_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return PLANNED_TRACKS.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part. The officers' salaries are set by each board within the statute's bounds
// (18-3-107(a)), so the template's county_pay is `local` and the part gives no countyPay.

export const wyCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: OWN_SCHEDULES,
  trackSets: [WY_COUNTY_PARTISAN],
  runPlanOfficeTypes: WY_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, { contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

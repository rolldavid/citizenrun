// Wyoming's statewide family part (PIPE-rules-api; D-950): the Governor, the Secretary of State, the
// State Auditor and the State Treasurer, the Legislature and the members of Congress. The primary and
// general elections (W.S. 22-2-104), the four-year officers' years (22-2-105), the Senate's odd and
// even groups (Wyo. Const. art. 3, § 2; 28-2-117), the application for nomination of 22-5-204 with
// its window (22-5-209) and fee (22-5-208), the independent petition of 22-5-301 to 22-5-307, the
// computation of time of 22-2-110 and the run plans. The holidays are those of `holidays.ts`, which
// the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { wyStateCertification } from '../statutory-certification.ts';
import {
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'WY';
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor, Secretary of State, State Auditor and State Treasurer: four-year terms. */
export const WY_STATEWIDE = 'wy_statewide';
/** The Senate, by its odd and even groups. */
export const WY_SENATE = 'wy_senate';
/** The House of Representatives: every even year. */
export const WY_HOUSE = 'wy_house';
/** The August primary and the November general of every even year: the members of Congress. */
export const WY_PRIMARY_GENERAL = 'wy_primary_general';

/** A party's primary by application for nomination; the independent petition. */
export const WY_PARTISAN = 'wy_partisan';

const OWN_SCHEDULES: readonly string[] = [WY_STATEWIDE, WY_SENATE, WY_HOUSE, WY_PRIMARY_GENERAL];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves; the texts quoted stood then. */
const TEXT_FROM: IsoDate = '2020-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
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
// Election days (22-2-104).

const PRIMARY_DAY = statute(
  '22-2-104(b)',
  '(b) A primary election shall be held at the regular polling places for each precinct on the first Tuesday after the third Monday in August in general election years for the nomination of candidates for partisan and nonpartisan offices to be filled at the succeeding general election and for the election of major party precinct committeemen and committeewomen.',
);
const GENERAL_DAY = statute(
  '22-2-104(a)',
  '(a) A general election shall be held for all the precincts of this state on the Tuesday next following the first Monday in November of each even-numbered year.',
);

/** The first Tuesday after the third Monday in August (22-2-104(b)). */
export function wyPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 3), TUESDAY);
}

/** The Tuesday next following the first Monday in November (22-2-104(a)). */
export function wyGeneralDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

/**
 * The major parties whose primary ballots each primary had. The Secretary of State's "Total Ballots
 * Cast" summaries of the 2020, 2022, 2024 and 2026 primaries count Republican and Democratic
 * ballots. From 2027 the Secretary of State's list of political parties
 * (sos.wyo.gov/Elections/PoliticalPartyInfo.aspx) names the Republican,
 * Democratic and Constitution parties as major parties, and every major party takes part in the
 * primary (22-5-202): "Major political parties shall participate in the primary election and each
 * shall have a separate party ballot."
 */
const PUBLISHED_PRIMARY_PARTIES = ['democratic', 'republican'] as const;
const CURRENT_MAJOR_PARTIES = ['constitution', 'democratic', 'republican'] as const;
const LAST_PUBLISHED_PRIMARY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return year <= LAST_PUBLISHED_PRIMARY_YEAR ? PUBLISHED_PRIMARY_PARTIES : CURRENT_MAJOR_PARTIES;
}

/** Each major party's primary and the general (D-322); the plurality elects (22-2-117(a)). */
function partisanContests(year: number): readonly ContestOut[] {
  const primary = wyPrimaryDay(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: wyGeneralDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** 22-2-105(a)(ii): "At the general election in 1974 and in every fourth (4th) year thereafter". */
const STATEWIDE_FIRST_YEAR = 1974;
const STATEWIDE_TERM = 4;

/**
 * The Senate's groups (Wyo. Const. art. 3, § 2: four-year terms in two classes). W.S. 28-2-117(b):
 * the odd-numbered districts were elected "for a term of four (4) years at the 2022 general
 * election" (group A) and the even-numbered districts "at the 2024 general election" (group B).
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);
const SENATE_TERM = 4;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isEven(year)) {
    return [];
  }
  switch (office.schedule) {
    case WY_STATEWIDE:
      return mod(year - STATEWIDE_FIRST_YEAR, STATEWIDE_TERM) === 0 ? partisanContests(year) : [];
    case WY_SENATE: {
      const first =
        office.staggerGroup === null ? undefined : SENATE_GROUP_FIRST_YEAR.get(office.staggerGroup);
      return first !== undefined && mod(year - first, SENATE_TERM) === 0
        ? partisanContests(year)
        : [];
    }
    case WY_HOUSE:
    case WY_PRIMARY_GENERAL:
      // 22-2-105(a)(i): the House and the representative in Congress at every general election; a
      // United States Senate class's years come from its stagger (22-2-105(a)(iii)).
      return partisanContests(year);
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
const DISTRICT_SIGNATURES = statute(
  '22-5-304(c)',
  '(c) For a district partisan election, a petition shall be signed by registered electors, resident in the district and eligible to vote for the petitioner, numbering not less than two percent (2%) of the total number of votes cast for the office in that particular district in the last general election.',
);

const WHERE_TO_FILE = statute(
  '22-5-206(a)',
  '(a) Nomination applications for United States senators and representatives in congress, state offices, members of the legislature, circuit court judges, and state district court judges shall be filed in the office of the secretary of state.',
);
const INDEPENDENT_WHERE = statute(
  '22-5-306(a)',
  '(a) Petitions for nomination of independent candidates shall be filed in the office prescribed for nomination by primary election for such office.',
);

const LEGISLATIVE_FEE = statute(
  '22-5-208(a)(i)',
  '(i) One hundred dollars ($100.00) for the offices of state senator, state representative, district attorney and for the offices to be voted for by electors wholly within a county;',
);
const STATEWIDE_FEE = statute(
  '22-5-208(a)(ii)',
  '(ii) Three hundred dollars ($300.00) for offices to be voted for by electors of the entire state except as provided in paragraph (iii) of this subsection;',
);
const FEDERAL_FEE = statute(
  '22-5-208(a)(iii)',
  '(iii) Seven hundred fifty dollars ($750.00) for any federal office voted for by electors of the entire state.',
);

const LEGISLATIVE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);
const FEDERAL_TYPES: ReadonlySet<string> = new Set(['us-house', 'us-senate']);

type FilingContext = {
  readonly office: OfficeRef;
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

const CALENDAR_2026 = 'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf';
const PRIMARY_CLOSES_TIME: Citation = {
  citation: 'Wyoming Secretary of State, 2025-2026 Election Calendar (W.S. 22-5-209)',
  sourceUrl: CALENDAR_2026,
  quote:
    'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
  validFrom: TEXT_FROM,
  validTo: null,
};
const US_HOUSE_SIGNATURES = statute(
  '22-5-304(a)',
  '(a) For a statewide partisan office, a petition shall be signed by registered electors, resident in the state and eligible to vote for the petitioner, numbering not less than two percent (2%) of the total number of votes cast for representative in congress in the last general election for the entire state.',
);
/** The filing fee of 22-5-208(a); the independent petition carries the same fee (22-5-306(b)). */
function fee(office: OfficeRef): Computed<FeeRule> {
  if (LEGISLATIVE_TYPES.has(office.officeTypeId)) {
    return computed({ kind: 'fixed', cents: 10_000 }, LEGISLATIVE_FEE);
  }
  if (FEDERAL_TYPES.has(office.officeTypeId)) {
    return computed({ kind: 'fixed', cents: 75_000 }, FEDERAL_FEE);
  }
  return computed({ kind: 'fixed', cents: 30_000 }, STATEWIDE_FEE);
}

/** A party candidate's application for nomination at the primary (22-5-204, 22-5-209). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const primary = ctx.contest.date;
  return {
    track: 'party_primary',
    opensOn: computed(firstDay(daysBefore(primary, OPENS_DAYS), ctx.holidays), WINDOW),
    closesOn: computed(lastDay(daysBefore(primary, CLOSES_DAYS), ctx.holidays), WINDOW),
    closesTime: computed('17:00', PRIMARY_CLOSES_TIME),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(ctx.office),
    signatures: computed({ kind: 'none' }, WINDOW),
    alternatives: [],
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    // 22-5-220 lets a candidate withdraw before the primary and fixes no day of its own.
    withdrawalDeadline: null,
  };
}

/**
 * An independent candidate's petition (22-5-301 to 22-5-307): circulated from January 1 of the
 * election year and filed not less than seventy days before the general. A district office's
 * signatures are 2% of the last vote for the office in the district (22-5-304(c)); a statewide
 * office's count is 2% of the vote for representative in Congress (22-5-304(a)), a base the
 * signature rule cannot state, so it is not given.
 */
function independent(ctx: FilingContext): TrackOut {
  const general = ctx.contest.date;
  const year = yearOf(general);
  const signatures: Computed<SignatureRule> | null = LEGISLATIVE_TYPES.has(ctx.office.officeTypeId)
    ? computed(
        { kind: 'percent_of_votes', percent: 2, base: 'last_same_office' },
        DISTRICT_SIGNATURES,
      )
    : ctx.office.officeTypeId === 'us-house'
      ? computed(
          { kind: 'percent_of_votes', percent: 2, base: 'last_same_office' },
          US_HOUSE_SIGNATURES,
        )
      : null;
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
    fee: fee(ctx.office),
    signatures,
    alternatives: [],
    whereToFile: computed('the Secretary of State', INDEPENDENT_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  if (ctx.office.trackSet !== WY_PARTISAN) {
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
// Certification (D-322). The state canvassing board "shall meet no later than the second Wednesday
// following the election" and "at the time and place set by the secretary of state" (22-16-118),
// so no day is fixed: none is given.

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  return wyStateCertification(contest);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order, with the campaign
// committee's statement of formation after the declaration. An independent's petition is filed with
// its application on the petition's last day (22-5-307), so the signatures step anchors there.

/** The office types of this family whose run plan the part answers. */
export const WY_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'secretary-of-state',
  'statewide-executive-other',
  'state-treasurer',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2020-01-01';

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
      step('file_paperwork', 'always', 'closes_on', [], null),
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
  if (on < RUN_PLAN_FROM || !WY_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return PLANNED_TRACKS.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const wyStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [WY_PARTISAN],
  runPlanOfficeTypes: WY_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

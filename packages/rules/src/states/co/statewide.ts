// Colorado's statewide family part (PIPE-rules-api; D-950, D-951): the executive officers, both
// chambers of the General Assembly, the federal offices and the member-elected trustees of the
// Public Employees' Retirement Association. The primary (C.R.S. 1-4-101(1)) and general (1-4-201)
// elections; the one party_primary track carries the petition route (1-4-801(5)(a)) beside the
// assembly route (1-4-102, 1-4-601), as PIPE-rules-api's "Nomination by caucus, assembly or
// convention" writes it; the unaffiliated candidate's petition (1-4-802(1)(d)(I), (1)(f)(I)); the
// write-in affidavit (1-4-1102(1)); the computation of time of 1-1-106(4) and (5); and the run
// plan. The holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Roll, Versioned } from '../../dates.ts';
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
import { withPartisanOffice } from './filing-office.ts';

const STATE = 'CO';

/** The Colorado Revised Statutes 2026 as the Office of Legislative Legal Services publishes them. */
export const CO_TITLE_1 = 'https://olls.info/crs/crs2026-title-01.pdf';
/** The Elbert County Elections Office's 2022 candidate packet, which prints the 2022 dates and sections. */
export const ELBERT_2022_PACKET =
  'https://elbertcounty-co.gov/DocumentCenter/View/1723/2022-Elbert-County-Candidate-Packet-PDF';
/** The Secretary of State's 2024 election calendar, as the Fremont County Clerk and Recorder posts it. */
export const SOS_2024_CALENDAR =
  'https://fremontcountyco.gov/files/clerk-and-recorder/2024electioncalendar.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** Governor, Lieutenant Governor, Secretary of State, State Treasurer and Attorney General. */
export const CO_STATE_EXECUTIVE = 'co_state_executive';
/** The senators and representatives of the General Assembly. */
export const CO_LEGISLATURE = 'co_legislature';
/** The United States Senators and Representatives. */
export const CO_FEDERAL = 'co_federal';
/** The member-elected trustees of the Public Employees' Retirement Association's board. */
export const CO_PENSION_BOARD = 'co_pension_board';
/**
 * A partisan office's tracks: the major party candidate's petition (one `party_primary` track,
 * beside the assembly route), the unaffiliated candidate's petition (`independent`) and the
 * write-in affidavit.
 */
export const CO_MAJOR_PARTY = 'co_major_party';
/** The PERA trustees: elections the board sets, with no filing the code states. */
export const CO_PENSION_TRUSTEE = 'co_pension_trustee';

const PARTISAN_SCHEDULES: readonly string[] = [CO_STATE_EXECUTIVE, CO_LEGISLATURE, CO_FEDERAL];
const OWN_SCHEDULES: readonly string[] = [...PARTISAN_SCHEDULES, CO_PENSION_BOARD];

/** The first contest year the part serves: the earliest fixtured contest year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function crs(
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `C.R.S. ${section}`, sourceUrl: CO_TITLE_1, quote, validFrom, validTo };
}

function published(
  section: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return { citation: `C.R.S. ${section}`, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function versions<T>(
  ...windows: readonly (readonly [IsoDate, IsoDate | null, T])[]
): Versioned<T>[] {
  return windows.map(([validFrom, validTo, rule]) => ({ validFrom, validTo, rule }));
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = crs(
  '1-4-101(1)',
  'Except as provided in section 1-4-104.5, a primary election shall be held on the last Tuesday in June of even-numbered years to nominate candidates of political parties to be voted for at the succeeding general election.',
  SERVED_FROM,
);

const GENERAL_DAY = crs(
  '1-4-201',
  'A general election shall be held in all precincts in this state on the Tuesday succeeding the first Monday of November in every even-numbered year.',
  SERVED_FROM,
);

/** The last Tuesday in June (1-4-101(1)). */
export function coPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, -1);
}

/**
 * The parties holding a primary. Only a major political party (1-1-104(22)) nominates by primary,
 * except a minor party that chooses to (1-4-101(1), 1-4-1304(1.5)): the major parties every year,
 * and from 2026 the minor parties the Secretary of State's 2026 official primary candidate list
 * names (Libertarian Party, Unity Party). No list of an earlier year's minor-party primaries was
 * read, so earlier years carry the major parties only.
 */
const PRIMARY_PARTIES: readonly Versioned<readonly string[]>[] = versions(
  [SERVED_FROM, '2025-12-31', ['democratic', 'republican']],
  ['2026-01-01', null, ['democratic', 'libertarian', 'republican', 'unity']],
);

function partyPrimaries(year: number): readonly ContestOut[] {
  const date = coPrimaryDay(year);
  return selectVersion(PRIMARY_PARTIES, date).map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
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
 * The executive officers' terms commence in January 1967 and each fourth year after (Colo. Const.
 * art. IV, sec. 1(1)), so they are chosen at the general elections of 1966 and each four years
 * after (art. IV, sec. 3): 2026, 2030 and so on.
 */
const isExecutiveYear = (year: number): boolean => mod(year - 2026, 4) === 0;

/**
 * The Lieutenant Governor is chosen jointly with the Governor (Colo. Const. art. IV, sec. 3) and
 * a major party's nominee is named by its candidate for governor, not at the primary
 * (1-4-101(3), 1-4-502(3)(a)).
 */
const RUNNING_MATE_KEY = 'lieutenant-governor';

/**
 * The Senate's groups as the template's district groups name them: the districts of group A at the
 * 2026 general election (the Secretary of State's 2026 offices up for election, four-year terms),
 * the other districts (group B) at the 2024 general election, each for four years (Colo. Const.
 * art. V, sec. 3(1)).
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2026],
  ['B', 2024],
]);
const SENATE_TERM = 4;

function legislatureContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  // The House every even year (Colo. Const. art. V, sec. 3(1)); a senator's group gives the year,
  // and with no group the office's stagger decides (PIPE-expand step 8).
  const group = office.officeTypeId === 'state-senate' ? office.staggerGroup : null;
  if (group === null) {
    return partisanContests(year);
  }
  const first = SENATE_GROUP_FIRST_YEAR.get(group);
  return first !== undefined && mod(year - first, SENATE_TERM) === 0 ? partisanContests(year) : [];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case CO_STATE_EXECUTIVE:
      if (!isExecutiveYear(year)) {
        return [];
      }
      return office.templateKey === RUNNING_MATE_KEY ? [general(year)] : partisanContests(year);
    case CO_LEGISLATURE:
      return legislatureContests(office, year);
    case CO_FEDERAL:
      // The Senators and the Representatives at the general election; a Senate class's years
      // come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    case CO_PENSION_BOARD:
      // 24-51-203(2)(a): "The board shall set the time and manner for the elections of trustees".
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Days and business days (1-1-106).

/** The holidays of the date's year with the years around it, so a roll finds them all. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * 1-1-106(4): a period whose last day is a Saturday, Sunday or legal holiday, for a filing during
 * business hours, extends to the next day that is none of them. 1-1-106(5): a period counted as
 * "no later than" or "at least" a number of days before an election ends on the prior such day.
 */
function rolled(date: IsoDate, rule: Roll, holidays: StateHolidays): IsoDate {
  return roll(date, rule, calendarAround(date, holidays));
}

/** The first business day in January: the first day of the year that is not a weekend or holiday. */
function firstBusinessDayOfJanuary(year: number, holidays: StateHolidays): IsoDate {
  return rolled(`${String(year)}-01-01`, 'next_business_day', holidays);
}

// ---------------------------------------------------------------------------------------------
// The major party candidate's petition (1-4-801(5)(a)).

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

type PetitionWindow = {
  readonly opens: Computed<IsoDate>;
  readonly due: Computed<IsoDate>;
};

type PetitionRule = (year: number, holidays: StateHolidays) => PetitionWindow;

/** The 2021 text of 1-4-801(5)(a) (SB 21-250), in force until HB 24-1067 took effect on 7 August 2024. */
const PETITION_2021_TO = '2024-08-06';
const OPENS_2021 = published(
  '1-4-801(5)(a)',
  ELBERT_2022_PACKET,
  'Party petitions shall not be circulated nor any signatures be obtained prior to the third Tuesday in January.',
  SERVED_FROM,
  PETITION_2021_TO,
);
const DUE_2021 = published(
  '1-4-801(5)(a)',
  ELBERT_2022_PACKET,
  'Petitions must be filed no later than the close of business on the third Tuesday in March.',
  SERVED_FROM,
  PETITION_2021_TO,
);
/** The text of 1-4-801(5)(a) as HB 24-1067 amended it, effective 7 August 2024. */
const PETITION_2024_FROM = '2024-08-07';
const OPENS_2024 = crs(
  '1-4-801(5)(a)',
  'Party petitions shall not be circulated nor any signatures be obtained prior to the first business day in January.',
  PETITION_2024_FROM,
);
const DUE_2024 = crs(
  '1-4-801(5)(a)',
  'Petitions must be filed no later than the close of business on the third Tuesday in March, or on the seventy-fifth day after the first business day in January, whichever is later.',
  PETITION_2024_FROM,
);

/** To 6 August 2024: the third Tuesday in January to the third Tuesday in March. */
const PETITION_RULE_2021: PetitionRule = (year) => ({
  opens: computed(nthWeekdayOfMonth(year, 1, TUESDAY, 3), OPENS_2021),
  due: computed(nthWeekdayOfMonth(year, 3, TUESDAY, 3), DUE_2021),
});

/**
 * From 7 August 2024: the first business day in January to the later of the third Tuesday in March
 * and the 75th day after that first business day, extended off a weekend or holiday (1-1-106(4)).
 */
const PETITION_RULE_2024: PetitionRule = (year, holidays) => {
  const first = firstBusinessDayOfJanuary(year, holidays);
  const thirdTuesday = nthWeekdayOfMonth(year, 3, TUESDAY, 3);
  const seventyFifth = addDays(first, 75);
  const later = seventyFifth > thirdTuesday ? seventyFifth : thirdTuesday;
  return {
    opens: computed(first, OPENS_2024),
    due: computed(rolled(later, 'next_business_day', holidays), DUE_2024),
  };
};

const PETITION: readonly Versioned<PetitionRule>[] = versions(
  [SERVED_FROM, PETITION_2021_TO, PETITION_RULE_2021],
  [PETITION_2024_FROM, null, PETITION_RULE_2024],
);

type PartialWhereTrack = Omit<TrackOut, 'whereToFile'>;

function blankTrack(kind: TrackKind, closesOn: Computed<IsoDate>): PartialWhereTrack {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    // Petition/assembly/write-in filing; Colorado charges no statutory filing fee.
    fee: computed({ kind: 'none' }, closesOn.citation),
    signatures: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/**
 * The one `party_primary` track: the petition route's circulation start, filing deadline and due
 * date (1-4-801(5)(a)). The assembly route to the same ballot (1-4-102, 1-4-601) files a
 * designation and acceptance after the party's own assembly, a day no statute fixes; the run plan
 * quotes the section that offers both. A petition's signature count is a share of a district's
 * past votes or a count in each congressional district (1-4-801(2)), which `SignatureRule` cannot
 * state, so it is null.
 */
function partyPrimary(ctx: FilingContext): PartialWhereTrack {
  const year = yearOf(ctx.contest.date);
  const window = selectVersion(PETITION, ctx.contest.date)(year, ctx.holidays);
  return {
    ...blankTrack('party_primary', window.due),
    petitionOpens: window.opens,
    petitionDue: window.due,
  };
}

// ---------------------------------------------------------------------------------------------
// The unaffiliated candidate's petition (1-4-802(1)(d)(I), (1)(f)(I)).

/** SB 24-210 amended (1)(d) and (1)(f), effective 6 June 2024; HB 26-1113 amended (1)(f)(I), effective 1 June 2026. */
const UNAFFILIATED_2024_FROM = '2024-06-06';
const UNAFFILIATED_2026_FROM = '2026-06-01';

const UNAFFILIATED_OPENS: readonly Versioned<Citation>[] = versions(
  [
    SERVED_FROM,
    '2024-06-05',
    published(
      '1-4-802(1)(d)(I)',
      ELBERT_2022_PACKET,
      'May begin circulating petitions May 19, 2022. (173 days before the general election)',
      SERVED_FROM,
      '2024-06-05',
    ),
  ],
  [
    UNAFFILIATED_2024_FROM,
    null,
    crs(
      '1-4-802(1)(d)(I)',
      'No petition to nominate an unaffiliated candidate, except petitions for candidates for vacancies to unexpired terms of representatives in congress, shall be circulated or any signatures obtained thereon earlier than one hundred seventy-three days before the general election.',
      UNAFFILIATED_2024_FROM,
    ),
  ],
);

type UnaffiliatedDue = { readonly citation: Citation; readonly hour: boolean };

const UNAFFILIATED_DUE: readonly Versioned<UnaffiliatedDue>[] = versions(
  [
    SERVED_FROM,
    '2024-06-05',
    {
      hour: false,
      citation: published(
        '1-4-802(1)(f)(I)',
        ELBERT_2022_PACKET,
        'Petitions and Candidate Acceptance forms must be filed with County Clerk and Recorder no later than July 14, 2022. (117 days before the general election)',
        SERVED_FROM,
        '2024-06-05',
      ),
    },
  ],
  [
    UNAFFILIATED_2024_FROM,
    '2026-05-31',
    {
      hour: false,
      citation: published(
        '1-4-802(1)(f)(I)',
        SOS_2024_CALENDAR,
        'Last day to file an unaffiliated candidate nomination petition. (117 days before the 2024 General Election)',
        UNAFFILIATED_2024_FROM,
        '2026-05-31',
      ),
    },
  ],
  [
    UNAFFILIATED_2026_FROM,
    null,
    {
      hour: true,
      citation: crs(
        '1-4-802(1)(f)(I)',
        'Except as provided in subsection (1)(f)(II) of this section, petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election',
        UNAFFILIATED_2026_FROM,
      ),
    },
  ],
);

/**
 * The petition circulates from the 173rd day before the general election and is due on the 117th,
 * the day 1-1-106(5) shortens to the prior business day; a Thursday in every year. A petition for
 * governor names the lieutenant governor beside the governor candidate (1-4-802(1)(b)), so the
 * running mate files on the same petition and days. The count is a share of a district's votes or
 * a count in each congressional district (1-4-802(1)(c)), which `SignatureRule` cannot state.
 */
function unaffiliated(ctx: FilingContext): PartialWhereTrack {
  const opensCitation = selectVersion(UNAFFILIATED_OPENS, ctx.contest.date);
  const due = selectVersion(UNAFFILIATED_DUE, ctx.contest.date);
  const closes = computed(
    rolled(daysBefore(ctx.contest.date, 117), 'previous_business_day', ctx.holidays),
    due.citation,
  );
  return {
    ...blankTrack('independent', closes),
    closesTime: due.hour ? computed('17:00', due.citation) : null,
    petitionOpens: computed(daysBefore(ctx.contest.date, 173), opensCitation),
    petitionDue: closes,
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in candidate's affidavit of intent (1-4-1102(1)).

const WRITE_IN = crs(
  '1-4-1102(1)',
  'the affidavit of intent shall be filed by the close of business on the sixty-seventh day before a primary election and by the close of business on the one hundred tenth day before any other election.',
  SERVED_FROM,
);

/** The 67th day before a primary or the 110th before the general election (1-1-106(5)). */
function writeIn(ctx: FilingContext): PartialWhereTrack {
  const days = ctx.contest.kind === 'primary' ? 67 : 110;
  return {
    ...blankTrack(
      'write_in',
      computed(
        rolled(daysBefore(ctx.contest.date, days), 'previous_business_day', ctx.holidays),
        WRITE_IN,
      ),
    ),
    signatures: computed({ kind: 'none' }, WRITE_IN),
  };
}

function filingTracks(ctx: FilingContext): readonly PartialWhereTrack[] {
  if (ctx.office.trackSet !== CO_MAJOR_PARTY) {
    // CO_PENSION_TRUSTEE: the board sets the elections (24-51-203(2)(a)); no filing is stated.
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.contest.kind) {
    case 'primary':
      // The running mate is never on the primary ballot (1-4-101(3)).
      return ctx.office.templateKey === RUNNING_MATE_KEY ? [] : [partyPrimary(ctx), writeIn(ctx)];
    case 'general':
      return [unaffiliated(ctx), writeIn(ctx)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): 1-10-105(1) has the Secretary of State certify the statewide results
// after the county abstracts and mandatory recounts, on no day the section fixes; verified
// official certification dates are returned where published.

const CO_2026_GENERAL_CERTIFICATION: Citation = {
  citation:
    'Colorado Secretary of State, 2026 General Election Statewide Certification Press Release (November 27, 2026)',
  sourceUrl:
    'https://www.sos.state.co.us/pubs/newsRoom/pressReleases/2026/PR20261127GeneralCertified.html',
  quote:
    'Denver, November 27, 2026 — Secretary of State today certified the statewide 2026 General Election, making the results of the election official and final.',
  validFrom: '2026-11-03',
  validTo: '2026-11-03',
};

export function coStatewideCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (
    contest.date === '2026-11-03' &&
    (contest.kind === 'general' || contest.kind === 'retention')
  ) {
    return computed('2026-11-27', CO_2026_GENERAL_CERTIFICATION);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// Election Code's words where a step needs them. No committee step: the registration section was
// not read for this part.

/** The office types of this family whose run plan the part answers. */
export const CO_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'state-senate',
  'state-house',
];

/** The office type whose every office here (the Lieutenant Governor) is named by the governor candidate. */
const RUNNING_MATE_TYPE = 'statewide-executive-other';

/** The day the last of the quoted texts came into force (1-4-802(1), 1 June 2026). */
const RUN_PLAN_FROM: IsoDate = '2026-06-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string): Note {
  return { quote, sourceUrl: CO_TITLE_1, ruleCitation: `C.R.S. ${section}` };
}

const ELIGIBLE = note(
  '1-4-501(1)',
  'No person except an eligible elector who is at least eighteen years old, unless another age is required by law, is eligible to hold any office in this state.',
);
const ASSEMBLY_OR_PETITION = note(
  '1-4-102',
  'All candidates for nominations to be made at any primary election shall be placed on the primary election ballot either by certificate of designation by assembly or by petition.',
);
const UNAFFILIATED_BALLOT = note(
  '1-4-802(1)',
  'Candidates for partisan public offices to be filled at a general election who do not wish to affiliate with a major political party, and candidates for a congressional vacancy election who do not wish to affiliate with any political party, may be nominated, other than by a primary election or a convention, in the following manner:',
);
const UNAFFILIATED_SIGNATURES = note(
  '1-4-802(1)(f)(I)',
  'Except as provided in subsection (1)(f)(II) of this section, petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election',
);
const RUNNING_MATE = note(
  '1-4-502(3)(a)',
  "The nomination of a major political party for lieutenant governor shall be made by the party's candidate for governor.",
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

function coRunPlan(officeTypeId: string, track: TrackKind | null): RunPlanTemplate {
  const unaffiliatedFiler = track === 'independent';
  const runningMate = officeTypeId === RUNNING_MATE_TYPE && !unaffiliatedFiler;
  const ballotNote = unaffiliatedFiler ? UNAFFILIATED_BALLOT : runningMate ? RUNNING_MATE : null;
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], ballotNote),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        unaffiliatedFiler ? UNAFFILIATED_SIGNATURES : runningMate ? null : ASSEMBLY_OR_PETITION,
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
  if (!CO_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId) || on < RUN_PLAN_FROM) {
    return null;
  }
  // The running mate files no paper for a major party's nomination (1-4-502(3)(a)).
  if (officeTypeId === RUNNING_MATE_TYPE && track === 'party_primary') {
    return null;
  }
  return coRunPlan(officeTypeId, track);
}

// ---------------------------------------------------------------------------------------------
// The part.

export const coStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [CO_MAJOR_PARTY, CO_PENSION_TRUSTEE],
  runPlanOfficeTypes: CO_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    withPartisanOffice(office, contest, filingTracks({ office, contest, holidays })),
  certificationDate: ({ contest }) => coStatewideCertificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};

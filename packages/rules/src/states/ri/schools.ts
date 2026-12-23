// Rhode Island's school and education family part (D-950): the school committees the cities and
// towns elect at the November general election of the even years, with the September party
// primaries where the committee is elected on party tickets; Providence's elected school board
// members, every four years from 2024; the declaration of candidacy in the last Monday, Tuesday and
// Wednesday of June, the nomination papers that follow it and the withdrawal day of a local
// candidate; and the run plans of the school-board office type. A filing deadline on a Saturday,
// Sunday or holiday falls on the next business day (R.I. Gen. Laws § 17-1-7, D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

const STATE = 'RI';

/** A committee elected on party tickets: the September primaries and the November general election of even years. */
export const RI_SCHOOL_COMMITTEE = 'ri_school_committee';
/** A committee elected without party marks: the November general election of even years. */
export const RI_SCHOOL_NONPARTISAN = 'ri_school_nonpartisan';
/** Providence's elected school board members: the general election of 2024 and every fourth year. */
export const RI_SCHOOL_PROVIDENCE = 'ri_school_providence';
/** The declaration and nomination papers for a party primary, or as an independent candidate. */
export const RI_SCHOOL_PARTISAN = 'ri_school_partisan';
/** The declaration and nomination papers of a candidate on a ballot without party marks. */
export const RI_SCHOOL_NONPARTISAN_TRACKS = 'ri_school_nonpartisan';

/** The office types whose run plan this part answers. */
export const RI_SCHOOL_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['school-board'];

const STATUTES = 'https://webserver.rilegislature.gov/Statutes';
const SECTION_16_2_5 = `${STATUTES}/TITLE16/16-2/16-2-5.htm`;
const SECTION_17_14_1 = `${STATUTES}/TITLE17/17-14/17-14-1.htm`;
const SECTION_17_14_4 = `${STATUTES}/TITLE17/17-14/17-14-4.htm`;
const SECTION_17_14_7 = 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-14/17-14-7.htm';
const SECTION_17_14_11 = `${STATUTES}/TITLE17/17-14/17-14-11.htm`;
const SECTION_17_14_13 = `${STATUTES}/TITLE17/17-14/17-14-13.htm`;
const SECTION_17_15_1 = `${STATUTES}/TITLE17/17-15/17-15-1.htm`;
const PROVIDENCE_SCHOOL_BOARD = 'https://providenceri.gov/school-board-election-information/';

/**
 * Texts the part serves from 2022 whose quoted words were in force on this day and are unchanged
 * since; the day each first took effect was not read.
 */
const IN_FORCE_BY: IsoDate = '2021-01-01';
/** P.L. 2019, ch. 202, § 3: the eighth-Tuesday primary takes effect on 1 January 2020. */
const EIGHTH_TUESDAY_FROM: IsoDate = '2020-01-01';
/** P.L. 2026, ch. 13 and 14, effective on passage, 20 April 2026: the Wednesday after Labor Day. */
const LABOR_DAY_RULE_FROM: IsoDate = '2026-04-20';
/** P.L. 2024, ch. 122 and 123: § 17-14-4 as read, effective 1 January 2025. */
const PAPERS_PREPARED_FROM: IsoDate = '2025-01-01';

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** Providence's elected members: the general election of 2024 and every four years after it. */
const PROVIDENCE_FIRST = 2024;

function gl(
  url: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `R.I. Gen. Laws § ${section}`, sourceUrl: url, quote, validFrom, validTo };
}

const EIGHTH_TUESDAY_QUOTE =
  'A primary election for the nomination of candidates for each political party shall be held in each voting district in the manner provided in this chapter on the eighth Tuesday preceding biennial state elections.';

/** The primary: the eighth Tuesday before the general election (§ 17-15-1). */
type PrimaryRule = { readonly laborDayWednesday: boolean; readonly citation: Citation };
const PRIMARY: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: EIGHTH_TUESDAY_FROM,
    validTo: '2026-04-19',
    rule: {
      laborDayWednesday: false,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        EIGHTH_TUESDAY_QUOTE,
        EIGHTH_TUESDAY_FROM,
        '2026-04-19',
      ),
    },
  },
  {
    validFrom: LABOR_DAY_RULE_FROM,
    validTo: null,
    rule: {
      laborDayWednesday: true,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        `${EIGHTH_TUESDAY_QUOTE} Provided, however, that if the eighth Tuesday is the day after Labor Day, then the primary election shall be held on the next day, the Wednesday, and in such occurrence, the dates for the primary candidate nomination, challenge, objection, hearing, withdrawal, vacancy, and certification processes established by §§ 17-14-11, 17-14-12, 17-15-38, and 17-19-7, including any ensuing statutory deadlines tied to those dates, shall be calculated as if the primary election were still held on the Tuesday.`,
        LABOR_DAY_RULE_FROM,
      ),
    },
  },
];

/**
 * § 16-2-5: each class of a committee is filled at the regular meeting for the election of state or
 * city or town officers; the State Board of Elections' 2024 general election results hold every
 * city's and town's committee but Central Falls's (D-330's state default).
 */
const COMMITTEE_ELECTION = gl(
  SECTION_16_2_5,
  '16-2-5',
  'As the office of each class shall become vacant, the vacancy or vacancies shall be filled by the city or town at its regular city or town meeting for the election of state or city or town officers',
  IN_FORCE_BY,
);
const PROVIDENCE_ELECTION: Citation = {
  citation: 'City of Providence, School Board Election Information',
  sourceUrl: PROVIDENCE_SCHOOL_BOARD,
  quote:
    'The elected school board members are Non-Partisan and elected during the General Election on November 5, 2024, and every four (4) years thereafter.',
  validFrom: '2024-01-01',
  validTo: null,
};

const DECLARATION_PERIOD = gl(
  SECTION_17_14_1,
  '17-14-1',
  'During the last consecutive Monday, Tuesday, and Wednesday in June in the even years',
  IN_FORCE_BY,
);
const FOUR_PM = gl(
  SECTION_17_14_1,
  '17-14-1',
  'file a declaration of their candidacy not later than four o’clock (4:00) p.m. of the last day for the filing',
  IN_FORCE_BY,
);
const LOCAL_BOARD_PLACE = gl(
  SECTION_17_14_1,
  '17-14-1',
  'or with the appropriate local board for local officers',
  IN_FORCE_BY,
);
const PAPERS_DUE = gl(
  SECTION_17_14_11,
  '17-14-11(a)',
  'Each nomination paper for party and independent candidates shall be submitted before four o’clock (4:00) p.m. on the sixtieth (60th) day before the primary to the local board of the city or town where the signers appear to be voters',
  EIGHTH_TUESDAY_FROM,
);
const PAPERS_PREPARED = gl(
  SECTION_17_14_4,
  '17-14-4(a)',
  'Upon receipt of the declarations referred to in § 17-14-1, within two (2) business days of the final date for filing endorsements, the secretary of state for statewide candidates and the local board for general assembly and local candidates shall prepare nomination papers for each person who has filed a declaration of candidacy as provided in § 17-14-1.',
  PAPERS_PREPARED_FROM,
);
/** § 17-14-15 sends a withdrawal to § 17-14-13's day for objections. */
const LOCAL_WITHDRAWAL = gl(
  SECTION_17_14_13,
  '17-14-13',
  'All objections shall be filed in the office of the secretary of state or of the local board, as the case may be, by four o’clock (4:00) p.m. on the next business day after the last day fixed for filing nomination papers in the appropriate office as provided in this chapter.',
  IN_FORCE_BY,
);
const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

/**
 * The parties of each primary: the Democratic and Republican parties, the parties whose primaries
 * the State Board of Elections' 2024 statewide primary results hold (as the statewide family reads
 * them).
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number, what: string): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no school ${what} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The eighth Tuesday before the general election: the day the deadlines count from. */
function primaryTuesday(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -56);
}

/**
 * The day of the party primaries of an even year: the eighth Tuesday before the general election
 * or, from P.L. 2026, ch. 13, the next day when that Tuesday is the day after Labor Day.
 */
export function riSchoolPrimaryDate(year: number): Computed<IsoDate> {
  assertServed(year, 'primary');
  const tuesday = primaryTuesday(year);
  const rule = selectVersion(PRIMARY, tuesday);
  const dayAfterLaborDay = addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1);
  const date =
    rule.laborDayWednesday && tuesday === dayAfterLaborDay ? addDays(tuesday, 1) : tuesday;
  return { value: date, citation: rule.citation };
}

function general(year: number, citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    // No section read says the plurality at the general election elects (D-329).
    electsOutright: false,
  };
}

function contests(schedule: string, year: number): readonly ContestOut[] {
  assertServed(year, 'contest');
  if (year % 2 !== 0) {
    return [];
  }
  switch (schedule) {
    case RI_SCHOOL_COMMITTEE: {
      const primary = riSchoolPrimaryDate(year);
      return [
        ...PRIMARY_PARTIES.map((party): ContestOut => ({
          date: primary.value,
          kind: 'primary',
          party,
          dateCitation: primary.citation,
          electsOutright: false,
        })),
        general(year, COMMITTEE_ELECTION),
      ];
    }
    case RI_SCHOOL_NONPARTISAN:
      return [general(year, COMMITTEE_ELECTION)];
    case RI_SCHOOL_PROVIDENCE:
      return year >= PROVIDENCE_FIRST && (year - PROVIDENCE_FIRST) % 4 === 0
        ? [general(year, PROVIDENCE_ELECTION)]
        : [];
    default:
      return [];
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A filing deadline, moved off a Saturday, Sunday or holiday (§ 17-1-7). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

/** The business day `n` business days after `date`. */
function businessDaysAfter(date: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let day = date;
  let left = n;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, holidays(yearOf(day)))) {
      left -= 1;
    }
  }
  return day;
}

/** The declaration period: the last Monday, Tuesday and Wednesday in June that are all in June. */
function declarationPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  const closes = nthWeekdayOfMonth(year, 6, WEDNESDAY, -1);
  return { opens: addDays(closes, -2), closes };
}

const FOUR_PM_TIME = '16:00';

/**
 * The one track of a contest: the June declaration, the nomination papers the local board prepares
 * within two business days of the last day for endorsements (from 2025, § 17-14-4(a) as read) and
 * due on the 60th day before the eighth Tuesday, and the local withdrawal day.
 */
function declarationTrack(kind: TrackKind, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  assertServed(year, 'filing');
  const period = declarationPeriod(year);
  const closes = lastDay(period.closes, holidays, DECLARATION_PERIOD);
  // The deadlines count from the eighth Tuesday even when the primary is held the next day
  // (§ 17-15-1 as P.L. 2026, ch. 13 left it).
  const papersDue = lastDay(addDays(primaryTuesday(year), -60), holidays, PAPERS_DUE);
  // The state committee's endorsements close on the second day after the last declaration day
  // (§ 17-12-4); the city and town committees' the day before it.
  const endorsements = addDays(closes.value, 2);
  const petitionOpens =
    contest.date >= PAPERS_PREPARED_FROM
      ? computed(businessDaysAfter(endorsements, 2, holidays), PAPERS_PREPARED)
      : null;
  return {
    track: kind,
    opensOn: computed(period.opens, DECLARATION_PERIOD),
    closesOn: closes,
    closesTime: computed(FOUR_PM_TIME, FOUR_PM),
    petitionOpens,
    petitionDue: papersDue,
    // Declaration and nomination papers only; chapter 17-14 charges no filing fee.
    fee: computed({ kind: 'none' }, DECLARATION_PERIOD),
    // Generic district entries do not establish a city or a seat-specific count.
    signatures: null,
    alternatives: [],
    whereToFile: computed(LOCAL_BOARD, LOCAL_BOARD_PLACE),
    withdrawalDeadline: computed(businessDaysAfter(papersDue.value, 1, holidays), LOCAL_WITHDRAWAL),
  };
}

function partisanTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.kind === 'primary') {
    return [declarationTrack('party_primary', contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [declarationTrack('independent', contest, holidays)];
  }
  return [];
}

const NEWPORT_SIGNERS = gl(
  SECTION_17_14_7,
  '17-14-7(f)',
  'in the city of Newport, for at-large candidates or candidates for school committee, at least one hundred (100) signatures shall be required',
  IN_FORCE_BY,
);

function nonpartisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contest.kind !== 'general') return [];
  const track = declarationTrack('nonpartisan', contest, holidays);
  if (office.templateKey !== 'newport-school-committee') return [track];
  return [
    { ...track, signatures: computed({ kind: 'fixed' as const, count: 100 }, NEWPORT_SIGNERS) },
  ];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const RUN_PLAN_FROM: IsoDate = PAPERS_PREPARED_FROM;

const PAPERS_FILED_AFTER_DECLARATION: Note = {
  quote: PAPERS_DUE.quote,
  sourceUrl: SECTION_17_14_11,
  ruleCitation: 'R.I. Gen. Laws § 17-14-11(a)',
};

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
  // The declaration closes in June; the nomination papers the local board prepares after it are the
  // last paper filed, with the local board.
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'petition_due', [], PAPERS_FILED_AFTER_DECLARATION),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'nonpartisan'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !RI_SCHOOL_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track === null ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHEDULES: ReadonlySet<string> = new Set([
  RI_SCHOOL_COMMITTEE,
  RI_SCHOOL_NONPARTISAN,
  RI_SCHOOL_PROVIDENCE,
]);

export const riSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [RI_SCHOOL_COMMITTEE, RI_SCHOOL_NONPARTISAN, RI_SCHOOL_PROVIDENCE],
  trackSets: [RI_SCHOOL_PARTISAN, RI_SCHOOL_NONPARTISAN_TRACKS],
  runPlanOfficeTypes: RI_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    SCHEDULES.has(office.schedule) ? contests(office.schedule, year) : [],
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === RI_SCHOOL_PARTISAN) {
      return partisanTracks(contest, holidays);
    }
    if (office.trackSet === RI_SCHOOL_NONPARTISAN_TRACKS) {
      return nonpartisanTracks(office, contest, holidays);
    }
    return [];
  },
  // No section read gives a computable day on which a school committee's result is certified (D-322).
  certificationDate: () => null,
  runPlan,
};

// Utah's school and education boards (D-950, D-951): the local boards of education, elected at
// each regular general election on a nonpartisan ballot with a primary when more than two
// candidates file for a seat (Utah Code 20A-14-202, 20A-14-203, 20A-9-403(3)(f)), and the fifteen
// State Board of Education districts, elected in two groups on a partisan ballot (Utah Code
// 20A-14-101.5, 20A-14-103, 20A-14-104.1). A qualified political party's candidate files one
// declaration and may seek the nomination by convention, by signatures or both (Utah Code
// 20A-9-406(3)); the one `party_primary` track carries the declaration period and the start of the
// signature path. Each rule answers only for contests on or after the day the text it cites took
// effect: an earlier contest gets no track it cannot cite (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  isBusinessDay,
  novemberElectionDay,
  nthWeekdayOfMonth,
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
import { withUtahFilingOfficer } from './filing-officer.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

/** The local boards of education: each regular primary and general (Utah Code 20A-14-202(1)(h)). */
export const UT_SCHOOL_BOARD = 'ut_school_board';
/** A local board candidate's nonpartisan declaration with the county clerk (Utah Code 20A-14-203). */
export const UT_SCHOOL_NONPARTISAN = 'ut_school_nonpartisan';
/** The State Board of Education's schedule and its track set share this id. */
export const UT_SCHOOL_STATE_BOARD = 'ut_school_state_board';

const CODE = 'https://le.utah.gov/xcode/';

function cite(
  citation: string,
  path: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: `${CODE}${path}`, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Election days.

const GENERAL_DAY = cite(
  'Utah Code 20A-1-201(1)',
  'Title20A/Chapter1/C20A-1-S201_2023022720230227.html',
  'A regular general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
  '2023-02-27',
);
const PRIMARY_DAY = cite(
  'Utah Code 20A-1-201.5(1)',
  'Title20A/Chapter1/C20A-1-S201.5_2024050220240621.html',
  'The regular primary election shall be held throughout the state on the fourth Tuesday of June of each even numbered year as provided in Section 20A-9-403, 20A-9-407, or 20A-9-408, as applicable, to nominate persons for national, state, school board, and county offices.',
  '2024-05-02',
);
const STATE_BOARD_YEARS = cite(
  'Utah Code 20A-14-103(1)(a)',
  'Title20A/Chapter14/C20A-14-S103_2026050620260506.html',
  '(i) at the 2022 General Election, State Board of Education Districts 1, 2, 4, 5, 8, 11, and 14; and (ii) at the 2024 General Election, State Board of Education Districts 3, 6, 7, 9, 10, 12, 13, and 15;',
  '2026-05-06',
);

/** The State Board of Education districts elected in 2022 and every fourth year after it. */
const GROUP_2022: ReadonlySet<number> = new Set([1, 2, 4, 5, 8, 11, 14]);
/** The districts elected in 2024 and every fourth year after it. */
const GROUP_2024: ReadonlySet<number> = new Set([3, 6, 7, 9, 10, 12, 13, 15]);
const STATE_BOARD_TERM = 4;
const DISTRICT_KEY = /^state-board-of-education-district-(\d+)$/;

/**
 * The parties whose regular primary a State Board of Education candidate can reach: the two
 * qualified political parties the Lieutenant Governor's candidate manual lists.
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

export function regularPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 4);
}

function isEven(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 0;
}

/** The State Board of Education district an office's template key names, or null. */
export function stateBoardDistrict(templateKey: string): number | null {
  const match = DISTRICT_KEY.exec(templateKey);
  const n = match === null ? NaN : Number(match[1]);
  return GROUP_2022.has(n) || GROUP_2024.has(n) ? n : null;
}

function stateBoardElectedIn(district: number, year: number): boolean {
  const first = GROUP_2022.has(district) ? 2022 : 2024;
  return year >= first && (year - first) % STATE_BOARD_TERM === 0;
}

function general(year: number, citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

/** A contest is given only when the text that dates it was in force on its day (D-330). */
function inForce(contest: ContestOut): boolean {
  return contest.dateCitation.validFrom <= contest.date;
}

function localBoardContests(year: number): readonly ContestOut[] {
  if (!isEven(year)) {
    return [];
  }
  const primary: ContestOut = {
    date: regularPrimaryDate(year),
    kind: 'primary',
    party: null,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  };
  return [primary, general(year, GENERAL_DAY)].filter(inForce);
}

/**
 * A district no cited text gives years: its derived cycle's even years, the general citing the
 * general's own day (D-942); none without one (D-923).
 */
function derivedStateBoardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = cycleOf(office, undefined);
  if (cycle === undefined || !isEven(year) || !inCycle(cycle, year)) {
    return [];
  }
  const elected = general(year, GENERAL_DAY);
  if (!inForce(elected)) {
    return [];
  }
  const primaries: ContestOut[] = PRIMARY_PARTIES.map((party) => ({
    date: regularPrimaryDate(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
  return [...primaries.filter(inForce), elected];
}

function stateBoardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const district = stateBoardDistrict(office.templateKey);
  if (district === null) {
    return derivedStateBoardContests(office, year);
  }
  if (!isEven(year) || !stateBoardElectedIn(district, year)) {
    return [];
  }
  const elected = general(year, STATE_BOARD_YEARS);
  if (!inForce(elected)) {
    return [];
  }
  const primaries: ContestOut[] = PRIMARY_PARTIES.map((party) => ({
    date: regularPrimaryDate(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
  return [...primaries.filter(inForce), elected];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case UT_SCHOOL_BOARD:
      return localBoardContests(input.year);
    case UT_SCHOOL_STATE_BOARD:
      return stateBoardContests(input.office, input.year);
    default:
      throw new RangeError(`ut schools: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy period (Utah Code 20A-9-201.5), by the text in force on the
// contest's day.

type Period = { readonly opens: IsoDate; readonly closes: IsoDate };
type PeriodRule = {
  readonly citation: Citation;
  readonly period: (year: number, calendar: HolidayCalendar) => Period;
};

const PERIOD_2022 = cite(
  'Utah Code 20A-9-201.5(1)',
  'Title20A/Chapter9/C20A-9-S201.5_2022022820220228.html',
  '(1) In 2022, for a qualified political party, the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election begins at 8 a.m. on February 28, 2022, and ends at 5 p.m. on March 4, 2022.',
  '2022-02-28',
  '2023-05-02',
);
const PERIOD_2023 = cite(
  'Utah Code 20A-9-201.5(2)',
  'Title20A/Chapter9/C20A-9-S201.5_2023050320230503.html',
  '(2) Beginning on January 1, 2024, for a qualified political party, the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election: (a) begins at 8:00 a.m. on the later of: (i) January 2 of the year in which the next regular general election is held; or (ii) if January 2 is not a business day, the first business day after January 2; and (b) ends at 5 p.m. on the fourth business day after the day on which the filing period begins.',
  '2023-05-03',
  '2025-05-06',
);
const PERIOD_2025 = cite(
  'Utah Code 20A-9-201.5',
  'Title20A/Chapter9/C20A-9-S201.5_2025050720250507.html',
  'For a qualified political party, the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election: (1) begins at 8 a.m. on the later of: (a) January 2 of the year in which the next regular general election is held; or (b) if January 2 is not a business day, the first business day after January 2; and (2) ends at 5 p.m. on the fourth business day after the day on which the filing period begins.',
  '2025-05-07',
  '2025-12-10',
);
const PERIOD_NOW = cite(
  'Utah Code 20A-9-201.5(1)',
  'Title20A/Chapter9/C20A-9-S201.5_2026050620260506.html',
  'the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election: (a) begins at 8 a.m. on the first business day in January of an even-numbered year; and (b) ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
  '2026-05-06',
);

/** The `n`th business day after `d` (n >= 1). */
function businessDaysAfter(d: IsoDate, n: number, calendar: HolidayCalendar): IsoDate {
  let date = d;
  for (let counted = 0; counted < n;) {
    date = addDays(date, 1);
    if (isBusinessDay(date, calendar)) {
      counted += 1;
    }
  }
  return date;
}

/** January 2, or the first business day after it when it is not one; then four business days. */
function januaryTwoPeriod(year: number, calendar: HolidayCalendar): Period {
  const opens = roll(`${String(year)}-01-02`, 'next_business_day', calendar);
  return { opens, closes: businessDaysAfter(opens, 4, calendar) };
}

const PERIODS: readonly Versioned<PeriodRule>[] = [
  {
    validFrom: PERIOD_2022.validFrom,
    validTo: PERIOD_2022.validTo,
    rule: {
      citation: PERIOD_2022,
      period: (year) => {
        if (year !== 2022) {
          throw new RangeError(`ut schools: the 2022 text gives no period for ${String(year)}`);
        }
        return { opens: '2022-02-28', closes: '2022-03-04' };
      },
    },
  },
  {
    validFrom: PERIOD_2023.validFrom,
    validTo: PERIOD_2023.validTo,
    rule: { citation: PERIOD_2023, period: januaryTwoPeriod },
  },
  {
    validFrom: PERIOD_2025.validFrom,
    validTo: PERIOD_2025.validTo,
    rule: { citation: PERIOD_2025, period: januaryTwoPeriod },
  },
  {
    validFrom: PERIOD_NOW.validFrom,
    validTo: null,
    rule: {
      citation: PERIOD_NOW,
      // The first business day in January, then the business days of January up to the fifth.
      period: (year, calendar) => {
        const opens = roll(`${String(year)}-01-01`, 'next_business_day', calendar);
        return { opens, closes: businessDaysAfter(opens, 4, calendar) };
      },
    },
  },
];

/** The calendar of `year` with the holidays of the year before it. */
function calendarOf(holidays: StateHolidays, year: number): HolidayCalendar {
  const now = holidays(year);
  return { ...now, holidays: [...holidays(year - 1).holidays, ...now.holidays] };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The declaration period of a contest's year under the text in force on the contest's day. */
function declarationPeriod(contest: ContestRef, holidays: StateHolidays): Computed<Period> {
  const rule = selectVersion(PERIODS, contest.date);
  const year = yearOf(contest.date);
  return computed(rule.period(year, calendarOf(holidays, year)), rule.citation);
}

// ---------------------------------------------------------------------------------------------
// Tracks.

const FILE_BY_FIVE = '17:00';

const SIGNATURE_PATH = cite(
  'Utah Code 20A-9-408(3)(a)',
  'Title20A/Chapter9/C20A-9-S408_2026050620260525.html',
  'during the applicable declaration of candidacy filing period described in Section 20A-9-201.5, and before gathering signatures under this section, file with the filing officer on a form approved by the lieutenant governor a notice of intent to gather signatures for candidacy',
  '2026-05-06',
);
const UNAFFILIATED_2022 = cite(
  'Utah Code 20A-9-503(1)(a)(i)',
  'Title20A/Chapter9/C20A-9-S503_2022030320220303.html',
  'during the declaration of candidacy filing period described in Section 20A-9-201.5',
  '2022-03-03',
  '2023-02-26',
);
const UNAFFILIATED_2024 = cite(
  'Utah Code 20A-9-502(5)(a)',
  'Title20A/Chapter9/C20A-9-S502_2024022820240501.html',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the declaration of candidacy period described in Section 20A-9-201.5 and no later than 5 p.m. on June 15 of the year in which the election will be held:',
  '2024-02-28',
  '2025-05-06',
);
const UNAFFILIATED = cite(
  'Utah Code 20A-9-502(5)(a)',
  'Title20A/Chapter9/C20A-9-S502_2026050620260525.html',
  'To qualify for placement on the general election ballot, the candidate shall, no earlier than the start of the applicable declaration of candidacy period described in Section 20A-9-201.5 and no later than 5 p.m. on June 15 of the year in which the election will be held:',
  '2026-05-06',
);
/** A deadline on a Saturday, a Sunday or a legal holiday, to 6 May 2025. */
const DEADLINE_ROLL_2019 = cite(
  'Utah Code 20A-1-104(3)(b)(iv)',
  'Title20A/Chapter1/C20A-1-S104_2019051420190514.html',
  'if a deadline that falls before or after a specified date or event falls on a Saturday, Sunday, or legal holiday, the deadline shall be considered to fall on the following business day.',
  '2019-05-14',
  '2025-05-06',
);
/** A deadline on a weekend or holiday, from 6 May 2026. */
const DEADLINE_ROLL = cite(
  'Utah Code 20A-1-104(4)',
  'Title20A/Chapter1/C20A-1-S104_2026050620260506.html',
  'Except in relation to the following chapters, if a deadline described in this title ends on a weekend or holiday, the deadline is extended to the next business day:',
  '2026-05-06',
);
const WRITE_IN = cite(
  'Utah Code 20A-9-601(1)(a)',
  'Title20A/Chapter9/C20A-9-S601_2025050720250507.html',
  'with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
  '2025-05-07',
);
const LOCAL_BOARD_FEE = cite(
  'Utah Code 20A-9-201(8)(a)(i)',
  'Title20A/Chapter9/C20A-9-S201_2026050620260506.html',
  '(a) Except for a candidate for president or vice president of the United States, the fee for filing a declaration of candidacy is: (i) $50 for candidates for the local school district board; and',
  '2026-05-06',
);
const LOCAL_BOARD_WRITE_IN_FEE = cite(
  'Utah Code 20A-9-601(4)(a), 20A-9-201(8)(a)(i)',
  'Title20A/Chapter9/C20A-9-S601_2025050720250507.html',
  'Except as provided in Subsection (4)(b), a write-in candidate is subject to Subsection 20A-9-201(8).',
  '2026-05-06',
);
const LOCAL_BOARD_CLERK = cite(
  'Utah Code 20A-14-203(1)(a)',
  'Title20A/Chapter14/C20A-14-S203_2025121120260208.html',
  'An individual may become a candidate for a local school board by: (a) filing a declaration of candidacy with the county clerk during the applicable declaration of candidacy filing period described in Section 20A-9-201.5; and',
  '2025-12-11',
);
const LOCAL_BOARD_FILING_OFFICER = cite(
  'Utah Code 20A-9-101(6)(c)',
  'Title20A/Chapter9/C20A-9-S101_2026050620260506.pdf',
  'the county clerk, for county offices and local school district offices',
  '2026-05-06',
);
const LOCAL_BOARD_FEE_CENTS = 5000;

type PartialWhereTrack = Omit<TrackOut, 'whereToFile'> & {
  readonly whereToFile?: TrackOut['whereToFile'];
};

function emptyTrack(kind: TrackKind, closesOn: Computed<IsoDate>): Omit<TrackOut, 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

function fromDay(citation: Citation, contest: ContestRef): boolean {
  return citation.validFrom <= contest.date;
}

/**
 * A qualified political party's candidate: the declaration period, with the signature path's
 * start (the notice of intent is filed in that period) once the cited text says so. The
 * convention path needs no paper of its own; the run plan's note says so. The fee (a share of the
 * office's salary) and the signature count (the lesser of two numbers) have no form the track
 * holds, and the signatures are due by a day each party's convention sets: all three are null.
 */
function partyPrimaryTrack(contest: ContestRef, holidays: StateHolidays): PartialWhereTrack {
  const period = declarationPeriod(contest, holidays);
  const { opens, closes } = period.value;
  return {
    ...emptyTrack('party_primary', computed(closes, period.citation)),
    opensOn: computed(opens, period.citation),
    closesTime: computed(FILE_BY_FIVE, period.citation),
    petitionOpens: fromDay(SIGNATURE_PATH, contest) ? computed(opens, SIGNATURE_PATH) : null,
  };
}

type Unaffiliated = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<string>;
  readonly petitionDue: Computed<IsoDate> | null;
};
type UnaffiliatedRule = (contest: ContestRef, holidays: StateHolidays) => Unaffiliated;

/**
 * 2022: the certificate is filed in the declaration period. The text read for the year gives no
 * separate day for the signatures, so the track holds none.
 */
const UNAFFILIATED_RULE_2022: UnaffiliatedRule = (contest, holidays) => {
  const period = declarationPeriod(contest, holidays);
  return {
    opensOn: computed(period.value.opens, UNAFFILIATED_2022),
    closesOn: computed(period.value.closes, UNAFFILIATED_2022),
    closesTime: computed(FILE_BY_FIVE, period.citation),
    petitionDue: null,
  };
};

/**
 * From the declaration period's first day to 5 p.m. on June 15, with the signatures: a June 15 on
 * a weekend or holiday moves to the next business day under the computation-of-time text in force.
 */
function june15(text: Citation, deadlineRoll: Citation): UnaffiliatedRule {
  return (contest, holidays) => {
    const year = yearOf(contest.date);
    const unrolled = `${String(year)}-06-15`;
    const due = roll(unrolled, 'next_business_day', calendarOf(holidays, year));
    const closes = computed(due, due === unrolled ? text : deadlineRoll);
    return {
      opensOn: computed(declarationPeriod(contest, holidays).value.opens, text),
      closesOn: closes,
      closesTime: computed(FILE_BY_FIVE, text),
      petitionDue: closes,
    };
  };
}

const UNAFFILIATED_RULES: readonly Versioned<UnaffiliatedRule>[] = [
  {
    validFrom: UNAFFILIATED_2022.validFrom,
    validTo: UNAFFILIATED_2022.validTo,
    rule: UNAFFILIATED_RULE_2022,
  },
  {
    validFrom: UNAFFILIATED_2024.validFrom,
    validTo: UNAFFILIATED_2024.validTo,
    rule: june15(UNAFFILIATED_2024, DEADLINE_ROLL_2019),
  },
  {
    validFrom: UNAFFILIATED.validFrom,
    validTo: null,
    rule: june15(UNAFFILIATED, DEADLINE_ROLL),
  },
];

/** The version in force on `d`, or null where no text read covers it (D-330). */
function versionOn<T>(versions: readonly Versioned<T>[], d: IsoDate): T | null {
  const found = versions.find(
    (version) => version.validFrom <= d && (version.validTo === null || d <= version.validTo),
  );
  return found === undefined ? null : found.rule;
}

/** The unaffiliated candidate's certificate of nomination, by the text in force on the general. */
function unaffiliatedTrack(contest: ContestRef, holidays: StateHolidays): PartialWhereTrack | null {
  const rule = versionOn(UNAFFILIATED_RULES, contest.date);
  if (rule === null) {
    return null;
  }
  const { opensOn, closesOn, closesTime, petitionDue } = rule(contest, holidays);
  return { ...emptyTrack('independent', closesOn), opensOn, closesTime, petitionDue };
}

/** The write-in declaration: the last business day at least 65 days before the general. */
function writeInTrack(
  contest: ContestRef,
  holidays: StateHolidays,
  whereToFile: TrackOut['whereToFile'] = null,
  fee: TrackOut['fee'] = null,
): TrackOut | null {
  if (!fromDay(WRITE_IN, contest)) {
    return null;
  }
  const latest = daysBefore(contest.date, 65);
  const closes = roll(latest, 'previous_business_day', calendarOf(holidays, yearOf(latest)));
  return {
    ...emptyTrack('write_in', computed(closes, WRITE_IN)),
    closesTime: computed(FILE_BY_FIVE, WRITE_IN),
    fee,
    signatures: computed({ kind: 'none' }, WRITE_IN),
    whereToFile,
  };
}

/** A local board candidate's declaration with the county clerk, under today's texts. */
function nonpartisanTrack(contest: ContestRef, holidays: StateHolidays): TrackOut | null {
  if (
    !fromDay(PERIOD_NOW, contest) ||
    !fromDay(LOCAL_BOARD_CLERK, contest) ||
    !fromDay(LOCAL_BOARD_FEE, contest)
  ) {
    return null;
  }
  const period = declarationPeriod(contest, holidays);
  const { opens, closes } = period.value;
  return {
    ...emptyTrack('nonpartisan', computed(closes, period.citation)),
    opensOn: computed(opens, period.citation),
    closesTime: computed(FILE_BY_FIVE, period.citation),
    fee: computed({ kind: 'fixed', cents: LOCAL_BOARD_FEE_CENTS }, LOCAL_BOARD_FEE),
    signatures: computed({ kind: 'none' }, LOCAL_BOARD_CLERK),
    whereToFile: computed('the county clerk', LOCAL_BOARD_CLERK),
  };
}

function present(tracks: readonly (PartialWhereTrack | null)[]): readonly PartialWhereTrack[] {
  return tracks.filter((t): t is PartialWhereTrack => t !== null);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly PartialWhereTrack[] {
  const { contest } = input;
  switch (input.office.trackSet) {
    case UT_SCHOOL_STATE_BOARD:
      // The declaration belongs to the party's primary; the unaffiliated and write-in papers to
      // the general.
      if (contest.kind === 'primary') {
        return [partyPrimaryTrack(contest, holidays)];
      }
      return contest.kind === 'general'
        ? present([unaffiliatedTrack(contest, holidays), writeInTrack(contest, holidays)])
        : [];
    case UT_SCHOOL_NONPARTISAN:
      // The one declaration puts the candidate on the primary, held when more than two file for a
      // seat (Utah Code 20A-9-403(3)(f)); the write-in declaration belongs to the general.
      if (contest.kind === 'primary') {
        return present([nonpartisanTrack(contest, holidays)]);
      }
      return contest.kind === 'general'
        ? present([
            writeInTrack(
              contest,
              holidays,
              fromDay(LOCAL_BOARD_FILING_OFFICER, contest)
                ? computed('the county clerk', LOCAL_BOARD_FILING_OFFICER)
                : null,
              fromDay(LOCAL_BOARD_WRITE_IN_FEE, contest)
                ? computed(
                    { kind: 'fixed', cents: LOCAL_BOARD_FEE_CENTS },
                    LOCAL_BOARD_WRITE_IN_FEE,
                  )
                : null,
            ),
          ])
        : [];
    default:
      throw new RangeError(`ut schools: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614).

const RUN_PLAN_FROM = '2026-05-06';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, path: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${CODE}${path}`, ruleCitation };
}

const CONVENTION_OR_SIGNATURES = note(
  '(3) an individual may only seek the nomination of the qualified political party by using a method described in Section 20A-9-407, Section 20A-9-408, or both;',
  'Title20A/Chapter9/C20A-9-S406_2026050620260506.html',
  'Utah Code 20A-9-406(3)',
);
const UNAFFILIATED_PETITION = note(
  UNAFFILIATED.quote,
  'Title20A/Chapter9/C20A-9-S502_2026050620260525.html',
  UNAFFILIATED.citation,
);
const LOCAL_BOARD_DECLARATION = note(
  LOCAL_BOARD_CLERK.quote,
  'Title20A/Chapter14/C20A-14-S203_2025121120260208.html',
  LOCAL_BOARD_CLERK.citation,
);
// The statute states no deadline for the account relative to an anchor: the step has none.
const SCHOOL_BOARD_ACCOUNT = note(
  'Each school board office candidate shall deposit each contribution received in one or more separate accounts in a financial institution that are dedicated only to that purpose.',
  'Title20A/Chapter11/C20A-11-P13_1800010118000101.pdf',
  'Utah Code 20A-11-1301(1)(a)(i)',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The generic steps in their order, `register_committee` directly after `prepare_declaration`. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: SCHOOL_BOARD_ACCOUNT,
      });
    }
  }
  return out;
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: 'UT',
    validFrom: RUN_PLAN_FROM,
    steps: steps(notes),
    // No section read sets a notary charge, a paid notice or a child care use of campaign funds.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

type RunPlanGroup = {
  readonly officeTypes: readonly string[];
  readonly tracks: 'all' | readonly (TrackKind | null)[];
  readonly versions: readonly Versioned<RunPlanTemplate>[];
};

function only(t: RunPlanTemplate): readonly Versioned<RunPlanTemplate>[] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

const OFFICE_TYPES: readonly string[] = ['school-board', 'state-education-board'];

/** The first group that admits the office type and track, then its version in force on `on`. */
function selectPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const group = UT_SCHOOL_RUN_PLANS.find(
    (candidate) =>
      candidate.officeTypes.includes(officeTypeId) &&
      (candidate.tracks === 'all' || candidate.tracks.includes(track)),
  );
  if (group === undefined || group.versions.every((version) => on < version.validFrom)) {
    return null;
  }
  return selectVersion(group.versions, on);
}

export const UT_SCHOOL_RUN_PLANS: readonly RunPlanGroup[] = [
  {
    officeTypes: ['state-education-board'],
    tracks: ['party_primary'],
    versions: only(template({ collect_signatures: CONVENTION_OR_SIGNATURES })),
  },
  {
    officeTypes: ['state-education-board'],
    tracks: ['independent'],
    versions: only(template({ collect_signatures: UNAFFILIATED_PETITION })),
  },
  {
    officeTypes: ['school-board'],
    tracks: ['nonpartisan'],
    versions: only(template({ prepare_declaration: LOCAL_BOARD_DECLARATION })),
  },
  {
    officeTypes: OFFICE_TYPES,
    tracks: 'all',
    versions: only(template({})),
  },
];

// ---------------------------------------------------------------------------------------------
// Certification (D-322): a local board of education is canvassed by the county board of
// canvassers no sooner than 7 calendar days and no later than 14 calendar days after the election
// (Utah Code 20A-4-301(1)(b)). State Board of Education districts may be canvassed by a single
// county or by the state board of canvassers when multi-county, so they remain unruled here.

const LOCAL_CANVASS_PRIOR_FROM: IsoDate = '2018-01-01';
const LOCAL_CANVASS_2025_FROM: IsoDate = '2025-05-07';

const LOCAL_CANVASS_PRIOR = cite(
  'Utah Code 20A-4-301(1)(b)',
  'Title20A/Chapter4/20A-4-S301.html',
  'The board of county canvassers shall meet to canvass the returns at the usual place of meeting of the county legislative body, at a date and time determined by the county clerk that is no sooner than seven days after the election and no later than 14 days after the election.',
  LOCAL_CANVASS_PRIOR_FROM,
  '2025-05-06',
);
const LOCAL_CANVASS = cite(
  'Utah Code 20A-4-301(1)(b)',
  'Title20A/Chapter4/C20A-4-S301_2025050720250507.html',
  'The board of county canvassers shall meet to canvass the returns at the usual place of meeting of the county legislative body, at a date and time determined by the county clerk that is no sooner than seven calendar days after the day of the election and no later than 14 calendar days after the day of the election.',
  LOCAL_CANVASS_2025_FROM,
);

function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== UT_SCHOOL_BOARD) {
    return null;
  }
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  if (contest.date < LOCAL_CANVASS_PRIOR_FROM) {
    return null;
  }
  const last = addDays(contest.date, 14);
  const due = roll(last, 'next_business_day', calendarOf(holidays, yearOf(last)));
  const prior = contest.date < LOCAL_CANVASS_2025_FROM;
  const baseCitation = prior ? LOCAL_CANVASS_PRIOR : LOCAL_CANVASS;
  const rollCitation =
    contest.date >= DEADLINE_ROLL.validFrom
      ? DEADLINE_ROLL
      : contest.date >= DEADLINE_ROLL_2019.validFrom && prior
        ? DEADLINE_ROLL_2019
        : baseCitation;
  return computed(due, due === last ? baseCitation : rollCitation);
}

/** Utah's school and education family. */
export const utSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [UT_SCHOOL_BOARD, UT_SCHOOL_STATE_BOARD],
  trackSets: [UT_SCHOOL_NONPARTISAN, UT_SCHOOL_STATE_BOARD],
  runPlanOfficeTypes: OFFICE_TYPES,
  contests,
  filingTracks: (input, holidays) =>
    withUtahFilingOfficer(input.office, input.contest.date, filingTracks(input, holidays)),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan: selectPlan,
};

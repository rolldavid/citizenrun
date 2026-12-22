// Alabama's municipal family part (D-950): the regular municipal election of every city and town,
// its runoff, and the statement of candidacy filed with the municipality. Act 2021-157, in force
// from 1 January 2022, moved the cycle, the runoff, the notice of election and the qualifying
// deadline; the part keeps the text before it for the 2016 and 2020 cycles. A municipality whose
// election a general or local act sets at another time is a local exception (D-330): the fragment
// leaves those it knows out of these entries, and every other unit takes the state default.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  isBusinessDay,
  nthWeekdayOfMonth,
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

/** The regular municipal election and its runoff. */
export const AL_MUNI_REGULAR = 'al_muni_regular';
/** The statement of candidacy for a regular municipal election. */
export const AL_MUNI_NONPARTISAN = 'al_muni_nonpartisan';

/**
 * Act 2021-157 (S.B. 119 of 2021) as enrolled, on the Legislature's host. The enrolled text prints
 * the words it strikes beside the words it inserts, so each quote of the earlier text holds both.
 */
const ACT_2021_157 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2021RS/PrintFiles/SB119-Enr.pdf';
/**
 * The municipal elections manual for the 2025 elections ("Procedures for Holding Elections in
 * Mayor-Council Municipalities"), as the City of Phenix City distributes it on its own host; it
 * states each rule with its section of the Code of Alabama.
 */
const MANUAL = 'https://phenixcityal.gov/wp-content/uploads/2025/03/Elections-Manual-2025.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The first day the part answers for: the year of the earliest municipal cycle it reproduces. */
const FROM_2016 = '2016-01-01';
/** The last day before Act 2021-157 took effect. */
const BEFORE_ACT_2021_157 = '2021-12-31';
/** Act 2021-157, Section 2: effective January 1, 2022. */
const ACT_2021_157_IN_FORCE = '2022-01-01';

const MUNICIPAL_WITHDRAWAL = cite(
  'Ala. Code § 11-46-25(j)',
  MANUAL,
  'Any candidate may withdraw as a candidate by giving written notice to the mayor, at any time, prior to the date of the election.',
  FROM_2016,
);

const JUNE = 6;
const JULY = 7;
const AUGUST = 8;
const EVERY = 4;

type Regime = {
  /** The first regular election of the cycle; one every four years from it. */
  readonly firstYear: number;
  /** Weeks from the regular election to its runoff. */
  readonly runoffWeeks: number;
  /** The month and the Tuesday of it on which the mayor gives the notice of election. */
  readonly notice: { readonly month: number; readonly nth: 1 | 2 | 3 | 4 };
  /** The month and the Tuesday of it by which the statement of candidacy is filed. */
  readonly deadline: { readonly month: number; readonly nth: 1 | 2 | 3 | 4 };
  readonly general: Citation;
  readonly runoff: Citation;
  readonly opens: Citation;
  readonly closes: Citation;
  readonly where: { readonly value: string; readonly citation: Citation };
  readonly canvass: Citation;
};

const REGIMES: readonly Versioned<Regime>[] = [
  {
    validFrom: FROM_2016,
    validTo: BEFORE_ACT_2021_157,
    rule: {
      firstYear: 1984,
      runoffWeeks: 6,
      notice: { month: JULY, nth: 1 },
      deadline: { month: JULY, nth: 3 },
      general: cite(
        'Code of Ala. 1975, 11-46-21(a)',
        ACT_2021_157,
        'towns shall be held on the fourth Tuesday in August 1984 2025,',
        FROM_2016,
        BEFORE_ACT_2021_157,
      ),
      runoff: cite(
        'Code of Ala. 1975, 11-46-55(d)',
        ACT_2021_157,
        'runoff election to be held on the sixth fourth Tuesday next',
        FROM_2016,
        BEFORE_ACT_2021_157,
      ),
      opens: cite(
        'Code of Ala. 1975, 11-46-22(a)',
        ACT_2021_157,
        'published on the first second Tuesday in July June preceding',
        FROM_2016,
        BEFORE_ACT_2021_157,
      ),
      closes: cite(
        'Code of Ala. 1975, 11-46-25(g)',
        ACT_2021_157,
        'elector who, by 5:00 P.M. on the third fourth Tuesday in July',
        FROM_2016,
        BEFORE_ACT_2021_157,
      ),
      where: {
        value: 'the mayor',
        citation: cite(
          'Code of Ala. 1975, 11-46-25(i)',
          ACT_2021_157,
          'mayor within the time prescribed in subsection (g) shall be',
          FROM_2016,
          BEFORE_ACT_2021_157,
        ),
      },
      canvass: cite(
        'Code of Ala. 1975, 11-46-55(a)',
        ACT_2021_157,
        'Commencing at 12:00 noon on the first Tuesday',
        FROM_2016,
        BEFORE_ACT_2021_157,
      ),
    },
  },
  {
    validFrom: ACT_2021_157_IN_FORCE,
    validTo: null,
    rule: {
      firstYear: 2025,
      runoffWeeks: 4,
      notice: { month: JUNE, nth: 2 },
      deadline: { month: JUNE, nth: 4 },
      general: cite(
        'Code of Ala. 1975, 11-46-21(a)',
        MANUAL,
        'Section 11-46-21(a), Code of Alabama 1975 provides that the regular municipal elections in cities and towns shall be held on the fourth Tuesday in August 2025 and quadrennially thereafter.',
        ACT_2021_157_IN_FORCE,
      ),
      runoff: cite(
        'Code of Ala. 1975, 11-46-21(a) and 11-46-55(d)',
        MANUAL,
        'Runoff elections, if required, shall be held on the fourth Tuesday following the regular election.',
        ACT_2021_157_IN_FORCE,
      ),
      opens: cite(
        'Code of Ala. 1975, 11-46-22(a)',
        MANUAL,
        'Notice of the general municipal election is required to be published by the mayor on the second Tuesday in June or the first business day thereafter.',
        ACT_2021_157_IN_FORCE,
      ),
      closes: cite(
        'Code of Ala. 1975, 11-46-25(g)',
        MANUAL,
        'The clerk closes out receipt of statements of candidacy at 5:00 p.m. on the fourth Tuesday in June preceding the election.',
        ACT_2021_157_IN_FORCE,
      ),
      where: {
        value: 'the mayor',
        citation: cite(
          'Code of Ala. 1975, 11-46-25(i)',
          MANUAL,
          'All statements of candidacy filed with the mayor must be preserved for six (6) months after the election.',
          ACT_2021_157_IN_FORCE,
        ),
      },
      canvass: cite(
        'Code of Ala. 1975, 11-46-55(a)',
        MANUAL,
        'Commencing at noon on the first Tuesday after the election, the council must canvass the election results.',
        ACT_2021_157_IN_FORCE,
      ),
    },
  },
];

/** The fourth Tuesday in August. */
export function regularElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, AUGUST, TUESDAY, 4);
}

/** The text in force for the year's regular election day, or null before the part's first year. */
function regimeOf(year: number): Regime | null {
  const election = regularElectionDate(year);
  if (election < FROM_2016) {
    return null;
  }
  return selectVersion(REGIMES, election);
}

/** The regime of a regular election year, or null when the year holds no regular election. */
function regularRegime(year: number): Regime | null {
  if (!Number.isInteger(year)) {
    return null;
  }
  const regime = regimeOf(year);
  if (regime === null || year < regime.firstYear || (year - regime.firstYear) % EVERY !== 0) {
    return null;
  }
  return regime;
}

/** The year's regular election and its runoff, or null when the year holds none. */
export function electionDates(year: number): { election: IsoDate; runoff: IsoDate } | null {
  const regime = regularRegime(year);
  if (regime === null) {
    return null;
  }
  const election = regularElectionDate(year);
  return { election, runoff: addDays(election, 7 * regime.runoffWeeks) };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== AL_MUNI_REGULAR) {
    throw new RangeError(`al municipal: unknown schedule ${input.office.schedule}`);
  }
  const regime = regularRegime(input.year);
  const dates = electionDates(input.year);
  if (regime === null || dates === null) {
    return [];
  }
  return [
    {
      date: dates.election,
      kind: 'general',
      party: null,
      dateCitation: regime.general,
      electsOutright: false,
    },
    {
      date: dates.runoff,
      kind: 'general_runoff',
      party: null,
      dateCitation: regime.runoff,
      electsOutright: false,
    },
  ];
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendar of `year` with the holidays of the year after it, for a roll across New Year. */
function rollCalendar(holidays: StateHolidays, year: number) {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/**
 * The first day of qualifying: the day the mayor gives the notice of election, the Tuesday the
 * text fixes or the first business day after it.
 */
export function qualifyingOpens(year: number, holidays: StateHolidays): IsoDate | null {
  const regime = regularRegime(year);
  if (regime === null) {
    return null;
  }
  const tuesday = nthWeekdayOfMonth(year, regime.notice.month, TUESDAY, regime.notice.nth);
  const calendar = rollCalendar(holidays, year);
  return isBusinessDay(tuesday, calendar) ? tuesday : roll(tuesday, 'next_business_day', calendar);
}

/** The last day to file a statement of candidacy, by 5:00 p.m.; the text moves it for no holiday. */
export function qualifyingCloses(year: number): IsoDate | null {
  const regime = regularRegime(year);
  if (regime === null) {
    return null;
  }
  return nthWeekdayOfMonth(year, regime.deadline.month, TUESDAY, regime.deadline.nth);
}

/**
 * The statement of candidacy for the regular election: no party files (municipal elections are
 * nonpartisan), no fee is fixed by the state (a council may adopt one by ordinance), and the code
 * allows no write-in vote, so it is the only track.
 */
function nonpartisanTrack(contest: ContestRef, holidays: StateHolidays): TrackOut | null {
  const year = yearOf(contest.date);
  const regime = regularRegime(year);
  const dates = electionDates(year);
  const opens = qualifyingOpens(year, holidays);
  const closes = qualifyingCloses(year);
  if (
    regime === null ||
    dates === null ||
    opens === null ||
    closes === null ||
    contest.date !== dates.election
  ) {
    return null;
  }
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, regime.opens),
    closesOn: computed(closes, regime.closes),
    closesTime: computed('17:00', regime.closes),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: computed({ kind: 'none' }, regime.closes),
    alternatives: [],
    whereToFile: computed(regime.where.value, regime.where.citation),
    withdrawalDeadline: computed(daysBefore(contest.date, 1), MUNICIPAL_WITHDRAWAL),
  };
}

/** A runoff takes no filing: its candidates are the two the regular election leaves. */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.office.trackSet !== AL_MUNI_NONPARTISAN) {
    throw new RangeError(`al municipal: unknown track set ${input.office.trackSet}`);
  }
  if (input.contest.kind !== 'general' || input.office.partisan === true) {
    return [];
  }
  const out = nonpartisanTrack(input.contest, holidays);
  return out === null ? [] : [out];
}

/** The governing body canvasses the returns at noon on the first Tuesday after the election. */
function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { contest } = input;
  if (contest.kind !== 'general' && contest.kind !== 'general_runoff') {
    return null;
  }
  const year = yearOf(contest.date);
  const regime = regularRegime(year);
  const dates = electionDates(year);
  if (regime === null || dates === null) {
    return null;
  }
  if (contest.date !== (contest.kind === 'general' ? dates.election : dates.runoff)) {
    return null;
  }
  return computed(addDays(contest.date, 7), regime.canvass);
}

// Run plans (PIPE-runplan-format, D-479): the generic steps, with the qualifying fee's source.

const FEE_BY_ORDINANCE: NonNullable<RunPlanTemplateStep['note']> = {
  quote:
    'Section 11-46-2, Code of Alabama 1975 authorizes municipalities to adopt ordinances establishing and fixing a qualification fee to be imposed upon all candidates seeking election in municipal elections conducted under the general municipal election provisions.',
  sourceUrl: MANUAL,
  ruleCitation: 'Code of Ala. 1975, 11-46-2',
};

/** The office types whose run plan this part answers. */
export const AL_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan'];

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'AL',
    validFrom: ACT_2021_157_IN_FORCE,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: step.id === 'pay_filing_fee' ? FEE_BY_ORDINANCE : null,
    })),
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
  if (
    !(AL_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < ACT_2021_157_IN_FORCE
  ) {
    return null;
  }
  return runPlanTemplate();
}

/** Alabama's municipal family: the regular municipal elections and the statement of candidacy. */
export const alMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [AL_MUNI_REGULAR],
  trackSets: [AL_MUNI_NONPARTISAN],
  runPlanOfficeTypes: [...AL_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};

// Oklahoma's special districts (D-950, D-951): the two kinds whose boards the district's voters
// elect. A fire protection district elects its directors at the General Election, or on the second
// Tuesday in November in a year with none; candidates file with the county election board, with no
// fee, from the first Monday after Independence Day to the Wednesday after it (19 O.S. § 901.5(E)).
// A day of the filing period on a weekend or a holiday moves to the next business day, and an
// election on a holiday to the next Tuesday (26 O.S. § 3-101(C)). A conservation district elects one
// of its three elected directors each year on the first Tuesday in June, Conservation District Day;
// candidates file during the first two weeks in May (27A O.S. §§ 3-3-301, 3-3-303), which the
// Conservation Commission publishes as May 1 to 14, opening on the next business day and closing on
// the business day before when a weekend falls there. Every other special district of the
// fragment is governed by members, landowners or appointees and has no office.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import { okLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'OK';

/** A fire protection district's directors: the November election of every year. */
export const OK_DISTRICT_FIRE = 'ok_district_fire';
/** A conservation district's elected directors: one position each June, in turn. */
export const OK_DISTRICT_CONSERVATION = 'ok_district_conservation';

/** The office types this part writes a run plan for. */
export const FIRE_DISTRICT_BOARD = 'fire-district-board';
export const SOIL_WATER_CONSERVATION_BOARD = 'soil-water-conservation-board';

/** The Oklahoma Statutes as the Legislature publishes each title whole (updated November 12, 2026). */
const OS19 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os19.pdf';
const OS26 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
const OS27A = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os27A.pdf';
const FIRE_PACKET_2023 =
  'https://www.oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2023-fire-protection-districts/fire-protection-district-filing-packet-2023.pdf';
const OCC_2022 = 'https://conservation.ok.gov/?p=9841';
const OCC_2024 = 'https://conservation.ok.gov/?p=12469';
const OCC_2026 = 'https://conservation.ok.gov/?p=15798';

/** The earliest contest each rule is fixtured for. */
const FIRE_FROM: IsoDate = '2023-01-01';
const FIRE_FIRST_YEAR = 2023;
const CONSERVATION_FROM: IsoDate = '2022-01-01';
const CONSERVATION_FIRST_YEAR = 2022;

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The year's holidays with the next year's, so a roll over New Year's Day is seen. */
function calendarOf(holidays: StateHolidays, year: number): HolidayCalendar {
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

// ---------------------------------------------------------------------------------------------
// Fire protection districts.

const FIRE_DAY = cite(
  '19 O.S. § 901.5(E)(1); 26 O.S. § 1-101',
  OS19,
  'The regular election in the district shall be held at the same time as the General Election in this state or on the second Tuesday in November in those years that a General Election is not held.',
  FIRE_FROM,
);
const HOLIDAY_RULE = cite(
  '26 O.S. § 3-101(C)',
  OS26,
  'In the event that a regular or special election date occurs on an official state holiday, the election shall be scheduled for the next following Tuesday. In the event that any day of a candidate filing period occurs on a Saturday, Sunday, or any official state holiday, that day of the filing period shall be scheduled for the next business day.',
  FIRE_FROM,
);
const FIRE_FILING = cite(
  '19 O.S. § 901.5(E)(4); 26 O.S. § 3-101(C)',
  OS19,
  'Filing for the office of member of the board of directors shall be with the county election board on a nonpartisan basis from 8 a.m. on the first Monday after Independence Day until 5 p.m. on the next succeeding Wednesday each year. The payment of a filing fee shall not be required.',
  FIRE_FROM,
);
const FIRE_CLOSING_HOUR = FIRE_FILING;
const FIRE_FEE = computed<{ readonly kind: 'none' }>({ kind: 'none' }, FIRE_FILING);
const FIRE_WHERE = computed(
  'the Secretary of the County Election Board of the county where the district’s office is located',
  cite(
    'State Election Board, 2023 Fire Protection District Board of Directors Candidate Filing and Information',
    FIRE_PACKET_2023,
    "Fire Protection District Board of Directors candidates file Declarations of Candidacy with the Secretary of the County Election Board in the county where the Fire Protection District's office is located.",
    FIRE_FROM,
  ),
);
const FIRE_WITHDRAWAL = cite(
  'State Election Board, 2023 Fire Protection District Board of Directors Candidate Filing and Information',
  FIRE_PACKET_2023,
  'A candidate may withdraw from the Election by filing a notice with the Secretary of the County Election Board before 5:00 p.m. on the Friday following the close of the filing period.',
  FIRE_FROM,
);

/** The election in a year with no General Election: the second Tuesday in November, off a holiday. */
export function fireOddYearElection(year: number, holidays: StateHolidays): IsoDate {
  const day = nthWeekdayOfMonth(year, 11, TUESDAY, 2);
  const calendar = holidays(year);
  return calendar.holidays.some((h) => h.date === day) ? addDays(day, 7) : day;
}

/** The General Election is held every two years from 1976 (26 O.S. § 1-101): the even years. */
function hasGeneralElection(year: number): boolean {
  return year % 2 === 0;
}

function fireContests(year: number, holidays: StateHolidays): readonly ContestOut[] {
  if (year < FIRE_FIRST_YEAR) {
    return [];
  }
  if (hasGeneralElection(year)) {
    return [
      {
        date: novemberElectionDay(year),
        kind: 'general',
        party: null,
        dateCitation: FIRE_DAY,
        electsOutright: false,
      },
    ];
  }
  const day = fireOddYearElection(year, holidays);
  const moved = day !== nthWeekdayOfMonth(year, 11, TUESDAY, 2);
  return [
    {
      date: day,
      kind: 'general',
      party: null,
      dateCitation: moved ? HOLIDAY_RULE : FIRE_DAY,
      electsOutright: false,
    },
  ];
}

/** The first Monday after July 4 and the Wednesday after it, before any day is moved. */
export function fireFilingWeek(year: number): {
  readonly opens: IsoDate;
  readonly closes: IsoDate;
} {
  const opens = firstWeekdayAfter(`${String(year)}-07-04`, MONDAY);
  return { opens, closes: addDays(opens, 2) };
}

function isFireElection(contest: ContestRef, holidays: StateHolidays): boolean {
  const year = yearOf(contest.date);
  if (year < FIRE_FIRST_YEAR || contest.kind !== 'general') {
    return false;
  }
  return fireContests(year, holidays).some((c) => c.date === contest.date);
}

function fireTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (!isFireElection(contest, holidays)) {
    return [];
  }
  const year = yearOf(contest.date);
  const calendar = calendarOf(holidays, year);
  const week = fireFilingWeek(year);
  // Each day of the period moves to the next business day; the period opens on the first day left
  // and closes on the last.
  const opens = roll(week.opens, 'next_business_day', calendar);
  const closes = roll(week.closes, 'next_business_day', calendar);
  const withdrawal = firstWeekdayAfter(closes, FRIDAY);
  const moved = opens !== week.opens || closes !== week.closes;
  const filing = moved ? HOLIDAY_RULE : FIRE_FILING;
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, filing),
      closesOn: computed(closes, filing),
      closesTime: computed('17:00', FIRE_CLOSING_HOUR),
      petitionOpens: null,
      petitionDue: null,
      fee: FIRE_FEE,
      signatures: computed({ kind: 'none' }, FIRE_FILING),
      alternatives: [],
      whereToFile: FIRE_WHERE,
      withdrawalDeadline: computed(withdrawal, FIRE_WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Conservation districts.

const CONSERVATION_DAY = cite(
  '27A O.S. § 3-3-301(A)',
  OS27A,
  'A. There shall be an election each year in every conservation district on the first Tuesday in June, which is hereby designated as Conservation District Day, to elect one director in each district.',
  CONSERVATION_FROM,
);
const CONSERVATION_FILING = cite(
  '27A O.S. § 3-3-303; Conservation Commission, District Director Election Candidate Filing Period (2026)',
  OCC_2026,
  'Filing period is open May 1, 2026 through May 14, 2026.',
  CONSERVATION_FROM,
);
const CONSERVATION_FILING_ROLLED = cite(
  '27A O.S. § 3-3-303; Conservation Commission, District Director Election Candidate Filing Period (2022)',
  OCC_2022,
  'Filing period is open May 2, 2022 through May 13, 2022.',
  CONSERVATION_FROM,
);
const CONSERVATION_WHERE = computed(
  'the local conservation district office, in person',
  cite(
    'Conservation Commission, District Director Election Candidate Filing Period (2026)',
    OCC_2026,
    'Interested parties wishing to run for election must file declaration of candidacy forms with their local conservation district.',
    CONSERVATION_FROM,
  ),
);
const CONSERVATION_STATUTE = cite(
  '27A O.S. § 3-3-303',
  OS27A,
  'Any person found eligible by the Commission to be elected a district director shall have their name placed on the official ballot, upon filing with the Commission a notification and declaration of candidacy, during the first two weeks in May.',
  CONSERVATION_FROM,
);

export function conservationElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 1);
}

/** The three positions are elected in turn, one each year, for three-year terms. */
const POSITION_EVERY = 3;

/**
 * The years of each elected position, by its template key (D-894): a year the Commission's notice
 * puts the position on the ballot, and every third year from it.
 */
const POSITION_YEARS: Readonly<
  Record<string, { readonly year: number; readonly citation: Citation }>
> = {
  'conservation-district-director-position-1': {
    year: 2026,
    citation: cite(
      'Conservation Commission, District Director Election Candidate Filing Period (2026); 27A O.S. § 3-3-201(B)',
      OCC_2026,
      'Elections for district director position #1 will take place in each local conservation district on June 2, 2026.',
      CONSERVATION_FROM,
    ),
  },
  'conservation-district-director-position-2': {
    year: 2024,
    citation: cite(
      'Conservation Commission, District Director Election Candidate Filing Period (2024); 27A O.S. § 3-3-201(B)',
      OCC_2024,
      'Elections for district director position #2 will take place in each local conservation district on June 4, 2024.',
      CONSERVATION_FROM,
    ),
  },
  'conservation-district-director-position-3': {
    year: 2022,
    citation: cite(
      'Conservation Commission, District Director Election Candidate Filing Period (2022); 27A O.S. § 3-3-201(B)',
      OCC_2022,
      'Elections for district director position #3 will take place in each local conservation district on June 7, 2022.',
      CONSERVATION_FROM,
    ),
  },
};

function conservationContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (year < CONSERVATION_FIRST_YEAR) {
    return [];
  }
  // A position's own years; a key the table does not hold takes Conservation District Day of every
  // year, when one of the district's directors is elected.
  const position = POSITION_YEARS[office.templateKey];
  if (
    position !== undefined &&
    (((year - position.year) % POSITION_EVERY) + POSITION_EVERY) % POSITION_EVERY !== 0
  ) {
    return [];
  }
  return [
    {
      date: conservationElection(year),
      kind: 'general',
      party: null,
      dateCitation: position?.citation ?? CONSERVATION_DAY,
      electsOutright: false,
    },
  ];
}

function conservationTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    !conservationContests(office, year).some((c) => c.date === contest.date)
  ) {
    return [];
  }
  const calendar = calendarOf(holidays, year);
  const first = `${String(year)}-05-01`;
  const last = `${String(year)}-05-14`;
  // The period's first day moves forward to a business day and its last day back to one, as the
  // Commission's 2022 notice dates it.
  const opens = roll(first, 'next_business_day', calendar);
  const closes = roll(last, 'previous_business_day', calendar);
  const moved = opens !== first || closes !== last;
  const filing = moved ? CONSERVATION_FILING_ROLLED : CONSERVATION_FILING;
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, filing),
      closesOn: computed(closes, filing),
      // The Commission's notices state no hour.
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      // Notification and declaration only; no filing fee is required for conservation district directors.
      fee: computed({ kind: 'none' }, filing),
      signatures: computed({ kind: 'none' }, filing),
      alternatives: [],
      whereToFile: CONSERVATION_WHERE,
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the given sections set. */
function plan(
  validFrom: IsoDate,
  notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const note = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: note === undefined ? null : noteOf(note),
      };
    }),
    // The fire district declaration is sworn before a notary, but no section read sets a notary's
    // fee; no section read requires a paid notice or names campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const FIRE_PLAN = plan(FIRE_FROM, {
  check_eligibility: cite(
    '19 O.S. § 901.5(A)',
    OS19,
    'A. Directors of a fire protection district shall be the surface owners of real property in and residents of the district and shall not be paid firefighters for the fire protection district.',
    FIRE_FROM,
  ),
  prepare_declaration: FIRE_FILING,
  file_paperwork: FIRE_WHERE.citation,
});

const CONSERVATION_PLAN = plan(CONSERVATION_FROM, {
  check_eligibility: cite(
    '27A O.S. § 3-3-201(B)(3)',
    OS27A,
    '3. To be eligible for election as a director of a conservation district, a person must be a registered voter in the district, and must be a cooperator of the district.',
    CONSERVATION_FROM,
  ),
  prepare_declaration: CONSERVATION_STATUTE,
  file_paperwork: CONSERVATION_WHERE.citation,
});

function districtRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track !== 'nonpartisan') {
    return null;
  }
  if (officeTypeId === FIRE_DISTRICT_BOARD && on >= FIRE_FROM) {
    return FIRE_PLAN;
  }
  if (officeTypeId === SOIL_WATER_CONSERVATION_BOARD && on >= CONSERVATION_FROM) {
    return CONSERVATION_PLAN;
  }
  return null;
}

function contestsOf(
  office: OfficeRef,
  year: number,
  holidays: StateHolidays,
): readonly ContestOut[] {
  if (office.schedule === OK_DISTRICT_FIRE) {
    return fireContests(year, holidays);
  }
  if (office.schedule === OK_DISTRICT_CONSERVATION) {
    return conservationContests(office, year);
  }
  throw new RangeError(`ok special districts: unknown schedule ${office.schedule}`);
}

function tracksOf(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === OK_DISTRICT_FIRE) {
    return fireTracks(contest, holidays);
  }
  if (office.trackSet === OK_DISTRICT_CONSERVATION) {
    return conservationTracks(office, contest, holidays);
  }
  throw new RangeError(`ok special districts: unknown track set ${office.trackSet}`);
}

export const okSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [OK_DISTRICT_FIRE, OK_DISTRICT_CONSERVATION],
  trackSets: [OK_DISTRICT_FIRE, OK_DISTRICT_CONSERVATION],
  runPlanOfficeTypes: [FIRE_DISTRICT_BOARD, SOIL_WATER_CONSERVATION_BOARD],
  contests: ({ office, year }, holidays) => contestsOf(office, year, holidays),
  filingTracks: ({ office, contest }, holidays) => tracksOf(office, contest, holidays),
  certificationDate: ({ contest }) => okLocalCertification(contest),
  runPlan: districtRunPlan,
};

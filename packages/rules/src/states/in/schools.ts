// Indiana's school and education boards (D-950): school board members elected at the general
// election, each nominated by a petition of nomination filed with the county election board in
// the window IC 3-8-2.5-4 sets from 14 days after the primary to noon 30 days later (SEA 177,
// P.L. 34-2023, from 1 July 2023). The Indiana Code's own pages render only with script, so each
// rule cites the Election Division's publication that states it and names the section. Which
// general elections a board's seats are on is each corporation's own plan: the schedule gives a
// contest only in the years the office's cycle names (D-923, D-942). A filing deadline on a day the
// office is closed moves to noon of the next day it is open (IC 3-5-4-1.5).
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import { IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { inCertification } from '../statutory-certification.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const STATE = 'IN';
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
const LEGISLATION_2023 =
  'https://www.in.gov/sos/elections/files/2023-Indiana-Election-LegislationSummary.FINAL.pdf';
const CALENDAR_2026 =
  'https://www.in.gov/sos/elections/files/2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf';

/** The general election at which a board's seats are filled, in the years its cycle names. */
export const IN_SCHOOL_GENERAL = 'in_school_general';
/** The petition of nomination of a school board candidate (IC 3-8-2.5). */
export const IN_SCHOOL_PETITION = 'in_school_petition';

/** SEA 177 (P.L. 34-2023) took effect on 1 July 2023; the part answers no contest before it. */
export const IN_SCHOOL_TEXT_FROM: IsoDate = '2023-07-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_SCHOOL_TEXT_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DATE = cite(
  'IC 3-10-2-1',
  CALENDAR_2026,
  'GENERAL ELECTION DAY TUESDAY, NOVEMBER 3, 2026 (IC 3-10-2-1)',
);
/** The window: 14 days after the primary to noon 30 days after it opens. */
export const IN_SCHOOL_WINDOW = cite(
  'IC 3-8-2.5-4 (SEA 177, P.L. 34-2023)',
  LEGISLATION_2023,
  'Adjusts the filing period for a petition for nomination to be a candidate for a school board office on the November general election ballot to begin fourteen (14) days after the Primary Election and end at noon, thirty (30) days after the filing period begins.',
);
const WITHDRAWAL = cite(
  'IC 3-8-2.5-4 (SEA 177, P.L. 34-2023)',
  LEGISLATION_2023,
  'A candidate who files a petition of nomination for a school board office has until noon, July 15 to withdraw their name from the general election ballot.',
);
const COMPUTATION = cite(
  'IC 3-5-4-1.5',
  GUIDE_2026,
  'Sometimes a candidate filing deadline falls on a day when an office is closed, due to inclement weather or another emergency, holiday, or weekend. In these instances, the deadline to file a candidacy document rolls over to noon, the next day the office is open.',
);
const WHERE = cite(
  'IC 3-8-2-6',
  GUIDE_2026,
  'A candidate for the election of school board office at the general election must file the petition of nomination with the county election board located in the county seat of the county containing the greatest percentage of population of the school corporation.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (year < yearOf(IN_SCHOOL_TEXT_FROM)) {
    throw new RangeError(`in schools: no school board filing text is read for ${String(year)}`);
  }
}

/** The primary: the first Tuesday after the first Monday in May of an even-numbered year. */
function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

/** IC 3-5-4-1.5: a last day on which the office is closed moves to the next day it is open. */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

function moved(unrolled: IsoDate, rolled: IsoDate, rule: Citation): Citation {
  return rolled === unrolled ? rule : COMPUTATION;
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== IN_SCHOOL_GENERAL) {
    throw new RangeError(`in schools: unknown schedule ${office.schedule}`);
  }
  // General elections are held in even-numbered years; when a board carries an explicit derived
  // cycle, honor its years, otherwise every even-numbered year has a general election (IC 20-23-4-29.1).
  if (year % 2 !== 0) {
    return [];
  }
  const cycle = cycleOf(office, undefined);
  if (cycle !== undefined && !inCycle(cycle, year)) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DATE,
      electsOutright: false,
    },
  ];
}

/** The petition of nomination for the general election of `date`'s year. */
function petitionTrack(date: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(date);
  const opens = addDays(primaryDate(year), 14);
  const unrolled = addDays(opens, 30);
  const closes = lastDay(unrolled, holidays);
  const withdrawalUnrolled = `${String(year)}-07-15`;
  const withdrawal = lastDay(withdrawalUnrolled, holidays);
  const opensOn = computed(opens, IN_SCHOOL_WINDOW);
  const closesOn = computed(closes, moved(unrolled, closes, IN_SCHOOL_WINDOW));
  return {
    track: 'nonpartisan',
    opensOn,
    closesOn,
    closesTime: computed('12:00', IN_SCHOOL_WINDOW),
    petitionOpens: opensOn,
    petitionDue: closesOn,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    // The count is the corporation's organization law's: ten in a community or a metropolitan
    // school corporation (IC 20-23-4-29.1, IC 20-23-7-8.1), and the listing does not say which law
    // governs each unit, so none is given.
    signatures: null,
    alternatives: [],
    whereToFile: computed(
      "the county election board in the county seat of the county holding the greatest share of the school corporation's population",
      WHERE,
    ),
    withdrawalDeadline: computed(withdrawal, moved(withdrawalUnrolled, withdrawal, WITHDRAWAL)),
  };
}

function tracksFor(
  office: OfficeRef,
  { date, kind }: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(date));
  if (office.trackSet !== IN_SCHOOL_PETITION) {
    throw new RangeError(`in schools: unknown track set ${office.trackSet}`);
  }
  return kind === 'general' ? [petitionTrack(date, holidays)] : [];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const ELIGIBILITY: Note = {
  quote:
    '(a) A candidate for a school board office must have resided in the school corporation for at least one (1) year before the election.',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'IC 3-8-1-34(a)',
};
const BALLOT_LINE: Note = {
  quote:
    'On the school board candidate petition of nomination, a candidate must indicate one of the following:',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'IC 3-8-2.5-2.5',
};
const PETITION: Note = {
  quote:
    'A candidate for a school board office or their representative must file a statement of economic interest and petition of nomination.',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'IC 3-8-2.5-2',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order with their generic `when` and form kinds (D-614). */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: IN_SCHOOL_TEXT_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY),
    step('choose_ballot_line', 'partisan', null, [], BALLOT_LINE),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], PETITION),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(WHERE)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized petition or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || track !== 'nonpartisan' || on < IN_SCHOOL_TEXT_FROM) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

export const inSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [IN_SCHOOL_GENERAL],
  trackSets: [IN_SCHOOL_PETITION],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest: ref }, holidays) => tracksFor(office, ref, holidays),
  certificationDate: ({ contest }) => inCertification(contest),
  runPlan: runPlanFor,
};

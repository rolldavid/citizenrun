// South Dakota's courts (D-950): the circuit court judges, elected by circuit in a nonpolitical
// election every eighth year from 1974, and the Supreme Court justices, appointed and then approved or
// rejected in a statewide retention election. The judicial candidate files a nominating petition with
// the Secretary of State by the primary petition deadline; an incumbent justice asks the Secretary of
// State to be placed on the retention ballot. No write-in vote is counted (SDCL 12-20-21.2), and a
// judicial candidate is nominated only under chapter 12-9 (SDCL 12-9-1), so neither the write-in nor
// the independent track exists.
import { SD_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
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
import { cycleOf, inCycle } from '../../cycles.ts';

export const SD_COURT_CIRCUIT = 'sd_court_circuit';
export const SD_COURT_SUPREME_RETENTION = 'sd_court_supreme_retention';
export const SD_COURT_RETENTION = 'sd_court_retention';

const STATE = 'SD';
const CODE = 'https://sdlegislature.gov/api/Statutes';
const SOS = 'https://sdsos.gov/elections-voting';

/**
 * The first contest date the part serves: SDCL 12-6-4 as SL 2017, ch 69, § 2 left it (in force from
 * 1 July 2017 under SDCL 2-14-16) is the earliest text read; every other section cited here has the
 * same words from that date on.
 */
export const FIRST_SERVED_DATE: IsoDate = '2017-07-01';
const FIRST_SERVED_YEAR = 2018;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2060;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function code(section: string, quote: string, validFrom?: IsoDate): Citation {
  return cite(`SDCL ${section}`, `${CODE}/${section}.html`, quote, validFrom);
}

// --- the election days ---

const PRIMARY_DAY = code(
  '12-2-1',
  'The primary election provided for in chapter 12-6 shall be held at the regular polling place in every voting precinct throughout the state on the first Tuesday after the first Monday in June of every even-numbered year.',
);
const CIRCUIT_CYCLE = code(
  '16-6-3',
  'At the general election in the year 1974 and every eight years thereafter, the judges of the circuit courts shall be elected for a term of eight years.',
);
const RETENTION_CYCLE = code(
  '16-1-2',
  'At the next general election following the expiration of three years from the date of his appointment, and every eighth year thereafter, each Supreme Court justice shall be subject to approval or rejection by the electorate in a statewide retention election.',
);

/** The first circuit election of SDCL 16-6-3; the circuits are elected every eighth year after it. */
const CIRCUIT_FIRST_YEAR = 1974;
const CIRCUIT_EVERY = 8;
const RETENTION_EVERY = 8;

/**
 * The retention year each Supreme Court district's seat was last voted on, as the Secretary of
 * State's canvass or results show it; the seat is voted on every eighth year after (SDCL 16-1-2) until
 * a vacancy starts a new count. The First District's justice was appointed in 2025 and has stood for
 * no retention yet, so its year is not known and the seat has no contest.
 */
type RetentionAnchor = { readonly year: number; readonly citation: Citation };

const CANVASS_2022 = `${SOS}/assets/Archive/2022%20Assets/2022Generalcanvassreport.pdf`;
const CANVASS_2020 = `${SOS}/assets/Archive/2020%20Assests/2020GeneralStateCanvassFinal&Certificate.pdf`;
const RESULTS_2024 = 'https://electionresults.sd.gov/resultsSW.aspx?type=RET&map=CTY&eid=684';

const RETENTION_ANCHORS: ReadonlyMap<string, RetentionAnchor> = new Map([
  [
    'supreme-court-district-2',
    {
      year: 2022,
      citation: cite(
        '2022 General Election, Official State Canvass',
        CANVASS_2022,
        'representing the Second Supreme Court District, whose term expires January 1, 2023, be retained in office?',
      ),
    },
  ],
  [
    'supreme-court-district-3',
    {
      year: 2022,
      citation: cite(
        '2022 General Election, Official State Canvass',
        CANVASS_2022,
        'representing the Third Supreme Court District, whose term expires January 1, 2023, be retained in office?',
      ),
    },
  ],
  [
    // The Secretary of State's 2020 canvass asks this of the justice the Unified Judicial System
    // names as the Fourth District's (the question itself names the district as the First).
    'supreme-court-district-4',
    {
      year: 2020,
      citation: cite(
        '2020 General Election, Official State Canvass',
        CANVASS_2020,
        'EXPIRES JANUARY 1, 2021, BE RETAINED IN OFFICE?',
      ),
    },
  ],
  [
    'supreme-court-district-5',
    {
      year: 2024,
      citation: cite(
        '2024 General Election results, Justice Retention',
        RESULTS_2024,
        'REPRESENTING THE FIFTH SUPREME COURT DISTRICT, WHOSE TERM EXPIRES JANUARY 1, 2025, BE RETAINED IN OFFICE?',
      ),
    },
  ],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`SD courts: no rules for ${String(year)}`);
  }
}

/** The June primary: the first Tuesday after the first Monday in June (SDCL 12-2-1). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

/** The circuit judges: a nonpolitical primary in June and the general in November (SDCL 12-9-1, 16-6-3). */
function circuitContests(year: number): readonly ContestOut[] {
  if ((year - CIRCUIT_FIRST_YEAR) % CIRCUIT_EVERY !== 0) {
    return [];
  }
  return [
    contest(primaryDay(year), 'primary', PRIMARY_DAY),
    contest(novemberElectionDay(year), 'general', CIRCUIT_CYCLE),
  ];
}

/**
 * A Supreme Court seat's retention: a yes-or-no question (O-E) on the general election day of its
 * anchored year and every eighth year after.
 */
function retentionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const anchor = RETENTION_ANCHORS.get(office.templateKey);
  if (anchor === undefined) {
    // A seat with no anchored year: its derived cycle's even years (D-942), else none (D-923).
    const cycle = cycleOf(office, undefined);
    return cycle !== undefined && year % 2 === 0 && inCycle(cycle, year)
      ? [contest(novemberElectionDay(year), 'retention', RETENTION_CYCLE)]
      : [];
  }
  if (year < anchor.year || (year - anchor.year) % RETENTION_EVERY !== 0) {
    return [];
  }
  const citation = year === anchor.year ? anchor.citation : RETENTION_CYCLE;
  return [contest(novemberElectionDay(year), 'retention', citation)];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case SD_COURT_CIRCUIT:
      return circuitContests(year);
    case SD_COURT_SUPREME_RETENTION:
      return retentionContests(office, year);
    default:
      throw new RangeError(`SD courts: unknown schedule ${office.schedule}`);
  }
}

// --- the judicial nominating petition: SDCL 12-9-4 and the time of SDCL 12-6-4 ---

/** SDCL 12-6-4 before and after SL 2026, ch 35, § 5 (signed 26 March 2026, in force 1 July 2026). */
const SL_2026_CH_35 =
  'https://mylrc.sdlegislature.gov/api/Documents/SessionLaw/305986.pdf?Year=2026';
const NEW_DEADLINE_FROM: IsoDate = '2026-07-01';

type Deadline = {
  readonly day: (year: number) => IsoDate;
  readonly citation: Citation;
  readonly withdrawal: Citation;
};

const PETITION_DEADLINE: readonly Versioned<Deadline>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: addDays(NEW_DEADLINE_FROM, -1),
    rule: {
      day: (year) => nthWeekdayOfMonth(year, 3, TUESDAY, -1),
      citation: cite(
        'SDCL 12-6-4 (SL 2017, ch 69, § 2)',
        SL_2026_CH_35,
        "unless a petition has been filed on that person's behalf after December thirty-first and by the last Tuesday of March at five p.m. local time before the date of the primary",
        FIRST_SERVED_DATE,
        addDays(NEW_DEADLINE_FROM, -1),
      ),
      withdrawal: cite(
        'SDCL 12-6-8.1 (before SL 2026, ch 35)',
        SL_2026_CH_35,
        'not later than two days after the last Tuesday in March at five p.m.',
        FIRST_SERVED_DATE,
        addDays(NEW_DEADLINE_FROM, -1),
      ),
    },
  },
  {
    validFrom: NEW_DEADLINE_FROM,
    validTo: null,
    rule: {
      day: (year) => nthWeekdayOfMonth(year, 3, TUESDAY, 3),
      citation: code(
        '12-6-4',
        "unless a petition has been filed on the candidate's behalf after December thirty-first, but before five p.m. local time on the third Tuesday of March before the date of the primary election.",
        NEW_DEADLINE_FROM,
      ),
      withdrawal: code(
        '12-6-8.1',
        'before five p.m. local time, on the first Thursday after the deadline for filing a nominating petition.',
        NEW_DEADLINE_FROM,
      ),
    },
  },
];

const JUDICIAL_PETITION = code(
  '12-9-4',
  'shall be filed in the Office of the Secretary of State within the time prescribed by § 12-6-4 and shall be signed by not less than fifty registered voters of the district or circuit or other division of court boundaries.',
);
const CIRCULATION_OPENS = code(
  '12-6-4.1',
  'No petition or certificate of nomination covered by this chapter may be circulated prior to the first day of January of the year in which the election will be held.',
);
const NEXT_OPEN_DAY = code(
  '12-1-17',
  'The last day of the period so computed shall be included, unless it is a Saturday, a Sunday, or a legal holiday, in which event the period runs until 5:00 p.m. on the next day which is not a Saturday, a Sunday, or a legal holiday.',
);

// --- the retention request: ARSD 5:02:06:03.02, made under SDCL 16-1-2.2 ---

const RETENTION_REQUEST = cite(
  'ARSD 5:02:06:03.02',
  'https://sdlegislature.gov/api/Rules/05:02:06:03.02.html',
  "By the first Tuesday in August, an incumbent justice of the Supreme Court shall request the secretary of state to place the justice's name on the Supreme Court justice retention ballot.",
);

const FIVE_PM = '17:00';
const SECRETARY_OF_STATE = 'the Secretary of State';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's holidays of the date's year and its neighbours as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  const days = [year - 1, year, year + 1].flatMap((y) => {
    try {
      return holidays(y).holidays;
    } catch (error) {
      if (error instanceof RangeError) {
        return []; // a year the state's calendar does not serve has no listed holiday
      }
      throw error;
    }
  });
  return { state: STATE, year, holidays: days };
}

/** SDCL 12-1-17: a last day on a Saturday, a Sunday or a legal holiday runs to the next open day. */
function lastDay(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const calendar = calendarAround(unrolled, holidays);
  let value = unrolled;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return { value, citation: value === unrolled ? citation : NEXT_OPEN_DAY };
}

function emptyTrack(track: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: SD_NO_FEE },
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/** The circuit judge's nominating petition, filed with the Secretary of State by the 12-6-4 deadline. */
function circuitTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(primary);
  const deadline = selectVersion(PETITION_DEADLINE, primary);
  const due = lastDay(deadline.day(year), deadline.citation, holidays);
  const january1 = `${String(year)}-01-01`;
  return {
    ...emptyTrack('nonpartisan', due),
    opensOn: { value: january1, citation: deadline.citation },
    closesTime: { value: FIVE_PM, citation: deadline.citation },
    petitionOpens: { value: january1, citation: CIRCULATION_OPENS },
    petitionDue: due,
    signatures: { value: { kind: 'fixed', count: 50 }, citation: JUDICIAL_PETITION },
    whereToFile: { value: SECRETARY_OF_STATE, citation: JUDICIAL_PETITION },
    withdrawalDeadline: lastDay(addDays(due.value, 2), deadline.withdrawal, holidays),
  };
}

/** The incumbent justice's request for the retention ballot, by the first Tuesday in August. */
function retentionTrack(general: IsoDate): TrackOut {
  const due = nthWeekdayOfMonth(yearOf(general), 8, TUESDAY, 1);
  return {
    ...emptyTrack('incumbent', { value: due, citation: RETENTION_REQUEST }),
    signatures: { value: { kind: 'none' }, citation: RETENTION_REQUEST },
    whereToFile: { value: SECRETARY_OF_STATE, citation: RETENTION_REQUEST },
  };
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== SD_COURT_CIRCUIT && office.trackSet !== SD_COURT_RETENTION) {
    throw new RangeError(`SD courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (office.trackSet === SD_COURT_CIRCUIT) {
    // The petition nominates for the primary; the general's nominees are the primary's (SDCL 12-9-14),
    // or every candidate when no more than two file for a position (SDCL 12-9-8).
    return contestRef.kind === 'primary' ? [circuitTrack(contestRef.date, holidays)] : [];
  }
  return contestRef.kind === 'retention' ? [retentionTrack(contestRef.date)] : [];
}

// --- run plans (PIPE-runplan-format, D-479, D-614) ---

/** The newest text the notes quote: SDCL 12-27-3 as SL 2018, ch 84, § 4 left it (in force 1 July 2018). */
const RUN_PLAN_FROM: IsoDate = '2018-07-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFICATIONS = cite(
  'S.D. Const. art. V, sec. 6',
  'https://sdlegislature.gov/api/Statutes/Constitution/5-6.html',
  'Justices of the Supreme Court and judges of circuit courts must be licensed to practice law in the state of South Dakota.',
);
const APPOINTMENT = cite(
  'S.D. Const. art. V, sec. 7',
  'https://sdlegislature.gov/api/Statutes/Constitution/5-7.html',
  'A vacancy, as defined by law, in the office of a Supreme Court justice or circuit court judge, shall be filled by appointment of the Governor from one of two or more persons nominated by the judicial qualifications commission.',
);
const COMMITTEE = code(
  '12-27-3',
  'A candidate shall file a statement of organization for a candidate campaign committee with the secretary of state not later than fifteen days after becoming a candidate pursuant to this chapter',
  RUN_PLAN_FROM,
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes, withCommittee: boolean): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // SDCL 12-27-3 counts from the day the person becomes a candidate, which the data does not hold.
    ...(withCommittee
      ? [step('register_committee', 'always', null, ['finance_registration'])]
      : []),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(notes: StepNotes, withCommittee: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(notes, withCommittee),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A circuit judge candidate: the petition of fifty signers, filed with the Secretary of State. */
const CIRCUIT_PLAN = template(
  {
    check_eligibility: note(QUALIFICATIONS),
    collect_signatures: note(JUDICIAL_PETITION),
    file_paperwork: note(JUDICIAL_PETITION),
    register_committee: note(COMMITTEE),
  },
  true,
);
/**
 * A Supreme Court seat: the Governor appoints from the commission's nominees, and the justice then
 * asks to stand for retention; nobody files a petition for the seat.
 */
const RETENTION_PLAN = template(
  {
    check_eligibility: note(APPOINTMENT),
    prepare_declaration: note(RETENTION_REQUEST),
    file_paperwork: note(RETENTION_REQUEST),
  },
  false,
);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM) {
    return null;
  }
  if (officeTypeId === 'trial-judge' && (track === 'nonpartisan' || track === null)) {
    return CIRCUIT_PLAN;
  }
  if (officeTypeId === 'state-appellate-judge' && (track === 'incumbent' || track === null)) {
    return RETENTION_PLAN;
  }
  return null;
}

export const sdCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [SD_COURT_CIRCUIT, SD_COURT_SUPREME_RETENTION],
  trackSets: [SD_COURT_CIRCUIT, SD_COURT_RETENTION],
  runPlanOfficeTypes: ['state-appellate-judge', 'trial-judge'],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  // The State Canvassing Board opens the returns within seven days and may adjourn up to ten days for
  // late returns (SDCL 12-20-47): the code fixes no day the canvass is done.
  certificationDate: () => null,
  runPlan,
};

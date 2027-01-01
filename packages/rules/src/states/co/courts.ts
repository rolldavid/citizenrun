// Colorado's courts (D-950): every justice and judge of a court of record is appointed from a
// nominating commission's list and then stands only for retention, a yes-or-no question on the
// general election ballot (Colo. Const. art. VI, secs. 20 and 25). The justice or judge who wants
// another term files a declaration of intent with the Secretary of State not more than six months
// nor less than three months before that general election, the one paper of the contest, written
// as the incumbent's track. The question is a retention contest (O-E): no party, and it elects
// nobody outright. Denver's county judges are outside these sections (art. VI, sec. 26): the city's
// charter has them file the same declaration with Denver's Election Commission and puts their
// retention question on the same November ballot (Denver Charter 4.1.5). Which year a seat is up
// follows its judge's appointment, so the template gives no stagger and stage 4 counts the years
// unknown (D-923).
import { novemberElectionDay, roll } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { coStatewideCertificationDate } from './statewide.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

export const CO_COURT_RETENTION = 'co_court_retention';

/** The office types this part answers the run plan of. */
export const CO_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/**
 * The first contest date the part serves: the earliest contest its fixtures reproduce is the 2022
 * general election, and the constitution's retention text and the election code's computation of
 * time read here were in force then.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** The Office of Legislative Legal Services' publication of the constitution and the statutes. */
const CONSTITUTION = 'https://olls.info/crs-archive/CRS-2026-CONSTITUTION.htm';
const TITLE_1 = 'https://olls.info/crs-archive/CRS-2026-TITLE-1.htm';
/** The Charter of the City and County of Denver, on the city's own host. */
const DENVER_CHARTER =
  'https://www.denvergov.org/files/assets/public/v/1/city-council/documents/denvercitycharter.pdf';

/** The template key of the County Court of the City and County of Denver (art. VI, sec. 26). */
export const DENVER_COUNTY_COURT_KEY = 'denver-county-court-judge';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FIRST_SERVED_DATE, validTo: null };
}

const GENERAL_ELECTION = cite(
  'C.R.S. 1-4-201',
  TITLE_1,
  'A general election shall be held in all precincts in this state on the Tuesday succeeding the first Monday of November in every even-numbered year.',
);
const RETENTION_QUESTION = cite(
  'Colo. Const. art. VI, sec. 25',
  CONSTITUTION,
  'Upon the filing of such a declaration, a question shall be placed on the appropriate ballot at such general election, as follows: "Shall Justice (Judge) .... of the Supreme (or other) Court be retained in office? YES/..../NO/..../."',
);
const DECLARATION_WINDOW = cite(
  'Colo. Const. art. VI, sec. 25',
  CONSTITUTION,
  'shall file with the secretary of state, not more than six months nor less than three months prior to the general election next prior to the expiration of his then term of office, a declaration of his intent to run for another term.',
);
const FIRST_DAY_MOVED = cite(
  'C.R.S. 1-1-106(4)',
  TITLE_1,
  'If the last day for any act to be done or the last day of any period is a Saturday, Sunday, or legal holiday and completion of such act involves a filing or other action during business hours, the period is extended to include the next day which is not a Saturday, Sunday, or legal holiday.',
);
const LAST_DAY_MOVED = cite(
  'C.R.S. 1-1-106(5)',
  TITLE_1,
  'If the state constitution or a state statute requires doing an act in "not less than" or "no later than" or "at least" a certain number of days or "prior to" a certain number of days or a certain number of months "before" the date of an election, or any phrase that suggests a similar meaning, the period is shortened to and ends on the prior business day that is not a Saturday, Sunday, or legal holiday,',
);

const DENVER_DECLARATION = cite(
  'Denver Charter 4.1.5',
  DENVER_CHARTER,
  "A Judge of the County Court who shall desire to retain judicial office for a succeeding term shall file with the Election Commission not more than six months nor less than three months prior to the next biennial November state election next prior to the expiration of the Judge's then term of office, a declaration of intent to run for another term.",
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`CO courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== CO_COURT_RETENTION) {
    throw new RangeError(`CO courts: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== CO_COURT_RETENTION) {
    throw new RangeError(`CO courts: unknown track set ${office.trackSet}`);
  }
}

/**
 * The retention question is on the general election ballot of each even year (art. VI, sec. 25;
 * 1-4-201; Denver Charter 4.1.5's biennial November state election): a retention contest (O-E) on
 * the general's date. An odd year has no general election, so no contest (D-923).
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/**
 * The same numerical day `months` months before the general election (1-1-106(3)). The general
 * election falls on November 2 to 8, a day every month has.
 */
function monthsBefore(general: IsoDate, months: number): IsoDate {
  const month = Number(general.slice(5, 7)) - months;
  return `${general.slice(0, 4)}-${String(month).padStart(2, '0')}-${general.slice(8, 10)}`;
}

/**
 * The first day: six months before the general election, extended to the next business day when it
 * is a Saturday, Sunday or legal holiday (1-1-106(4)). Six months before a November Tuesday is
 * always a Sunday, so the first day is always moved.
 */
export function declarationOpens(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = monthsBefore(general, 6);
  const value = roll(unrolled, 'next_business_day', holidays(yearOf(general)));
  return { value, citation: value === unrolled ? DECLARATION_WINDOW : FIRST_DAY_MOVED };
}

/**
 * The last day: three months before the general election, shortened to the prior business day when
 * it is a Saturday, Sunday or legal holiday (1-1-106(5)).
 */
export function declarationCloses(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const unrolled = monthsBefore(general, 3);
  const value = roll(unrolled, 'previous_business_day', holidays(yearOf(general)));
  return { value, citation: value === unrolled ? DECLARATION_WINDOW : LAST_DAY_MOVED };
}

/**
 * A Denver county judge's declaration (Denver Charter 4.1.5): the same window, filed with Denver's
 * Election Commission. The last day, three months before a November election Tuesday, is always a
 * Monday. No text read moves a charter filing day off a weekend (1-1-106 governs a period the state
 * constitution or a statute sets), and six months before is always a Sunday, so the first day is
 * not known (null) rather than guessed.
 */
function denverTrack(contest: ContestRef): TrackOut {
  return {
    track: 'incumbent',
    opensOn: null,
    closesOn: { value: monthsBefore(contest.date, 3), citation: DENVER_DECLARATION },
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: DENVER_DECLARATION },
    signatures: { value: { kind: 'none' }, citation: DENVER_DECLARATION },
    alternatives: [],
    whereToFile: {
      value: 'the Election Commission of the City and County of Denver',
      citation: DENVER_DECLARATION,
    },
    withdrawalDeadline: null,
  };
}

/** The declaration of intent to run for another term: the incumbent's track. */
function retentionTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  return {
    track: 'incumbent',
    opensOn: declarationOpens(contest.date, holidays),
    closesOn: declarationCloses(contest.date, holidays),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: DECLARATION_WINDOW },
    signatures: { value: { kind: 'none' }, citation: DECLARATION_WINDOW },
    alternatives: [],
    whereToFile: { value: 'the secretary of state', citation: DECLARATION_WINDOW },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertTrackSet(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  if (office.templateKey === DENVER_COUNTY_COURT_KEY) {
    return [denverTrack(contest)];
  }
  return [retentionTrack(contest, holidays)];
}

/**
 * No computable date: the Secretary of State certifies the statewide results after the counties'
 * abstracts and every mandatory recount (1-10-105(1)), and no section read fixes the day (D-322).
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  return coStatewideCertificationDate(contest);
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting justice's or judge's plan for another term: the generic steps in their order
 * (PIPE-runplan-format); the paper is the declaration of intent of art. VI, sec. 25, with no fee
 * and no petition, and the ballot is the retention question.
 */
export const CO_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: 'CO',
  validFrom: FIRST_SERVED_DATE,
  steps: [
    {
      id: 'check_eligibility',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'choose_ballot_line',
      when: 'partisan',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['petition'],
      note: null,
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['declaration'],
      note: note(DECLARATION_WINDOW),
    },
    {
      id: 'pay_filing_fee',
      when: 'fee',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'file_paperwork',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'confirm_on_ballot',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: note(RETENTION_QUESTION),
    },
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting justice or judge files, and only the declaration of intent. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!CO_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < CO_COURT_RETENTION_PLAN.validFrom ? null : CO_COURT_RETENTION_PLAN;
}

export const coCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [CO_COURT_RETENTION],
  trackSets: [CO_COURT_RETENTION],
  runPlanOfficeTypes: CO_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};

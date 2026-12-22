// Oregon's courts (D-950): the seven justices of the Supreme Court, the thirteen judges of the Court
// of Appeals and the judge of the Tax Court, elected statewide, and the circuit judges of the 27
// judicial districts, each to a six-year term on the nonpartisan ballot. A judge is elected at the
// nominating election held with the May primary when a candidate wins a majority, and otherwise the
// two highest stand at the November general (ORS 249.088). A body of several judges has seats up at
// every even-year election (D-993 item 1); a single judgeship's year is its own, so it has a contest
// only on the office's derived cycle (D-923, D-942). From 2026 an incumbent files seven days before
// the other candidates (ORS 260.034).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  SATURDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
  weekdayOf,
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

/** A body of several judges: seats up at every even-year nominating election and general. */
export const OR_COURT_JUDICIAL = 'or_court_judicial';
/** A single judgeship: elected in the years of its own six-year term only. */
export const OR_COURT_POSITION = 'or_court_position';
/** The declaration of candidacy or nominating petition for a judicial office (the track set). */
export const OR_COURT_TRACKS = 'or_court_judicial';

/** The office types this part answers the run plan of. */
export const OR_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

const STATE = 'OR';
/** The first day the part's citations serve: the 2021 calendar opens the 2022 filing period. */
export const FIRST_SERVED_DATE: IsoDate = '2021-01-01';
const FIRST_SERVED_YEAR = 2022;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2060;
/** 2024 Or. Laws ch. 9, sec. 23(4): "Section 17b of this 2024 Act becomes operative on January 1, 2026." */
export const INCUMBENT_FROM: IsoDate = '2026-01-01';

const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors';
const CHAPTER_249 = `${ORS}/ors249.html`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// --- the election days ---

const PRIMARY_DAY = cite(
  'ORS 254.056(2)',
  `${ORS}/ors254.html`,
  '(2) The primary election shall be held on the third Tuesday in May of each even-numbered year.',
);
const RUNOFF_AT_GENERAL = cite(
  'ORS 249.088(1)(a)',
  CHAPTER_249,
  '(a) Unless a candidate for nonpartisan office receives a majority of the votes cast for the office, the two candidates who receive the highest number of votes are nominated.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`OR courts: no rules for ${String(year)}`);
  }
}

/** The primary: the third Tuesday in May of each even year (ORS 254.056(2)). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/** The nominating election at the primary, which elects on a majority, and the general after it. */
function judicialContests(year: number, primaryCitation: Citation): ContestOut[] {
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: primaryCitation,
      // A candidate with a majority of the votes cast for the office is elected (ORS 249.088(1)(b)).
      electsOutright: true,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: RUNOFF_AT_GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== OR_COURT_JUDICIAL && office.schedule !== OR_COURT_POSITION) {
    throw new RangeError(`OR courts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === OR_COURT_JUDICIAL) {
    // Part of the body is elected at every even-year election (the template's elected_in_part).
    return judicialContests(year, PRIMARY_DAY);
  }
  // A single judgeship is elected in the year its own term ends: only its derived cycle says which.
  const cycle = cycleOf(office, undefined);
  if (cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  return judicialContests(year, year === cycle.first ? cycle.citation : PRIMARY_DAY);
}

// --- the declaration of candidacy: ORS 249.037, 249.056, 249.170, 260.034, 246.021 ---

const WINDOW = cite(
  'ORS 249.037(1)',
  CHAPTER_249,
  '(1) Except as otherwise provided in this section, a nominating petition or declaration of candidacy shall be filed not sooner than the 250th day and not later than the 70th day before the date of the nominating election.',
);
const OPENS_DAYS_BEFORE = 250;
const CLOSES_DAYS_BEFORE = 70;
const INCUMBENT_DEADLINE = cite(
  'ORS 260.034',
  `${ORS}/ors260.html`,
  'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  INCUMBENT_FROM,
);
const INCUMBENT_DAYS_EARLIER = 7;
const DUE_AT_FIVE = cite(
  'ORS 246.021(1)',
  `${ORS}/ors246.html`,
  '(1) Except as provided in ORS 247.012 and subsection (2) of this section, an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
);
const WITHDRAWAL = cite(
  'ORS 249.170(1)',
  CHAPTER_249,
  '(1) A candidate who has filed a declaration of candidacy or a nominating petition may withdraw not later than the 67th day before the date of the primary election by filing a statement of withdrawal with the filing officer with whom the declaration or petition was filed.',
);
const WITHDRAWAL_DAYS_BEFORE = 67;
const WITH_SECRETARY = cite(
  'ORS 249.035(1)',
  CHAPTER_249,
  '(1) State office, United States Senator or Representative in Congress shall be filed with the Secretary of State.',
);
const APPELLATE_FEE = cite(
  'ORS 249.056(1)(b)',
  CHAPTER_249,
  '(b) Governor, Secretary of State, State Treasurer, Attorney General, Commissioner of the Bureau of Labor and Industries, Representative in Congress, judge of the Supreme Court, Court of Appeals or Oregon Tax Court, or executive officer or auditor of a metropolitan service district, $100.',
);
const CIRCUIT_FEE = cite(
  'ORS 249.056(1)(c)',
  CHAPTER_249,
  '(c) County officer, district attorney, county judge who exercises judicial functions or circuit court judge, $50.',
);
const SECRETARY_OF_STATE = 'the Secretary of State';
const TAX_COURT_KEY = 'tax-court-judge';

/** Whether the incumbent's earlier deadline applies to the nominating election on `primary`. */
type IncumbentRule = { readonly earlier: boolean };
const INCUMBENT_RULE: readonly Versioned<IncumbentRule>[] = [
  { validFrom: FIRST_SERVED_DATE, validTo: addDays(INCUMBENT_FROM, -1), rule: { earlier: false } },
  { validFrom: INCUMBENT_FROM, validTo: null, rule: { earlier: true } },
];

/** A Saturday, a Sunday or a holiday of the state's calendar (ORS 246.021(1)). */
function isClosed(d: IsoDate, holidays: StateHolidays): boolean {
  const weekday = weekdayOf(d);
  if (weekday === SATURDAY || weekday === SUNDAY) {
    return true;
  }
  try {
    return holidays(yearOf(d)).holidays.some((h) => h.date === d);
  } catch (error) {
    if (error instanceof RangeError) {
      return false; // a year the state's calendar does not serve has no listed holiday
    }
    throw error;
  }
}

/** ORS 246.021(1): a document due on a Saturday, Sunday or holiday is due on the next business day. */
function dueDay(unrolled: IsoDate, citation: Citation, holidays: StateHolidays): Computed<IsoDate> {
  let value = unrolled;
  while (isClosed(value, holidays)) {
    value = addDays(value, 1);
  }
  return computed(value, value === unrolled ? citation : DUE_AT_FIVE);
}

/** The judges' filing fee: $100 for the Supreme Court, the Court of Appeals and the Tax Court, $50 for a circuit judge. */
function feeOf(office: OfficeRef): Computed<{ kind: 'fixed'; cents: number }> | null {
  if (office.officeTypeId === 'state-appellate-judge' || office.templateKey === TAX_COURT_KEY) {
    return computed({ kind: 'fixed', cents: 10_000 }, APPELLATE_FEE);
  }
  if (office.officeTypeId === 'trial-judge') {
    return computed({ kind: 'fixed', cents: 5_000 }, CIRCUIT_FEE);
  }
  return null;
}

function declaration(
  kind: TrackKind,
  office: OfficeRef,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const deadline = daysBefore(primary, CLOSES_DAYS_BEFORE);
  const closesOn =
    kind === 'incumbent'
      ? dueDay(daysBefore(deadline, INCUMBENT_DAYS_EARLIER), INCUMBENT_DEADLINE, holidays)
      : dueDay(deadline, WINDOW, holidays);
  const fee = feeOf(office);
  return {
    track: kind,
    opensOn: computed(daysBefore(primary, OPENS_DAYS_BEFORE), WINDOW),
    closesOn,
    closesTime: computed('17:00', DUE_AT_FIVE),
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: fee === null ? null : computed({ kind: 'none' }, fee.citation),
    alternatives: [],
    whereToFile: computed(SECRETARY_OF_STATE, WITH_SECRETARY),
    withdrawalDeadline: dueDay(daysBefore(primary, WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL, holidays),
  };
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== OR_COURT_TRACKS) {
    throw new RangeError(`OR courts: unknown track set ${office.trackSet}`);
  }
  // The general's nominees are the nominating election's two highest (ORS 249.088(1)(a)): no paper
  // is filed for it.
  if (contestRef.date < FIRST_SERVED_DATE || contestRef.kind !== 'primary') {
    return [];
  }
  const tracks = [declaration('nonpartisan', office, contestRef.date, holidays)];
  if (selectVersion(INCUMBENT_RULE, contestRef.date).earlier) {
    tracks.unshift(declaration('incumbent', office, contestRef.date, holidays));
  }
  return tracks;
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const BECOME_A_CANDIDATE = cite(
  'ORS 249.020(1)',
  CHAPTER_249,
  '(1) An eligible elector may become a candidate for nonpartisan office, or for the nomination to an office by the major political party of which the elector is a member, by filing a nominating petition or a declaration of candidacy.',
);
const FEE_WITH_DECLARATION = cite(
  'ORS 249.020(2)',
  CHAPTER_249,
  '(2) At the time of filing, a declaration of candidacy shall be accompanied by the filing fee specified in ORS 249.056.',
);
const PETITION_SHEETS = cite(
  'ORS 249.020(3)',
  CHAPTER_249,
  '(3) At the time of filing, a nominating petition shall contain the signature sheets described under ORS 249.064.',
);
const JUDGE_IS_NONPARTISAN = cite(
  'ORS 249.002(4)',
  CHAPTER_249,
  '(4) “Judge” means judge of the Supreme Court, Court of Appeals, circuit court or the Oregon Tax Court.',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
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
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(validFrom: IsoDate, notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const COMMON_NOTES: StepNotes = {
  check_eligibility: note(JUDGE_IS_NONPARTISAN),
  collect_signatures: note(PETITION_SHEETS),
  prepare_declaration: note(BECOME_A_CANDIDATE),
  pay_filing_fee: note(FEE_WITH_DECLARATION),
};
/** A candidate for a judgeship: the declaration with its fee, or a nominating petition, at the Secretary of State. */
const CANDIDATE_PLAN = template(FIRST_SERVED_DATE, {
  ...COMMON_NOTES,
  file_paperwork: note(WITH_SECRETARY),
});
/** A judge seeking re-election to the same office: the same papers, seven days before the others. */
const INCUMBENT_PLAN = template(INCUMBENT_FROM, {
  ...COMMON_NOTES,
  file_paperwork: note(INCUMBENT_DEADLINE),
});

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!OR_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  if (kind === 'nonpartisan' || kind === null) {
    return CANDIDATE_PLAN;
  }
  if (kind === 'incumbent' && on >= INCUMBENT_FROM) {
    return INCUMBENT_PLAN;
  }
  return null;
}

export const orCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [OR_COURT_JUDICIAL, OR_COURT_POSITION],
  trackSets: [OR_COURT_TRACKS],
  runPlanOfficeTypes: OR_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  // The Secretary of State canvasses and certifies "not later than the 37th day after any election"
  // (ORS 254.555(1)); no section read fixes the day (D-322).
  certificationDate: () => null,
  runPlan,
};

// Minnesota's school and education boards (D-950, D-951): the school district general election
// (Minn. Stat. 205A.04) with or without the August primary a board may choose by resolution
// (205A.03), and the affidavit of candidacy filed with the school district clerk in the window
// 205A.06, subd. 1a, sets for each. 2025 c 39 art 8 s 79 moved the window of a district with no
// primary from the 98th-to-84th days before the general election to the 112th-to-98th days, from
// 1 January 2026. A board chooses the odd or the even year of its general election (205A.04,
// subd. 3), so each schedule gives the statute's date in every year and no office's years are
// guessed from it (D-923). Write-in votes need no request (204B.09, subd. 3(c)): no write-in track.
// A last day on a weekend or legal holiday moves to the next business day (645.15).
import { LOCAL_FEE_PETITION } from './fee-petition.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const STATE = 'MN';
const STATUTES = 'https://www.revisor.mn.gov/statutes/cite/';
const STATUTES_2024 = 'https://www.revisor.mn.gov/statutes/2024/cite/';

/** The school district general election alone (205A.04): a district with no primary. */
export const MN_SCHOOL_GENERAL = 'mn_school_general';
/** The August primary (205A.03) and the general election: a district that chose a primary. */
export const MN_SCHOOL_PRIMARY_GENERAL = 'mn_school_primary_general';
/**
 * A board no source read sizes or dates: whether it holds a primary and in which year it is
 * elected are the board's choices (205A.03, 205A.04, subd. 3), and no term is written for its
 * placeholder office, so the schedule gives no contest (D-330, D-923).
 */
export const MN_SCHOOL_UNKNOWN = 'mn_school_unknown';
/** The affidavit of candidacy of a district with no primary (205A.06, subd. 1a, second sentence). */
export const MN_SCHOOL_NONPARTISAN = 'mn_school_nonpartisan';
/** The affidavit of candidacy of a district with a primary (205A.06, subd. 1a, first sentence). */
export const MN_SCHOOL_PRIMARY_NONPARTISAN = 'mn_school_primary_nonpartisan';

/**
 * The earliest edition of Minnesota Statutes read with each section's current text (the 2016
 * edition of 205A.06 reads as the 2024 one); the part answers no contest before it.
 */
const TEXT_FROM: IsoDate = '2016-01-01';
/** 2025 c 39 art 8 s 79: "This section is effective January 1, 2026." */
const NEW_WINDOW_FROM: IsoDate = '2026-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DATE = cite(
  'Minn. Stat. 205A.04, subd. 1',
  `${STATUTES}205A.04`,
  'The general election in each school district must be held on the first Tuesday after the first Monday in November of either the odd-numbered or the even-numbered year.',
);
const PRIMARY_DATE = cite(
  'Minn. Stat. 205A.03, subd. 2',
  `${STATUTES}205A.03`,
  'The school district primary must be held on the second Tuesday in August in the year when the school district general election is held.',
);

const PRIMARY_WINDOW = cite(
  'Minn. Stat. 205A.06, subd. 1a',
  `${STATUTES}205A.06`,
  'In school districts that have adopted a resolution to choose nominees for school board by a primary election, affidavits of candidacy must be filed with the school district clerk no earlier than the 84th day and no later than the 70th day before the second Tuesday in August in the year when the school district general election is held.',
);
const NO_PRIMARY_WINDOW_OLD = cite(
  'Minn. Stat. 205A.06, subd. 1a (2024)',
  `${STATUTES_2024}205A.06`,
  'In all other school districts, affidavits of candidacy must be filed no earlier than the 98th day and no later than the 84th day before the school district general election.',
  TEXT_FROM,
  daysBefore(NEW_WINDOW_FROM, 1),
);
const NO_PRIMARY_WINDOW = cite(
  'Minn. Stat. 205A.06, subd. 1a; 2025 Minn. Laws ch. 39, art. 8, sec. 79',
  `${STATUTES}205A.06`,
  'In all other school districts, affidavits of candidacy must be filed no earlier than the 112th day and no later than the 98th day before the school district general election.',
  NEW_WINDOW_FROM,
);

type Window = { readonly from: number; readonly to: number; readonly citation: Citation };

const NO_PRIMARY_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: NO_PRIMARY_WINDOW_OLD.validTo,
    rule: { from: 98, to: 84, citation: NO_PRIMARY_WINDOW_OLD },
  },
  {
    validFrom: NEW_WINDOW_FROM,
    validTo: null,
    rule: { from: 112, to: 98, citation: NO_PRIMARY_WINDOW },
  },
];
const PRIMARY_WINDOWS: readonly Versioned<Window>[] = [
  { validFrom: TEXT_FROM, validTo: null, rule: { from: 84, to: 70, citation: PRIMARY_WINDOW } },
];

const FEE = cite(
  'Minn. Stat. 205A.06, subd. 3',
  `${STATUTES}205A.06`,
  'The filing fee for a school district office is $2.',
);
const WITH_CLERK = cite(
  'Minn. Stat. 205A.06, subd. 1',
  `${STATUTES}205A.06`,
  'An individual who is eligible and desires to become a candidate for an office to be voted on at the election must file an affidavit of candidacy with the school district clerk.',
);
const MINNEAPOLIS_FILING = cite(
  'Minn. Stat. 128D.08, subd. 1',
  `${STATUTES}128D.08`,
  'All candidates for school director shall file for office in the manner provided for municipal officers in the city of Minneapolis and a number of candidates equal to twice the number of board vacancies shall be nominated at the school primary election.',
);
const WITHDRAWAL = cite(
  'Minn. Stat. 205A.06, subd. 5',
  `${STATUTES}205A.06`,
  'A candidate for a school district elective office may withdraw from the election by filing an affidavit of withdrawal with the school district clerk no later than 5:00 p.m. two days after the last day for filing affidavits of candidacy.',
);
const COMPUTATION = cite(
  'Minn. Stat. 645.15',
  `${STATUTES}645.15`,
  'When the last day of the period falls on Saturday, Sunday, or a legal holiday, that day shall be omitted from the computation.',
);

/** The Special School District No. 1 offices of the template, whose candidates file with the city. */
const MINNEAPOLIS_KEY = /^minneapolis-/;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in August (205A.03, subd. 2). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** The first Tuesday after the first Monday in November (205A.04, subd. 1). */
function generalDate(year: number): IsoDate {
  return novemberElectionDay(year);
}

function assertServed(year: number): void {
  if (year < yearOf(TEXT_FROM)) {
    throw new RangeError(
      `mn schools: no school district election text is read for ${String(year)}`,
    );
  }
}

function contest(date: IsoDate, kind: 'primary' | 'general', citation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation: citation, electsOutright: false };
}

/** 645.15: a last day on a Saturday, a Sunday or a legal holiday moves to the next business day. */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

function whereToFile(office: OfficeRef): Computed<string> {
  return MINNEAPOLIS_KEY.test(office.templateKey)
    ? computed('the filing office for Minneapolis municipal officers', MINNEAPOLIS_FILING)
    : computed('the school district clerk', WITH_CLERK);
}

/** The one affidavit window of `contest`, counted back from `anchor`; the fee and the withdrawal. */
function affidavitTrack(
  office: OfficeRef,
  anchor: IsoDate,
  contestDate: IsoDate,
  windows: readonly Versioned<Window>[],
  holidays: StateHolidays,
): TrackOut {
  const window = selectVersion(windows, contestDate);
  const unrolled = daysBefore(anchor, window.to);
  const closes = lastDay(unrolled, holidays);
  return {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(anchor, window.from), window.citation),
    closesOn: computed(closes, closes === unrolled ? window.citation : COMPUTATION),
    // 205A.06, subd. 2 leaves the closing time to the clerk's notice: no hour is stated.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 200 }, FEE),
    signatures: computed<SignatureRule>({ kind: 'none' }, WITH_CLERK),
    // 204B.11, subd. 2(d) sets the petition in place of the fee at the lesser of 500 signatures or
    // five percent of a vote count the rules interface does not carry: not expressed.
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: computed(lastDay(addDays(closes, 2), holidays), WITHDRAWAL),
  };
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MN_SCHOOL_GENERAL:
      return [contest(generalDate(year), 'general', GENERAL_DATE)];
    case MN_SCHOOL_UNKNOWN: {
      // The board's year is known only from its derived cycle (D-942); whether it holds a primary
      // is not, so only the general is given.
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && inCycle(cycle, year)
        ? [contest(generalDate(year), 'general', GENERAL_DATE)]
        : [];
    }
    case MN_SCHOOL_PRIMARY_GENERAL:
      return [
        contest(primaryDate(year), 'primary', PRIMARY_DATE),
        contest(generalDate(year), 'general', GENERAL_DATE),
      ];
    default:
      throw new RangeError(`mn schools: unknown schedule ${office.schedule}`);
  }
}

function tracksFor(
  office: OfficeRef,
  { date, kind }: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(date));
  switch (office.trackSet) {
    case MN_SCHOOL_NONPARTISAN:
      // The window counts back from the general election; no primary nominates.
      return kind === 'general'
        ? [affidavitTrack(office, date, date, NO_PRIMARY_WINDOWS, holidays)]
        : [];
    case MN_SCHOOL_PRIMARY_NONPARTISAN:
      // One affidavit, filed before the primary, puts the candidate on both ballots (205A.03,
      // subd. 4): the track belongs to the primary.
      return kind === 'primary'
        ? [affidavitTrack(office, primaryDate(yearOf(date)), date, PRIMARY_WINDOWS, holidays)]
        : [];
    default:
      throw new RangeError(`mn schools: unknown track set ${office.trackSet}`);
  }
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const DECLARATION: Note = {
  quote: WITH_CLERK.quote,
  sourceUrl: WITH_CLERK.sourceUrl,
  ruleCitation: WITH_CLERK.citation,
};
const FEE_NOTE: Note = {
  quote:
    'A candidate for school district office may file a petition in place of the filing fees in subdivision 3.',
  sourceUrl: `${STATUTES}205A.06`,
  ruleCitation: 'Minn. Stat. 205A.06, subd. 4',
};
const ELIGIBILITY: Note = {
  quote:
    'A sex offender who has been convicted of an offense for which registration is required under section 243.166 is ineligible to become a candidate for the office of school board member and may not file an affidavit of candidacy for that office.',
  sourceUrl: `${STATUTES}205A.06`,
  ruleCitation: 'Minn. Stat. 205A.06, subd. 1b',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The generic steps in the generic order with their generic `when` and form kinds (D-614). */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: TEXT_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION),
    step('pay_filing_fee', 'fee', 'closes_on', [], FEE_NOTE),
    step('file_paperwork', 'always', 'closes_on', [], LOCAL_FEE_PETITION),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized affidavit or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || track !== 'nonpartisan' || on < TEXT_FROM) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

export const mnSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MN_SCHOOL_GENERAL, MN_SCHOOL_PRIMARY_GENERAL, MN_SCHOOL_UNKNOWN],
  trackSets: [MN_SCHOOL_NONPARTISAN, MN_SCHOOL_PRIMARY_NONPARTISAN],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest: ref }, holidays) => tracksFor(office, ref, holidays),
  // The school board canvasses between the third and 14th days after the election (205A.10,
  // subd. 3): a range, so no computable date (D-322).
  certificationDate: () => null,
  runPlan: runPlanFor,
};

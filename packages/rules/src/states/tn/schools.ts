// Tennessee's school and education boards (D-950, D-951): the schedule and the filing track set of a
// school board elected at the regular August election on a nonpartisan ballot, and its run plan.
// A county party's option to nominate school board candidates by primary is a local exception
// (D-330): the part gives the nonpartisan track only. The qualifying deadline is the one of Tenn.
// Code Ann. 2-5-101(a)(3) for an August general office with no May primary, which P.A. 2024 ch. 822
// moved from the first Thursday in April to the second Tuesday in March from 6 November 2024.
// A board's election years are given only where an official source anchors them (D-923).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  THURSDAY,
  TUESDAY,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { tnLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'TN';

/** The regular August election of a school board. */
export const TN_SCHOOL_BOARD = 'tn_school_board';
/** A school board's nominating petition, filed by the qualifying deadline. */
export const TN_SCHOOL_NONPARTISAN = 'tn_school_nonpartisan';

/** The Memphis-Shelby County Schools board (the listing's Shelby County School District). */
export const SHELBY_BOARD_KEY = 'shelby-county-board-of-education';

const BILLS = 'https://capitol.tn.gov/Bills/';
const HAMILTON =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';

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

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';
/** P.A. 2024 ch. 822, section 5: "This act takes effect November 6, 2024". */
const PA_2024_822_FROM: IsoDate = '2024-11-06';
const PA_2024_822_TO_BEFORE: IsoDate = '2024-11-05';

/** Tenn. Const. art. VII, sec. 5, as the Tennessee Blue Book prints it. */
export const AUGUST_ELECTION = cite(
  'Tenn. Const. art. VII, sec. 5',
  'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf',
  'Elections for judicial and other civil officers shall be held on the first Thursday in August, one thousand eight hundred and seventy, and forever thereafter on the first Thursday in August next preceding the expiration of their respective terms of service.',
  FROM,
);

/**
 * The years an official source shows a board's every seat on the August ballot. The Shelby County
 * Election Commission lists Divisions 1 to 9 of the Memphis Shelby County School Board on the
 * county general election of 6 August 2026; its 2022 and 2024 ballots carried only some divisions,
 * so those years are not the whole board's and are not listed.
 */
export const ANCHORED_YEARS: Readonly<Record<string, readonly number[]>> = {
  [SHELBY_BOARD_KEY]: [2026],
};

type Qualifying = {
  readonly month: number;
  readonly weekday: typeof THURSDAY | typeof TUESDAY;
  readonly n: 1 | 2;
  readonly citation: Citation;
};

/** Tenn. Code Ann. 2-5-101(a)(3): the text P.A. 2024 ch. 822, section 2 deleted and the text it substituted. */
const QUALIFYING: readonly Versioned<Qualifying>[] = [
  {
    validFrom: FROM,
    validTo: PA_2024_822_TO_BEFORE,
    rule: {
      month: 4,
      weekday: THURSDAY,
      n: 1,
      citation: cite(
        'Tenn. Code Ann. 2-5-101(a)(3)',
        `${BILLS}113/Amend/SA0906.pdf`,
        "In the event no May primary authorized under § 2-13-203 is called for any office to be filled in the regular August general election, then the candidates shall qualify by filing their petitions no later than twelve o'clock (12:00) noon, prevailing time, on the first Thursday in April.",
        FROM,
        PA_2024_822_TO_BEFORE,
      ),
    },
  },
  {
    validFrom: PA_2024_822_FROM,
    validTo: null,
    rule: {
      month: 3,
      weekday: TUESDAY,
      n: 2,
      citation: cite(
        'Tenn. Code Ann. 2-5-101(a)(3)',
        `${BILLS}113/Amend/SA0906.pdf`,
        "In the event no May primary authorized under § 2-13-203 is called for any office to be filled in the regular August general election, then the candidates shall qualify by filing their petitions no later than twelve o'clock (12:00) noon, prevailing time, on the second Tuesday in March.",
        PA_2024_822_FROM,
      ),
    },
  },
];

/** Tenn. Code Ann. 2-5-102(b)(5), effective 1 January 2019. */
const PETITION_ISSUE = cite(
  'Tenn. Code Ann. 2-5-102(b)(5)',
  `${BILLS}110/Bill/HB1933.pdf`,
  "Nominating petitions must not be issued by any administrator, deputy, county election commissioner, or employee of the coordinator's office more than sixty (60) days before the qualifying deadline for the office for which the petition is issued",
  FROM,
);
const PETITION_ISSUE_DAYS = 60;

/** The Hamilton County Election Commission's statement of Tenn. Code Ann. 2-5-204(b)(1). */
const WITHDRAWAL = cite(
  'Tenn. Code Ann. 2-5-204(b)(1)',
  HAMILTON,
  'The general withdrawal deadline is 12:00 noon on the seventh day after the qualifying deadline (T.C.A. § 2-5-204(b)(1)).',
  FROM,
);
const WITHDRAWAL_DAYS = 7;

/** The Hamilton County Election Commission's statement of Tenn. Code Ann. 2-5-101(b)(1). */
const SIGNATURES = cite(
  'Tenn. Code Ann. 2-5-101(b)(1)',
  HAMILTON,
  'Requires 25 valid signatures (excluding the candidate) of eligible voters.',
  FROM,
);
const SIGNATURE_COUNT = 25;

/** The Hamilton County Election Commission's statement that no filing fee is charged. */
const NO_FEE = cite(
  'Hamilton County Election Commission, Candidate Qualifications & Petitions',
  HAMILTON,
  'The State of Tennessee does not use filing fees.',
  FROM,
);
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const PETITION_WITH_QUALIFYING = cite(
  'Tenn. Code Ann. 2-5-101(a)(1)',
  CODE_2026,
  'Candidates shall qualify by filing all nominating petitions, including any duplicate nominating petitions, by the deadlines set out in the schedule in this section.',
  FROM,
);
const WHERE_COUNTY = cite(
  'Tenn. Code Ann. 2-5-104(a)',
  CODE_2026,
  "Each independent or primary candidate, other than those filing under § 2-5-103, and those filing under subsection (b) or subsection (c), shall file the candidate's original nominating petition with the chair or the administrator of elections of the county election commission in the county in which the candidate is a resident and shall file certified duplicates of the nominating petition with the chairs or administrators of the county election commissions in all counties wholly or partially within the area served by the office which the candidate seeks.",
  FROM,
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's holidays of the year before, the year and the year after, as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: STATE,
    year,
    holidays: [year - 1, year, year + 1].flatMap((y) => holidays(y).holidays),
  };
}

/** The regular August election of `year`: the first Thursday in August. */
export function augustElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, THURSDAY, 1);
}

function boardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const years = ANCHORED_YEARS[office.templateKey];
  if (years === undefined) {
    // No cited years for this board: only its derived cycle's (D-942), else none (D-923).
    const cycle = cycleOf(office, undefined);
    if (cycle === undefined || !inCycle(cycle, year)) {
      return [];
    }
  } else if (!years.includes(year)) {
    // No cited cycle for this board in this year: no contest is guessed (D-923).
    return [];
  }
  return [
    {
      date: augustElection(year),
      kind: 'general',
      party: null,
      dateCitation: AUGUST_ELECTION,
      electsOutright: false,
    },
  ];
}

function nonpartisanTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  // A school board is elected at the August general; no primary of this part nominates.
  if (contest.kind !== 'general') {
    return [];
  }
  const qualifying = selectVersion(QUALIFYING, contest.date);
  const closesOn = nthWeekdayOfMonth(
    yearOf(contest.date),
    qualifying.month,
    qualifying.weekday,
    qualifying.n,
  );
  const unrolledIssue = daysBefore(closesOn, PETITION_ISSUE_DAYS);
  // A petition can be issued no earlier than the sixtieth day before; the election office issues it
  // on its first business day from then.
  const opensOn = roll(unrolledIssue, 'next_business_day', calendarAround(unrolledIssue, holidays));
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opensOn, PETITION_ISSUE),
      closesOn: computed(closesOn, qualifying.citation),
      closesTime: computed('12:00', qualifying.citation),
      petitionOpens: computed(opensOn, PETITION_ISSUE),
      petitionDue: computed(closesOn, PETITION_WITH_QUALIFYING),
      fee: computed({ kind: 'none' }, NO_FEE),
      signatures: computed({ kind: 'fixed', count: SIGNATURE_COUNT }, SIGNATURES),
      alternatives: [],
      whereToFile: computed('the county election commission', WHERE_COUNTY),
      withdrawalDeadline: computed(addDays(closesOn, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in order; the petition is the qualifying paper, so it is due on `closes_on`. */
function nonpartisanTemplate(validFrom: IsoDate, qualifying: Citation): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    anchor: step.id === 'collect_signatures' ? 'closes_on' : step.anchor,
    formKinds: [...step.formKinds],
    note: step.id === 'collect_signatures' ? noteOf(qualifying) : null,
  }));
  return {
    state: STATE,
    validFrom,
    steps,
    // No section read sets a notary fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const RUN_PLANS: readonly Versioned<RunPlanTemplate>[] = QUALIFYING.map((version) => ({
  validFrom: version.validFrom,
  validTo: version.validTo,
  rule: nonpartisanTemplate(version.validFrom, version.rule.citation),
}));

const SCHOOL_BOARD = 'school-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || track !== 'nonpartisan' || on < FROM) {
    return null;
  }
  return selectVersion(RUN_PLANS, on);
}

export const tnSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [TN_SCHOOL_BOARD],
  trackSets: [TN_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule !== TN_SCHOOL_BOARD) {
      throw new RangeError(`tn schools: unknown schedule ${office.schedule}`);
    }
    return boardContests(office, year);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet !== TN_SCHOOL_NONPARTISAN) {
      throw new RangeError(`tn schools: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(contest, holidays);
  },
  certificationDate: ({ contest }) => tnLocalCertification(contest),
  runPlan: schoolRunPlan,
};

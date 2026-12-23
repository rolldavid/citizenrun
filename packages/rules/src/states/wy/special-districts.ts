// Wyoming's special-district family part (PIPE-rules-api; D-950, D-951).
//
// The districts of the Special District Elections Act of 1994 (W.S. 22-29-103(a)) elect their
// directors on the first Tuesday after the third Monday in March, or on the Tuesday after the first
// Monday in May or in November, "as determined by the district" (22-29-112(a)). No statute gives a
// default day, so the schedule `wy_district_director` gives no contest (P6 item 3; D-330, D-923):
// a district's election reaches the data through its notice or its result. For such a contest the
// track set `wy_district_director` gives the application to the district's secretary, filed not
// more than ninety nor less than seventy days before the election (22-29-112(d)), counted by the
// Election Code's computation of time (22-2-110: "not less than" adds one day, and a first or last
// day on a Saturday, Sunday or legal holiday moves back or forward), with no filing fee
// (22-5-208(c)).
//
// Senior citizen service district trustees are elected at the general election (18-15-105(b),
// 18-15-106(f)) and file with the county clerk not more than ninety-six and not later than
// seventy-four days before it (18-15-106(b)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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

const STATE = 'WY';
const TITLE_18 = 'https://wyoleg.gov/statutes/compress/title18.pdf';
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';

/** The directors of every district of the Special District Elections Act: the district's own day. */
export const WY_DISTRICT_DIRECTOR = 'wy_district_director';
/** Senior citizen service district trustees: the general election of every even year. */
export const WY_DISTRICT_SENIOR = 'wy_district_senior';

/** The first year the part serves; the texts quoted stood then (the 2017 act behind 18-15-105(c) included). */
export const FIRST_SERVED_YEAR = 2018;
const TEXT_FROM: IsoDate = '2018-01-01';
const LAST_SERVED_YEAR = 2100;

function cite(sourceUrl: string, citation: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: TEXT_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The section that lets each district choose its day among three. */
export const DIRECTOR_DAYS = cite(
  TITLE_22,
  'W.S. 22-29-112(a)',
  'Subsequent director elections shall be held on the first Tuesday after the third Monday in March or on the Tuesday next following the first Monday in May or November, as determined by the district and shall accommodate staggered terms as set forth in the principal act.',
);
const DIRECTOR_WINDOW = cite(
  TITLE_22,
  'W.S. 22-29-112(d); 22-2-110(b)(ii)',
  'Not more than ninety (90) nor less than seventy (70) days previous to the holding of a subsequent director election, candidates for the office of trustees of special districts shall file with the secretary of the district an application for election in substantial conformance with the form set forth in W.S. 22-29-110(b).',
);
const NO_FEE = cite(
  TITLE_22,
  'W.S. 22-5-208(c)',
  'A filing fee shall not be required of candidates for special district director, school district trustee, community college trustee, precinct committeeman or precinct committeewoman.',
);
const SENIOR_TIMES = cite(
  TITLE_18,
  'W.S. 18-15-106(f)',
  'Unless otherwise provided, a district election shall be governed by the laws regulating statewide elections and be conducted and canvassed by the same election officials, using the same poll lists and at the same times and polling places, as county elections.',
);
const SENIOR_WINDOW = cite(
  TITLE_18,
  'W.S. 18-15-106(b)',
  'Except for the election of the initial board of trustees, applications under subsection (a) of this section shall be filed not more than ninety-six (96) days and not later than seventy-four (74) days prior to the election.',
);
const SENIOR_WHERE = cite(
  TITLE_18,
  'W.S. 18-15-106(a)',
  'Candidates for the office of special district trustee shall file an application in the office of the county clerk in substantially the following form:',
);

/** 22-29-112(d) as 22-2-110 counts it: "not more than" 90 days; "not less than" 70 days, plus one. */
export const DIRECTOR_OPENS_DAYS_BEFORE = 90;
export const DIRECTOR_CLOSES_DAYS_BEFORE = 71;
/** 18-15-106(b) as 22-2-110(b)(i) counts "not later than": the prescribed days. */
export const SENIOR_OPENS_DAYS_BEFORE = 96;
export const SENIOR_CLOSES_DAYS_BEFORE = 74;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no special-district rules for ${String(year)}`);
  }
}

/**
 * The three days 22-29-112(a) lets a district choose for its director elections in `year`: the
 * first Tuesday after the third Monday in March, and the Tuesday after the first Monday in May and
 * in November. Which one a district holds is its own choice, so `contests` gives none of them.
 */
export function directorElectionDays(year: number): readonly [IsoDate, IsoDate, IsoDate] {
  assertServed(year);
  return [
    firstWeekdayAfter(nthWeekdayOfMonth(year, 3, MONDAY, 3), TUESDAY),
    firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY),
    novemberElectionDay(year),
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case WY_DISTRICT_DIRECTOR:
      // The district chooses the day (22-29-112(a)) and no statute gives a default: no contest.
      return [];
    case WY_DISTRICT_SENIOR:
      // The general election (18-15-105(b), 18-15-106(f)) of every even year: the board's
      // staggered four-year terms put part of it up at each one (D-993 item 1).
      return year % 2 === 0
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: SENIOR_TIMES,
              electsOutright: false,
            },
          ]
        : [];
    default:
      throw new RangeError(`${STATE} special districts: unknown schedule ${office.schedule}`);
  }
}

/**
 * A window counted back from the election: the first day moves back and the last day forward off a
 * Saturday, Sunday or legal holiday (22-2-110(a)).
 */
function window(
  contestDate: IsoDate,
  opensDaysBefore: number,
  closesDaysBefore: number,
  holidays: StateHolidays,
): { readonly opens: IsoDate; readonly closes: IsoDate } {
  const opens = daysBefore(contestDate, opensDaysBefore);
  const closes = daysBefore(contestDate, closesDaysBefore);
  return {
    opens: roll(opens, 'previous_business_day', holidays(yearOf(opens))),
    closes: roll(closes, 'next_business_day', holidays(yearOf(closes))),
  };
}

function directorTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const { opens, closes } = window(
    contestRef.date,
    DIRECTOR_OPENS_DAYS_BEFORE,
    DIRECTOR_CLOSES_DAYS_BEFORE,
    holidays,
  );
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, DIRECTOR_WINDOW),
      closesOn: computed(closes, DIRECTOR_WINDOW),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, NO_FEE),
      signatures: computed({ kind: 'none' }, DIRECTOR_WINDOW),
      alternatives: [],
      whereToFile: computed('the secretary of the district', DIRECTOR_WINDOW),
      withdrawalDeadline: null,
    },
  ];
}

function seniorTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  // A Thursday from July 29 to August 4 and a Friday from August 20 to 26: never a holiday of
  // 8-4-101, so 22-2-110(a) never moves them.
  const { opens, closes } = window(
    contestRef.date,
    SENIOR_OPENS_DAYS_BEFORE,
    SENIOR_CLOSES_DAYS_BEFORE,
    holidays,
  );
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, SENIOR_WINDOW),
      closesOn: computed(closes, SENIOR_WINDOW),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      // 22-5-208(c) names special district directors, not senior citizen service district
      // trustees, and chapter 15 of title 18 names no fee: not known yet.
      fee: null,
      signatures: computed({ kind: 'none' }, SENIOR_WINDOW),
      alternatives: [],
      whereToFile: computed('the office of the county clerk', SENIOR_WHERE),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the seven generic steps in their order with their
// generic anchors. No campaign-finance registration step: director candidates file no campaign
// finance reports (22-29-113(b)(iii)), and the step is optional.
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [] },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [] },
  { id: 'collect_signatures', when: 'signatures', anchor: 'petition_due', formKinds: ['petition'] },
  { id: 'prepare_declaration', when: 'always', anchor: 'closes_on', formKinds: ['declaration'] },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [] },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [] },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [] },
];

const PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: TEXT_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    note: null,
    ruleCitation: null,
  })),
  // No section read states a notarization cost, a required advertisement or childcare use.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The office types the fragment's offices take. */
export const RUN_PLAN_OFFICE_TYPES = [
  'water-district-board',
  'hospital-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < TEXT_FROM || !(RUN_PLAN_OFFICE_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

export const wySpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [WY_DISTRICT_DIRECTOR, WY_DISTRICT_SENIOR],
  trackSets: [WY_DISTRICT_DIRECTOR, WY_DISTRICT_SENIOR],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case WY_DISTRICT_DIRECTOR:
        return directorTracks(contestRef, holidays);
      case WY_DISTRICT_SENIOR:
        return seniorTracks(contestRef, holidays);
      default:
        throw new RangeError(`${STATE} special districts: unknown track set ${office.trackSet}`);
    }
  },
  // A director election is canvassed "within seven (7) business days of the election"
  // (22-29-114(e)), a limit and not a day; a senior district's with the county's: no fixed date
  // (D-322).
  certificationDate: () => null,
  runPlan,
};

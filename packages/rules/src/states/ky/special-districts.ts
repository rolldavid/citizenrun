// Kentucky's special districts (D-950): the election and filing track of the one board the
// special-district fragment elects. Soil and water conservation district supervisors are elected at
// the November regular election of each even-numbered year (118.025(4); four supervisors one time
// and three the next), nominated by a petition of twenty-five resident voters filed with the county
// clerk in the window 118.365(2) sets for them. The fragment's other blocks are appointed or chosen
// by property owners or taxpayers, and name no schedule.
import {
  MONDAY,
  TUESDAY,
  WEDNESDAY,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

const STATE = 'KY';
const STATUTE = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';

/** The supervisors' election and their nominating petitions (262.220, 118.365(2)). */
export const KY_DISTRICT_SWCD = 'ky_district_swcd';

/** The office type of the one elected block. */
export const KY_DISTRICT_SWCD_TYPE = 'soil-water-conservation-board';

/** The day the filing section read (118.365, as amended by 2022 Ky. Acts ch. 87) took effect. */
export const KY_DISTRICT_FROM: IsoDate = '2022-04-07';

/** The day 262.240 as read (2024 Ky. Acts ch. 77) took effect: the signature count is cited from it. */
const SIGNATURES_FROM: IsoDate = '2024-04-04';

function cite(citation: string, id: number, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl: `${STATUTE}${String(id)}`, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DAY = cite(
  'KRS 118.025(4)',
  51687,
  'The election of all officers of all governmental units shall be held on the first Tuesday after the first Monday in November.',
  '2021-06-29',
);
const FILING_WINDOW = cite(
  'KRS 118.365(2)',
  52140,
  'Petitions of nomination for candidates for city offices except as provided in KRS 83A.047, for candidates for members of boards of education, and for candidates for supervisors of soil and water conservation districts shall be filed with the county clerk not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot and not later than the first Tuesday after the first Monday in June preceding the day fixed by law for the holding of regular elections for the offices sought.',
  KY_DISTRICT_FROM,
);
const CLOSING_HOUR = cite(
  'KRS 118.365(8)',
  52140,
  'Petitions of any kind named in this section, statements, and certificates of nomination shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which papers are permitted to be filed.',
  KY_DISTRICT_FROM,
);
/** 446.030(1)(a): the last day of a period moves past a Saturday, a Sunday or a legal holiday. */
const LAST_DAY_MOVES = cite(
  'KRS 446.030(1)(a)',
  19391,
  'The last day of the period so computed is to be included, unless it is a Saturday, a Sunday, a legal holiday, or a day on which the public office in which a document is required to be filed is actually and legally closed, in which event the period runs until the end of the next day which is not one (1) of the days just mentioned.',
  '1984-07-13',
);
const PETITION = cite(
  'KRS 262.240(1)',
  54498,
  'No such nominating petition shall be accepted by the clerk unless it is signed by twenty-five (25) or more qualified resident voters of the district.',
  SIGNATURES_FROM,
);
const UNOPPOSED = cite(
  'KRS 262.240(1)',
  54498,
  'In the event nominating petitions for only the number of supervisors to be elected are filed, the commission shall declare the nominees elected without holding an election.',
  SIGNATURES_FROM,
);
const QUALIFIED = cite(
  'KRS 262.240(4)',
  54498,
  'A supervisor shall be at least eighteen (18) years of age, a resident of the county or district in which he or she serves as a supervisor, and upon moving from the county or district, the supervisor shall be ineligible to serve as a supervisor and his or her office shall be vacant.',
  SIGNATURES_FROM,
);

const FEES_FROM: IsoDate = '2026-07-15';
const SWCD_FEE = cite(
  'KRS 64.012(1)(u)',
  57720,
  'Filing notification and declaration and petition of candidates for boards of soil and water conservation districts ........................................$20.00',
  FEES_FROM,
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/**
 * The regular election of an even year (118.025(4)); the supervisors' terms run four years from
 * January 1 after their election and are staggered, so an election falls in every even year.
 * Null in an odd year and before the filing section read took effect.
 */
export function supervisorsElectionDay(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  const date = novemberElectionDay(year);
  return date < KY_DISTRICT_FROM ? null : date;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== KY_DISTRICT_SWCD) {
    throw new RangeError(`ky special districts: unknown schedule ${office.schedule}`);
  }
  const date = supervisorsElectionDay(year);
  if (date === null) {
    return [];
  }
  // One general contest, no primary: the supervisors are nominated by petition alone (D-329).
  return [
    { date, kind: 'general', party: null, dateCitation: ELECTION_DAY, electsOutright: false },
  ];
}

/** The first Tuesday after the first Monday in June of the election year, before any move. */
export function petitionDeadline(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

/** The first Wednesday after the first Monday in November of the year before the election. */
export function petitionWindowOpens(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year - 1, 11, MONDAY, 1), WEDNESDAY);
}

function tracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contestRef.date);
  if (contestRef.kind !== 'general' || contestRef.date !== supervisorsElectionDay(year)) {
    return [];
  }
  const unrolled = petitionDeadline(year);
  const closes = roll(unrolled, 'next_business_day', holidays(year));
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(petitionWindowOpens(year), FILING_WINDOW),
      closesOn: computed(closes, closes === unrolled ? FILING_WINDOW : LAST_DAY_MOVES),
      closesTime: computed('16:00', CLOSING_HOUR),
      // The petition is filed as the nomination itself: no separate petition dates.
      petitionOpens: null,
      petitionDue: null,
      fee: contestRef.date >= FEES_FROM ? computed({ kind: 'fixed', cents: 2000 }, SWCD_FEE) : null,
      signatures:
        contestRef.date >= SIGNATURES_FROM
          ? computed({ kind: 'fixed', count: 25 }, PETITION)
          : null,
      alternatives: [],
      whereToFile: computed('the county clerk', FILING_WINDOW),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its generic
// `when` and form kinds. The nominating petition is the filing, so `collect_signatures` anchors to
// the closing day with the section's words. No registration step: chapter 121 was not read for this
// family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: note(QUALIFIED) },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: note(FILING_WINDOW),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: null,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(CLOSING_HOUR),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: note(UNOPPOSED) },
];

const SUPERVISOR_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SIGNATURES_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  // No section read states a notary, an advertising cost or a use of campaign funds.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SIGNATURES_FROM || officeTypeId !== KY_DISTRICT_SWCD_TYPE) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? SUPERVISOR_PLAN : null;
}

export const kySpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [KY_DISTRICT_SWCD],
  trackSets: [KY_DISTRICT_SWCD],
  runPlanOfficeTypes: [KY_DISTRICT_SWCD_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    if (office.trackSet !== KY_DISTRICT_SWCD) {
      throw new RangeError(`ky special districts: unknown track set ${office.trackSet}`);
    }
    return tracks(contestRef, holidays);
  },
  // The county clerk certifies the supervisors' election to the commission (262.210), and no
  // section read dates it: none is computed (D-322).
  certificationDate: () => null,
  runPlan,
};

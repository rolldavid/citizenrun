// Nevada's special districts (D-950, D-951). General improvement district trustees are elected at
// the biennial election of the district, held with every general election (318.095(1)); the
// general election laws govern their candidacy and nomination (318.095(2)), so a candidate files a
// declaration of candidacy with the county clerk in the non-judicial period of 293.177(1)(b), may
// withdraw within the seven working days of 293.202, and appears on the primary ballot of 293.175,
// where a majority elects (293.260(5)(b)), and on the general ballot. No write-in vote is counted
// (293.270(2)), so no write-in track exists. Conservation district supervisors are elected at a
// mass meeting in the first ten days of November or as part of the general election, as each
// district holds it (548.285(2)): no date is computed for them (D-330). Every deadline falls on a
// fixed Monday or Friday that no holiday reaches, so none is rolled; the withdrawal deadline counts
// working days over the state's holidays.
import {
  MONDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  TUESDAY,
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

const STATE = 'NV';
const CODE = 'https://www.leg.state.nv.us/NRS/';

/** The primary and general elections of even years (general improvement districts, 318.095). */
export const NV_DISTRICT_BIENNIAL = 'nv_district_biennial';
/** Conservation districts: a mass meeting or the general election, as each district holds it (548.285). */
export const NV_DISTRICT_CONSERVATION = 'nv_district_conservation';
/** The declaration of candidacy of a nonpartisan district office under the general election laws. */
export const NV_DISTRICT_NONPARTISAN = 'nv_district_nonpartisan';

/**
 * The first contest the sections as read are written for: the 2022 cycle, the earliest whose
 * published calendar was read; earlier text was not read.
 */
const VALID_FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;

function cite(chapter: string, anchor: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${CODE}NRS-${chapter}.html#NRS${chapter}Sec${anchor}`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DATE = cite(
  '293',
  '175',
  'NRS 293.175(1)',
  'The primary election must be held on the second Tuesday in June of each even-numbered year.',
);
const GENERAL_DATE = cite(
  '293',
  '12755',
  'NRS 293.12755',
  'A general election must be held throughout the State on the first Tuesday after the first Monday of November in each even-numbered year.',
);
const WINDOW = cite(
  '293',
  '177',
  'NRS 293.177(1)(b)',
  'For all other candidates, the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
);
const NO_PETITION = cite(
  '293',
  '177',
  'NRS 293.177(1)',
  'a name may not be printed on a ballot to be used at a primary election unless the person named has filed a declaration of candidacy with the appropriate filing officer and paid the filing fee required by NRS 293.193',
);
const DISTRICT_FEE = cite(
  '293',
  '193',
  'NRS 293.193(1)',
  'Any district office other than district judge ... 30',
);
const NO_FEE_UNPAID = cite(
  '293',
  '193',
  'NRS 293.193(2)',
  'No filing fee may be required from a candidate for an office the holder of which receives no compensation.',
);
const WITHDRAWAL = cite(
  '293',
  '202',
  'NRS 293.202(1)',
  'A withdrawal of candidacy for office must be in writing and must be presented by the candidate in person, within 7 days, excluding Saturdays, Sundays and holidays, after the last day for filing, to the officer whose duty it is to receive filings for candidacy for that office.',
);
const WHERE_TO_FILE = cite(
  '293',
  '185',
  'NRS 293.185(2)',
  'For Representative in Congress and district offices voted for wholly within one county, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising but one or part of one county, county and township officers, with the county clerk.',
);
const CANVASS = cite(
  '293',
  '387',
  'NRS 293.387(1)',
  'The canvass must be completed on or before the 10th day following the election.',
);

/** Working days after the last day for filing within which a candidate may withdraw (293.202(1)). */
const WITHDRAWAL_WORKING_DAYS = 7;
/** Days after an election by which the canvass is completed (293.387(1)). */
const CANVASS_DAYS = 10;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case NV_DISTRICT_BIENNIAL:
      if (year % 2 === 1 || year < FIRST_YEAR) {
        return [];
      }
      return [
        {
          date: nthWeekdayOfMonth(year, 6, TUESDAY, 2),
          kind: 'primary',
          party: null,
          dateCitation: PRIMARY_DATE,
          // 293.260(5)(b): a candidate with a majority at the primary is declared elected.
          electsOutright: true,
        },
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: GENERAL_DATE,
          electsOutright: false,
        },
      ];
    case NV_DISTRICT_CONSERVATION:
      // 548.285(2): a mass meeting or the general election, as each district holds it (D-330).
      return [];
    default:
      throw new RangeError(`nv special districts: unknown schedule ${office.schedule}`);
  }
}

/** The seventh working day after `closes` (293.202(1)). */
function withdrawalDeadline(closes: IsoDate, holidays: StateHolidays): IsoDate {
  let date = closes;
  let counted = 0;
  while (counted < WITHDRAWAL_WORKING_DAYS) {
    date = addDays(date, 1);
    if (isBusinessDay(date, holidays(Number(date.slice(0, 4))))) {
      counted += 1;
    }
  }
  return date;
}

function feeFor(office: OfficeRef): TrackOut['fee'] {
  if (office.payAnnualCents === null) {
    return null;
  }
  return office.payAnnualCents === 0
    ? computed({ kind: 'none' }, NO_FEE_UNPAID)
    : computed({ kind: 'fixed', cents: 3000 }, DISTRICT_FEE);
}

/** 293.177(1)(b), 293.185(2) and 293.202(1): the declaration of candidacy, filed for the primary. */
function nonpartisanTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'primary' || contestRef.date < VALID_FROM) {
    return [];
  }
  const year = Number(contestRef.date.slice(0, 4));
  const opens = nthWeekdayOfMonth(year, 3, MONDAY, 1);
  // The second Friday after the first Monday: the first Friday is four days later.
  const closes = addDays(opens, 11);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, WINDOW),
      closesOn: computed(closes, WINDOW),
      closesTime: computed('17:00', WINDOW),
      petitionOpens: null,
      petitionDue: null,
      fee: feeFor(office),
      signatures: computed({ kind: 'none' }, NO_PETITION),
      alternatives: [],
      whereToFile: computed('the county clerk', WHERE_TO_FILE),
      withdrawalDeadline: computed(withdrawalDeadline(closes, holidays), WITHDRAWAL),
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes the 293.177 window. No registration step: the
// campaign-finance chapter was not read for this family, and the step is optional.
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: null,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: { quote: WINDOW.quote, sourceUrl: WINDOW.sourceUrl, ruleCitation: WINDOW.citation },
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  // No section read states a notarization cost, a required advertisement or childcare use.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const RUN_PLAN_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

export const nvSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [NV_DISTRICT_BIENNIAL, NV_DISTRICT_CONSERVATION],
  trackSets: [NV_DISTRICT_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    if (office.trackSet !== NV_DISTRICT_NONPARTISAN) {
      throw new RangeError(`nv special districts: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(office, contestRef, holidays);
  },
  certificationDate: ({ office, contest: contestRef }) => {
    if (office.schedule !== NV_DISTRICT_BIENNIAL || contestRef.date < VALID_FROM) {
      return null;
    }
    return computed(addDays(contestRef.date, CANVASS_DAYS), CANVASS);
  },
  runPlan,
};

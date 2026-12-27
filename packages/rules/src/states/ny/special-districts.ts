// New York's special districts (D-950). The district boards the fragment elects are the boards of
// fire commissioners and the fire district treasurers (Town Law §§ 174 to 176). The annual fire
// district election is held on the second Tuesday in December, except in the six Fire Island fire
// districts (the second Tuesday in July), the fire districts of the town of Salisbury, Herkimer
// county (the Tuesday next succeeding the first Monday in November) and the Belfast fire district
// (the first Tuesday in December), each its own schedule (Town Law § 175(1)). A candidate files
// their name with the fire district secretary at least twenty days before the election (Town Law
// § 176(7)); a period that ends on a Saturday, a Sunday or a public holiday extends to the next
// business day (General Construction Law § 25-a). The December rule has its own track set, whose
// day is always a Wednesday from November 18 to 24 and never moves; the three other days share
// one, whose day can fall on a holiday (Juneteenth, Veterans Day).
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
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
import { nyFireDistrictFilingRule } from './fire-district-rules.ts';

const STATE = 'NY';
const LAWS = 'https://legislation.nysenate.gov/pdf/laws/';

/** The annual election on the second Tuesday in December (Town Law § 175(1)). */
export const NY_DISTRICT_FIRE = 'ny_district_fire';
/** The six Fire Island fire districts, Suffolk county: the second Tuesday in July. */
export const NY_DISTRICT_FIRE_JULY = 'ny_district_fire_july';
/** The town of Salisbury, Herkimer county: the Tuesday next succeeding the first Monday in November. */
export const NY_DISTRICT_FIRE_NOVEMBER = 'ny_district_fire_november';
/** The Belfast fire district, Allegany county: the first Tuesday in December. */
export const NY_DISTRICT_FIRE_BELFAST = 'ny_district_fire_belfast';
/** The candidate filing of the fire districts that vote on another day than the December one. */
export const NY_DISTRICT_FIRE_OTHER_DAY = 'ny_district_fire_other_day';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections as read carry no
 * note of a later amendment, so their text applies from 1 January 2024, the year of the earliest
 * fixtured contest (D-330).
 */
const VALID_FROM: IsoDate = '2024-01-01';

function cite(section: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${LAWS}${section}/`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'An annual election shall be held in each fire district on the second Tuesday in December',
);
const JULY_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the Ocean Bay Park fire district, the Lonelyville fire district, the Davis Park fire district, the Cherry Grove fire district, the Fair Harbor fire district and the Fire Island Pines fire district, Suffolk county, such annual election shall be held on the second Tuesday in July',
);
const NOVEMBER_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the town of Salisbury, Herkimer county, such annual election shall be held on the Tuesday next succeeding the first Monday in November',
);
const BELFAST_DAY = cite(
  'TWN175',
  'N.Y. Town Law § 175(1)',
  'in the Belfast fire district, Allegany county, such annual election shall be held on the first Tuesday in December.',
);
const FILE_NAMES = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'Shall require that candidates for district offices file their names with the secretary of the fire district at least twenty days prior to the date of such fire district elections',
);
const PETITION_RESOLUTION = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'and in addition may provide by resolution that such nominations be submitted in petition form subscribed by twenty-five qualified voters of the district.',
);
const NOTICE_REQUIREMENTS = cite(
  'TWN176',
  'N.Y. Town Law § 176(7)',
  'If any such resolution shall be adopted, the requirements thereof shall be specified in the notice of each fire district election held thereafter.',
);
const EXTENSION = cite(
  'GCN25-A',
  'N.Y. General Construction Law § 25-a(1)',
  'When any period of time, computed from a certain day, within which or after which or before which an act is authorized or required to be done, ends on a Saturday, Sunday or a public holiday, such act may be done on the next succeeding business day',
);
const SECRETARY = 'the secretary of the fire district';

/** Days before the election by which a candidate files (Town Law § 176(7)). */
const FILING_DAYS = 20;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function electionDay(schedule: string, year: number): { date: IsoDate; citation: Citation } {
  switch (schedule) {
    case NY_DISTRICT_FIRE:
      return { date: nthWeekdayOfMonth(year, 12, TUESDAY, 2), citation: ELECTION_DAY };
    case NY_DISTRICT_FIRE_JULY:
      return { date: nthWeekdayOfMonth(year, 7, TUESDAY, 2), citation: JULY_DAY };
    case NY_DISTRICT_FIRE_NOVEMBER:
      return {
        date: firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY),
        citation: NOVEMBER_DAY,
      };
    case NY_DISTRICT_FIRE_BELFAST:
      return { date: nthWeekdayOfMonth(year, 12, TUESDAY, 1), citation: BELFAST_DAY };
    default:
      throw new RangeError(`ny special districts: unknown schedule ${schedule}`);
  }
}

/** One annual election every year, on its schedule's day. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const { date, citation } = electionDay(office.schedule, year);
  return [{ date, kind: 'general', party: null, dateCitation: citation, electsOutright: false }];
}

/** Statutory petition size when a fire district board adopts a Town Law § 176(7) resolution. */
const PETITION_SIGNATURE_COUNT = 25;

/**
 * The candidate's filing with the district secretary: twenty days before, extended by § 25-a.
 * When a district's published annual election notice establishes its Town Law § 176(7) ballot-access
 * rule (25-voter petition resolution vs. written name filing) or closing hour, those verified
 * per-district requirements are surfaced dynamically for every election year.
 */
function fireTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const unrolled = daysBefore(contestRef.date, FILING_DAYS);
  const closes = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  const closeCitation = closes === unrolled ? FILE_NAMES : EXTENSION;
  const districtRule = nyFireDistrictFilingRule(office.jurisdictionKey);
  const signatures: Computed<SignatureRule> | null =
    districtRule?.ballotAccess === 'petition_25'
      ? computed<SignatureRule>(
          { kind: 'fixed', count: PETITION_SIGNATURE_COUNT },
          PETITION_RESOLUTION,
        )
      : districtRule?.ballotAccess === 'written_name'
        ? computed<SignatureRule>({ kind: 'none' }, FILE_NAMES)
        : null;
  const petitionDue =
    districtRule?.ballotAccess === 'petition_25' ? computed(closes, closeCitation) : null;
  const closesTime =
    districtRule?.closesTime != null
      ? computed(districtRule.closesTime, NOTICE_REQUIREMENTS)
      : null;

  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(FILE_NAMES, '2026-12-24', [FILE_NAMES.citation]),
      // The day is § 176(7)'s; a day § 25-a moved cites § 25-a.
      closesOn: computed(closes, closeCitation),
      // The section states no hour; a district's verified annual election notice may (D-330).
      closesTime,
      petitionOpens: null,
      // A petition of twenty-five voters is the district's own choice by resolution (§ 176(7)).
      petitionDue,
      // New York Town Law § 176(7) requires only a written name filing with no statutory fee.
      fee: computed({ kind: 'none' }, FILE_NAMES),
      signatures,
      alternatives: [],
      whereToFile: computed(SECRETARY, FILE_NAMES),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes § 176(7). No registration step: the campaign-finance
// sections were not read for this family, and the step is optional.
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
    note: {
      quote: FILE_NAMES.quote,
      sourceUrl: FILE_NAMES.sourceUrl,
      ruleCitation: FILE_NAMES.citation,
    },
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

/** The fire district commissioners and the fire district treasurers. */
const RUN_PLAN_TYPES = ['fire-district-board', 'special-district-other'] as const;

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

export const nySpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [
    NY_DISTRICT_FIRE,
    NY_DISTRICT_FIRE_JULY,
    NY_DISTRICT_FIRE_NOVEMBER,
    NY_DISTRICT_FIRE_BELFAST,
  ],
  trackSets: [NY_DISTRICT_FIRE, NY_DISTRICT_FIRE_OTHER_DAY],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case NY_DISTRICT_FIRE:
      case NY_DISTRICT_FIRE_OTHER_DAY:
        return fireTracks(office, contestRef, holidays);
      default:
        throw new RangeError(`ny special districts: unknown track set ${office.trackSet}`);
    }
  },
  // The inspectors file a certificate of the canvass within seventy-two hours (Town Law § 175(5));
  // no section read gives a certification date (D-322).
  certificationDate: () => null,
  runPlan,
};

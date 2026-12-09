// Georgia's special districts (D-950, D-951): the elected supervisors of the soil and water
// conservation districts, the one special-district board of the family's fragment that the voters
// elect. The State Soil and Water Conservation Commission's rules hold the election on the Tuesday
// after the first Monday in November of each even year, county by county, as a nonpartisan
// election under the Election Code, and take the nominating petitions until the deadline of the
// general election qualifying period: noon on the Friday of the qualifying week, which opens on the
// Monday of the eleventh week before the general primary, itself held on the Tuesday of the
// twenty-fourth week before the November election. The fragment's other kinds are left to
// placeholders and name no schedule.
import { daysBefore, novemberElectionDay } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'GA';
const RULES_URL =
  'https://gaswcc.georgia.gov/document/document/procedures-and-requirements-election-soil-and-water-conservation-district/download';
const FAQ_URL = 'https://gaswcc.georgia.gov/document/document/election-faq-sheet/download';

/** The supervisors' elections, with the November general election of each even year. */
export const GA_DISTRICT_SWCD = 'ga_district_swcd';
/** The supervisors' nominating petitions, filed with the county election superintendent. */
export const GA_DISTRICT_SWCD_PETITION = 'ga_district_swcd_petition';

/** The office type of the supervisors, the only office type of the family's fragment. */
export const SWCD_TYPE = 'soil-water-conservation-board';

/**
 * The rules and the qualifying arithmetic serve contests from 1 January 2022, the earliest year the
 * fixtures reproduce (D-330).
 */
export const VALID_FROM: IsoDate = '2022-01-01';

/** Days from the November election back to the general primary (the twenty-fourth week before). */
export const PRIMARY_WEEKS_BEFORE_GENERAL = 24;
/** Days from the general primary back to the Friday the qualifying week closes on. */
export const QUALIFYING_CLOSE_DAYS_BEFORE_PRIMARY = 74;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

export const ELECTION_DAY = cite(
  'Ga. Comp. R. & Regs. 600-9-1-.04(2)(a)(ii)',
  RULES_URL,
  'Thereafter, elections will be held on the Tuesday after the first Monday in November of each even numbered year for district supervisors whose terms expire on December 31',
);
export const PETITION_DUE = cite(
  'Ga. Comp. R. & Regs. 600-9-1-.04(2)(d)(i); O.C.G.A. §§ 21-2-150, 21-2-153(c)(1)(A)',
  RULES_URL,
  'Such petition must be physically received by the applicable Election Superintendent in his/her office by the deadline for the general election qualifying period.',
);
export const NOON = cite(
  'Georgia Soil and Water Conservation Commission, District Supervisor Elections FAQ, question 3',
  FAQ_URL,
  'You must return your petition to your county’s Election Superintendent no later than 12:00 noon on March 6th.',
);
export const SIGNATURES = cite(
  'Georgia Soil and Water Conservation Commission, District Supervisor Elections FAQ, question 3',
  FAQ_URL,
  'You must obtain the signatures of at least 25 registered voters from your county on the petition.',
);
export const NO_FEE = cite(
  'Georgia Soil and Water Conservation Commission, District Supervisor Elections FAQ, question 3',
  FAQ_URL,
  'There will be no qualifying fee.',
);
export const SUPERINTENDENT = cite(
  'Ga. Comp. R. & Regs. 600-9-1-.04(2)(d)(i)',
  RULES_URL,
  'provide to the applicable Election Superintendent, as agent for the Commission, a petition',
);
export const QUALIFIED_VOTER = cite(
  'Ga. Comp. R. & Regs. 600-9-1-.04(2)(d)(i)',
  RULES_URL,
  'Any person seeking nomination to be elected as district supervisor shall be a qualified voter in the county in which he/she is seeking nomination',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The November election of an even year at which the supervisors are elected. */
function electionDay(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  const date = novemberElectionDay(year);
  return date < VALID_FROM ? null : date;
}

/** Noon on the Friday that closes the general primary's qualifying week of `year`. */
export function qualifyingCloses(year: number): IsoDate {
  const general = novemberElectionDay(year);
  const primary = daysBefore(general, PRIMARY_WEEKS_BEFORE_GENERAL * 7);
  return daysBefore(primary, QUALIFYING_CLOSE_DAYS_BEFORE_PRIMARY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== GA_DISTRICT_SWCD) {
    throw new RangeError(`ga special districts: unknown schedule ${office.schedule}`);
  }
  const date = electionDay(year);
  if (date === null) {
    return [];
  }
  return [
    { date, kind: 'general', party: null, dateCitation: ELECTION_DAY, electsOutright: false },
  ];
}

/** The nominating petition: 25 signatures, no fee, to the county election superintendent. */
function petitionTrack(year: number): TrackOut {
  const due = computed(qualifyingCloses(year), PETITION_DUE);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: due,
    closesTime: computed<LocalTime>('12:00', NOON),
    petitionOpens: null,
    petitionDue: due,
    fee: computed<FeeRule>({ kind: 'none' }, NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'fixed', count: 25 }, SIGNATURES),
    alternatives: [],
    whereToFile: computed('the county election superintendent', SUPERINTENDENT),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== GA_DISTRICT_SWCD_PETITION) {
    throw new RangeError(`ga special districts: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  if (contest.kind !== 'general' || contest.date !== electionDay(year)) {
    return [];
  }
  return [petitionTrack(year)];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds, and the rules' words where a step needs them. No registration
// step: the campaign-finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(basis: Citation): Note {
  return { quote: basis.quote, sourceUrl: basis.sourceUrl, ruleCitation: basis.citation };
}

type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

/** The generic steps in their order, each with its generic `when`, anchor and form kinds. */
const STEPS: readonly Generic[] = [
  {
    id: 'check_eligibility',
    when: 'always',
    anchor: null,
    formKinds: [],
    note: note(QUALIFIED_VOTER),
  },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: note(SIGNATURES),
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
    note: note(SUPERINTENDENT),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const SWCD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The tracks a supervisor's run plan answers: the nominating petition, or no track at all. */
const PLAN_TRACKS: readonly (TrackKind | null)[] = ['nonpartisan', null];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SWCD_TYPE || on < VALID_FROM || !PLAN_TRACKS.includes(track)) {
    return null;
  }
  return SWCD_PLAN;
}

export const gaSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [GA_DISTRICT_SWCD],
  trackSets: [GA_DISTRICT_SWCD_PETITION],
  runPlanOfficeTypes: [SWCD_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // The election superintendent sends certified results to the Commission "as soon as
  // practicable" (Ga. Comp. R. & Regs. 600-9-1-.04(2)(e)(v)): no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};

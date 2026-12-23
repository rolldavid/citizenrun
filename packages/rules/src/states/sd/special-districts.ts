// South Dakota's special districts (D-950, D-951): the election dates and filing track of the one
// district board the special-district fragment elects with a statutory count, the conservation
// district's five supervisors. They are elected on the nonpartisan ballot at the general election
// (38-8-39), held on the first Tuesday after the first Monday in November of each even-numbered
// year (12-2-2), and nominated by a petition filed on or before July first of that year (38-8-39).
// July first is a day of the year the statute names, not a period 12-1-17 computes, and the
// Secretary of State's 2018 calendar printed it unmoved on a Sunday, so it never rolls. The
// fragment's other kinds are unelected by the public or sized by each district, and name no
// schedule.
import { novemberElectionDay } from '../../dates.ts';
import { SD_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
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

const STATE = 'SD';
const STATUTE = 'https://sdlegislature.gov/api/Statutes/';

/** The general election of each even-numbered year (12-2-2), at which supervisors are elected. */
export const SD_DISTRICT_GENERAL = 'sd_district_general';
/** The conservation district supervisor's nominating petition of 38-8-39. */
export const SD_DISTRICT_CONSERVATION = 'sd_district_conservation';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections' pages carry no
 * effective date for their current wording, so the rules apply from 1 January 2022 (D-330).
 */
const VALID_FROM: IsoDate = '2022-01-01';

function cite(section: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${STATUTE}${section}.html`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DATE = cite(
  '12-2-2',
  'SDCL 12-2-2',
  'On the first Tuesday after the first Monday in November of each even-numbered year an election shall be held in the several election precincts in the state, which shall be known as the general election',
);
const PETITION_FILED = cite(
  '38-8-39',
  'SDCL 38-8-39',
  'The petition shall be filed on or before July first of the year in which the general election is to be held, with the county auditor of the county, or where more than one county is within the territorial limits of the district, with the secretary of state.',
);
const FIFTEEN_SIGNERS = cite(
  '38-8-39',
  'SDCL 38-8-39',
  'Supervisors shall be nominated by a petition signed by fifteen or more voters in the district for which the candidate seeks election.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case SD_DISTRICT_GENERAL:
      return year % 2 === 0
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: GENERAL_DATE,
              electsOutright: false,
            },
          ]
        : [];
    default:
      throw new RangeError(`sd special districts: unknown schedule ${office.schedule}`);
  }
}

/** 38-8-39: one petition, filed by July first with the county auditor or the Secretary of State. */
function conservationTracks(contestRef: ContestRef): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const year = yearOf(contestRef.date);
  const closes = computed(`${String(year)}-07-01`, PETITION_FILED);
  const track: TrackOut = {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: closes,
    closesTime: null,
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'fixed', count: 15 }, FIFTEEN_SIGNERS),
    alternatives: [],
    whereToFile: computed(
      'the county auditor, or the Secretary of State where the district lies in more than one county',
      PETITION_FILED,
    ),
    withdrawalDeadline: null,
  };
  return [track];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, with 38-8-39's words
// where a step needs them. The signatures are filed with the declaration, so `collect_signatures`
// is due on the filing day. No registration step: the campaign-finance chapter was not read for
// this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string): Note {
  return { quote, sourceUrl: `${STATUTE}38-8-39.html`, ruleCitation: 'SDCL 38-8-39' };
}

const REGISTERED_VOTER = note(
  'Supervisors shall be registered voters within the district, to be elected at large.',
);
const PETITION_WITH_DECLARATION = note(
  'The petition shall be verified by the circulator and be accompanied by the declaration of the candidate in a form substantially conforming to nominating petitions prescribed under the primary election laws of this state governing nominating petitions for nonpolitical candidates.',
);
const FILED_BY_JULY_FIRST = note(PETITION_FILED.quote);

type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

/** 03b's generic steps in their order, each with its generic `when` and form kinds. */
const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: REGISTERED_VOTER },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: FILED_BY_JULY_FIRST,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: PETITION_WITH_DECLARATION,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const CONSERVATION_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  // 38-8-39: the circulator verifies the petition; no statute read states a notarization cost.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const RUN_PLAN_TYPES = ['soil-water-conservation-board'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? CONSERVATION_PLAN : null;
}

export const sdSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [SD_DISTRICT_GENERAL],
  trackSets: [SD_DISTRICT_CONSERVATION],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    switch (office.trackSet) {
      case SD_DISTRICT_CONSERVATION:
        return conservationTracks(contestRef);
      default:
        throw new RangeError(`sd special districts: unknown track set ${office.trackSet}`);
    }
  },
  // The canvass sections were not read for this family: no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};

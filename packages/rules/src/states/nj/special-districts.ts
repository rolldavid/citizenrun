// New Jersey's special districts (D-950). The one district board the fragment elects is the board
// of fire commissioners (N.J.S.A. 40A:14-70 et seq.). Its annual election is held on the third
// Saturday in February (N.J.S.A. 40A:14-72(a)); a district whose board moved the election to the
// general election by resolution (N.J.S.A. 40A:14-72.1) is a local exception left to its notices
// (D-330). A candidate files a petition of at least ten qualified voters with the municipal clerk
// or the clerk of the board at least 29 days before the election (N.J.S.A. 40A:14-71(a)): always a
// Friday from January 17 to 23, which no holiday reaches, so the day never moves.
import { SATURDAY, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import { openingNotSet } from '../../opening.ts';
import { NJ_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import { njLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'NJ';
/** The Division of Elections' compilation of the Title 40A sections that govern elections. */
const ELECTION_SECTIONS = 'https://www.nj.gov/state/dos-statutes-elections-40a.shtml';

/** The annual fire district election on the third Saturday in February (N.J.S.A. 40A:14-72(a)). */
export const NJ_DISTRICT_FIRE = 'nj_district_fire';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections as read were last
 * amended for these rules by P.L.2017, c.206 (in force from 2019), so their text applies from 1
 * January 2023, the year of the earliest fixtured contest (D-330).
 */
const VALID_FROM: IsoDate = '2023-01-01';

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: ELECTION_SECTIONS, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DAY = cite(
  'N.J.S.A. 40A:14-72(a)',
  'An election shall be held annually either on the third Saturday in February or at the time of the general election on the first Tuesday after the first Monday in November in each established fire district for the election of members of the board according to the expiration of terms.',
);
const PETITION = cite(
  'N.J.S.A. 40A:14-71(a)',
  'Each petition shall be signed by not less than 10 qualified voters and shall be filed at least 29 days before the date of the election.',
);
const ADDRESSED = cite(
  'N.J.S.A. 40A:14-71(a)',
  'Any such petition shall be in writing, addressed to the municipal clerk or the clerk of the board, as the case may be',
);
const CONSENT = cite(
  'N.J.S.A. 40A:14-71(a)',
  "The candidate's consent to his nomination shall be annexed to the petition and shall constitute his agreement to serve in the event of his election.",
);

/** Days before the election by which the petition is filed (N.J.S.A. 40A:14-71(a)). */
const PETITION_DAYS = 29;
/** Qualified voters who sign a petition, at the least (N.J.S.A. 40A:14-71(a)). */
const SIGNERS = 10;
const WHERE_TO_FILE = 'the municipal clerk or the clerk of the board of fire commissioners';

/** One annual election every year, on the third Saturday in February. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NJ_DISTRICT_FIRE) {
    throw new RangeError(`nj special districts: unknown schedule ${office.schedule}`);
  }
  return [
    {
      date: nthWeekdayOfMonth(year, 2, SATURDAY, 3),
      kind: 'general',
      party: null,
      dateCitation: ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

/** The nominating petition: filed 29 days before the election, signed by ten voters. */
function fireTracks(contestRef: ContestRef): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const due = computed(daysBefore(contestRef.date, PETITION_DAYS), PETITION);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(PETITION, '2026-12-23', [
        'N.J.S.A. 40A:14-71(a)',
        'N.J.S.A. 40A:14-72(a)',
      ]),
      closesOn: due,
      // The section states no hour (LR-2).
      closesTime: null,
      petitionOpens: null,
      petitionDue: due,
      fee: computed({ kind: 'none' }, NJ_NO_FEE),
      signatures: computed<SignatureRule>({ kind: 'fixed', count: SIGNERS }, PETITION),
      alternatives: [],
      whereToFile: computed(WHERE_TO_FILE, ADDRESSED),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors, except the signatures, which are gathered on the petition filed on the closing day (its
// note quotes § 71(a)). No registration step: the campaign-finance sections were not read for this
// family, and the step is optional.
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function noteOf(citation: Citation): RunPlanTemplateStep['note'] {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: noteOf(PETITION),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: noteOf(CONSENT),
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

/** The fire commissioners. */
const RUN_PLAN_TYPES = ['fire-district-board'] as const;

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

export const njSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [NJ_DISTRICT_FIRE],
  trackSets: [NJ_DISTRICT_FIRE],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    if (office.trackSet !== NJ_DISTRICT_FIRE) {
      throw new RangeError(`nj special districts: unknown track set ${office.trackSet}`);
    }
    return fireTracks(contestRef);
  },
  certificationDate: ({ contest }) => njLocalCertification(contest),
  runPlan,
};

// New Jersey's special districts. The district board elected under N.J.S.A. 40A:14-70 et seq. is
// the board of fire commissioners. Its annual election is held either on the third Saturday in
// February (N.J.S.A. 40A:14-72(a)) or, where the board moved the election by resolution under
// N.J.S.A. 40A:14-72.1, at the time of the general election in November.
// - February districts: petition of at least ten qualified voters filed with the municipal clerk
//   or the clerk of the board at least 29 days before the election (N.J.S.A. 40A:14-71(a)): always
//   a Friday from January 17 to 23, which no holiday reaches, so the day never moves.
// - November districts: petition of at least ten qualified voters filed with the county clerk on
//   or before 4:00 p.m. of the last Monday in July (N.J.S.A. 40A:14-71(b)): July 25 to 31, which
//   no holiday reaches.
import {
  MONDAY,
  SATURDAY,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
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
/** The annual fire district election moved to the November general election (N.J.S.A. 40A:14-72(a), 40A:14-72.1). */
export const NJ_DISTRICT_FIRE_NOVEMBER = 'nj_district_fire_november';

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
const NOVEMBER_ELECTION_DAY = cite(
  'N.J.S.A. 40A:14-72(a); N.J.S.A. 40A:14-72.1',
  'An election shall be held annually either on the third Saturday in February or at the time of the general election on the first Tuesday after the first Monday in November in each established fire district for the election of members of the board according to the expiration of terms.',
);
const PETITION = cite(
  'N.J.S.A. 40A:14-71(a)',
  'Each petition shall be signed by not less than 10 qualified voters and shall be filed at least 29 days before the date of the election.',
);
const NOVEMBER_PETITION = cite(
  'N.J.S.A. 40A:14-71(b)',
  'Where the annual election is held at the time of the general election, nominating petitions shall be signed by at least 10 qualified voters and filed with the county clerk on or before 4:00 p.m. of the last Monday in July.',
);
const ADDRESSED = cite(
  'N.J.S.A. 40A:14-71(a)',
  'Any such petition shall be in writing, addressed to the municipal clerk or the clerk of the board, as the case may be',
);
const CONSENT = cite(
  'N.J.S.A. 40A:14-71(a)',
  "The candidate's consent to his nomination shall be annexed to the petition and shall constitute his agreement to serve in the event of his election.",
);

/** Days before the February election by which the petition is filed (N.J.S.A. 40A:14-71(a)). */
const PETITION_DAYS = 29;
/** Qualified voters who sign a petition, at the least (N.J.S.A. 40A:14-71). */
const SIGNERS = 10;
const CLOSING_HOUR_NOVEMBER = '16:00';
const WHERE_TO_FILE = 'the municipal clerk or the clerk of the board of fire commissioners';
const WHERE_TO_FILE_NOVEMBER = 'the county clerk';

/** The November fire district election of `year`: the general election day (N.J.S.A. 40A:14-72(a)). */
export function novemberFireElection(year: number): IsoDate {
  return novemberElectionDay(year);
}

/** Last Monday in July of `year`, the filing deadline for November fire district petitions (N.J.S.A. 40A:14-71(b)). */
export function novemberFirePetitionDue(year: number): IsoDate {
  const july31 = `${String(year)}-07-31`;
  const back = (weekdayOf(july31) - MONDAY + 7) % 7;
  return daysBefore(july31, back);
}

/** One annual election every year: third Saturday in February, or November general election day. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case NJ_DISTRICT_FIRE:
      return [
        {
          date: nthWeekdayOfMonth(year, 2, SATURDAY, 3),
          kind: 'general',
          party: null,
          dateCitation: ELECTION_DAY,
          electsOutright: false,
        },
      ];
    case NJ_DISTRICT_FIRE_NOVEMBER:
      return [
        {
          date: novemberFireElection(year),
          kind: 'general',
          party: null,
          dateCitation: NOVEMBER_ELECTION_DAY,
          electsOutright: false,
        },
      ];
    default:
      throw new RangeError(`nj special districts: unknown schedule ${office.schedule}`);
  }
}

/** The February nominating petition: filed 29 days before the election, signed by ten voters. */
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

/** The November nominating petition: filed with the county clerk by 4:00 p.m. on the last Monday in July. */
function novemberFireTracks(contestRef: ContestRef): readonly TrackOut[] {
  const year = Number(contestRef.date.slice(0, 4));
  if (contestRef.kind !== 'general' || contestRef.date !== novemberFireElection(year)) {
    return [];
  }
  const due = computed(novemberFirePetitionDue(year), NOVEMBER_PETITION);
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: due,
      closesTime: computed(CLOSING_HOUR_NOVEMBER, NOVEMBER_PETITION),
      petitionOpens: null,
      petitionDue: due,
      fee: computed({ kind: 'none' }, NJ_NO_FEE),
      signatures: computed<SignatureRule>({ kind: 'fixed', count: SIGNERS }, NOVEMBER_PETITION),
      alternatives: [],
      whereToFile: computed(WHERE_TO_FILE_NOVEMBER, NOVEMBER_PETITION),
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
  schedules: [NJ_DISTRICT_FIRE, NJ_DISTRICT_FIRE_NOVEMBER],
  trackSets: [NJ_DISTRICT_FIRE, NJ_DISTRICT_FIRE_NOVEMBER],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    switch (office.trackSet) {
      case NJ_DISTRICT_FIRE:
        return fireTracks(contestRef);
      case NJ_DISTRICT_FIRE_NOVEMBER:
        return novemberFireTracks(contestRef);
      default:
        throw new RangeError(`nj special districts: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ contest }) => njLocalCertification(contest),
  runPlan,
};

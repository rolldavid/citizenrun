// New Hampshire's special-district family part (D-950). A village district elects its moderator,
// clerk, commissioners and treasurer at its annual meeting (RSA 670:2), held between January 1 and
// May 1 on a day each district sets (RSA 670:1). No statute fixes the day, so the schedule gives no
// contest (D-330, D-380), and with no contest the track set gives no track: a district that has not
// adopted the official ballot nominates at the meeting, and one that has files declarations in the
// town filing period counted from its own election day (RSA 670:4). The run plans keep the generic
// steps with the sections' words.
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

const STATE = 'NH';
const VILLAGE_ELECTIONS = 'https://gc.nh.gov/rsa/html/LXIII/670/670-mrg.htm';

/** A village district's annual meeting (RSA 670:1): no statute day, so no contest. */
export const NH_DISTRICT_VILLAGE_MEETING = 'nh_district_village_meeting';
/** Nomination at the meeting, or a declaration where the district adopted the official ballot. */
export const NH_DISTRICT_VILLAGE_NOMINATION = 'nh_district_village_nomination';

/** The commissioners of a village district filed under fire protection. */
export const FIRE_BOARD_TYPE = 'fire-district-board';
/** The commissioners of a village district filed under water supply. */
export const WATER_BOARD_TYPE = 'water-district-board';
/** Every other village district office: commissioners of other districts, moderator, clerk, treasurer. */
export const OTHER_TYPE = 'special-district-other';

/** RSA 670:1 and 670:2 have stood since 1979 (amended 1981); the part serves 2020 on. */
export const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2020-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

/** The annual meeting's window, which leaves the day to the district. */
export const MEETING_WINDOW: Citation = cite(
  'RSA 670:1',
  VILLAGE_ELECTIONS,
  'The election of village district officers shall be conducted at the annual meeting of the village district which shall be held between January 1 and May 1 of each year.',
);
/** The officers elected at each annual meeting. */
export const OFFICERS_ELECTED: Citation = cite(
  'RSA 670:2',
  VILLAGE_ELECTIONS,
  "The voters of each village district shall, at each annual village district election, elect a moderator, a clerk, 3 commissioners, a treasurer, and such other officers as may be directed by law or as the voters thereof may judge necessary for managing the district's affairs.",
);
/** Candidates' domicile, and the declaration where the official ballot was adopted. */
export const DOMICILE: Citation = cite(
  'RSA 670:4',
  VILLAGE_ELECTIONS,
  'To become a candidate for any village district office, a person must have a domicile in the village district.',
);
export const DECLARATION: Citation = cite(
  'RSA 670:4',
  VILLAGE_ELECTIONS,
  'In any village district which has voted to elect district officers by non-partisan official ballot as provided in RSA 669:13, all candidates shall file a declaration of candidacy with the village district clerk, in the same manner as with the town clerk in town elections as provided in RSA 669:19-669:22.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NH special districts: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NH_DISTRICT_VILLAGE_MEETING) {
    throw new RangeError(`NH special districts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  // Each district sets its own day inside RSA 670:1's window, and no statute or official calendar
  // gives it, so no date is computed (D-330, D-380).
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== NH_DISTRICT_VILLAGE_NOMINATION) {
    throw new RangeError(`NH special districts: unknown track set ${office.trackSet}`);
  }
  // A district that has not adopted the official ballot nominates at the meeting (no filing), and
  // which districts have adopted it is not known; so no deadline is given.
  return [];
}

// The run plans (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds. No registration step: no campaign-finance registration rule for a
// district office was read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

function note(basis: Citation): Note {
  return { quote: basis.quote, sourceUrl: basis.sourceUrl, ruleCitation: basis.citation };
}

/** 03b's generic steps in their order, each with its generic `when`, anchor and form kinds. */
const GENERIC_STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [] },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [] },
  { id: 'collect_signatures', when: 'signatures', anchor: 'petition_due', formKinds: ['petition'] },
  { id: 'prepare_declaration', when: 'always', anchor: 'closes_on', formKinds: ['declaration'] },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [] },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [] },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [] },
];

const VILLAGE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: GENERIC_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note:
      step.id === 'check_eligibility'
        ? note(DOMICILE)
        : step.id === 'file_paperwork'
          ? note(DECLARATION)
          : step.id === 'confirm_on_ballot'
            ? note(MEETING_WINDOW)
            : null,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

export const RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  FIRE_BOARD_TYPE,
  WATER_BOARD_TYPE,
  OTHER_TYPE,
];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  // The track set gives no track, so only the plan for a candidate with no track is answered.
  if (track !== null || on < VALID_FROM || !RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) {
    return null;
  }
  return VILLAGE_PLAN;
}

export const nhSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [NH_DISTRICT_VILLAGE_MEETING],
  trackSets: [NH_DISTRICT_VILLAGE_NOMINATION],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // Chapter 670 gives the result no certification date.
  certificationDate: () => null,
  runPlan,
};

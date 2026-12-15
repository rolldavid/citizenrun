// Wisconsin's special districts (D-950, D-951): the elected commissioners of the public inland lake
// protection and rehabilitation districts, the one special-district office the family's fragment
// writes. They are elected by secret ballot by the electors and property owners attending the
// district's annual meeting (Wis. Stat. 33.28(2)(c), 33.30(3)(a)), which each district schedules
// between May 22 and September 8 unless its previous annual meeting chose other dates (33.30(1)).
// No statewide date exists and no paper is filed, so the schedule gives no contest and the track
// set no track (D-330). Town sanitary districts, whose town board chooses appointment or election
// district by district (60.74), have no office entry and so no rules here.
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

const STATE = 'WI';
const STATUTES = 'https://docs.legis.wisconsin.gov/document/statutes/';

/** A lake district's annual meeting, scheduled by the district itself (33.30(1)). */
export const WI_DISTRICT_ANNUAL_MEETING = 'wi_district_annual_meeting';
/** No paper is filed: the commissioners are elected at the annual meeting (33.30(3)(a)). */
export const WI_DISTRICT_NO_PAPERS = 'wi_district_no_papers';

/** The office type of the elected lake district commissioners, the fragment's only office. */
export const LAKE_COMMISSIONERS_TYPE = 'special-district-other';

/**
 * The sections' pages carry no effective date for their current wording (33.30 was last amended by
 * 2023 Wis. Act 62), so the part serves 2022 on, the earliest year a family test asks about (D-330).
 */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

/** A statute text the part rests on; no contest or track carries it, because none is computed. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The three elected commissioners and their electorate. */
export const ELECTED_BY_MEETING: Basis = {
  citation: 'Wis. Stat. 33.28(2)(c)',
  sourceUrl: `${STATUTES}33.28`,
  quote:
    'Three electors or owners of property within the district elected by secret ballot by the qualified electors and property owners within the district, for staggered 3-year terms.',
};

/** The annual meeting's dates, set by the district within a statutory window. */
export const MEETING_WINDOW: Basis = {
  citation: 'Wis. Stat. 33.30(1)',
  sourceUrl: `${STATUTES}33.30`,
  quote:
    'Every district shall have an annual meeting. Each annual meeting shall be scheduled during the time period between May 22 and September 8 unless scheduled outside those dates by majority vote of the previous annual meeting.',
};

/** The election itself, by those who attend the meeting. */
export const ELECTED_AT_MEETING: Basis = {
  citation: 'Wis. Stat. 33.30(3)(a)',
  sourceUrl: `${STATUTES}33.30`,
  quote:
    'Elect by secret ballot one or more commissioners to fill vacancies occurring in the elected membership of the district board.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WI special districts: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== WI_DISTRICT_ANNUAL_MEETING) {
    throw new RangeError(`WI special districts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  // The meeting's date is each district's, never a statewide date (33.30(1)).
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== WI_DISTRICT_NO_PAPERS) {
    throw new RangeError(`WI special districts: unknown track set ${office.trackSet}`);
  }
  // Ballots go to the electors and property owners at the meeting; no nomination paper is filed.
  return [];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds, and no note. The office type is shared with the placeholder
// office PIPE-expand step 3 gives every district the fragment does not classify, so a note quoting
// chapter 33 would be wrong for those districts. No registration step: no campaign-finance rule for
// a district office was read for this family, and the step is optional.
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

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

const DISTRICT_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: GENERIC_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note: null,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/**
 * The commissioners file no paper, so their only plan is the one with no track (08
 * PIPE-rules-api, "Nomination by caucus, assembly or convention"): the steps anchored to a track
 * date have no deadline.
 */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== LAKE_COMMISSIONERS_TYPE || on < VALID_FROM || track !== null) {
    return null;
  }
  return DISTRICT_PLAN;
}

export const wiSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [WI_DISTRICT_ANNUAL_MEETING],
  trackSets: [WI_DISTRICT_NO_PAPERS],
  runPlanOfficeTypes: [LAKE_COMMISSIONERS_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // The meeting's ballots are counted at once (33.30(5)); no section read gives a certification
  // date.
  certificationDate: () => null,
  runPlan,
};

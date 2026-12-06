// Maine's special districts (D-950, D-951): the elected supervisors of the soil and water
// conservation districts, the one special-district board a general statute makes elective with a
// fixed number of seats (12 M.R.S. 101). Each district, not the State, gives notice of the time for
// nominations and conducts the election, so no statewide date exists for either (D-330): the
// schedule gives no contest and the track set no track. The run plan keeps the generic steps with
// the section's words on the nominating petition.
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

const STATE = 'ME';
const SECTION_101 = 'https://legislature.maine.gov/statutes/12/title12sec101.html';

/** The supervisors' elections, held when and as each district sets (12 M.R.S. 101(1)). */
export const ME_DISTRICT_SWCD = 'me_district_swcd';
/** The supervisors' nominating petitions, filed with the district by the time it gives notice of. */
export const ME_DISTRICT_SWCD_PETITION = 'me_district_swcd_petition';

/** The office type of the supervisors, the only office of the family's fragment. */
export const SWCD_TYPE = 'soil-water-conservation-board';

/** The section's current text was enacted by P.L. 1999, c. 138; the part serves 2022 on. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

/** A statute text the part rests on; no contest or track carries it, because none is computed. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The district, after its creation, takes the petitions and conducts the election. */
export const DISTRICT_CONDUCTS: Basis = {
  citation: '12 M.R.S. 101(1)',
  sourceUrl: SECTION_101,
  quote:
    'After the creation of the district, nominating petitions must be filed with, and the election must be conducted by, each district.',
};

/** The district gives notice of the time for nominations and of the election. */
export const DISTRICT_GIVES_NOTICE: Basis = {
  citation: '12 M.R.S. 101(1)',
  sourceUrl: SECTION_101,
  quote:
    'The department or district shall give notice of the time for making nominations and the time and manner in which the election will occur.',
};

/** The nominating petition's signatures. */
export const PETITION_SIGNERS: Basis = {
  citation: '12 M.R.S. 101(1)',
  sourceUrl: SECTION_101,
  quote:
    'Nominating petitions must be subscribed by 25 or more registered voters residing within the district, as certified and sworn by the person submitting the petition and subject to such verification as the department or district may require.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ME special districts: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== ME_DISTRICT_SWCD) {
    throw new RangeError(`ME special districts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== ME_DISTRICT_SWCD_PETITION) {
    throw new RangeError(`ME special districts: unknown track set ${office.trackSet}`);
  }
  // The petition's last day is the district's notice, never a statute date.
  return [];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds. No registration step: the campaign-finance registration rule for
// a district office was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

function note(basis: Basis): Note {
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

const NOTES: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
  collect_signatures: note(PETITION_SIGNERS),
  file_paperwork: note(DISTRICT_CONDUCTS),
  confirm_on_ballot: note(DISTRICT_GIVES_NOTICE),
};

const SWCD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: GENERIC_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note: NOTES[step.id] ?? null,
  })),
  // 12 M.R.S. 101(1) has the petitioner swear to the signatures; no section read states a cost.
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

export const meSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [ME_DISTRICT_SWCD],
  trackSets: [ME_DISTRICT_SWCD_PETITION],
  runPlanOfficeTypes: [SWCD_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // The commissioner certifies the names of those elected after the district publishes the
  // results (12 M.R.S. 101(1)); no section read gives that a date.
  certificationDate: () => null,
  runPlan,
};

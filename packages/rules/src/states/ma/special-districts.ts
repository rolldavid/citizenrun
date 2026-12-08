// Massachusetts's special districts (D-950, D-951): the three members of a town's housing authority
// that the town elects (M.G.L. c. 121B, § 5), the one special-district board a general law makes
// elective with a fixed number of seats. They are elected at the annual town election, whose date
// each town sets between February and June (M.G.L. c. 39, § 9), so no statewide date exists for
// them (D-330): the schedule gives no contest and the track set no track. The run plan keeps the
// generic steps with the sections' words on nomination papers for a town office.
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

const STATE = 'MA';
const C121B_S5 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXVII/Chapter121B/Section5';
const C39_S9 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVII/Chapter39/Section9';
const C53_S6 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section6';
const C53_S10 = 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter53/Section10';

/** The town housing authority members' elections, held at each town's annual election. */
export const MA_DISTRICT_TOWN_ELECTION = 'ma_district_town_election';
/** Their nomination papers, filed with the town clerk by a day counted from that election. */
export const MA_DISTRICT_TOWN_NOMINATION = 'ma_district_town_nomination';

/** The office type of the members, the only office of the family's fragment. */
export const MEMBERS_TYPE = 'special-district-other';

/** The first year the part serves: the earliest state election cycle the family's checks use. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

/** A statute text the part rests on; no contest or track carries it, because none is computed. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The town elects three of the authority's five members. */
export const TOWN_ELECTS: Basis = {
  citation: 'M.G.L. c. 121B, § 5',
  sourceUrl: C121B_S5,
  quote:
    'in a town, 1 member of a housing authority shall be a tenant member appointed by the board of selectmen and 3 members shall be elected by the town',
};

/** Only residents of the town may be members. */
export const RESIDENTS_ONLY: Basis = {
  citation: 'M.G.L. c. 121B, § 5',
  sourceUrl: C121B_S5,
  quote:
    'Membership in a housing or redevelopment authority shall be restricted to residents of the city or town.',
};

/** Each town holds its annual meeting, and so its election, in a month the law leaves open. */
export const TOWN_SETS_THE_DATE: Basis = {
  citation: 'M.G.L. c. 39, § 9',
  sourceUrl: C39_S9,
  quote: 'the annual meeting of each town shall be held in February, March, April, May or June',
};

/** The signatures a town office's nomination papers need. */
export const TOWN_SIGNATURES: Basis = {
  citation: 'M.G.L. c. 53, § 6',
  sourceUrl: C53_S6,
  quote:
    'but in no event by less than twenty voters in the case of an office to be filled at a town election or election to a regional district school committee elected district-wide; provided, however, that no more than fifty signatures of voters shall be required on nomination papers for such town office or regional district school committee elected district-wide.',
};

/** The last day to file a town office's nomination papers with the town clerk. */
export const TOWN_FILING_DAY: Basis = {
  citation: 'M.G.L. c. 53, § 10',
  sourceUrl: C53_S10,
  quote:
    'Any provision of general or special law to the contrary notwithstanding, the last day for filing with the town clerk certificates of nomination or nomination papers for the nomination of town offices shall be the thirty-fifth day preceding the date of the election.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MA special districts: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MA_DISTRICT_TOWN_ELECTION) {
    throw new RangeError(`MA special districts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  // Each town's annual election falls on a day its by-law or charter sets (D-330, D-923).
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== MA_DISTRICT_TOWN_NOMINATION) {
    throw new RangeError(`MA special districts: unknown track set ${office.trackSet}`);
  }
  // The filing day is counted back from the town's own election day, which no statute fixes.
  return [];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds. No registration step: the campaign-finance registration rule for
// a town office was not read for this family, and the step is optional.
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
  check_eligibility: note(RESIDENTS_ONLY),
  collect_signatures: note(TOWN_SIGNATURES),
  file_paperwork: note(TOWN_FILING_DAY),
};

const MEMBERS_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: GENERIC_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note: NOTES[step.id] ?? null,
  })),
  // No section read states a notarization, an advertisement or a childcare cost for this office.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/**
 * Only the nomination-paper track takes the members' plan: the office type is also every
 * placeholder special district's (PIPE-expand step 3), and those have no track, so a call with no
 * track gets the generic template.
 */
const PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    officeTypeId !== MEMBERS_TYPE ||
    on < VALID_FROM ||
    track === null ||
    !PLAN_TRACKS.includes(track)
  ) {
    return null;
  }
  return MEMBERS_PLAN;
}

export const maSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MA_DISTRICT_TOWN_ELECTION],
  trackSets: [MA_DISTRICT_TOWN_NOMINATION],
  runPlanOfficeTypes: [MEMBERS_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // The town clerk files the certificate of election with the department and the state secretary
  // "as soon as possible" (M.G.L. c. 121B, § 5): no computable date.
  certificationDate: () => null,
  runPlan,
};

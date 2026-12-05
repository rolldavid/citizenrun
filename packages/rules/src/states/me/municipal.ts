// Maine's municipal family part (D-950): cities, towns and plantations. Each town sets the day of its
// annual meeting and election (30-A M.R.S. 2528(3)(A)), and each city's charter sets its own (30-A
// M.R.S. 2551, 2555), so the family's schedule gives no contest and its track set no track (D-330;
// PIPE-rules-fixtures rule 7). The run plans quote the general statutes' nomination papers.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

const STATUTES = 'https://legislature.maine.gov/statutes/30-A/';

/** The day of a town's or city's election: set by each municipality, never computed. */
export const ME_MUNI_LOCAL_DATE = 'me_muni_local_date';
/** Nomination papers filed with the municipal clerk before an election day the municipality sets. */
export const ME_MUNI_LOCAL_FILING = 'me_muni_local_filing';

function sectionUrl(section: string): string {
  return `${STATUTES}title30-Asec${section}.html`;
}

/**
 * Neither schedule date is in a general statute: a town's municipal officers designate the date of
 * the election in the warrant (30-A M.R.S. 2528(3)(A)) and a city's charter calls its election
 * (2551), so no contest is given (D-330).
 */
function contests(input: {
  readonly office: { readonly schedule: string };
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case ME_MUNI_LOCAL_DATE:
      return [];
    default:
      throw new RangeError(`me municipal: unknown schedule ${input.office.schedule}`);
  }
}

/** With no contest there is no track: the deadlines count back from a locally set election day. */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case ME_MUNI_LOCAL_FILING:
      return [];
    default:
      throw new RangeError(`me municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the nomination
// papers of a town that accepted 30-A M.R.S. 2528 and of a city (30-A M.R.S. 2553).

/** PL 2021, c. 275, the last amendment of the sections the notes quote, took effect on this day. */
export const ME_MUNI_RUN_PLAN_FROM: IsoDate = '2021-10-18';

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY: Note = {
  quote:
    'In order to hold a municipal office, a person must be a resident of the State, at least 18 years of age and a citizen of the United States.',
  sourceUrl: sectionUrl('2526'),
  ruleCitation: '30-A M.R.S. 2526(3)',
};
const TOWN_SIGNATURES: Note = {
  quote:
    'Nomination papers must be signed by the following number of voters based on the population of the town according to the last Federal Decennial Census of the United States:',
  sourceUrl: sectionUrl('2528'),
  ruleCitation: '30-A M.R.S. 2528(4)(A)(1)',
};
const TOWN_CONSENT: Note = {
  quote:
    'They must be accompanied by the written consent of the person proposed as a candidate agreeing:',
  sourceUrl: sectionUrl('2528'),
  ruleCitation: '30-A M.R.S. 2528(4)(C)',
};
const TOWN_FILING: Note = {
  quote:
    'Completed nomination papers or certificates of political caucus nomination must be filed with the clerk during business hours by the 60th day prior to election day.',
  sourceUrl: sectionUrl('2528'),
  ruleCitation: '30-A M.R.S. 2528(4)(C)',
};
const CITY_PETITION: Note = {
  quote:
    'A person may be nominated to any city office by nomination petition following the procedure prescribed by Title 21‑A, chapter 5, subchapter II.',
  sourceUrl: sectionUrl('2553'),
  ruleCitation: '30-A M.R.S. 2553',
};
const CITY_FILING: Note = {
  quote:
    'The petition and consent must be filed with the clerk at least 14 days before election day.',
  sourceUrl: sectionUrl('2553'),
  ruleCitation: '30-A M.R.S. 2553',
};

/** The office types whose run plan this part answers. */
export const ME_MUNI_RUN_PLAN_TYPES = [
  'city-council',
  'township-board',
  'township-officer',
] as const;

const TOWN_NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: ELIGIBILITY,
  collect_signatures: TOWN_SIGNATURES,
  prepare_declaration: TOWN_CONSENT,
  file_paperwork: TOWN_FILING,
};
const CITY_NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  collect_signatures: CITY_PETITION,
  file_paperwork: CITY_FILING,
};

function runPlanTemplate(officeTypeId: string): RunPlanTemplate {
  const notes = officeTypeId === 'city-council' ? CITY_NOTES : TOWN_NOTES;
  return {
    state: 'ME',
    validFrom: ME_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The family's offices have no track (no contest is computed), so the plan is the same for every
 * track argument, `null` included.
 */
function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(ME_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < ME_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return runPlanTemplate(officeTypeId);
}

/** Maine's municipal family: city, town and plantation offices elected on locally set days. */
export const meMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [ME_MUNI_LOCAL_DATE],
  trackSets: [ME_MUNI_LOCAL_FILING],
  runPlanOfficeTypes: [...ME_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No contest, so no canvass (D-322).
  certificationDate: () => null,
  runPlan,
};

// Massachusetts's municipal family part (D-950): cities and towns. A town's annual meeting and
// election fall in February to June on a day its by-law or charter sets (M.G.L. c. 39, § 9), and a
// city's election is its charter's or special acts' (M.G.L. c. 43, § 15 covers only the cities that
// adopted a plan of that chapter), so neither schedule gives a contest and neither track set a
// track (D-330; PIPE-rules-fixtures rule 7). The run plans quote the general laws' two-step
// nomination papers: certification by the local registrars, then filing with the clerk.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

const GENERAL_LAWS = 'https://malegislature.gov/Laws/GeneralLaws/';

/** The day of a city's election: set by its charter or special acts, never computed. */
export const MA_MUNI_CITY_CHARTER = 'ma_muni_city_charter';
/** The day of a town's annual election: set by each town, never computed. */
export const MA_MUNI_TOWN_ANNUAL = 'ma_muni_town_annual';
/** Nomination papers for a city office, counted back from an election day the city sets. */
export const MA_MUNI_CITY_NOMINATION = 'ma_muni_city_nomination';
/** Nomination papers for a town office, counted back from an election day the town sets. */
export const MA_MUNI_TOWN_NOMINATION = 'ma_muni_town_nomination';

const SCHEDULES = [MA_MUNI_CITY_CHARTER, MA_MUNI_TOWN_ANNUAL] as const;
const TRACK_SETS = [MA_MUNI_CITY_NOMINATION, MA_MUNI_TOWN_NOMINATION] as const;

/**
 * Neither schedule date is in a general law: a town's annual meeting is held "in February, March,
 * April, May or June" on the day its by-law sets (c. 39, § 9), and a city's regular election is
 * fixed by its charter or special acts (D-330).
 */
function contests(input: {
  readonly office: { readonly schedule: string };
}): readonly ContestOut[] {
  if ((SCHEDULES as readonly string[]).includes(input.office.schedule)) {
    return [];
  }
  throw new RangeError(`ma municipal: unknown schedule ${input.office.schedule}`);
}

/** With no contest there is no track: the deadlines count back from a locally set election day. */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
}): readonly TrackOut[] {
  if ((TRACK_SETS as readonly string[]).includes(input.office.trackSet)) {
    return [];
  }
  throw new RangeError(`ma municipal: unknown track set ${input.office.trackSet}`);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the general laws'
// nomination papers for city and town offices (M.G.L. c. 53, §§ 7 and 10; c. 41, § 1).

/** The day the quoted sections were read in the text in force; earlier texts were not read. */
export const MA_MUNI_RUN_PLAN_FROM: IsoDate = '2026-12-07';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(path: string, citation: string, quote: string): Note {
  return { quote, sourceUrl: `${GENERAL_LAWS}${path}`, ruleCitation: citation };
}

const TOWN_ELIGIBILITY = note(
  'PartI/TitleVII/Chapter41/Section1',
  'M.G.L. c. 41, § 1',
  'choose by ballot from its registered voters the following town officers for the following terms of office:',
);
const CERTIFICATION = note(
  'PartI/TitleVIII/Chapter53/Section7',
  'M.G.L. c. 53, § 7',
  "Every nomination paper of a candidate for a city or town office shall be submitted to the registrars of the city or town where the signers appear to be voters on or before five o'clock post meridian of the fourteenth day preceding the day on which it must be filed with the city or town clerk.",
);
const TOWN_FILING = note(
  'PartI/TitleVIII/Chapter53/Section10',
  'M.G.L. c. 53, § 10',
  'Any provision of general or special law to the contrary notwithstanding, the last day for filing with the town clerk certificates of nomination or nomination papers for the nomination of town offices shall be the thirty-fifth day preceding the date of the election.',
);
const CITY_FILING = note(
  'PartI/TitleVIII/Chapter53/Section10',
  'M.G.L. c. 53, § 10',
  'In any city, except Boston, certificates of nomination and nomination papers for any city election shall be filed on or before the thirty-fifth day preceding such city election.',
);

/** The office types whose run plan this part answers. */
export const MA_MUNI_CITY_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;
export const MA_MUNI_TOWN_RUN_PLAN_TYPES = ['township-board', 'township-officer'] as const;
export const MA_MUNI_RUN_PLAN_TYPES = [
  ...MA_MUNI_CITY_RUN_PLAN_TYPES,
  ...MA_MUNI_TOWN_RUN_PLAN_TYPES,
] as const;

type Notes = Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>>;

const TOWN_NOTES: Notes = {
  check_eligibility: TOWN_ELIGIBILITY,
  collect_signatures: CERTIFICATION,
  file_paperwork: TOWN_FILING,
};
const CITY_NOTES: Notes = {
  collect_signatures: CERTIFICATION,
  file_paperwork: CITY_FILING,
};

function runPlanTemplate(notes: Notes): RunPlanTemplate {
  return {
    state: 'MA',
    validFrom: MA_MUNI_RUN_PLAN_FROM,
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
  if (on < MA_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  if ((MA_MUNI_CITY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return runPlanTemplate(CITY_NOTES);
  }
  if ((MA_MUNI_TOWN_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return runPlanTemplate(TOWN_NOTES);
  }
  return null;
}

/** Massachusetts's municipal family: city and town offices elected on locally set days. */
export const maMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [...SCHEDULES],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...MA_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No contest, so no canvass (D-322).
  certificationDate: () => null,
  runPlan,
};

// West Virginia's municipal family part (D-950): the cities, towns and villages. A municipality's
// regular election is held on the day its own agreement with the county commission sets, concurrent
// with a statewide primary or general election (W. Va. Code 8-5-5(a), 3-1-31(a)), and a charter
// that sets another day has until 1 July 2032 to conform (8-5-5(b)); which of those elections, and
// whether every two or every four years (8-5-9), each municipality decides. No general statute fixes
// the day, so the family's schedule gives no contest and its track set no track (D-330;
// PIPE-rules-fixtures rule 7). The run plans quote the general sections a municipality follows
// unless its charter provides otherwise.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

const CODE = 'https://code.wvlegislature.gov/';

/** The day of a municipality's regular election: set by each municipality, never computed. */
export const WV_MUNI_LOCAL_DATE = 'wv_muni_local_date';
/** The certificates of announcement filed with the recorder or clerk before that locally set day. */
export const WV_MUNI_LOCAL_FILING = 'wv_muni_local_filing';

function sectionUrl(section: string): string {
  return `${CODE}${section}/`;
}

/**
 * The election day is the municipality's own: concurrent with a statewide primary or general
 * election by agreement with the county commission (8-5-5(a), 3-1-31(a)), or its charter's day until
 * the charter conforms (8-5-5(b)). No contest is given (D-330).
 */
function contests(input: {
  readonly office: { readonly schedule: string };
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case WV_MUNI_LOCAL_DATE:
      return [];
    default:
      throw new RangeError(`wv municipal: unknown schedule ${input.office.schedule}`);
  }
}

/** With no contest there is no track: the deadlines count from a locally set election day. */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case WV_MUNI_LOCAL_FILING:
      return [];
    default:
      throw new RangeError(`wv municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the residence rule
// and the general law a municipality's candidates file under unless its charter provides otherwise.

/** 2014 Senate Bill 547, the last amendment of 8-5-7, passed 8 March 2014 in effect ninety days from passage. */
export const WV_MUNI_RUN_PLAN_FROM: IsoDate = '2014-06-06';

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY: Note = {
  quote:
    '(c) Unless otherwise provided by charter provision or ordinance, the mayor, recorder and council members must be residents of the municipality and must be qualified voters entitled to vote for members of its governing body.',
  sourceUrl: sectionUrl('8-5-7'),
  ruleCitation: 'W. Va. Code § 8-5-7(c)',
};
const FILING: Note = {
  quote:
    'Except as otherwise provided in the charter of any municipality, the provisions of general law with respect to the method and time for the filing of certificates of candidacy, nominating candidates, conducting primary and regular municipal elections, and determining and certifying the results of such elections, so far as applicable, shall apply to municipal elections',
  sourceUrl: sectionUrl('8-5-6'),
  ruleCitation: 'W. Va. Code § 8-5-6',
};

/** The office types whose run plan this part answers. */
export const WV_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

const NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: ELIGIBILITY,
  file_paperwork: FILING,
};

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'WV',
    validFrom: WV_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: NOTES[step.id] ?? null,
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
  if (!(WV_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < WV_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return runPlanTemplate();
}

/** West Virginia's municipal family: city, town and village offices elected on locally set days. */
export const wvMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [WV_MUNI_LOCAL_DATE],
  trackSets: [WV_MUNI_LOCAL_FILING],
  runPlanOfficeTypes: [...WV_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No contest, so no canvass (D-322).
  certificationDate: () => null,
  runPlan,
};

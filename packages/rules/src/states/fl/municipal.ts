// Florida's municipal family part (D-950): mayors and municipal councils and commissions. The
// constitution makes each municipal legislative body elective and leaves its form to the charter
// (Art. VIII, § 2(b), Fla. Const.); the governing body may change by ordinance the dates of
// qualifying and of its elections (s. 100.3605(2), F.S.). The Election Code gives no default
// municipal election day, so the family's schedule gives no contest and its track set no track
// (D-330; PIPE-rules-fixtures rule 7). The run plans quote the general statutes every municipal
// candidate meets: the resign-to-run law and the appointment of a campaign treasurer.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { with2026Oaths } from './chapter99.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';
const S_100_3605 =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0100/Sections/0100.3605.html';
const S_99_012 = 'https://www.flsenate.gov/Laws/Statutes/2026/99.012';
const S_106_021 =
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0106/Sections/0106.021.html';

/** The day of a municipality's election: set by its charter or ordinance, never computed. */
export const FL_MUNI_CHARTER = 'fl_muni_charter';
/** Qualifying in a period the municipality sets by charter or ordinance. */
export const FL_MUNI_LOCAL_FILING = 'fl_muni_local_filing';

/**
 * Each municipality's charter, special act or ordinance sets its election days, and the governing
 * body may change them by ordinance (s. 100.3605(2), F.S.); the Election Code names no municipal
 * election day of its own, so no contest is given (D-330).
 */
function contests(input: {
  readonly office: { readonly schedule: string };
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case FL_MUNI_CHARTER:
      return [];
    default:
      throw new RangeError(`fl municipal: unknown schedule ${input.office.schedule}`);
  }
}

/** With no contest there is no track: the qualifying period is the municipality's (s. 100.3605(2)). */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case FL_MUNI_LOCAL_FILING:
      return [];
    default:
      throw new RangeError(`fl municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the general law
// every municipal candidate meets, and the campaign-treasurer step after the declaration.

/** The day the quoted text of the 2026 Florida Statutes was read; no plan is given before it. */
export const FL_MUNI_RUN_PLAN_FROM: IsoDate = '2026-12-14';

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY: Note = {
  quote:
    'No officer may qualify as a candidate for another state, district, county, or municipal public office if the terms or any part thereof run concurrently with each other without resigning from the office he or she presently holds.',
  sourceUrl: S_99_012,
  ruleCitation: 's. 99.012(3)(a), F.S.',
};
const BODY: Note = {
  quote: 'Each municipal legislative body shall be elective.',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'Art. VIII, § 2(b), Fla. Const.',
};
const FILING: Note = {
  quote:
    'The governing body of a municipality may, by ordinance, change the dates for qualifying and for the election of members of the governing body of the municipality and provide for the orderly transition of office resulting from such date changes.',
  sourceUrl: S_100_3605,
  ruleCitation: 's. 100.3605(2), F.S.',
};
const TREASURER: Note = {
  quote:
    'Each person who seeks to qualify for nomination or election to, or retention in, office shall appoint a campaign treasurer and designate a primary campaign depository before qualifying for office.',
  sourceUrl: S_106_021,
  ruleCitation: 's. 106.021(1)(a), F.S.',
};

/** The office types whose run plan this part answers. */
export const FL_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;

const NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: ELIGIBILITY,
  choose_ballot_line: BODY,
  file_paperwork: FILING,
};

function steps(): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: NOTES[step.id] ?? null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER,
      });
    }
  }
  return out;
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
  if (!(FL_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < FL_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return with2026Oaths(
    {
      state: 'FL',
      validFrom: FL_MUNI_RUN_PLAN_FROM,
      steps: steps(),
      notarizationCents: null,
      requiredAdsCents: null,
      campaignFundsChildcare: null,
    },
    on,
    'municipal',
  );
}

/** Florida's municipal family: offices elected on days each municipality sets. */
export const flMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [FL_MUNI_CHARTER],
  trackSets: [FL_MUNI_LOCAL_FILING],
  runPlanOfficeTypes: [...FL_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No contest, so no canvass (D-322).
  certificationDate: () => null,
  runPlan,
};

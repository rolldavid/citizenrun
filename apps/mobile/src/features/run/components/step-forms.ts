import type { RunPlanStep } from '@citizenrun/shared';

import type { RunFormEntry } from '../view-models/run-plan.types';
import type { PlanData } from './present-run-plan';

const designating =
  'https://elections.ny.gov/system/files/documents/2023/07/designatingpetition.pdf';
const opportunity =
  'https://elections.ny.gov/system/files/documents/2023/10/sample-opportunity-to-ballot-petition.pdf';

// A petition can be required even when the signature count depends on enrollment.
// In that case the server omits collect_signatures. Reuse only the selected
// declaration's link-only sample, never another party's or a general write-in.
function primaryPetition({ declaration, plan }: PlanData): string | null {
  const { office } = declaration;
  const { election, track, ballotLine } = plan;
  if (
    plan.state !== 'NY' ||
    office.state !== 'NY' ||
    office.jurisdiction.state !== 'NY' ||
    office.partisan !== true ||
    office.placeholder ||
    office.retiredAt !== null ||
    declaration.endedAt !== null ||
    declaration.id !== plan.declarationId ||
    ballotLine !== declaration.ballotLine ||
    !election ||
    election.id !== declaration.electionId ||
    election.officeId !== office.id ||
    election.kind !== 'primary' ||
    election.party === null ||
    plan.deadlineConflict !== null ||
    election.deadlineConflict !== null ||
    !track ||
    track.signatures !== null ||
    plan.signatures.required.value !== null ||
    plan.petition.required !== null ||
    !track.petitionDue ||
    track.petitionDue !== track.closesOn ||
    track.petitionDue !== plan.petition.due?.date ||
    (track.sourceUrl !== 'https://www.nysenate.gov/legislation/laws/ELN/6-158' &&
      track.sourceUrl !== 'https://legislation.nysenate.gov/pdf/laws/ELN6-158/')
  )
    return null;
  const options = plan.ballotLineOptions.filter((o) => o.line === ballotLine);
  const matches = election.tracks.filter((t) => t.id === track.id || t.track === track.track);
  const selected = matches[0];
  if (
    options.length !== 1 ||
    !options[0]?.available ||
    options[0].electionId !== election.id ||
    matches.length !== 1 ||
    !selected ||
    selected.id !== track.id ||
    selected.track !== track.track ||
    selected.petitionDue !== track.petitionDue ||
    selected.closesOn !== track.closesOn ||
    selected.signatures !== null ||
    selected.sourceUrl !== track.sourceUrl ||
    selected.ruleCitation !== track.ruleCitation
  )
    return null;
  if (
    track.track === 'party_primary' &&
    ballotLine === 'party:' + election.party &&
    track.ruleCitation === 'N.Y. Election Law § 6-158(1)'
  )
    return designating;
  // The OTB blank is for enrolled voters. The write_in choice specifies no party.
  if (
    track.track === 'write_in' &&
    ballotLine === 'write_in' &&
    (track.ruleCitation === 'N.Y. Election Law § 6-158(4)' ||
      track.ruleCitation ===
        'N.Y. Election Law § 6-158(4) (ordinary deadline, check the exception after declination and replacement)')
  )
    return opportunity;
  return null;
}

/** The official forms of a step by the kinds it asks for, and the one sample petition it may add. */
function stepForms(data: PlanData, shown: RunPlanStep): RunFormEntry[] {
  if (typeof data.forms === 'string') return [];
  const forms = data.forms.filter((entry) => shown.formKinds.includes(entry.form.kind));
  if (
    shown.id !== 'prepare_declaration' ||
    data.plan.steps.some((s) => s.id === 'collect_signatures' || s.formKinds.includes('petition'))
  )
    return forms;
  const url = primaryPetition(data);
  if (!url) return forms;
  const petition = data.forms.find(
    ({ form }) =>
      form.kind === 'petition' &&
      form.status === 'link_only' &&
      form.fieldMap === null &&
      form.sourceUrl === url &&
      form.ballotLine === data.plan.ballotLine &&
      form.officeTypeId === data.declaration.office.officeTypeId &&
      form.jurisdictionId === null,
  );
  if (petition && !forms.some(({ form }) => form.id === petition.form.id || form.sourceUrl === url))
    forms.push(petition);
  return forms;
}

/** The step that holds what no step asks for by itself: filing, else the declaration, else the last. */
export function homeStepId(steps: readonly RunPlanStep[]): string | null {
  const home =
    steps.find((step) => step.id === 'file_paperwork') ??
    steps.find((step) => step.id === 'prepare_declaration') ??
    steps.at(-1);
  return home?.id ?? null;
}

/**
 * The official forms beside a step. A form of this ballot line that no step asks for stands with the
 * step the paperwork is filed in, so none is lost.
 */
export function formsOfStep(data: PlanData, shown: RunPlanStep): RunFormEntry[] {
  const own = stepForms(data, shown);
  const { steps, ballotLine } = data.plan;
  if (typeof data.forms === 'string' || shown.id !== homeStepId(steps)) return own;
  const placed = new Set(steps.flatMap((step) => stepForms(data, step).map(({ form }) => form.id)));
  return [
    ...own,
    ...data.forms.filter(
      ({ form }) =>
        !placed.has(form.id) && (form.ballotLine === null || form.ballotLine === ballotLine),
    ),
  ];
}

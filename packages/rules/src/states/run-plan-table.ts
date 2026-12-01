// A state's run-plan templates as a table of groups, and the check every state template passes
// (PIPE-runplan-format, L-run-steps, D-330, D-479).
import { GENERIC_RUN_PLAN_STEPS, RUN_STEP_IDS, RunPlanTemplateSchema } from '@citizenrun/shared';
import type { RunPlanTemplate } from '../run-plan.ts';
import type { IsoDate, TrackKind } from '../types.ts';
import { selectVersion } from '../dates.ts';
import type { Versioned } from '../dates.ts';

export type RunPlanGroup = {
  readonly officeTypes: 'all' | readonly string[];
  readonly tracks: 'all' | readonly (TrackKind | null)[];
  readonly versions: readonly Versioned<RunPlanTemplate>[];
};
export type RunPlanTable = readonly RunPlanGroup[];

const COMMITTEE_STEP = 'register_committee';
const COMMITTEE_AFTER = 'prepare_declaration';
const STEP_IDS: ReadonlySet<string> = new Set(RUN_STEP_IDS);
const GENERIC_IDS = GENERIC_RUN_PLAN_STEPS.map((step) => step.id);

function admits<T>(list: 'all' | readonly T[], value: T): boolean {
  return list === 'all' || list.includes(value);
}

/**
 * The first group (in table order) whose officeTypes and tracks admit the call, then the version in
 * force on `on`; null when no group admits it or `on` is before the group's first validFrom. Pure.
 */
export function selectRunPlan(
  table: RunPlanTable,
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const group = table.find(
    (candidate) => admits(candidate.officeTypes, officeTypeId) && admits(candidate.tracks, track),
  );
  if (group === undefined) {
    return null;
  }
  const first = group.versions.reduce<IsoDate | null>(
    (earliest, version) =>
      earliest === null || version.validFrom < earliest ? version.validFrom : earliest,
    null,
  );
  if (first === null || on < first) {
    return null;
  }
  return selectVersion(group.versions, on);
}

function fail(state: string, rule: string, detail: string): never {
  throw new Error(`run plan ${state}: ${rule}: ${detail}`);
}

function sameKinds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((kind, index) => kind === b[index]);
}

/** Throws an Error naming the rule when a template breaks PIPE-runplan-format or the ordering rule. */
export function assertRunPlanTemplate(t: RunPlanTemplate, state: string): void {
  const parsed = RunPlanTemplateSchema.safeParse(t);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    fail(
      state,
      'schema',
      issue === undefined ? 'not a template' : `${issue.path.join('.')}: ${issue.message}`,
    );
  }
  if (t.state !== state) {
    fail(state, 'state', `the template is for ${t.state}`);
  }
  for (const step of t.steps) {
    if (!STEP_IDS.has(step.id)) {
      fail(state, 'step_ids', `${step.id} is not a run-plan step id`);
    }
  }
  // The ordering rule: the generic steps each once, in the generic order.
  const generic = t.steps.filter((step) => step.id !== COMMITTEE_STEP);
  for (const id of GENERIC_IDS) {
    if (!generic.some((step) => step.id === id)) {
      fail(state, 'generic_steps', `${id} is missing`);
    }
  }
  if (
    !sameKinds(
      generic.map((step) => step.id),
      GENERIC_IDS,
    )
  ) {
    fail(
      state,
      'generic_order',
      `the generic steps are not in the order ${GENERIC_IDS.join(', ')}`,
    );
  }
  for (const step of generic) {
    const base = GENERIC_RUN_PLAN_STEPS.find((candidate) => candidate.id === step.id);
    if (base === undefined) {
      continue;
    }
    if (step.when !== base.when) {
      fail(state, 'generic_when', `${step.id} must keep when '${base.when}'`);
    }
    if (!sameKinds(step.formKinds, base.formKinds)) {
      fail(
        state,
        'generic_form_kinds',
        `${step.id} must keep form kinds [${base.formKinds.join(', ')}]`,
      );
    }
    if (step.anchor !== base.anchor && step.note === null) {
      fail(state, 'anchor_note', `${step.id} changes its anchor without a note quoting the rule`);
    }
  }
  const committee = t.steps.findIndex((step) => step.id === COMMITTEE_STEP);
  if (committee !== -1) {
    const step = t.steps[committee];
    if (t.steps[committee - 1]?.id !== COMMITTEE_AFTER) {
      fail(
        state,
        'committee_position',
        `${COMMITTEE_STEP} must follow ${COMMITTEE_AFTER} directly`,
      );
    }
    if (step?.when !== 'always' || !sameKinds(step.formKinds, ['finance_registration'])) {
      fail(
        state,
        'committee_step',
        `${COMMITTEE_STEP} must have when 'always' and form kinds [finance_registration]`,
      );
    }
  }
  for (const step of t.steps) {
    if (step.offsetDays !== 0 && (step.ruleCitation === null || step.ruleCitation === '')) {
      fail(state, 'offset_citation', `${step.id} has an offset with no rule citation`);
    }
  }
}

// The run-plan template a state module supplies, and the training referrals (PIPE-runplan-format, D-479).
import type { RunPlanTemplate } from '@citizenrun/shared';
import { rulesFor } from './rules-for.ts';
import type { IsoDate, TrackKind } from './types.ts';

export type { RunPlanTemplate, RunPlanTemplateStep } from '@citizenrun/shared';

export type TrainingLink = {
  readonly name: string;
  readonly url: string;
  readonly scope: string;
  readonly cost: string;
};

/** The training referrals of data/training.yaml, mirrored here; empty, so the run plan hides the block. */
export const TRAINING_LINKS: ReadonlyArray<TrainingLink> = Object.freeze([]);

/** The state's template in force on `on` (YYYY-MM-DD), or null when the state has none. Pure. */
export function runPlanTemplate(
  state: string,
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  return rulesFor(state)?.runPlan(officeTypeId, track, on) ?? null;
}

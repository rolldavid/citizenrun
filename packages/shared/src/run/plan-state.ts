// The stored `declarations.plan_state` shape and its one reader (D-482).
import { z } from 'zod';
import { RUN_STEP_ID_PATTERN } from './steps.ts';

const PETITION_COLLECTED_MAX = 1_000_000; // D-482

/** One stored step: done, and when; `done_at` is null while `done` is false. */
export const PlanStateStepSchema = z
  .object({ done: z.boolean(), done_at: z.iso.datetime().nullable() })
  .strict()
  .refine((step) => step.done || step.done_at === null, {
    path: ['done_at'],
    message: 'A step that is not done has no done time.',
  });

/** The stored `plan_state` value: step completion and the petition count only, every key optional. */
export const PlanStateSchema = z
  .object({
    steps: z.record(z.string().regex(RUN_STEP_ID_PATTERN), PlanStateStepSchema).optional(),
    petition: z
      .object({
        collected: z.number().int().min(0).max(PETITION_COLLECTED_MAX),
        updated_at: z.iso.datetime(),
      })
      .strict()
      .nullable()
      .optional(),
    filed: z.boolean().optional(),
  })
  .strict();

export type PlanStateStep = z.infer<typeof PlanStateStepSchema>;
export type PlanState = z.infer<typeof PlanStateSchema>;

/** The stored state as the API reads it: the defaults applied, keys in camelCase. */
export type ReadPlanState = {
  steps: Record<string, { done: boolean; doneAt: string | null }>;
  petition: { collected: number; updatedAt: string } | null;
  filed: boolean;
};

/** Reads a stored plan_state value: a missing key takes its default, a value PlanStateSchema refuses reads as the defaults. Never throws. */
export function readPlanState(stored: unknown): ReadPlanState {
  const parsed = PlanStateSchema.safeParse(stored);
  if (!parsed.success) {
    return { steps: {}, petition: null, filed: false };
  }
  const steps: ReadPlanState['steps'] = {};
  for (const [id, step] of Object.entries(parsed.data.steps ?? {})) {
    steps[id] = { done: step.done, doneAt: step.done_at };
  }
  const petition = parsed.data.petition ?? null;
  return {
    steps,
    petition:
      petition === null ? null : { collected: petition.collected, updatedAt: petition.updated_at },
    filed: parsed.data.filed ?? false,
  };
}

/** The number of stored steps whose done is true (DeclarationView.stepsDone). */
export function countStepsDone(state: ReadPlanState): number {
  return Object.values(state.steps).filter((step) => step.done).length;
}

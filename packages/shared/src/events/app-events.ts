import { z } from 'zod';
import { NUDGE_IDS, OnboardingStepSchema } from '../schemas/me.ts';

export { NUDGE_IDS } from '../schemas/me.ts';
export type { NudgeId } from '../schemas/me.ts';

/** One nudge id (L-app-events). */
export const NudgeIdSchema = z.enum(NUDGE_IDS);

/** The product events the API writes to the event log (L-app-events, D-470). */
export const APP_EVENT_NAMES = z.enum([
  'account_created',
  'onboarding_step',
  'onboarding_done',
  'run_tap',
  'nudge_shown',
  'nudge_clicked',
  'nudge_dismissed',
]);

export type AppEventName = z.infer<typeof APP_EVENT_NAMES>;

/** The props of each product event: small scalars only, never text a user typed (L-app-events). */
export const APP_EVENT_PROPS = {
  account_created: z.strictObject({ method: z.enum(['email', 'apple', 'google', 'passkey']) }),
  onboarding_step: z.strictObject({
    step: OnboardingStepSchema,
    outcome: z.enum(['completed', 'skipped']),
  }),
  onboarding_done: z.strictObject({}),
  // `created` is false for a repeat tap on an open declaration (D-470).
  run_tap: z.strictObject({ created: z.boolean() }),
  nudge_shown: z.strictObject({ nudge: NudgeIdSchema }),
  // A logged-out click carries the target class and the logged-out mark (E-WEB-34).
  nudge_clicked: z.union([
    z.strictObject({ nudge: NudgeIdSchema }),
    z.strictObject({
      nudge: NudgeIdSchema,
      target: z.string().nullable(),
      logged_out: z.literal(true),
    }),
  ]),
  nudge_dismissed: z.strictObject({ nudge: NudgeIdSchema }),
} as const satisfies Record<AppEventName, z.ZodType>;

export type AppEventProps<N extends AppEventName> = z.infer<(typeof APP_EVENT_PROPS)[N]>;

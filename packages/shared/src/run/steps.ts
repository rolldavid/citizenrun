// The run-plan step vocabulary, the template schemas and the generic template (L-run-steps, D-479).
import { z } from 'zod';
import { SOURCE_URL_MAX, parseSafeUrl } from '../policy/links.ts';
import { FormKindSchema } from '../schemas/civic.ts';
import { onlyNonpartisanTrack } from './ballot-track.ts';

/** Every step id a run plan may use, in the generic order with the reserved state step last. */
export const RUN_STEP_IDS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
  'register_committee',
] as const; // L-run-steps

export type RunStepId = (typeof RUN_STEP_IDS)[number];

/** The form of a step id: the key under `plan_state.steps`. */
export const RUN_STEP_ID_PATTERN = /^[a-z][a-z0-9_]{2,40}$/; // L-run-steps

/** The track and election dates a step may be anchored to. */
export const RUN_STEP_ANCHORS = [
  'opens_on',
  'closes_on',
  'petition_opens',
  'petition_due',
  'election_date',
] as const; // L-run-steps

export type RunStepAnchor = (typeof RUN_STEP_ANCHORS)[number];

const STEP_IDS: ReadonlySet<string> = new Set(RUN_STEP_IDS);

const CitedTextSchema = z.string().min(1);

const StepNoteSchema = z
  .object({
    quote: CitedTextSchema,
    sourceUrl: z.string().refine((url) => parseSafeUrl(url, SOURCE_URL_MAX) !== null, {
      message: 'The source link must be a safe https link.',
    }),
    ruleCitation: CitedTextSchema.nullable(),
  })
  .strict();

/** One step of a run-plan template (L-run-steps). */
export const RunPlanTemplateStepSchema = z
  .object({
    id: z
      .string()
      .regex(RUN_STEP_ID_PATTERN)
      .refine((id) => STEP_IDS.has(id), { message: 'Not a step id of the run plan.' }),
    when: z.enum(['always', 'partisan', 'signatures', 'fee']),
    anchor: z.enum(RUN_STEP_ANCHORS).nullable(),
    offsetDays: z.number().int(),
    ruleCitation: CitedTextSchema.nullable(),
    formKinds: z.array(FormKindSchema).refine((kinds) => new Set(kinds).size === kinds.length, {
      message: 'A form kind is listed twice.',
    }),
    note: StepNoteSchema.nullable(),
  })
  .strict()
  .superRefine((step, ctx) => {
    if (step.offsetDays !== 0 && step.ruleCitation === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['ruleCitation'],
        message: 'An offset needs the rule that states it.',
      });
    }
    if (step.anchor === null && step.offsetDays !== 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['offsetDays'],
        message: 'A step with no anchor has no date to offset.',
      });
    }
  });

export type RunPlanTemplateStep = z.infer<typeof RunPlanTemplateStepSchema>;

const CampaignFundsChildcareSchema = z
  .object({ allowed: z.boolean(), citation: CitedTextSchema, quote: CitedTextSchema })
  .strict();

/** A state's run-plan template, or the generic one (L-run-steps, D-330). */
export const RunPlanTemplateSchema = z
  .object({
    state: z.string().regex(/^[A-Z]{2}$/),
    validFrom: z.iso.date(),
    steps: z
      .array(RunPlanTemplateStepSchema)
      .min(1)
      .refine((steps) => new Set(steps.map((step) => step.id)).size === steps.length, {
        message: 'A step id is listed twice.',
      }),
    notarizationCents: z.number().int().min(0).nullable(),
    requiredAdsCents: z.number().int().min(0).nullable(),
    campaignFundsChildcare: CampaignFundsChildcareSchema.nullable(),
  })
  .strict();

export type RunPlanTemplate = z.infer<typeof RunPlanTemplateSchema>;

function genericStep(
  id: RunStepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunStepAnchor | null,
  formKinds: RunPlanTemplateStep['formKinds'],
): RunPlanTemplateStep {
  return Object.freeze({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: null,
  });
}

/** The generic steps, used for a state with no template of its own (L-run-steps). */
export const GENERIC_RUN_PLAN_STEPS: readonly RunPlanTemplateStep[] = Object.freeze([
  genericStep('check_eligibility', 'always', null, []),
  genericStep('choose_ballot_line', 'partisan', null, []),
  genericStep('collect_signatures', 'signatures', 'petition_due', ['petition']),
  genericStep('prepare_declaration', 'always', 'closes_on', ['declaration']),
  genericStep('pay_filing_fee', 'fee', 'closes_on', []),
  genericStep('file_paperwork', 'always', 'closes_on', []),
  genericStep('confirm_on_ballot', 'always', null, []),
]);

/** A version marker of the generic steps, the date D-479 fixed them; shown to nobody. */
export const GENERIC_RUN_PLAN_VALID_FROM = '2026-11-15';

/** The generic template for a state with none of its own: every state and DC has a plan (D-415). */
export function genericRunPlanTemplate(state: string): RunPlanTemplate {
  return {
    state,
    validFrom: GENERIC_RUN_PLAN_VALID_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({ ...step, formKinds: [...step.formKinds] })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The date the generic template uses when a step's anchor date is null; a state template never falls back. */
export const GENERIC_ANCHOR_FALLBACK: Readonly<Record<string, 'closes_on'>> = Object.freeze({
  collect_signatures: 'closes_on',
});

/**
 * Whether a `partisan` step holds (L-run-plan step 4): the office is partisan and the selected
 * election, given by the kinds of its filing tracks (null when no election is selected), is not
 * nonpartisan-only. On a nonpartisan-only election every ballot line selects the one track, so there
 * is no line to choose and no party primary to name (D-959).
 */
export function partisanStepHolds(
  partisan: boolean | null,
  electionTrackKinds: readonly string[] | null,
): boolean {
  return (
    partisan === true && (electionTrackKinds === null || !onlyNonpartisanTrack(electionTrackKinds))
  );
}

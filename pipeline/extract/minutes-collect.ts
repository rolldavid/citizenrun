// Collect of the two minutes passes (D-942 O-Q): each result, after 08's handling of its type, is
// validated and written to `labels/findings/<text_sha256>/MA.json` or `MB.json`. A refusal records
// `no_value`; a first max_tokens stop is queued again at 6,000 tokens and a second records
// `truncated`; any other stop or an answer that fails its schema records `invalid`. Grounding of
// the quotes and the agreement of the two passes are the assembly's: they need its rules.
import {
  AI_MODEL,
  MINUTES_A_PROMPT_VERSION,
  MINUTES_B_PROMPT_VERSION,
  MinutesOutputSchema,
  costMicroUsd,
  parseMinutesResult,
} from '@citizenrun/ai';
import type { AiBatchResult, AiUsage } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { labelFindingsKey } from '../records/label-queue.ts';
import { MINUTES_KINDS, Sha256 } from '../records/label-queue-entry.ts';
import type { LabelQueueEntry } from '../records/label-queue-entry.ts';
import type { MinutesManifest, MinutesManifestItem } from './manifest.ts';

export const MINUTES_FINDINGS_STATUSES = ['ok', 'no_value', 'truncated', 'invalid'] as const;
export type MinutesFindingsStatus = (typeof MINUTES_FINDINGS_STATUSES)[number];

/** `MA.json` or `MB.json`: one pass's validated answer, or the reason it has none. */
export const MinutesFindingsSchema = z
  .strictObject({
    kind: z.enum(MINUTES_KINDS),
    pass: z.enum(['MA', 'MB']),
    text_sha256: Sha256,
    body: z.string().min(1),
    batch_id: z.string().min(1),
    custom_id: z.string().regex(/^M[0-9a-f]{40}[AB]$/),
    model: z.string().max(60),
    prompt_version: z.enum([MINUTES_A_PROMPT_VERSION, MINUTES_B_PROMPT_VERSION]),
    attempt: z.union([z.literal(1), z.literal(2)]),
    collected_at: IsoInstantSchema,
    status: z.enum(MINUTES_FINDINGS_STATUSES),
    // The answer exactly as validated: names, options and quotes as printed, not yet grounded.
    output: MinutesOutputSchema.nullable(),
    usage: z.strictObject({
      input_tokens: z.int().min(0),
      output_tokens: z.int().min(0),
    }),
  })
  .refine((file) => (file.status === 'ok') === (file.output !== null), {
    message: 'an answer is kept exactly when the status is ok',
    path: ['output'],
  })
  .refine((file) => file.pass === (file.kind === 'minutes_a' ? 'MA' : 'MB'), {
    message: 'the pass matches the kind',
    path: ['pass'],
  });
export type MinutesFindings = z.infer<typeof MinutesFindingsSchema>;

const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

export type MinutesCollected = {
  readonly findings: MinutesFindings | null;
  readonly requeue: readonly LabelQueueEntry[];
  readonly settle: { readonly microUsd: number; readonly usage: AiUsage };
};

/** The findings of one pass of a minutes text; null when absent; throws naming the key when invalid. */
export async function readMinutesFindings(
  bucket: DataBucket,
  textSha256: string,
  pass: 'MA' | 'MB',
): Promise<MinutesFindings | null> {
  return bucket.getJson(labelFindingsKey(textSha256, pass), MinutesFindingsSchema);
}

/**
 * One minutes item: errored, canceled and expired settle at 0 and go back in the queue; a
 * succeeded item settles from its usage and writes its findings file, except a first max_tokens
 * stop, which goes back in the queue as attempt 2 (6,000 tokens) and writes nothing.
 */
export async function collectMinutesItem(
  ctx: RunContext,
  m: MinutesManifest,
  item: MinutesManifestItem,
  result: AiBatchResult,
): Promise<MinutesCollected> {
  if (result.type !== 'succeeded') {
    return { findings: null, requeue: [item.entry], settle: { microUsd: 0, usage: ZERO_USAGE } };
  }
  if (m.batch_id === null) {
    throw new Error('a minutes manifest without its batch id cannot be collected');
  }
  const outcome = result.outcome;
  const settle = { microUsd: costMicroUsd(AI_MODEL, 'batch', outcome.usage), usage: outcome.usage };
  const parsed = parseMinutesResult(outcome);
  if (parsed.kind === 'max_tokens' && item.attempt === 1) {
    return {
      findings: null,
      requeue: [{ ...item.entry, attempt: 2, enqueued_at: ctx.now.toISOString() }],
      settle,
    };
  }
  const pass = item.kind === 'minutes_a' ? 'MA' : 'MB';
  const status: MinutesFindingsStatus =
    parsed.kind === 'ok'
      ? 'ok'
      : parsed.kind === 'refusal'
        ? 'no_value'
        : parsed.kind === 'max_tokens'
          ? 'truncated'
          : 'invalid';
  const findings = MinutesFindingsSchema.parse({
    kind: item.kind,
    pass,
    text_sha256: item.text_sha256,
    body: item.body,
    batch_id: m.batch_id,
    custom_id: item.custom_id,
    model: m.model,
    prompt_version: item.kind === 'minutes_a' ? m.prompt_versions.A : m.prompt_versions.B,
    attempt: item.attempt,
    collected_at: ctx.now.toISOString(),
    status,
    output: parsed.kind === 'ok' ? parsed.output : null,
    usage: { input_tokens: outcome.usage.inputTokens, output_tokens: outcome.usage.outputTokens },
  });
  await ctx.bucket.putJson(
    labelFindingsKey(item.text_sha256, pass),
    findings,
    MinutesFindingsSchema,
  );
  return { findings, requeue: [], settle };
}

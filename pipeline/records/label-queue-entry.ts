// One entry of the labels queue `pipeline-state/ai/labels-queue.ndjson.gz` (PIPE-ai-label). Kept in
// its own module so the manifest schema can name it without importing the submit.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const LABEL_KINDS = ['label_a', 'label_b', 'issue_screen'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

export const LabelQueueEntrySchema = z.strictObject({
  kind: z.enum(LABEL_KINDS),
  // For issue_screen: the hash of the request's item block.
  text_sha256: Sha256,
  body: z.string().nullable(),
  version_key: z.string().nullable(),
  items: z.array(z.string()).max(25).nullable(),
  page_url: z.null(),
  last_vote_on: IsoDateSchema.nullable(),
  est_input_tokens: z.int().min(1).max(60_000),
  // 2 is the max_tokens retry.
  attempt: z.union([z.literal(1), z.literal(2)]),
  enqueued_at: IsoInstantSchema,
});
export type LabelQueueEntry = z.infer<typeof LabelQueueEntrySchema>;

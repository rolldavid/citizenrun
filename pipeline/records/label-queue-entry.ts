// One entry of the labels queue `pipeline-state/ai/labels-queue.ndjson.gz` (PIPE-ai-label). Kept in
// its own module so the manifest schema can name it without importing the submit.
import { IsoDateSchema, IsoInstantSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const LABEL_KINDS = ['label_a', 'label_b', 'issue_screen', 'own_words', 'tag_only'] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

/**
 * PIPE-ai-label 5.2: the queue serves top down within a kind. `federal`: Congress and the
 * President's and Vice President's documents and own words; `statewide`: statewide executive
 * documents and their holders' own words; `state_legislature`: state bodies; `county`: county
 * holders and bodies; `local`: every other local body or holder.
 */
export const TIER_RANK = {
  federal: 0,
  statewide: 1,
  state_legislature: 2,
  county: 3,
  local: 4,
} as const;
export type TierRank = (typeof TIER_RANK)[keyof typeof TIER_RANK];
export const TierRankSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

export const LabelQueueEntrySchema = z
  .strictObject({
    kind: z.enum(LABEL_KINDS),
    // For issue_screen: the hash of the request's item block; for own_words: the page text's; for
    // tag_only: the tag document's (the matter's title and text).
    text_sha256: Sha256,
    body: z.string().nullable(),
    version_key: z.string().nullable(),
    items: z.array(z.string()).max(25).nullable(),
    // Set exactly for own_words.
    page_url: SafeUrlSchema.nullable(),
    last_vote_on: IsoDateSchema.nullable(),
    est_input_tokens: z.int().min(1).max(60_000),
    // 2 is the max_tokens retry.
    attempt: z.union([z.literal(1), z.literal(2)]),
    enqueued_at: IsoInstantSchema,
    // The tier of the entry's subject when its body is null (own words, an executive document):
    // 5.2's order reads it; an entry with a body takes its body's tier. Absent on older entries.
    tier: TierRankSchema.optional(),
  })
  .refine((entry) => (entry.page_url !== null) === (entry.kind === 'own_words'), {
    message: 'page_url is set exactly for own_words',
    path: ['page_url'],
  })
  .refine(
    (entry) => entry.kind !== 'tag_only' || (entry.body !== null && entry.version_key !== null),
    {
      message: 'a tag_only entry names its body and version',
      path: ['version_key'],
    },
  );
export type LabelQueueEntry = z.infer<typeof LabelQueueEntrySchema>;

/**
 * The position summary call kind of PIPE-ai-summary (D-943, D-948): one person's shown record items
 * on one issue, each with an id, in a marked block; the answer is sentences that each cite item
 * ids. The request carries only the typed items below: never a party, a tally, a count, a
 * category, a money value or another person's record (INV-72 as D-948 reads it).
 */
import { z } from 'zod';
import {
  EXPECTED_SUMMARY_INPUT_TOKENS_P95,
  EXPECTED_SUMMARY_OUTPUT_TOKENS_P95,
  outputTokensFor,
  reservationMicroUsd,
} from '../pricing.ts';
import type { SummaryTierNumber } from '../pricing.ts';
import { AI_MODEL } from './config.ts';
import { parseJsonOutput } from './messages.ts';
import { SUMMARY_SYSTEM_V1 } from './prompts/summary-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiOutcome, AiRequest } from './types.ts';

/** The kinds of record item a summary reads. */
export const SUMMARY_ITEM_KINDS = [
  'vote',
  'sponsored',
  'executive',
  'local_vote',
  'own_words',
] as const;
export type SummaryItemKind = (typeof SUMMARY_ITEM_KINDS)[number];
/** A vote item's recorded option. */
export const SUMMARY_VOTE_OPTIONS = ['yes', 'no', 'present', 'not_voting'] as const;
export type SummaryVoteOption = (typeof SUMMARY_VOTE_OPTIONS)[number];

/** The most items one request carries. */
export const SUMMARY_ITEMS_MAX = 100;

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * The only fields a summary item carries. `option` is set on votes only; `text` holds an own-words
 * item's verbatim quote and is null on every other kind.
 */
export const SummaryItemSchema = z
  .strictObject({
    id: z.string().regex(/^i[1-9]\d{0,2}$/),
    kind: z.enum(SUMMARY_ITEM_KINDS),
    date: IsoDate.nullable(),
    identifier: z.string().min(1).max(80).nullable(),
    title: z.string().min(1).max(2000).nullable(),
    option: z.enum(SUMMARY_VOTE_OPTIONS).nullable(),
    body: z.string().min(1).max(200).nullable(),
    text: z.string().min(1).max(2000).nullable(),
    source_url: z.string().min(1).max(2000),
  })
  .superRefine((item, ctx) => {
    const vote = item.kind === 'vote' || item.kind === 'local_vote';
    if (vote !== (item.option !== null)) {
      ctx.addIssue({ code: 'custom', path: ['option'], message: 'an option is set on votes only' });
    }
    if ((item.kind === 'own_words') !== (item.text !== null)) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'text is set on own words only' });
    }
  });
export type SummaryItem = z.infer<typeof SummaryItemSchema>;

/** What a request reads of a tier's settings (data/records/summary-tiers.yaml). */
export type SummaryTierSettings = {
  readonly tier: SummaryTierNumber;
  readonly max_items: number;
  readonly max_output_tokens: number;
  readonly max_sentences: number;
};

/** The answer's shape: strict objects, every property required, no length keyword. */
export const SUMMARY_OUTPUT_JSON_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['sentences'],
  properties: {
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'cites'],
        properties: {
          text: { type: 'string' },
          cites: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
});

export const SummaryOutputSchema = z.strictObject({
  sentences: z.array(z.strictObject({ text: z.string(), cites: z.array(z.string()) })),
});
export type SummaryOutput = z.infer<typeof SummaryOutputSchema>;

/** One JSON line of the marked block; `<`, `>` and `&` are escaped so no item can close the block. */
function itemLine(item: SummaryItem): string {
  return JSON.stringify(item)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/** The user turn: the neutral topic name, the tier's sentence limit and the items block. */
export function summaryUserText(input: {
  readonly topicName: string;
  readonly items: readonly SummaryItem[];
  readonly maxSentences: number;
}): string {
  const topic = input.topicName.replace(/[<>&\n]/g, ' ');
  return [
    `Topic: ${topic}`,
    `Sentence limit: ${String(input.maxSentences)}`,
    '<items>',
    ...input.items.map(itemLine),
    '</items>',
  ].join('\n');
}

/**
 * The summary request: the fixed block uncached (below the cache break-even), thinking disabled,
 * the tier's max_tokens and the structured output. Items are parsed with SummaryItemSchema, so a
 * field outside it is refused, never sent.
 */
export function buildSummaryRequest(input: {
  readonly topicName: string;
  readonly items: readonly SummaryItem[];
  readonly tier: SummaryTierSettings;
}): AiRequest {
  if (
    input.items.length < 1 ||
    input.items.length > Math.min(SUMMARY_ITEMS_MAX, input.tier.max_items)
  ) {
    throw new RangeError("A summary request holds 1 item to the tier's max_items");
  }
  const items = input.items.map((item) => SummaryItemSchema.parse(item));
  const ids = new Set(items.map((item) => item.id));
  if (ids.size !== items.length) {
    throw new RangeError('A summary item id is unique in its request');
  }
  const userText = summaryUserText({
    topicName: input.topicName,
    items,
    maxSentences: input.tier.max_sentences,
  });
  const estimatedPromptTokens = estimateTokens(SUMMARY_SYSTEM_V1.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    system: SUMMARY_SYSTEM_V1,
    content: [{ type: 'text', text: userText }],
    maxTokens: input.tier.max_output_tokens,
    outputSchema: SUMMARY_OUTPUT_JSON_SCHEMA,
    estimatedPromptTokens,
    cacheSystem: false,
    thinking: 'disabled',
  };
}

export type SummaryParse =
  | { readonly kind: 'ok'; readonly sentences: { text: string; cites: string[] }[] }
  | { readonly kind: 'refused' | 'truncated' | 'invalid' };

/** The answer, read after its stop reason: a refusal or a max_tokens stop stores nothing. */
export function parseSummaryOutcome(outcome: AiOutcome): SummaryParse {
  switch (outcome.kind) {
    case 'refusal':
      return { kind: 'refused' };
    case 'max_tokens':
      return { kind: 'truncated' };
    case 'other_stop':
      return { kind: 'invalid' };
    case 'end_turn':
      break;
  }
  const parsed = parseJsonOutput(outcome, SummaryOutputSchema);
  if (!parsed.ok) return { kind: 'invalid' };
  return {
    kind: 'ok',
    sentences: parsed.value.sentences.map((s) => ({ text: s.text, cites: [...s.cites] })),
  };
}

const INPUT_HASH = /^[0-9a-f]{64}$/;

/** `P` and the first 40 hex of the input hash. */
export function summaryCustomId(inputHash: string): string {
  if (!INPUT_HASH.test(inputHash)) {
    throw new RangeError('An input hash is 64 lower-case hex');
  }
  return `P${inputHash.slice(0, 40)}`;
}

/**
 * The worst case of one summary request in micro-USD at batch prices: the estimated input at the
 * input price plus max_tokens at the output price; each replaced by the tier's measured 95th
 * percentile where that is set and lower (PIPE-ai-summary step 9).
 */
export function summaryReservationMicroUsd(
  tier: SummaryTierNumber,
  estimatedInputTokens: number,
  maxTokens: number,
): number {
  const inputP95 = EXPECTED_SUMMARY_INPUT_TOKENS_P95[tier];
  const input =
    inputP95 !== null && inputP95 < estimatedInputTokens ? inputP95 : estimatedInputTokens;
  const output = outputTokensFor(maxTokens, EXPECTED_SUMMARY_OUTPUT_TOKENS_P95[tier]);
  return reservationMicroUsd(AI_MODEL, 'batch', input, output);
}

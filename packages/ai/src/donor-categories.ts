/**
 * The `donor_category` call kind (PIPE-money-categories, D-946): employer, occupation and
 * organisation texts sorted into the published donor scheme, on the `donors` ledger line through
 * the Batch API. An item has three fields and nothing else: no name, address, amount, date,
 * recipient, committee or person can reach a request (INV-72). The answer holds a scheme code and
 * a quote of the text sent per item; grounding the quote is the caller's.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  CACHE_WRITE_1H_DEN,
  CACHE_WRITE_1H_NUM,
  DONOR_CACHE,
  EXPECTED_DONOR_INPUT_TOKENS_P95,
  EXPECTED_DONOR_OUTPUT_TOKENS_P95,
  outputTokensFor,
  reservationMicroUsd,
} from '../pricing.ts';
import type { AiBatchItem } from './client.ts';
import { AI_MODEL } from './config.ts';
import { parseJsonOutput } from './messages.ts';
import {
  donorFixedBlock,
  donorPromptCategories,
  donorUserText,
} from './prompts/donor-category-v1.ts';
import type { DonorSchemeCategory } from './prompts/donor-category-v1.ts';
import { assertWithinLimit, estimateTokens } from './tokens.ts';
import type { AiOutcome, AiRequest } from './types.ts';

/** Items in one request. */
export const DONOR_ITEMS_PER_REQUEST = 100; // PIPE-money-categories
/** A donor category request's max_tokens; a max_tokens stop is never retried. */
export const DONOR_MAX_TOKENS = 4000; // PIPE-money-categories
/** The answer a model gives for an item whose words show no category. */
export const DONOR_NONE = 'none';

export const DONOR_FIELDS = ['employer', 'occupation', 'organisation'] as const;
export type DonorField = (typeof DONOR_FIELDS)[number];
/** The longest text of each field, after the caller's normalisation. */
export const DONOR_TEXT_MAX: { readonly [F in DonorField]: number } = {
  employer: 80,
  occupation: 60,
  organisation: 200,
};

/** One item: its number in the request, its field and its text. No other field exists. */
export type DonorCategoryItem = {
  readonly n: number;
  readonly field: DonorField;
  readonly text: string;
};
/** One request: 1 to DONOR_ITEMS_PER_REQUEST items. No other field exists. */
export type DonorCategoryRequest = { readonly items: readonly DonorCategoryItem[] };

export const DonorCategoryItemSchema = z
  .strictObject({
    n: z.int().min(1).max(DONOR_ITEMS_PER_REQUEST),
    field: z.enum(DONOR_FIELDS),
    text: z
      .string()
      .min(1)
      .regex(/^[^\r\n]+$/),
  })
  .refine((item) => item.text.length <= DONOR_TEXT_MAX[item.field], {
    message: 'text longer than its field allows',
  });

export const DonorCategoryRequestSchema = z
  .strictObject({
    items: z.array(DonorCategoryItemSchema).min(1).max(DONOR_ITEMS_PER_REQUEST),
  })
  .refine((request) => new Set(request.items.map((item) => item.n)).size === request.items.length, {
    message: 'an item number appears twice',
  });

/** Picks the three fields by name and parses them; nothing else of the source is copied. */
export function toDonorCategoryItem(source: Readonly<Record<string, unknown>>): DonorCategoryItem {
  return DonorCategoryItemSchema.parse({ n: source.n, field: source.field, text: source.text });
}

/** `D` + the first 40 hex characters of the SHA-256 of the item block. */
export function donorCustomId(userText: string): string {
  return `D${createHash('sha256').update(userText, 'utf8').digest('hex').slice(0, 40)}`;
}

/** The codes an answer may hold: the scheme's industries and interest groups, then `none`. */
export function donorAnswerCodes(scheme: readonly DonorSchemeCategory[]): readonly string[] {
  return [...donorPromptCategories(scheme).map((category) => category.code), DONOR_NONE];
}

/** The output schema sent: strict objects, the code an enum, every property required. */
export function donorCategoryJsonSchema(
  scheme: readonly DonorSchemeCategory[],
): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['n', 'code', 'quote'],
          properties: {
            n: { type: 'integer' },
            code: { type: 'string', enum: [...donorAnswerCodes(scheme)] },
            quote: { type: 'string' },
          },
        },
      },
    },
  };
}

/**
 * The request: the fixed block, the items in their data block, thinking disabled with effort low,
 * 4,000 tokens, structured output (no sampling parameter, no prefill; D-282). The fixed block
 * carries the one-hour cache only when `cache` is true, which defaults to DONOR_CACHE. The request
 * is parsed first, so a field outside the three is refused; refused above the 60,000-token guard
 * before it exists (D-282).
 */
export function buildDonorCategoryRequest(
  request: DonorCategoryRequest,
  scheme: readonly DonorSchemeCategory[],
  opts: { readonly cache?: boolean } = {},
): AiBatchItem {
  const parsed = DonorCategoryRequestSchema.parse(request);
  const system = donorFixedBlock(scheme);
  const userText = donorUserText(parsed.items);
  const estimatedPromptTokens = estimateTokens(system.length + userText.length);
  assertWithinLimit(estimatedPromptTokens);
  return {
    customId: donorCustomId(userText),
    request: {
      system,
      content: [{ type: 'text', text: userText }],
      maxTokens: DONOR_MAX_TOKENS,
      outputSchema: donorCategoryJsonSchema(scheme),
      estimatedPromptTokens,
      thinking: 'disabled',
      cacheSystem: opts.cache ?? DONOR_CACHE === true,
    },
  };
}

/**
 * The worst case of one donor category request in micro-USD at batch prices: the estimated input
 * (or its measured 95th percentile when lower) at the input price, with the cache on the fixed
 * block at the one-hour write price, plus max_tokens (or its measured 95th percentile when lower)
 * at the output price.
 */
export function donorReservationMicroUsd(request: AiRequest): number {
  const fixedTokens = estimateTokens(request.system.length);
  let total = Math.max(request.estimatedPromptTokens, fixedTokens);
  if (EXPECTED_DONOR_INPUT_TOKENS_P95 !== null && EXPECTED_DONOR_INPUT_TOKENS_P95 < total) {
    total = EXPECTED_DONOR_INPUT_TOKENS_P95;
  }
  const input =
    request.cacheSystem === false
      ? total
      : Math.ceil((fixedTokens * CACHE_WRITE_1H_NUM) / CACHE_WRITE_1H_DEN) +
        Math.max(0, total - fixedTokens);
  return reservationMicroUsd(
    AI_MODEL,
    'batch',
    input,
    outputTokensFor(request.maxTokens, EXPECTED_DONOR_OUTPUT_TOKENS_P95),
  );
}

/** One item's answer: a scheme code or `none`, and the words the model copied. */
export type DonorCategoryAnswer = {
  readonly n: number;
  readonly code: string;
  readonly quote: string;
};

export type DonorCategoryParse =
  | { readonly kind: 'items'; readonly items: readonly DonorCategoryAnswer[] }
  | { readonly kind: 'refusal' }
  | { readonly kind: 'truncated' }
  | { readonly kind: 'invalid' };

const DonorOutputSchema = z.strictObject({
  items: z.array(z.strictObject({ n: z.int(), code: z.string(), quote: z.string() })),
});

/**
 * The stop reason first; an end_turn is parsed and validated. The whole answer is invalid when an
 * item's code is not a code of the scheme's industries and interest groups or `none`, or its `n` is
 * not an item of the request or appears twice. Grounding is the caller's.
 */
export function parseDonorCategoryResult(
  outcome: AiOutcome,
  request: DonorCategoryRequest,
  scheme: readonly DonorSchemeCategory[],
): DonorCategoryParse {
  switch (outcome.kind) {
    case 'refusal':
      return { kind: 'refusal' };
    case 'max_tokens':
      return { kind: 'truncated' };
    case 'other_stop':
      return { kind: 'invalid' };
    case 'end_turn':
      break;
  }
  const parsed = parseJsonOutput(outcome, DonorOutputSchema);
  if (!parsed.ok) return { kind: 'invalid' };
  const codes = new Set(donorAnswerCodes(scheme));
  const numbers = new Set(request.items.map((item) => item.n));
  const seen = new Set<number>();
  const items: DonorCategoryAnswer[] = [];
  for (const answer of parsed.value.items) {
    if (!numbers.has(answer.n) || seen.has(answer.n) || !codes.has(answer.code)) {
      return { kind: 'invalid' };
    }
    seen.add(answer.n);
    items.push({ n: answer.n, code: answer.code, quote: answer.quote });
  }
  return { kind: 'items', items };
}

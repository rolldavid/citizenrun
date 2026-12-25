/**
 * The provider's price card and the cost arithmetic, in integer millionths of a US dollar
 * (D-282, D-283). Rates are micro-USD per million tokens.
 */
import { UnknownModelPrice } from './src/errors.ts';

export type RateCard = { readonly input: number; readonly output: number };
export type CacheReadMultiplier = { readonly num: number; readonly den: number };
export type ModelPrices = {
  readonly standard: { readonly upTo100k: RateCard; readonly over100k: RateCard };
  readonly batch: { readonly upTo100k: RateCard; readonly over100k: RateCard };
  /** Cache-read price as a fraction of the input price. */
  readonly cacheRead: CacheReadMultiplier;
};

export type PricedModel = 'claude-haiku-5-5' | 'claude-sonnet-5-6' | 'claude-opus-5-6';

/** Verified provider price cards in micro-USD per million tokens. */
export const PRICES: Readonly<Record<PricedModel, ModelPrices>> = {
  'claude-haiku-5-5': {
    standard: {
      upTo100k: { input: 100_000, output: 500_000 },
      over100k: { input: 500_000, output: 2_500_000 },
    },
    batch: {
      upTo100k: { input: 50_000, output: 250_000 },
      over100k: { input: 250_000, output: 1_250_000 },
    },
    cacheRead: { num: 1, den: 10 },
  },
  'claude-sonnet-5-6': {
    standard: {
      upTo100k: { input: 2_000_000, output: 10_000_000 },
      over100k: { input: 2_000_000, output: 10_000_000 },
    },
    batch: {
      upTo100k: { input: 1_000_000, output: 5_000_000 },
      over100k: { input: 1_000_000, output: 5_000_000 },
    },
    cacheRead: { num: 1, den: 20 },
  },
  'claude-opus-5-6': {
    standard: {
      upTo100k: { input: 4_000_000, output: 20_000_000 },
      over100k: { input: 4_000_000, output: 20_000_000 },
    },
    batch: {
      upTo100k: { input: 2_000_000, output: 10_000_000 },
      over100k: { input: 2_000_000, output: 10_000_000 },
    },
    cacheRead: { num: 1, den: 20 },
  },
};

/** A prompt over this many tokens pays the over100k card (D-282). */
export const PROMPT_PRICE_THRESHOLD_TOKENS = 100_000;
/** A 5-minute cache write costs 1.25 times the input price (D-282). */
export const CACHE_WRITE_5M_NUM = 5,
  CACHE_WRITE_5M_DEN = 4;
/** A 1-hour cache write costs 2 times the input price (D-282). */
export const CACHE_WRITE_1H_NUM = 2,
  CACHE_WRITE_1H_DEN = 1;
/** A cache read costs 0.1 times the input price (D-282). */
export const CACHE_READ_NUM = 1,
  CACHE_READ_DEN = 10;
/** Measured by ai-calibrate (D-100 row 15); null until measured. */
export const EXPECTED_INPUT_TOKENS_P95: number | null = null;
/** Measured by ai-calibrate (D-100 row 15); null until measured. */
export const EXPECTED_OUTPUT_TOKENS_P95: number | null = null;

/** Whether the label fixed block is cached (PIPE-ai-label). */
export const LABEL_CACHE: boolean | null = true; // measured by spike 22 (D-100): hit rate 98.9%
/** The 95th percentile of a label request's input tokens (PIPE-ai-label). */
export const EXPECTED_LABEL_INPUT_TOKENS_P95: number | null = 46521; // measured by spike 22 (D-100)
/** The 95th percentile of a label request's output tokens (PIPE-ai-label). */
export const EXPECTED_LABEL_OUTPUT_TOKENS_P95: number | null = 1162; // measured by spike 22 (D-100)

/** Whether the donor category fixed block is cached (PIPE-money-categories). */
export const DONOR_CACHE: boolean | null = null; // measured by the donor category spike (D-946)
/** The 95th percentile of a donor category request's input tokens (PIPE-money-categories). */
export const EXPECTED_DONOR_INPUT_TOKENS_P95: number | null = null; // measured by the donor category spike (D-946)
/** The 95th percentile of a donor category request's output tokens (PIPE-money-categories). */
export const EXPECTED_DONOR_OUTPUT_TOKENS_P95: number | null = null; // measured by the donor category spike (D-946)
/** Whether texts go to the model: the spike's verdict; null until measured (D-946). */
export const DONOR_AI_ON: boolean | null = null; // measured by the donor category spike (D-946)

/** The position summary tiers (D-943): 1 federal and statewide, 2 state legislature, 3 county, 4 the rest. */
export type SummaryTierNumber = 1 | 2 | 3 | 4;
/** A measured figure per summary tier; null until measured. */
export type SummaryTierFigures = Readonly<Record<SummaryTierNumber, number | null>>;
/** The 95th percentile of a position summary request's input tokens, per tier (PIPE-ai-summary). */
export const EXPECTED_SUMMARY_INPUT_TOKENS_P95: SummaryTierFigures = {
  1: 2789,
  2: null,
  3: null,
  4: null,
}; // measured by summary-measure (D-943)
/** The 95th percentile of a position summary request's output tokens, per tier (PIPE-ai-summary). */
export const EXPECTED_SUMMARY_OUTPUT_TOKENS_P95: SummaryTierFigures = {
  1: 368,
  2: null,
  3: null,
  4: null,
}; // measured by summary-measure (D-943)

export type AiUsage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheWrite5mTokens: number;
  readonly cacheWrite1hTokens: number;
  readonly cacheReadTokens: number;
};
export type PriceMode = 'standard' | 'batch';

/** The common denominator of the cache multipliers: 1 = 20/20, 1.25 = 25/20, 2 = 40/20, 0.1 = 2/20, 0.05 = 1/20. */
const MULTIPLIER_DEN = 20;
const W_INPUT = MULTIPLIER_DEN;
const W_WRITE_5M = (MULTIPLIER_DEN * CACHE_WRITE_5M_NUM) / CACHE_WRITE_5M_DEN;
const W_WRITE_1H = (MULTIPLIER_DEN * CACHE_WRITE_1H_NUM) / CACHE_WRITE_1H_DEN;
const TOKENS_PER_RATE = 1_000_000;

function pricesFor(model: string): ModelPrices {
  if (!Object.hasOwn(PRICES, model)) {
    throw new UnknownModelPrice();
  }
  return PRICES[model as keyof typeof PRICES];
}

function assertTokenCount(n: number): void {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError('A token count must be a non-negative integer');
  }
}

function assertSafe(n: number): void {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError('Cost arithmetic left the safe integer range');
  }
}

/** ceil(a / b) for non-negative safe integers, exact. */
function ceilDiv(a: number, b: number): number {
  let q = Math.floor(a / b);
  while (q * b > a) q -= 1;
  while (q * b < a) q += 1;
  return q;
}

/** Cost of one call in micro-USD, rounded up; throws UnknownModelPrice for a model with no card. */
export function costMicroUsd(model: string, mode: PriceMode, usage: AiUsage): number {
  const modelPrices = pricesFor(model);
  const prices = modelPrices[mode];
  const counts = [
    usage.inputTokens,
    usage.outputTokens,
    usage.cacheWrite5mTokens,
    usage.cacheWrite1hTokens,
    usage.cacheReadTokens,
  ];
  counts.forEach(assertTokenCount);
  // A request's prompt length counts all of its input tokens, cache reads and writes included.
  const promptTokens =
    usage.inputTokens + usage.cacheWrite5mTokens + usage.cacheWrite1hTokens + usage.cacheReadTokens;
  const card = promptTokens > PROMPT_PRICE_THRESHOLD_TOKENS ? prices.over100k : prices.upTo100k;
  const wRead = (MULTIPLIER_DEN * modelPrices.cacheRead.num) / modelPrices.cacheRead.den;
  const total20 =
    W_INPUT * card.input * usage.inputTokens +
    W_WRITE_5M * card.input * usage.cacheWrite5mTokens +
    W_WRITE_1H * card.input * usage.cacheWrite1hTokens +
    wRead * card.input * usage.cacheReadTokens +
    W_INPUT * card.output * usage.outputTokens;
  assertSafe(total20);
  return ceilDiv(total20, MULTIPLIER_DEN * TOKENS_PER_RATE);
}

/** Worst case of one call in micro-USD: estimated input at the input price plus maxOutputTokens at the output price, rounded up. */
export function reservationMicroUsd(
  model: string,
  mode: PriceMode,
  estInputTokens: number,
  maxOutputTokens: number,
): number {
  // The 60,000-token guard keeps every prompt under the threshold, so the lower card applies.
  const card = pricesFor(model)[mode].upTo100k;
  assertTokenCount(estInputTokens);
  assertTokenCount(maxOutputTokens);
  const total = estInputTokens * card.input + maxOutputTokens * card.output;
  assertSafe(total);
  return ceilDiv(total, TOKENS_PER_RATE);
}

/** maxTokens, or p95 when p95 is not null and lower (PIPE-ai-calibration). */
export function outputTokensFor(maxTokens: number, p95: number | null): number {
  return p95 !== null && p95 < maxTokens ? p95 : maxTokens;
}

/** outputTokensFor(maxTokens, EXPECTED_OUTPUT_TOKENS_P95). */
export function reservedOutputTokens(maxTokens: number): number {
  return outputTokensFor(maxTokens, EXPECTED_OUTPUT_TOKENS_P95);
}

/**
 * Worst case of one label request in micro-USD, batch prices under 100,000 tokens (PIPE-ai-label):
 * the input at the input price, or with the cache on the fixed block at the one-hour write price,
 * plus the output tokens at the output price; the measured 95th percentiles replace the input and
 * output counts where they are set and lower.
 */
export function labelReservationMicroUsd(p: {
  readonly fixedTokens: number;
  readonly variableTokens: number;
  readonly maxTokens: number;
  readonly cacheOn: boolean;
}): number {
  const card = PRICES['claude-haiku-5-5'].batch.upTo100k;
  assertTokenCount(p.fixedTokens);
  assertTokenCount(p.variableTokens);
  assertTokenCount(p.maxTokens);
  let total = p.fixedTokens + p.variableTokens;
  if (EXPECTED_LABEL_INPUT_TOKENS_P95 !== null && EXPECTED_LABEL_INPUT_TOKENS_P95 < total) {
    total = EXPECTED_LABEL_INPUT_TOKENS_P95;
  }
  const outTokens = outputTokensFor(p.maxTokens, EXPECTED_LABEL_OUTPUT_TOKENS_P95);
  const input = p.cacheOn
    ? (p.fixedTokens * CACHE_WRITE_1H_NUM * card.input) / CACHE_WRITE_1H_DEN +
      Math.max(0, total - p.fixedTokens) * card.input
    : total * card.input;
  const sum = input + outTokens * card.output;
  assertSafe(sum);
  return ceilDiv(sum, TOKENS_PER_RATE);
}

// `ai-forecast` (D-283, D-942): what the AI queue's backlog costs on the provider's batch card and
// how many months it takes to drain at the month's budget. It reads the queue, the incoming files
// and the month's ledger; it never calls the provider, never reserves and never writes.
import {
  AI_MODEL,
  AI_SHARE_USD,
  EXPECTED_INPUT_TOKENS_P95,
  EXPECTED_OUTPUT_TOKENS_P95,
  EXTRACTION_MAX_TOKENS,
  PRICES,
  PROMPT_PRICE_THRESHOLD_TOKENS,
  monthState,
  outputTokensFor,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { RateCard } from '@citizenrun/ai';
import type { RunContext } from '../lib/runner.ts';
import { ledgerMonth, readLedgerObjects } from './ledger.ts';
import { mergedQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';

export type Forecast = {
  readonly entries: { readonly A: number; readonly B: number };
  /** The sum of the entries' `est_input_tokens`. */
  readonly estInputTokens: number;
  /** As submit reserves: each entry's estimated input at the batch input price plus its reserved output at the batch output price. */
  readonly worstCaseMicroUsd: number;
  /** With the measured 95th percentiles of input and output tokens when both are set; null otherwise. */
  readonly expectedMicroUsd: number | null;
  /** The month's settled and open-reservation amounts in the ledger. */
  readonly monthSpentMicroUsd: number;
  /** AI_BUDGET_USD in micro-USD, or AI_SHARE_USD.pipeline when it is unset. */
  readonly budgetMicroUsd: number;
  /** ceil(worst case / budget), at least 1 when entries exist; 0 for an empty queue. */
  readonly monthsToDrain: number;
  readonly byState: Readonly<
    Record<string, { readonly entries: number; readonly worstCaseMicroUsd: number }>
  >;
};

/** The measured token counts of PIPE-ai-calibration; null until measured. */
export type ForecastMeasurements = {
  readonly inputTokensP95: number | null;
  readonly outputTokensP95: number | null;
};

const PRICING_MEASUREMENTS: ForecastMeasurements = {
  inputTokensP95: EXPECTED_INPUT_TOKENS_P95,
  outputTokensP95: EXPECTED_OUTPUT_TOKENS_P95,
};

const TOKENS_PER_RATE = 1_000_000;

/** ceil(a / b) for non-negative safe integers, exact. */
function ceilDiv(a: number, b: number): number {
  let q = Math.floor(a / b);
  while (q * b > a) q -= 1;
  while (q * b < a) q += 1;
  return q;
}

/** The batch card a prompt of this many tokens pays (D-282). */
function batchCard(promptTokens: number): RateCard {
  const batch = PRICES[AI_MODEL].batch;
  return promptTokens > PROMPT_PRICE_THRESHOLD_TOKENS ? batch.over100k : batch.upTo100k;
}

/** One request's cost in micro-USD, rounded up as the ledger rounds. */
function requestMicroUsd(inputTokens: number, outputTokens: number): number {
  const card = batchCard(inputTokens);
  const total = inputTokens * card.input + outputTokens * card.output;
  if (!Number.isSafeInteger(total)) {
    throw new RangeError('Cost arithmetic left the safe integer range');
  }
  return ceilDiv(total, TOKENS_PER_RATE);
}

/**
 * The forecast of a queue (pure). Each entry's worst case is what submit reserves for it: its
 * estimated input and the reserved output tokens (EXTRACTION_MAX_TOKENS, or the measured 95th
 * percentile when it is set and lower) on the batch card its estimate falls under.
 */
export function forecastQueue(
  entries: readonly QueueEntry[],
  ledgerMonth: { readonly settledMicroUsd: number; readonly reservedMicroUsd: number },
  budgetMicroUsd: number,
  measured: ForecastMeasurements = PRICING_MEASUREMENTS,
): Forecast {
  const reservedOutput = outputTokensFor(EXTRACTION_MAX_TOKENS, measured.outputTokensP95);
  const { inputTokensP95, outputTokensP95 } = measured;
  const expectedOn = inputTokensP95 !== null && outputTokensP95 !== null;
  let a = 0;
  let b = 0;
  let estInputTokens = 0;
  let worstCaseMicroUsd = 0;
  let expectedMicroUsd = 0;
  const byState = new Map<string, { entries: number; worstCaseMicroUsd: number }>();
  for (const entry of entries) {
    if (entry.pass === 'A') a += 1;
    else b += 1;
    estInputTokens += entry.est_input_tokens;
    const worst = requestMicroUsd(entry.est_input_tokens, reservedOutput);
    worstCaseMicroUsd += worst;
    if (expectedOn) {
      expectedMicroUsd += requestMicroUsd(
        Math.min(entry.est_input_tokens, inputTokensP95),
        Math.min(outputTokensP95, EXTRACTION_MAX_TOKENS),
      );
    }
    const row = byState.get(entry.state) ?? { entries: 0, worstCaseMicroUsd: 0 };
    row.entries += 1;
    row.worstCaseMicroUsd += worst;
    byState.set(entry.state, row);
  }
  const sortedByState: Record<string, { entries: number; worstCaseMicroUsd: number }> = {};
  for (const [state, row] of [...byState].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) {
    sortedByState[state] = row;
  }
  return {
    entries: { A: a, B: b },
    estInputTokens,
    worstCaseMicroUsd,
    expectedMicroUsd: expectedOn ? expectedMicroUsd : null,
    monthSpentMicroUsd: ledgerMonth.settledMicroUsd + ledgerMonth.reservedMicroUsd,
    budgetMicroUsd,
    monthsToDrain:
      entries.length === 0
        ? 0
        : budgetMicroUsd <= 0
          ? Number.POSITIVE_INFINITY
          : Math.max(1, ceilDiv(worstCaseMicroUsd, budgetMicroUsd)),
    byState: sortedByState,
  };
}

/**
 * The forecast of the queue as the next AI command would see it: the queue with every incoming
 * file combined in memory (nothing merged into the stored queue, nothing deleted), against this
 * month's ledger and budget.
 */
export async function runForecast(ctx: RunContext): Promise<Forecast> {
  const { queue } = await mergedQueue(ctx.bucket, ctx.log);
  const objects = await readLedgerObjects(ctx.bucket, ledgerMonth(ctx.now));
  const budgetUsd = ctx.env.AI_BUDGET_USD ?? AI_SHARE_USD.pipeline;
  return forecastQueue(queue, monthState(objects), shareMicroUsd(budgetUsd));
}

/** Micro-USD as dollars with two decimals. */
export function dollars(microUsd: number): string {
  return (microUsd / TOKENS_PER_RATE).toFixed(2);
}

/** The forecast as `ai-forecast` prints it: every amount also in dollars. */
export function forecastReport(forecast: Forecast): Record<string, unknown> {
  return {
    ...forecast,
    byState: Object.fromEntries(
      Object.entries(forecast.byState).map(([state, row]) => [
        state,
        { ...row, worstCaseUsd: dollars(row.worstCaseMicroUsd) },
      ]),
    ),
    worstCaseUsd: dollars(forecast.worstCaseMicroUsd),
    expectedUsd: forecast.expectedMicroUsd === null ? null : dollars(forecast.expectedMicroUsd),
    monthSpentUsd: dollars(forecast.monthSpentMicroUsd),
    budgetUsd: dollars(forecast.budgetMicroUsd),
  };
}

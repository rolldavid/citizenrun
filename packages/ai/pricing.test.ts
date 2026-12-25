import { describe, expect, it } from 'vitest';
import {
  costMicroUsd,
  EXPECTED_LABEL_INPUT_TOKENS_P95,
  EXPECTED_LABEL_OUTPUT_TOKENS_P95,
  EXPECTED_OUTPUT_TOKENS_P95,
  EXPECTED_SUMMARY_INPUT_TOKENS_P95,
  EXPECTED_SUMMARY_OUTPUT_TOKENS_P95,
  LABEL_CACHE,
  labelReservationMicroUsd,
  outputTokensFor,
  reservationMicroUsd,
  reservedOutputTokens,
  type AiUsage,
} from './pricing.ts';
import { UnknownModelPrice } from './src/errors.ts';

const NONE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

describe('costMicroUsd', () => {
  it('a batch call under 100,000 prompt tokens costs the batch card', () => {
    // ceil((10,000 x 50,000 + 1,000 x 250,000) / 1,000,000) = 500 + 250
    const usage = { ...NONE, inputTokens: 10_000, outputTokens: 1_000 };
    expect(costMicroUsd('claude-haiku-5-5', 'batch', usage)).toBe(750);
  });

  it('cache writes and reads use their multipliers', () => {
    // (20*50,000*1,000 + 40*50,000*1,000 + 2*50,000*1,000) / 20,000,000
    //   = (1,000,000,000 + 2,000,000,000 + 100,000,000) / 20,000,000 = 155, exact.
    const usage = {
      ...NONE,
      inputTokens: 1_000,
      cacheWrite1hTokens: 1_000,
      cacheReadTokens: 1_000,
    };
    expect(costMicroUsd('claude-haiku-5-5', 'batch', usage)).toBe(155);
  });

  it('a 5-minute cache write costs 1.25 times the input price', () => {
    // 25 * 100,000 * 4,000 / 20,000,000 = 500
    const usage = { ...NONE, cacheWrite5mTokens: 4_000 };
    expect(costMicroUsd('claude-haiku-5-5', 'standard', usage)).toBe(500);
  });

  it('a prompt over 100,000 tokens pays the over card', () => {
    // ceil(100,001 x 500,000 / 1,000,000) = ceil(50,000.5)
    const usage = { ...NONE, inputTokens: 100_001 };
    expect(costMicroUsd('claude-haiku-5-5', 'standard', usage)).toBe(50_001);
    // Exactly 100,000 stays on the lower card: 100,000 x 100,000 / 1,000,000.
    expect(costMicroUsd('claude-haiku-5-5', 'standard', { ...NONE, inputTokens: 100_000 })).toBe(
      10_000,
    );
  });

  it('cache tokens count toward the 100,000 line', () => {
    // Over card, batch: (20*250,000*60,000 + 2*250,000*40,001) / 20,000,000 = 15,000 + 1,000.025
    const usage = { ...NONE, inputTokens: 60_000, cacheReadTokens: 40_001 };
    expect(costMicroUsd('claude-haiku-5-5', 'batch', usage)).toBe(16_001);
    // The same tokens priced on the lower card would cost a fifth as much.
    expect(costMicroUsd('claude-haiku-5-5', 'batch', { ...usage, cacheReadTokens: 40_000 })).toBe(
      3_200,
    );
  });

  it('rounds a fraction of a micro-dollar up', () => {
    expect(costMicroUsd('claude-haiku-5-5', 'batch', { ...NONE, inputTokens: 1 })).toBe(1);
    expect(costMicroUsd('claude-haiku-5-5', 'batch', NONE)).toBe(0);
  });

  it('prices claude-sonnet-5-6 on standard and batch cards including 0.05x cache reads', () => {
    // Batch: 10,000 * $1/MTok + 1,000 * $5/MTok = 10,000 + 5,000 = 15,000 micro-USD.
    expect(
      costMicroUsd('claude-sonnet-5-6', 'batch', {
        ...NONE,
        inputTokens: 10_000,
        outputTokens: 1_000,
      }),
    ).toBe(15_000);
    // Standard: 2x batch rates ($2 in, $10 out).
    expect(
      costMicroUsd('claude-sonnet-5-6', 'standard', {
        ...NONE,
        inputTokens: 10_000,
        outputTokens: 1_000,
      }),
    ).toBe(30_000);
    // Cache read is 0.05x input price: 20,000 * 0.05 * $1/MTok = 1,000 micro-USD.
    expect(
      costMicroUsd('claude-sonnet-5-6', 'batch', {
        ...NONE,
        inputTokens: 1_000,
        cacheWrite5mTokens: 4_000,
        cacheWrite1hTokens: 1_000,
        cacheReadTokens: 20_000,
      }),
    ).toBe(1_000 + 5_000 + 2_000 + 1_000);
    // Prompts over 100k stay on the flat card.
    expect(costMicroUsd('claude-sonnet-5-6', 'batch', { ...NONE, inputTokens: 120_000 })).toBe(
      120_000,
    );
  });

  it('prices claude-opus-5-6 on standard and batch cards including 0.05x cache reads', () => {
    // Batch: 10,000 * $2/MTok + 1,000 * $10/MTok = 20,000 + 10,000 = 30,000 micro-USD.
    expect(
      costMicroUsd('claude-opus-5-6', 'batch', {
        ...NONE,
        inputTokens: 10_000,
        outputTokens: 1_000,
      }),
    ).toBe(30_000);
    // Standard: 2x batch rates ($4 in, $20 out).
    expect(
      costMicroUsd('claude-opus-5-6', 'standard', {
        ...NONE,
        inputTokens: 10_000,
        outputTokens: 1_000,
      }),
    ).toBe(60_000);
    // Cache read is 0.05x input price: 20,000 * 0.05 * $2/MTok = 2,000 micro-USD.
    expect(
      costMicroUsd('claude-opus-5-6', 'batch', {
        ...NONE,
        inputTokens: 1_000,
        cacheWrite5mTokens: 4_000,
        cacheWrite1hTokens: 1_000,
        cacheReadTokens: 20_000,
      }),
    ).toBe(2_000 + 10_000 + 4_000 + 2_000);
    // Prompts over 100k stay on the flat card.
    expect(costMicroUsd('claude-opus-5-6', 'batch', { ...NONE, inputTokens: 120_000 })).toBe(
      240_000,
    );
  });

  it('throws UnknownModelPrice for unpriced models', () => {
    expect(() => costMicroUsd('claude-sonnet-5-5', 'batch', NONE)).toThrow(UnknownModelPrice);
    expect(() => reservationMicroUsd('claude-sonnet-5-5', 'batch', 1, 1)).toThrow(
      UnknownModelPrice,
    );
    expect(() => costMicroUsd('claude-unknown-9', 'standard', NONE)).toThrow(UnknownModelPrice);
    expect(() => reservationMicroUsd('claude-unknown-9', 'batch', 100, 100)).toThrow(
      UnknownModelPrice,
    );
  });

  it('refuses a count that is not a non-negative integer', () => {
    expect(() => costMicroUsd('claude-haiku-5-5', 'batch', { ...NONE, inputTokens: 1.5 })).toThrow(
      RangeError,
    );
    expect(() => costMicroUsd('claude-haiku-5-5', 'batch', { ...NONE, outputTokens: -1 })).toThrow(
      RangeError,
    );
  });
});

describe('reservationMicroUsd', () => {
  it('reservation is input at the input price plus max tokens at the output price', () => {
    // Haiku 5.5: 5,500 x 50,000 / 1e6 + 2,500 x 250,000 / 1e6 = 275 + 625
    expect(reservationMicroUsd('claude-haiku-5-5', 'batch', 5_500, 2_500)).toBe(900);
    expect(reservationMicroUsd('claude-haiku-5-5', 'standard', 5_500, 2_500)).toBe(1_800);
    // Sonnet 5.6: 5,500 x 1,000,000 / 1e6 + 4,096 x 5,000,000 / 1e6 = 5,500 + 20,480
    expect(reservationMicroUsd('claude-sonnet-5-6', 'batch', 5_500, 4_096)).toBe(25_980);
    expect(reservationMicroUsd('claude-sonnet-5-6', 'standard', 5_500, 4_096)).toBe(51_960);
    // Opus 5.6: 5,500 x 2,000,000 / 1e6 + 4,096 x 10,000,000 / 1e6 = 11,000 + 40,960
    expect(reservationMicroUsd('claude-opus-5-6', 'batch', 5_500, 4_096)).toBe(51_960);
    expect(reservationMicroUsd('claude-opus-5-6', 'standard', 5_500, 4_096)).toBe(103_920);
  });
});

describe('reserved output tokens', () => {
  it('reserved output uses the measured p95 only when it is lower', () => {
    expect(outputTokensFor(2_500, null)).toBe(2_500);
    expect(outputTokensFor(2_500, 1_800)).toBe(1_800);
    expect(outputTokensFor(2_500, 3_000)).toBe(2_500);
    expect(reservedOutputTokens(2_500)).toBe(outputTokensFor(2_500, EXPECTED_OUTPUT_TOKENS_P95));
  });
});

describe('labelReservationMicroUsd', () => {
  it('a cached label books the block at the write price', () => {
    // Both counts are under the measured 95th percentiles, so neither replaces them.
    // (6,000 x 2 x 50,000 + 8,000 x 50,000 + 1,000 x 250,000) / 1,000,000 = 600 + 400 + 250
    expect(
      labelReservationMicroUsd({
        fixedTokens: 6000,
        variableTokens: 8000,
        maxTokens: 1000,
        cacheOn: true,
      }),
    ).toBe(1_250);
    // (14,000 x 50,000 + 1,000 x 250,000) / 1,000,000 = 700 + 250
    expect(
      labelReservationMicroUsd({
        fixedTokens: 6000,
        variableTokens: 8000,
        maxTokens: 1000,
        cacheOn: false,
      }),
    ).toBe(950);
  });

  it('rounds up and refuses a negative count', () => {
    // (1 x 50,000 + 1 x 250,000) / 1,000,000 = 0.3, rounded up
    expect(
      labelReservationMicroUsd({ fixedTokens: 1, variableTokens: 0, maxTokens: 1, cacheOn: false }),
    ).toBe(1);
    expect(() =>
      labelReservationMicroUsd({
        fixedTokens: -1,
        variableTokens: 0,
        maxTokens: 1,
        cacheOn: false,
      }),
    ).toThrow(RangeError);
  });

  it('the three label constants are measured', () => {
    expect(typeof LABEL_CACHE).toBe('boolean');
    expect(Number.isSafeInteger(EXPECTED_LABEL_INPUT_TOKENS_P95)).toBe(true);
    expect(Number.isSafeInteger(EXPECTED_LABEL_OUTPUT_TOKENS_P95)).toBe(true);
  });

  it('the measured 95th percentiles replace larger counts', () => {
    const input = EXPECTED_LABEL_INPUT_TOKENS_P95 ?? 0;
    const output = EXPECTED_LABEL_OUTPUT_TOKENS_P95 ?? 0;
    // Without the cache: (input P95 x 50,000 + output P95 x 250,000) / 1,000,000, rounded up.
    expect(
      labelReservationMicroUsd({
        fixedTokens: 6000,
        variableTokens: input,
        maxTokens: output + 1,
        cacheOn: false,
      }),
    ).toBe(Math.ceil((input * 50_000 + output * 250_000) / 1_000_000));
  });
});

describe('the summary 95th percentiles', () => {
  it('hold one figure per tier, a positive integer once measured or null until then', () => {
    for (const record of [EXPECTED_SUMMARY_INPUT_TOKENS_P95, EXPECTED_SUMMARY_OUTPUT_TOKENS_P95]) {
      expect(Object.keys(record).sort()).toEqual(['1', '2', '3', '4']);
      for (const value of Object.values(record)) {
        expect(value === null || (Number.isSafeInteger(value) && value > 0)).toBe(true);
      }
    }
  });
});

import {
  AI_MODEL,
  AI_SHARE_USD,
  EXTRACTION_MAX_TOKENS,
  reservationMicroUsd,
  reservedOutputTokens,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { forecastQueue, forecastReport, runForecast } from './forecast.ts';
import { FIXTURE_NOW, fixtureContext, fixtureEntry, fixtureSha } from './queue.fixtures.ts';
import { writeIncoming, writeQueue } from './queue.ts';

const NO_SPEND = { settledMicroUsd: 0, reservedMicroUsd: 0 } as const;
const BUDGET_500 = 500_000_000;
const UNMEASURED = { inputTokensP95: null, outputTokensP95: null } as const;

describe('forecastQueue', () => {
  it('an empty queue costs nothing', () => {
    const forecast = forecastQueue([], NO_SPEND, BUDGET_500, UNMEASURED);
    expect(forecast.entries).toEqual({ A: 0, B: 0 });
    expect(forecast.estInputTokens).toBe(0);
    expect(forecast.worstCaseMicroUsd).toBe(0);
    expect(forecast.monthsToDrain).toBe(0);
    expect(forecast.byState).toEqual({});
  });

  it('worst case matches the reservation', () => {
    const entry = fixtureEntry({ est_input_tokens: 10_000 });
    const forecast = forecastQueue([entry], NO_SPEND, BUDGET_500, UNMEASURED);
    // 10,000 × 50,000 / 1e6 + 2,500 × 250,000 / 1e6
    expect(forecast.worstCaseMicroUsd).toBe(500 + 625);
    expect(forecast.worstCaseMicroUsd).toBe(
      reservationMicroUsd(AI_MODEL, 'batch', 10_000, reservedOutputTokens(EXTRACTION_MAX_TOKENS)),
    );
    expect(forecast.entries).toEqual({ A: 1, B: 0 });
    expect(forecast.estInputTokens).toBe(10_000);
    expect(forecast.monthsToDrain).toBe(1);
  });

  it('a large prompt pays the higher card', () => {
    const entry = fixtureEntry({ est_input_tokens: 120_000 });
    const forecast = forecastQueue([entry], NO_SPEND, BUDGET_500, UNMEASURED);
    // over100k: 120,000 × 250,000 / 1e6 + 2,500 × 1,250,000 / 1e6
    expect(forecast.worstCaseMicroUsd).toBe(30_000 + 3_125);
  });

  it('months to drain', () => {
    // One entry whose worst case on the over100k card is exactly 1,200,000,000 micro-USD.
    const entry = fixtureEntry({ est_input_tokens: 4_799_987_500 });
    const forecast = forecastQueue([entry], NO_SPEND, BUDGET_500, UNMEASURED);
    expect(forecast.worstCaseMicroUsd).toBe(1_200_000_000);
    expect(forecast.monthsToDrain).toBe(3);
    expect(forecastQueue([entry], NO_SPEND, 1_200_000_000, UNMEASURED).monthsToDrain).toBe(1);
    expect(forecastQueue([entry], NO_SPEND, 0, UNMEASURED).monthsToDrain).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('expected cost needs both measurements', () => {
    const entry = fixtureEntry({ est_input_tokens: 10_000 });
    expect(forecastQueue([entry], NO_SPEND, BUDGET_500, UNMEASURED).expectedMicroUsd).toBeNull();
    expect(forecastQueue([entry], NO_SPEND, BUDGET_500).expectedMicroUsd).toBeNull();
    expect(
      forecastQueue([entry], NO_SPEND, BUDGET_500, { inputTokensP95: 8_000, outputTokensP95: null })
        .expectedMicroUsd,
    ).toBeNull();
    const measured = forecastQueue([entry], NO_SPEND, BUDGET_500, {
      inputTokensP95: 8_000,
      outputTokensP95: 1_000,
    });
    // 8,000 × 50,000 / 1e6 + 1,000 × 250,000 / 1e6
    expect(measured.expectedMicroUsd).toBe(400 + 250);
    // The reservation books the measured output when it is lower, and the full estimate of input.
    expect(measured.worstCaseMicroUsd).toBe(500 + 250);
  });

  it('by state', () => {
    const entries = [
      fixtureEntry({ text_sha256: fixtureSha('a'), state: 'ZZ', est_input_tokens: 10_000 }),
      fixtureEntry({
        text_sha256: fixtureSha('a'),
        pass: 'B',
        state: 'ZZ',
        est_input_tokens: 2_000,
      }),
      fixtureEntry({ text_sha256: fixtureSha('b'), state: 'NC', est_input_tokens: 10_000 }),
    ];
    const forecast = forecastQueue(entries, NO_SPEND, BUDGET_500, UNMEASURED);
    expect(forecast.entries).toEqual({ A: 2, B: 1 });
    expect(forecast.byState).toEqual({
      NC: { entries: 1, worstCaseMicroUsd: 1_125 },
      ZZ: { entries: 2, worstCaseMicroUsd: 1_125 + 100 + 625 },
    });
    expect(Object.keys(forecast.byState)).toEqual(['NC', 'ZZ']);
    expect(forecast.worstCaseMicroUsd).toBe(1_125 + 1_125 + 725);
  });

  it('the month spent is the settled and the reserved amounts', () => {
    const forecast = forecastQueue(
      [],
      { settledMicroUsd: 3_000_000, reservedMicroUsd: 1_500_000 },
      BUDGET_500,
      UNMEASURED,
    );
    expect(forecast.monthSpentMicroUsd).toBe(4_500_000);
    expect(forecast.budgetMicroUsd).toBe(BUDGET_500);
  });

  it('the report adds every amount in dollars', () => {
    const entry = fixtureEntry({ est_input_tokens: 10_000 });
    const report = forecastReport(forecastQueue([entry], NO_SPEND, BUDGET_500, UNMEASURED));
    expect(report).toMatchObject({
      worstCaseMicroUsd: 1_125,
      worstCaseUsd: '0.00',
      expectedUsd: null,
      monthSpentUsd: '0.00',
      budgetUsd: '500.00',
      byState: { ZZ: { entries: 1, worstCaseMicroUsd: 1_125, worstCaseUsd: '0.00' } },
    });
  });
});

describe('runForecast', () => {
  it('reads the queue and the incoming files and writes nothing', async () => {
    const bucket = createMemoryBucket();
    const queued = fixtureEntry({ text_sha256: fixtureSha('queued'), est_input_tokens: 10_000 });
    const incoming = fixtureEntry({
      text_sha256: fixtureSha('incoming'),
      state: 'NC',
      est_input_tokens: 10_000,
    });
    await writeQueue(bucket, [queued]);
    await writeIncoming(bucket, 'NC', 'run-0', [incoming]);
    const before = bucket.keys();
    const forecast = await runForecast(fixtureContext(bucket, { now: FIXTURE_NOW }));
    expect(forecast.entries).toEqual({ A: 2, B: 0 });
    expect(forecast.worstCaseMicroUsd).toBe(2 * 1_125);
    expect(forecast.monthSpentMicroUsd).toBe(0);
    // The fixture environment's AI_BUDGET_USD is 42.
    expect(forecast.budgetMicroUsd).toBe(42_000_000);
    expect(bucket.keys()).toEqual(before);
  });

  it('without AI_BUDGET_USD the budget is the pipeline share', async () => {
    const bucket = createMemoryBucket();
    const base = fixtureContext(bucket);
    const forecast = await runForecast({ ...base, env: { ...base.env, AI_BUDGET_USD: null } });
    expect(forecast.budgetMicroUsd).toBe(AI_SHARE_USD.pipeline * 1_000_000);
    expect(forecast.entries).toEqual({ A: 0, B: 0 });
  });
});

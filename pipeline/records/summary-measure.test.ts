import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summaryCustomId } from '@citizenrun/ai';
import { AiSummariesTotalSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../env.ts';
import {
  aiSummariesTotalKey,
  readLabelsStopped,
  readLedgerObjects,
  readStopped,
  readSummariesStopped,
} from '../extract/ledger.ts';
import { fixtureContext } from '../extract/queue.fixtures.ts';
import { parseArgs } from '../lib/args.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fixtureOutputs, fixtureTierOf } from './__fixtures__/summaries/zz-outputs.ts';
import { inputHash, summaryItems, summaryPairs } from './summary-inputs.ts';
import {
  MeasurePlanSchema,
  changeShares,
  drawMeasurePairs,
  lowerTier,
  parseSummaryMeasureArgs,
  projectTiers,
  regensPerMonth,
  runSummaryMeasure,
  runSummaryMeasureReport,
  spread,
  summaryMeasureCommand,
  summaryReportKey,
  writeSummaryPricing,
} from './summary-measure.ts';
import type { MeasureSource, TierCost } from './summary-measure.ts';
import { loadSummaryTiers, parseSummaryTiers } from './summary-tiers.ts';
import type { SummaryTiersFile, TierSettings } from './summary-tiers.ts';

function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

const START: TierSettings[] = [
  {
    tier: 1,
    on: false,
    max_items: 40,
    max_output_tokens: 400,
    max_sentences: 4,
    min_regen_days: 0,
  },
  {
    tier: 2,
    on: false,
    max_items: 25,
    max_output_tokens: 300,
    max_sentences: 3,
    min_regen_days: 0,
  },
  {
    tier: 3,
    on: false,
    max_items: 15,
    max_output_tokens: 220,
    max_sentences: 2,
    min_regen_days: 14,
  },
  {
    tier: 4,
    on: false,
    max_items: 10,
    max_output_tokens: 160,
    max_sentences: 2,
    min_regen_days: 30,
  },
];
const TIERS: SummaryTiersFile = { version: 'fixture-1', enabled: false, tiers: START };

describe('the projection and the line', () => {
  const COSTS: Record<1 | 2 | 3 | 4, TierCost> = {
    1: { p95InputTokens: 1_500, p95OutputTokens: 300, p95CostMicroUsd: 300 },
    2: { p95InputTokens: 1_200, p95OutputTokens: 200, p95CostMicroUsd: 200 },
    3: { p95InputTokens: 900, p95OutputTokens: 150, p95CostMicroUsd: 150 },
    4: { p95InputTokens: 700, p95OutputTokens: 120, p95CostMicroUsd: 120 },
  };
  const PAIRS = { '1': 1_000, '2': 10_000, '3': 1_000_000, '4': 2_000_000 };
  const CHANGE = { '1': 0.1, '2': 0.1, '3': 1, '4': 1 };

  it('tier 1 fits, tier 2 fits after lowering, tiers 3 and 4 stay off', () => {
    const projection = projectTiers({
      tiers: START,
      costs: COSTS,
      pairs: PAIRS,
      change: CHANGE,
      budgetUsd: 3,
    });
    expect(projection.limitMicroUsd).toBe(2_400_000);
    const [t1, t2, t3, t4] = projection.rows;
    // Tier 1: 1,000 pairs x min(30, 0.1 x 30 / 1) = 3 regenerations x 300 = 900,000 a month.
    expect(t1).toMatchObject({ on: true, lowered: false, regens: 3, monthlyMicroUsd: 900_000 });
    expect(t1?.backfillMicroUsd).toBe(300_000);
    // Tier 2 at its starting settings needs 6,000,000; lowered, it waits 30 days and fits.
    expect(t2?.on).toBe(true);
    expect(t2?.lowered).toBe(true);
    expect(t2?.settings).toEqual({ ...lowerTier(defined(START[1])), on: true });
    expect(t2?.settings.min_regen_days).toBe(30);
    expect(t2?.settings.max_items).toBe(12);
    expect(t2?.settings.max_output_tokens).toBe(150);
    expect(t2?.monthlyMicroUsd).toBeLessThanOrEqual(1_500_000);
    expect(t3?.on).toBe(false);
    expect(t3?.settings).toEqual(START[2]);
    expect(t4?.on).toBe(false);
    expect(projection.enabled).toBe(true);
    expect(projection.line).toBe(2);
    expect(projection.monthlyOnMicroUsd).toBeLessThanOrEqual(projection.limitMicroUsd);
  });

  it('enabled is false when tier 1 does not fit', () => {
    const projection = projectTiers({
      tiers: START,
      costs: COSTS,
      pairs: { ...PAIRS, '1': 1_000_000 },
      change: { ...CHANGE, '1': 1 },
      budgetUsd: 3,
    });
    expect(projection.enabled).toBe(false);
    expect(projection.line).toBeNull();
    expect(projection.rows.every((row) => !row.on)).toBe(true);
    // Tier 1 is never lowered: it fits as it is or the feature stays off.
    expect(projection.rows[0]?.settings).toEqual(START[0]);
  });

  it('a tier with no measured cost is off, and every tier below it', () => {
    const projection = projectTiers({
      tiers: START,
      costs: { 1: COSTS[1], 3: COSTS[3] },
      pairs: PAIRS,
      change: CHANGE,
      budgetUsd: 10,
    });
    expect(projection.rows.map((row) => row.on)).toEqual([true, false, false, false]);
  });

  it('regenerations a month follow the change share and min_regen_days', () => {
    expect(regensPerMonth(1, 0)).toBe(30);
    expect(regensPerMonth(1, 14)).toBeCloseTo(30 / 14);
    expect(regensPerMonth(0.5, 30)).toBeCloseTo(0.5);
    expect(regensPerMonth(0, 0)).toBe(0);
  });

  it('the change share is 1 without an earlier measurement and counts changed hashes per tier', () => {
    const now = {
      a: { tier: 1, hash: 'a'.repeat(64) },
      b: { tier: 1, hash: 'b'.repeat(64) },
      c: { tier: 3, hash: 'c'.repeat(64) },
    };
    expect(changeShares(now, null)).toEqual({ '1': 1, '2': 1, '3': 1, '4': 1 });
    const before = { a: { tier: 1, hash: 'a'.repeat(64) }, c: { tier: 3, hash: 'd'.repeat(64) } };
    expect(changeShares(now, before)).toEqual({ '1': 0.5, '2': 1, '3': 1, '4': 1 });
  });

  it('nearest-rank spreads', () => {
    expect(spread([])).toEqual({ median: 0, p95: 0, max: 0 });
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(spread(values)).toEqual({ median: 50, p95: 95, max: 100 });
  });

  it('the draw is n pairs per tier, the same every time', () => {
    const pairs = Array.from({ length: 30 }, (_, i) => ({
      tier: ((i % 3) + 1) as 1 | 2 | 3 | 4,
      personKey: `p${String(i)}`,
      issueId: 'transit',
    }));
    const first = drawMeasurePairs(pairs, 4);
    expect(first.filter((pair) => pair.tier === 1)).toHaveLength(4);
    expect(first.filter((pair) => pair.tier === 4)).toHaveLength(0);
    expect(drawMeasurePairs([...pairs].reverse(), 4)).toEqual(first);
  });
});

describe('the command words', () => {
  it('takes --per-tier 1 to 40 or --report <run>', () => {
    expect(parseSummaryMeasureArgs(parseArgs(['summary-measure', '--per-tier', '40']))).toEqual({
      part: 'submit',
      perTier: 40,
    });
    expect(
      parseSummaryMeasureArgs(parseArgs(['summary-measure', '--per-tier', '40', '--dry-run'])),
    ).toEqual({ part: 'submit', perTier: 40 });
    expect(parseSummaryMeasureArgs(parseArgs(['summary-measure', '--per-tier', '41']))).toBeNull();
    expect(parseSummaryMeasureArgs(parseArgs(['summary-measure', '--per-tier', '0']))).toBeNull();
    expect(
      parseSummaryMeasureArgs(parseArgs(['summary-measure', '--report', 'summary-measure-run-1'])),
    ).toEqual({ part: 'report', runId: 'summary-measure-run-1' });
    expect(
      parseSummaryMeasureArgs(parseArgs(['summary-measure', '--report', 'x', '--per-tier', '4'])),
    ).toBeNull();
    expect(parseSummaryMeasureArgs(parseArgs(['summary-measure']))).toBeNull();
  });
});

function contextWith(
  overrides: Record<string, string>,
  opts: { readonly runId?: string; readonly now?: Date } = {},
): { ctx: RunContext; lines: ReturnType<typeof captureLogger>['lines'] } {
  const { log, lines } = captureLogger();
  const base = fixtureContext(createMemoryBucket(), { log, ...opts });
  const env = loadEnv(
    {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
      PIPELINE_RUN_ID: opts.runId ?? 'run-1',
      ...overrides,
    },
    log,
  );
  return { ctx: { ...base, env }, lines };
}

const WITH_KEY = {
  ANTHROPIC_API_KEY: 'fixture-ai-key',
  AI_BUDGET_USD: '42',
  AI_LABELS_BUDGET_USD: '5',
  AI_SUMMARY_BUDGET_USD: '3',
};

function source(tiers: SummaryTiersFile = TIERS): MeasureSource {
  return {
    outputs: fixtureOutputs(),
    holds: new Set(),
    tierOf: fixtureTierOf,
    topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
    tiers,
  };
}

/** The custom id of each eligible pair of the fixture. */
function customIds(tiers: SummaryTiersFile = TIERS): string[] {
  return summaryPairs({
    recordsOutputs: fixtureOutputs(),
    holds: new Set(),
    tierOf: fixtureTierOf,
  }).map((pair) => {
    const settings = defined(tiers.tiers[pair.tier - 1]);
    return summaryCustomId(inputHash(pair, summaryItems(pair, settings).items, tiers));
  });
}

let scratch: string;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'summary-measure-'));
  await mkdir(join(scratch, 'packages', 'ai'), { recursive: true });
  await mkdir(join(scratch, 'data', 'records'), { recursive: true });
  await writeFile(
    join(scratch, 'packages', 'ai', 'pricing.ts'),
    await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8'),
  );
  await writeFile(
    join(scratch, 'data', 'records', 'summary-tiers.yaml'),
    await readFile(join(repoRoot(), 'data', 'records', 'summary-tiers.yaml'), 'utf8'),
  );
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

describe('without the key', () => {
  it('no key changes nothing', async () => {
    const { ctx, lines } = contextWith({ AI_BUDGET_USD: '42', AI_SUMMARY_BUDGET_USD: '3' });
    const printed: string[] = [];
    const command = summaryMeasureCommand({
      aiFor: () => null,
      source: () => Promise.reject(new Error('the source is never read without the key')),
      repoRoot: scratch,
      print: (line) => printed.push(line),
    });
    const before = {
      tiers: await readFile(join(scratch, 'data', 'records', 'summary-tiers.yaml'), 'utf8'),
      pricing: await readFile(join(scratch, 'packages', 'ai', 'pricing.ts'), 'utf8'),
    };
    expect(await command.run(ctx, parseArgs(['summary-measure', '--per-tier', '40']), null)).toBe(
      0,
    );
    expect(
      await command.run(
        ctx,
        parseArgs(['summary-measure', '--report', 'summary-measure-run-1']),
        null,
      ),
    ).toBe(0);
    expect(
      lines.filter((l) => l.parsed.event === 'ai.skipped').map((l) => l.parsed.reason),
    ).toEqual(['no_key', 'no_key']);
    expect(printed.join('\n')).toContain('pending');
    expect(createdKeys(ctx)).toEqual([]);
    expect(await readFile(join(scratch, 'data', 'records', 'summary-tiers.yaml'), 'utf8')).toBe(
      before.tiers,
    );
    expect(await readFile(join(scratch, 'packages', 'ai', 'pricing.ts'), 'utf8')).toBe(
      before.pricing,
    );
    expect(await loadSummaryTiers()).toEqual(parseSummaryTiers(before.tiers));
  });

  it('without AI_SUMMARY_BUDGET_USD the measurement skips with no_summary_budget', async () => {
    const { ctx, lines } = contextWith({
      ANTHROPIC_API_KEY: 'fixture-ai-key',
      AI_BUDGET_USD: '42',
    });
    const result = await runSummaryMeasure(ctx, {
      ai: new FakeAi(),
      source: () => Promise.reject(new Error('never read')),
      perTier: 40,
    });
    expect(result.exitCode).toBe(0);
    expect(
      lines.some((l) => l.parsed.event === 'ai.skipped' && l.parsed.reason === 'no_summary_budget'),
    ).toBe(true);
    expect(createdKeys(ctx)).toEqual([]);
  });
});

function createdKeys(ctx: RunContext): readonly string[] {
  return (ctx.bucket as ReturnType<typeof createMemoryBucket>).keys();
}

describe('the measurement with the key', () => {
  it('submits on the summaries line, then reports, settles and writes the settings', async () => {
    const { ctx, lines } = contextWith(WITH_KEY);
    const ai = new FakeAi();
    const [id] = customIds();
    expect(id).toBeDefined();
    ai.script(defined(id), {
      kind: 'json',
      value: {
        sentences: [
          { text: 'The member voted no on the Fixture Rent Relief Act.', cites: ['i1'] },
          { text: 'The member is a radical.', cites: ['i1'] },
        ],
      },
      usage: { inputTokens: 900, outputTokens: 60 },
    });
    const submitted = await runSummaryMeasure(ctx, {
      ai,
      source: () => Promise.resolve(source()),
      perTier: 40,
    });
    expect(submitted.exitCode).toBe(0);
    expect(submitted.lines).toContain('eligible pairs tier 1: 1');
    const runId = 'summary-measure-run-1';
    const plan = await ctx.bucket.getJson(summaryReportKey(runId, 'plan.json'), MeasurePlanSchema);
    expect(plan?.items).toHaveLength(1);
    expect(plan?.batch_id).toBe('msgbatch_fake_1');
    const month = '2026-11';
    const objects = await readLedgerObjects(ctx.bucket, month);
    expect(objects.map((o) => o.workflow)).toEqual(['summary-measure']);
    expect(objects[0]?.entries.every((e) => e.line === 'summaries')).toBe(true);
    // No log line carries an item or a sentence.
    expect(lines.map((l) => l.raw).join('\n')).not.toContain('Fixture');

    // While the batch runs the report waits and changes nothing.
    const waiting = await runSummaryMeasureReport(ctx, {
      ai,
      runId,
      repoRoot: scratch,
      bannedTerms: ['radical'],
    });
    expect(waiting.lines.join('\n')).toContain('pending');
    expect(await ctx.bucket.head(summaryReportKey(runId, 'report.json'))).toBeNull();

    ai.endAllBatches();
    const reported = await runSummaryMeasureReport(ctx, {
      ai,
      runId,
      repoRoot: scratch,
      bannedTerms: ['radical'],
    });
    expect(reported.exitCode).toBe(0);
    const report = (await ctx.bucket.getJson(
      summaryReportKey(runId, 'report.json'),
      // The report's own schema validated it when it was written.
      (await import('./summary-measure.ts')).MeasureReportSchema,
    )) as {
      settled_micro_usd: number;
      tiers: { tier: number; stored: number; keepRate: number }[];
    };
    expect(report.tiers[0]).toMatchObject({ tier: 1, stored: 1, keepRate: 0.5 });
    expect(report.settled_micro_usd).toBeGreaterThan(0);
    const total = await ctx.bucket.getJson(aiSummariesTotalKey(month), AiSummariesTotalSchema);
    expect(total?.reserved_micro_usd).toBe(0);
    expect(total?.settled_micro_usd).toBe(report.settled_micro_usd);
    expect(total?.settled_micro_usd).toBeLessThanOrEqual(total?.cap_micro_usd ?? 0);
    const review = await ctx.bucket.getBytes(summaryReportKey(runId, 'review.csv'));
    expect(Buffer.from(review ?? []).toString('utf8')).toContain('Fixture Rent Relief Act');

    // The settings and the 95th percentiles are written into the repository.
    const tiers = parseSummaryTiers(
      await readFile(join(scratch, 'data', 'records', 'summary-tiers.yaml'), 'utf8'),
    );
    expect(tiers.version).toBe('measured-2026-11-20');
    expect(tiers.enabled).toBe(true);
    expect(tiers.tiers[0]?.on).toBe(true);
    // Tiers 2 to 4 had no sample, so their cost is unknown and they stay off.
    expect(tiers.tiers.slice(1).every((row) => !row.on)).toBe(true);
    const pricing = await readFile(join(scratch, 'packages', 'ai', 'pricing.ts'), 'utf8');
    expect(pricing).toContain(
      'export const EXPECTED_SUMMARY_INPUT_TOKENS_P95: SummaryTierFigures = {\n  1: 900,\n  2: null,',
    );
    expect(pricing).toContain(
      'export const EXPECTED_SUMMARY_OUTPUT_TOKENS_P95: SummaryTierFigures = {\n  1: 60,\n  2: null,',
    );

    // A second report changes nothing.
    const again = await runSummaryMeasureReport(ctx, {
      ai,
      runId,
      repoRoot: scratch,
      bannedTerms: [],
    });
    expect(again.lines.join('\n')).toContain('already reported');
  });

  it('a reservation that would cross AI_SUMMARY_BUDGET_USD writes summaries-stopped.json and stops nothing else', async () => {
    const { ctx } = contextWith({ ...WITH_KEY, AI_SUMMARY_BUDGET_USD: '0' });
    const ai = new FakeAi();
    for (const id of customIds()) ai.script(id, { kind: 'json', value: { sentences: [] } });
    const result = await runSummaryMeasure(ctx, {
      ai,
      source: () => Promise.resolve(source()),
      perTier: 40,
    });
    expect(result.exitCode).toBe(0);
    expect(ai.batches).toEqual([]);
    expect(await readSummariesStopped(ctx.bucket, '2026-11')).toMatchObject({
      reason: 'summaries_exhausted',
    });
    expect(await readStopped(ctx.bucket, '2026-11')).toBeNull();
    expect(await readLabelsStopped(ctx.bucket, '2026-11')).toBeNull();
  });

  it('a dry run counts and writes nothing', async () => {
    const { ctx } = contextWith({});
    const dry = { ...ctx, bucket: createMemoryBucket({ dryRun: true }) };
    const result = await runSummaryMeasure(dry, {
      ai: null,
      source: () => Promise.resolve(source()),
      perTier: 40,
    });
    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([
      'summary-measure dry run',
      'eligible pairs tier 1: 1',
      'eligible pairs tier 2: 0',
      'eligible pairs tier 3: 0',
      'eligible pairs tier 4: 0',
      'drawn pairs tier 1: 1',
      'drawn pairs tier 2: 0',
      'drawn pairs tier 3: 0',
      'drawn pairs tier 4: 0',
    ]);
  });
});

describe('writeSummaryPricing', () => {
  it('replaces the two records only, and refuses a changed file', async () => {
    const path = join(scratch, 'packages', 'ai', 'pricing.ts');
    const before = await readFile(path, 'utf8');
    await writeSummaryPricing(scratch, {
      input: { 1: 1200, 2: 1100, 3: null, 4: null },
      output: { 1: 210, 2: 180, 3: null, 4: null },
    });
    const after = await readFile(path, 'utf8');
    const strip = (text: string) =>
      text.replace(/export const EXPECTED_SUMMARY_(INPUT|OUTPUT)_TOKENS_P95[^;]*;/g, '');
    expect(strip(after)).toBe(strip(before));
    expect(after).toContain('  2: 1100,');
    await writeSummaryPricing(scratch, {
      input: { 1: 1, 2: 2, 3: 3, 4: 4 },
      output: { 1: 1, 2: 2, 3: 3, 4: 4 },
    });
    await writeFile(
      path,
      (await readFile(path, 'utf8')).replace('SummaryTierFigures = {', 'X = {'),
    );
    await expect(
      writeSummaryPricing(scratch, {
        input: { 1: 1, 2: 2, 3: 3, 4: 4 },
        output: { 1: 1, 2: 2, 3: 3, 4: 4 },
      }),
    ).rejects.toThrow();
  });
});

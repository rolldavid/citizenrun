import { describe, expect, it } from 'vitest';
import {
  ledgerMonth,
  readLabelsStopped,
  readLedgerObjects,
  readStopped,
  readSummariesStopped,
} from '../extract/ledger.ts';
import { FIXTURE_NOW, fixtureContext } from '../extract/queue.fixtures.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  MARKERS,
  P_A,
  P_B,
  fixtureOutputs,
  fixtureTierOf,
  fixtureVote,
} from './__fixtures__/summaries/zz-outputs.ts';
import { runSummariesDue } from './summary-due.ts';
import type { MeasureSource } from './summary-measure.ts';
import {
  SummaryManifestSchema,
  SummaryOpenMarkerSchema,
  compareDue,
  currentPairs,
  readSummaryQueue,
  runSummarySubmit,
} from './summary-queue.ts';
import type { SummaryTiersFile } from './summary-tiers.ts';

const TIERS_ON: SummaryTiersFile = {
  version: 'fixture-1',
  enabled: true,
  tiers: [
    {
      tier: 1,
      on: true,
      max_items: 40,
      max_output_tokens: 400,
      max_sentences: 4,
      min_regen_days: 0,
    },
    {
      tier: 2,
      on: true,
      max_items: 25,
      max_output_tokens: 300,
      max_sentences: 3,
      min_regen_days: 0,
    },
    {
      tier: 3,
      on: true,
      max_items: 15,
      max_output_tokens: 220,
      max_sentences: 2,
      min_regen_days: 14,
    },
    {
      tier: 4,
      on: true,
      max_items: 10,
      max_output_tokens: 160,
      max_sentences: 2,
      min_regen_days: 30,
    },
  ],
};

/** The fixture with a second vote of P_B on rent-housing, so P_B (tier 2) has a pair too. */
function twoTierSource(tiers: SummaryTiersFile = TIERS_ON): MeasureSource {
  const outputs = fixtureOutputs();
  const rollB = outputs.rollCalls[1];
  if (rollB === undefined) throw new Error('the fixture has a second roll call');
  return {
    outputs: {
      ...outputs,
      memberVotes: [...outputs.memberVotes, fixtureVote(rollB.source_key, P_B, 'yes')],
    },
    holds: new Set(),
    tierOf: fixtureTierOf,
    topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
    tiers,
  };
}

function context(env: Partial<RunContext['env']> = {}): {
  ctx: RunContext;
  lines: ReturnType<typeof captureLogger>['lines'];
} {
  const { log, lines } = captureLogger();
  const ctx = fixtureContext(createMemoryBucket(), { log });
  return {
    ctx: { ...ctx, env: { ...ctx.env, AI_LABELS_BUDGET_USD: 5, AI_SUMMARY_BUDGET_USD: 3, ...env } },
    lines,
  };
}

function scriptAll(ai: FakeAi, source: MeasureSource): string[] {
  const ids = currentPairs(source).map((pair) => `P${pair.hash.slice(0, 40)}`);
  for (const id of ids) ai.script(id, { kind: 'json', value: { sentences: [] } });
  return ids;
}

describe('the queue order', () => {
  it('orders by tier, then the newest item, then the hash', () => {
    const keys = [
      { tier: 2 as const, newestDate: '2026-11-01', inputHash: 'a'.repeat(64) },
      { tier: 1 as const, newestDate: null, inputHash: 'b'.repeat(64) },
      { tier: 1 as const, newestDate: '2026-01-01', inputHash: 'c'.repeat(64) },
      { tier: 1 as const, newestDate: '2026-06-01', inputHash: 'e'.repeat(64) },
      { tier: 1 as const, newestDate: '2026-06-01', inputHash: 'd'.repeat(64) },
    ];
    expect([...keys].sort(compareDue).map((k) => k.inputHash[0])).toEqual([
      'd',
      'e',
      'c',
      'b',
      'a',
    ]);
  });

  it('the due check writes tier 1 before tier 2', async () => {
    const { ctx } = context();
    const source = twoTierSource();
    const due = await runSummariesDue(ctx, { source: () => Promise.resolve(source) });
    expect(due.queue.map((entry) => [entry.tier, entry.person_key])).toEqual([
      [1, P_A],
      [2, P_B],
    ]);
    expect((await readSummaryQueue(ctx.bucket)).map((entry) => entry.tier)).toEqual([1, 2]);
  });
});

describe('ai-submit --kind summary', () => {
  it('the summary kind reserves on its line, top tier first, with the manifest before the batch', async () => {
    const { ctx, lines } = context();
    const source = twoTierSource();
    await runSummariesDue(ctx, { source: () => Promise.resolve(source) });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const ids = scriptAll(ai, source);
    const report = await runSummarySubmit(ctx, {
      ai,
      budgetUsd: 42,
      summariesBudgetUsd: 3,
      source: () => Promise.resolve(source),
    });
    expect(report).toMatchObject({ reserved: 2, stopped: null, exitCode: 0 });
    // Tier 1 (P_A) is reserved and sent before tier 2 (P_B).
    expect(ai.batches.map((batch) => batch.customIds)).toEqual([ids]);
    const month = ledgerMonth(FIXTURE_NOW);
    const entries = (await readLedgerObjects(ctx.bucket, month)).flatMap((o) => o.entries);
    expect(entries.map((entry) => entry.line)).toEqual(['summaries', 'summaries']);
    const [batchId] = report.batches;
    if (batchId === undefined) throw new Error('a batch was created');
    const manifest = await ctx.bucket.getJson(
      bucketKeys.aiBatchManifest(batchId),
      SummaryManifestSchema,
    );
    expect(manifest?.items.map((item) => item.tier)).toEqual([1, 2]);
    expect(
      await ctx.bucket.getJson(bucketKeys.aiBatchOpen(batchId), SummaryOpenMarkerSchema),
    ).toMatchObject({ purpose: 'summaries', items: 2 });
    expect(await readSummaryQueue(ctx.bucket)).toEqual([]);
    // The request carries none of the fixture's party, tally or money markers.
    const sent = JSON.stringify(ai.requests.map((request) => request.params));
    for (const marker of Object.values(MARKERS)) expect(sent).not.toContain(String(marker));
    // The log holds counts only.
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Fixture');
  });

  it('a reservation over the summaries cap writes summaries-stopped.json and stops nothing else', async () => {
    const { ctx, lines } = context({ AI_SUMMARY_BUDGET_USD: 0 });
    const source = twoTierSource();
    await runSummariesDue(ctx, { source: () => Promise.resolve(source) });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    scriptAll(ai, source);
    const report = await runSummarySubmit(ctx, {
      ai,
      budgetUsd: 42,
      summariesBudgetUsd: 0,
      source: () => Promise.resolve(source),
    });
    expect(report).toMatchObject({ reserved: 0, stopped: 'summaries_exhausted', exitCode: 0 });
    expect(ai.batches).toEqual([]);
    const month = ledgerMonth(FIXTURE_NOW);
    expect(await readSummariesStopped(ctx.bucket, month)).toMatchObject({
      reason: 'summaries_exhausted',
    });
    expect(await readStopped(ctx.bucket, month)).toBeNull();
    expect(await readLabelsStopped(ctx.bucket, month)).toBeNull();
    // Unsubmitted entries stay queued for the next month.
    expect(await readSummaryQueue(ctx.bucket)).toHaveLength(2);

    // A later run stops at the file before reading the source.
    lines.length = 0;
    const again = await runSummarySubmit(ctx, {
      ai,
      budgetUsd: 42,
      summariesBudgetUsd: 3,
      source: () => Promise.reject(new Error('never read')),
    });
    expect(again.stopped).toBe('summaries_exhausted');
  });

  it('an entry whose inputs changed since the due check is dropped, not sent', async () => {
    const { ctx } = context();
    const source = twoTierSource();
    await runSummariesDue(ctx, { source: () => Promise.resolve(source) });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    // The tiers file's version changed: every hash is new.
    const changed = twoTierSource({ ...TIERS_ON, version: 'fixture-2' });
    const report = await runSummarySubmit(ctx, {
      ai,
      budgetUsd: 42,
      summariesBudgetUsd: 3,
      source: () => Promise.resolve(changed),
    });
    expect(report).toMatchObject({ reserved: 0, dropped: 2 });
    expect(ai.batches).toEqual([]);
    expect(await readSummaryQueue(ctx.bucket)).toEqual([]);
  });

  it('an empty queue reads no source and writes nothing', async () => {
    const { ctx } = context();
    const report = await runSummarySubmit(ctx, {
      ai: new FakeAi(),
      budgetUsd: 42,
      summariesBudgetUsd: 3,
      source: () => Promise.reject(new Error('never read')),
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], exitCode: 0 });
    expect((ctx.bucket as ReturnType<typeof createMemoryBucket>).keys()).toEqual([]);
  });
});

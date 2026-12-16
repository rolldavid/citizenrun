import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, fixtureContext } from '../extract/queue.fixtures.ts';
import { parseArgs } from '../lib/args.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { P_A, fixtureOutputs, fixtureTierOf } from './__fixtures__/summaries/zz-outputs.ts';
import { SummaryFindingsSchema, summaryFindingsKey } from './summary-collect.ts';
import type { SummaryFindings } from './summary-collect.ts';
import { DueReportSchema, dueRunId, runSummariesDue, summariesDueCommand } from './summary-due.ts';
import { inputHash, summaryItems, summaryPairs } from './summary-inputs.ts';
import { summaryReportKey } from './summary-measure.ts';
import type { MeasureSource } from './summary-measure.ts';
import {
  SUMMARY_QUEUE_KEY,
  SummaryManifestSchema,
  SummaryOpenMarkerSchema,
  readSummaryQueue,
  writeSummaryQueue,
} from './summary-queue.ts';
import type { SummaryTiersFile } from './summary-tiers.ts';

const DAY_MS = 86_400_000;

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

function source(
  tiers: SummaryTiersFile = TIERS_ON,
  tierOf: MeasureSource['tierOf'] = fixtureTierOf,
): MeasureSource {
  return {
    outputs: fixtureOutputs(),
    holds: new Set(),
    tierOf,
    topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
    tiers,
  };
}

/** The fixture's one pair (P_A on rent-housing) at the tier `tierOf` gives, and its hash under `version`. */
function pairHash(tierOf: MeasureSource['tierOf'], version: string): string {
  const [pair] = summaryPairs({ recordsOutputs: fixtureOutputs(), holds: new Set(), tierOf });
  if (pair === undefined) throw new Error('the fixture has a pair');
  const settings = TIERS_ON.tiers[pair.tier - 1];
  if (settings === undefined) throw new Error('no tier');
  return inputHash(pair, summaryItems(pair, settings).items, { version });
}

function findings(hash: string, tier: 1 | 2 | 3 | 4, generatedAt: Date): SummaryFindings {
  return {
    input_hash: hash,
    person_key: P_A,
    issue_id: 'rent-housing',
    tier,
    model: 'claude-haiku-5-5',
    prompt_version: 'summary-v1',
    generated_at: generatedAt.toISOString(),
    sentences: [],
    dropped: { all_dropped: 1 },
    cost_micro_usd: 10,
  };
}

function setup(now: Date = FIXTURE_NOW): {
  ctx: RunContext;
  bucket: DataBucket;
  clock: { at: Date };
} {
  const clock = { at: now };
  const bucket = createMemoryBucket({ now: () => clock.at });
  const { log } = captureLogger();
  return { ctx: fixtureContext(bucket, { log, now }), bucket, clock };
}

const tier4 = (key: string) => (key === P_A ? 4 : fixtureTierOf(key));

describe('summaries-due', () => {
  it('an unchanged pair is not due', async () => {
    const { ctx, bucket } = setup();
    const hash = pairHash(fixtureTierOf, TIERS_ON.version);
    await bucket.putJson(
      summaryFindingsKey(hash),
      findings(hash, 1, FIXTURE_NOW),
      SummaryFindingsSchema,
    );
    const result = await runSummariesDue(ctx, { source: () => Promise.resolve(source()) });
    expect(result.queue).toEqual([]);
    expect(result.report.tiers['1']).toMatchObject({ eligible: 1, unchanged: 1, due: 0 });
    expect(await readSummaryQueue(bucket)).toEqual([]);
  });

  it('a changed tier 1 pair is due the same day', async () => {
    const { ctx, bucket } = setup();
    // Generated an hour ago from inputs that have changed since.
    const old = pairHash(fixtureTierOf, 'older');
    await bucket.putJson(
      summaryFindingsKey(old),
      findings(old, 1, new Date(FIXTURE_NOW.getTime() - 3_600_000)),
      SummaryFindingsSchema,
    );
    const result = await runSummariesDue(ctx, { source: () => Promise.resolve(source()) });
    const hash = pairHash(fixtureTierOf, TIERS_ON.version);
    expect(result.queue.map((entry) => entry.input_hash)).toEqual([hash]);
    expect(result.queue[0]).toMatchObject({ person_key: P_A, issue_id: 'rent-housing', tier: 1 });
    expect(result.queue[0]?.est_input_tokens).toBeGreaterThan(0);
    expect(await readSummaryQueue(bucket)).toEqual(result.queue);
    const report = await bucket.getJson(
      summaryReportKey(dueRunId(ctx.runId), 'due.json'),
      DueReportSchema,
    );
    expect(report?.tiers['1']).toMatchObject({ eligible: 1, due: 1, unchanged: 0 });
  });

  it('a changed tier 4 pair waits for min_regen_days', async () => {
    const generated = new Date(FIXTURE_NOW.getTime() - 10 * DAY_MS);
    const { ctx, bucket, clock } = setup();
    clock.at = generated;
    const old = pairHash(tier4, 'older');
    await bucket.putJson(
      summaryFindingsKey(old),
      findings(old, 4, generated),
      SummaryFindingsSchema,
    );
    clock.at = FIXTURE_NOW;
    const waiting = await runSummariesDue(ctx, {
      source: () => Promise.resolve(source(TIERS_ON, tier4)),
    });
    expect(waiting.queue).toEqual([]);
    expect(waiting.report.tiers['4']).toMatchObject({ eligible: 1, skipped_regen: 1, due: 0 });

    // Thirty days after the last generation the pair is due.
    const later = new Date(generated.getTime() + 30 * DAY_MS);
    const due = await runSummariesDue(
      { ...ctx, now: later },
      { source: () => Promise.resolve(source(TIERS_ON, tier4)) },
    );
    expect(due.queue.map((entry) => entry.tier)).toEqual([4]);
  });

  it('a tier that is off queues nothing', async () => {
    const { ctx, bucket } = setup();
    const off: SummaryTiersFile = {
      ...TIERS_ON,
      tiers: TIERS_ON.tiers.map((row) => (row.tier === 1 ? { ...row, on: false } : row)),
    };
    const result = await runSummariesDue(ctx, { source: () => Promise.resolve(source(off)) });
    expect(result.queue).toEqual([]);
    expect(result.report.tiers['1']).toMatchObject({ eligible: 1, tier_off: 1, due: 0 });
    expect(await readSummaryQueue(bucket)).toEqual([]);
  });

  it('enabled false queues nothing and empties the queue', async () => {
    const { ctx, bucket } = setup();
    await writeSummaryQueue(bucket, [
      {
        input_hash: 'a'.repeat(64),
        person_key: P_A,
        issue_id: 'rent-housing',
        tier: 1,
        est_input_tokens: 10,
        enqueued_at: FIXTURE_NOW.toISOString(),
      },
    ]);
    const result = await runSummariesDue(ctx, {
      source: () => Promise.resolve(source({ ...TIERS_ON, enabled: false })),
    });
    expect(result.queue).toEqual([]);
    expect(result.report.enabled).toBe(false);
    expect(result.report.tiers['1']).toMatchObject({ eligible: 1, tier_off: 1 });
    expect(await readSummaryQueue(bucket)).toEqual([]);
  });

  it('a pair whose request is in flight is not queued again', async () => {
    const { ctx, bucket } = setup();
    const hash = pairHash(fixtureTierOf, TIERS_ON.version);
    const [pair] = summaryPairs({
      recordsOutputs: fixtureOutputs(),
      holds: new Set(),
      tierOf: fixtureTierOf,
    });
    if (pair === undefined) throw new Error('the fixture has a pair');
    const { items, recordKeys } = summaryItems(pair, { max_items: 40 });
    const entry = {
      input_hash: hash,
      person_key: P_A,
      issue_id: 'rent-housing',
      tier: 1 as const,
      est_input_tokens: 10,
      enqueued_at: FIXTURE_NOW.toISOString(),
    };
    await bucket.putJson(
      'ai-batches/msgbatch_open_1/manifest.json',
      {
        run_id: 'run-1-summaries',
        created_at: FIXTURE_NOW.toISOString(),
        purpose: 'summaries',
        model: 'claude-haiku-5-5',
        prompt_version: 'summary-v1',
        tiers_version: TIERS_ON.version,
        batch_id: 'msgbatch_open_1',
        items: [
          {
            custom_id: `P${hash.slice(0, 40)}`,
            kind: 'position_summary',
            input_hash: hash,
            person_key: P_A,
            issue_id: 'rent-housing',
            tier: 1,
            max_sentences: 4,
            items: [...items],
            record_keys: Object.fromEntries(recordKeys),
            entry,
            reserved_micro_usd: 100,
          },
        ],
      },
      SummaryManifestSchema,
    );
    await bucket.putJson(
      'ai-batches/open/msgbatch_open_1.json',
      {
        batch_id: 'msgbatch_open_1',
        created_at: FIXTURE_NOW.toISOString(),
        purpose: 'summaries',
        items: 1,
      },
      SummaryOpenMarkerSchema,
    );
    const result = await runSummariesDue(ctx, { source: () => Promise.resolve(source()) });
    expect(result.queue).toEqual([]);
    expect(result.report.tiers['1']).toMatchObject({ in_flight: 1, due: 0 });
  });

  it('a dry run prints the counts per tier and writes nothing; logs hold counts only', async () => {
    const { log, lines: logged } = captureLogger();
    const bucket = createMemoryBucket({ dryRun: true });
    const ctx = fixtureContext(bucket, { log });
    const printed: string[] = [];
    const command = summariesDueCommand({
      source: () => Promise.resolve(source()),
      print: (line) => printed.push(line),
    });
    expect(await command.run(ctx, parseArgs(['summaries-due', '--dry-run']), null)).toBe(0);
    expect(printed[0]).toBe('summaries-due dry run: enabled true');
    expect(printed[1]).toContain('tier 1: eligible 1');
    expect(printed[1]).toContain('due 1');
    expect(printed).toHaveLength(5);
    expect(bucket.keys()).toEqual([]);
    expect(await bucket.head(SUMMARY_QUEUE_KEY)).toBeNull();
    const raw = logged.map((line) => line.raw).join('\n');
    expect(raw).not.toContain(P_A);
    expect(raw).not.toContain('Fixture');
    expect(await command.run(ctx, parseArgs(['summaries-due', '--state', 'WA']), null)).toBe(2);
  });
});

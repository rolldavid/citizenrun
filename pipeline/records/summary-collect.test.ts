import { AI_MODEL, SUMMARY_PROMPT_VERSION, costMicroUsd } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, fixtureContext } from '../extract/queue.fixtures.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { P_A, fixtureOutputs, fixtureTierOf } from './__fixtures__/summaries/zz-outputs.ts';
import { positionSummaryCandidates } from './summary-bundle.ts';
import {
  collectSummaryItem,
  readSummaryFindings,
  summaryFindingsKey,
  summaryResultLine,
} from './summary-collect.ts';
import type { SummaryResultLine } from './summary-collect.ts';
import type { MeasureSource } from './summary-measure.ts';
import { currentPairs } from './summary-queue.ts';
import type { SummaryManifestItem } from './summary-queue.ts';
import type { SummaryTiersFile } from './summary-tiers.ts';

const TIERS: SummaryTiersFile = {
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

const SOURCE: MeasureSource = {
  outputs: fixtureOutputs(),
  holds: new Set(),
  tierOf: fixtureTierOf,
  topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
  tiers: TIERS,
};

const MANIFEST = { model: AI_MODEL, prompt_version: SUMMARY_PROMPT_VERSION } as const;
const USAGE = {
  inputTokens: 900,
  outputTokens: 60,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

/** The fixture's one pair (P_A on rent-housing) as a manifest item. */
function manifestItem(): SummaryManifestItem {
  const [current] = currentPairs(SOURCE);
  if (current === undefined) throw new Error('the fixture has a pair');
  return {
    custom_id: `P${current.hash.slice(0, 40)}`,
    kind: 'position_summary',
    input_hash: current.hash,
    person_key: current.pair.personKey,
    issue_id: current.pair.issueId,
    tier: current.pair.tier,
    max_sentences: current.settings.max_sentences,
    items: [...current.items],
    record_keys: Object.fromEntries(current.recordKeys),
    entry: {
      input_hash: current.hash,
      person_key: current.pair.personKey,
      issue_id: current.pair.issueId,
      tier: current.pair.tier,
      est_input_tokens: 100,
      enqueued_at: FIXTURE_NOW.toISOString(),
    },
    reserved_micro_usd: 1000,
  };
}

function answer(item: SummaryManifestItem, sentences: unknown): SummaryResultLine {
  return {
    customId: item.custom_id,
    type: 'succeeded',
    outcome: {
      kind: 'end_turn',
      blocks: [{ text: JSON.stringify({ sentences }), citedTexts: [] }],
      usage: USAGE,
    },
  };
}

function context(): RunContext {
  const { log } = captureLogger();
  return fixtureContext(createMemoryBucket(), { log });
}

describe('the summary collect', () => {
  it('a verified result writes findings with record keys', async () => {
    const ctx = context();
    const item = manifestItem();
    // The newest item is P_A's no vote on the Fixture Rent Relief Act.
    expect(item.items[0]).toMatchObject({ kind: 'vote', option: 'no' });
    const collected = await collectSummaryItem(
      ctx,
      MANIFEST,
      item,
      answer(item, [
        { text: 'The member voted no on the Fixture Rent Relief Act.', cites: ['i1'] },
        { text: 'The member is a radical.', cites: ['i1'] },
        { text: 'The member sponsored one bill.', cites: [] },
      ]),
      ['radical'],
    );
    expect(collected.settle.microUsd).toBe(costMicroUsd(AI_MODEL, 'batch', USAGE));
    const findings = await readSummaryFindings(ctx.bucket, item.input_hash);
    expect(findings).toMatchObject({
      input_hash: item.input_hash,
      person_key: P_A,
      issue_id: 'rent-housing',
      tier: 1,
      model: AI_MODEL,
      prompt_version: SUMMARY_PROMPT_VERSION,
      generated_at: FIXTURE_NOW.toISOString(),
      dropped: { banned_term: 1, no_cite: 1 },
      cost_micro_usd: collected.settle.microUsd,
    });
    expect(findings?.sentences).toEqual([
      {
        text: 'The member voted no on the Fixture Rent Relief Act.',
        cites: [item.record_keys['i1']],
      },
    ]);
    // A record key, never an item id.
    expect(findings?.sentences[0]?.cites[0]).toMatch(/\|bioguide:Z000001$/);

    // A repeated collect keeps the first findings file.
    const again = await collectSummaryItem(ctx, MANIFEST, item, answer(item, []), []);
    expect(again.findings).toBeNull();
    expect((await readSummaryFindings(ctx.bucket, item.input_hash))?.sentences).toHaveLength(1);
  });

  it('all dropped writes findings with no sentence and no row follows', async () => {
    const ctx = context();
    const item = manifestItem();
    await collectSummaryItem(
      ctx,
      MANIFEST,
      item,
      answer(item, [{ text: 'The member voted yes on H.R. 999.', cites: ['i1'] }]),
      [],
    );
    const findings = await readSummaryFindings(ctx.bucket, item.input_hash);
    expect(findings?.sentences).toEqual([]);
    expect(findings?.dropped).toEqual({ ungrounded_number: 1, all_dropped: 1 });
    const bundle = await positionSummaryCandidates(ctx, () => Promise.resolve(SOURCE));
    expect(bundle.rows).toEqual([]);
  });

  it('a refusal stores nothing: no sentence and no row, and the pair is not asked again', async () => {
    const ctx = context();
    const item = manifestItem();
    const collected = await collectSummaryItem(
      ctx,
      MANIFEST,
      item,
      {
        customId: item.custom_id,
        type: 'succeeded',
        outcome: { kind: 'refusal', usage: USAGE },
      },
      [],
    );
    expect(collected.settle.microUsd).toBeGreaterThan(0);
    const findings = await readSummaryFindings(ctx.bucket, item.input_hash);
    expect(findings?.sentences).toEqual([]);
    expect(findings?.dropped).toEqual({ refused: 1 });
    expect((await positionSummaryCandidates(ctx, () => Promise.resolve(SOURCE))).rows).toEqual([]);

    const truncated = context();
    await collectSummaryItem(
      truncated,
      MANIFEST,
      item,
      {
        customId: item.custom_id,
        type: 'succeeded',
        outcome: { kind: 'max_tokens', usage: USAGE },
      },
      [],
    );
    expect((await readSummaryFindings(truncated.bucket, item.input_hash))?.dropped).toEqual({
      truncated: 1,
    });
  });

  it('a failed request settles at zero and writes nothing', async () => {
    const ctx = context();
    const item = manifestItem();
    for (const result of [
      { customId: item.custom_id, type: 'errored', errorType: 'api_error' } as const,
      { customId: item.custom_id, type: 'expired' } as const,
      undefined,
    ]) {
      const collected = await collectSummaryItem(ctx, MANIFEST, item, result, []);
      expect(collected).toEqual({
        settle: { usage: expect.any(Object) as unknown, microUsd: 0 },
        findings: null,
      });
    }
    expect(await ctx.bucket.head(summaryFindingsKey(item.input_hash))).toBeNull();
  });

  it('a stored result line keeps a summary custom id and leaves any other out', () => {
    const { log } = captureLogger();
    const item = manifestItem();
    expect(summaryResultLine(log, { customId: item.custom_id, type: 'canceled' })).toEqual({
      customId: item.custom_id,
      type: 'canceled',
    });
    expect(
      summaryResultLine(log, { customId: `L${'0'.repeat(40)}A`, type: 'canceled' }),
    ).toBeNull();
  });
});

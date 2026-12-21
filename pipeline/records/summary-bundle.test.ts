import { BPositionSummarySchema } from '@citizenrun/shared/kinds';
import type { BPositionSummary } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { FIXTURE_NOW, fixtureContext } from '../extract/queue.fixtures.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  P_A,
  fixtureLabel,
  fixtureOutputs,
  fixtureTierOf,
} from './__fixtures__/summaries/zz-outputs.ts';
import {
  encodePositionSummaries,
  positionSummariesFingerprint,
  positionSummaryCandidates,
  resolvableSummaries,
} from './summary-bundle.ts';
import type { SummaryCiteRows } from './summary-bundle.ts';
import { SummaryFindingsSchema, summaryFindingsKey } from './summary-collect.ts';
import type { MeasureSource } from './summary-measure.ts';
import { currentPairs } from './summary-queue.ts';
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

function source(tiers: SummaryTiersFile = TIERS): MeasureSource {
  return {
    outputs: fixtureOutputs(),
    holds: new Set(),
    tierOf: fixtureTierOf,
    topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
    tiers,
  };
}

function context(): RunContext {
  const { log } = captureLogger();
  return fixtureContext(createMemoryBucket(), { log });
}

/** Writes a findings file for the fixture's pair under `tiers`, citing its newest item and its quote. */
async function writeFindings(ctx: RunContext, tiers: SummaryTiersFile = TIERS): Promise<string[]> {
  const [current] = currentPairs(source(tiers));
  if (current === undefined) throw new Error('the fixture has a pair');
  const vote = current.recordKeys.get('i1') ?? '';
  const quote = current.recordKeys.get('i4') ?? '';
  await ctx.bucket.putJson(
    summaryFindingsKey(current.hash),
    {
      input_hash: current.hash,
      person_key: P_A,
      issue_id: 'rent-housing',
      tier: 1,
      model: 'claude-haiku-5-5',
      prompt_version: 'summary-v1',
      generated_at: FIXTURE_NOW.toISOString(),
      sentences: [
        { text: 'The member voted no on the Fixture Rent Relief Act.', cites: [vote] },
        { text: 'The member said "homes should cost less."', cites: [quote] },
      ],
      dropped: {},
      cost_micro_usd: 12,
    },
    SummaryFindingsSchema,
  );
  return [vote, quote];
}

function citeRows(): SummaryCiteRows {
  const outputs = fixtureOutputs();
  return {
    member_votes: outputs.memberVotes,
    roll_calls: outputs.rollCalls,
    measure_labels: outputs.measureLabels,
    measure_sponsors: outputs.measureSponsors,
    person_quotes: outputs.personQuotes,
    executive_actions: outputs.executiveActions,
    executive_action_labels: outputs.executiveLabels,
  };
}

describe('the position_summaries file', () => {
  it('a current findings file ships a row that parses with B-position_summaries', async () => {
    const ctx = context();
    const cites = await writeFindings(ctx);
    const { rows, stale } = await positionSummaryCandidates(ctx, () => Promise.resolve(source()));
    expect(stale).toBe(0);
    expect(rows).toHaveLength(1);
    const row = rows[0] as BPositionSummary;
    expect(BPositionSummarySchema.parse(row)).toEqual(row);
    expect(row).toMatchObject({
      source_key: `${P_A}|rent-housing`,
      tier: 1,
      generated_at: FIXTURE_NOW.toISOString(),
    });
    expect(row.sentences.flatMap((s) => s.cites)).toEqual(cites);
    expect(resolvableSummaries(rows, citeRows())).toEqual({ rows, unresolved: 0 });
    expect(encodePositionSummaries(rows).rows).toBe(1);
    expect(positionSummariesFingerprint(rows)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a stale hash ships no row', async () => {
    const ctx = context();
    // Findings of the pair's earlier inputs (another tiers version): the hash no longer matches.
    await writeFindings(ctx, { ...TIERS, version: 'fixture-0' });
    const { rows, stale } = await positionSummaryCandidates(ctx, () => Promise.resolve(source()));
    expect(rows).toEqual([]);
    expect(stale).toBe(1);
  });

  it('a cite that no longer resolves in the bundle drops the row', async () => {
    const ctx = context();
    await writeFindings(ctx);
    const { rows } = await positionSummaryCandidates(ctx, () => Promise.resolve(source()));
    const withdrawn = citeRows();
    const labels = withdrawn.measure_labels.map((label) =>
      label.measure_key === 'congress:119:hr:102'
        ? { ...label, status: 'withdrawn' as const }
        : label,
    );
    expect(resolvableSummaries(rows, { ...withdrawn, measure_labels: labels })).toEqual({
      rows: [],
      unresolved: 1,
    });
    expect(resolvableSummaries(rows, { ...citeRows(), person_quotes: [] }).unresolved).toBe(1);
    // A label of another issue does not tie the vote to this one.
    const other = [fixtureLabel(102, 'transit')];
    expect(
      resolvableSummaries(rows, {
        ...citeRows(),
        measure_labels: [
          ...labels.filter((l) => l.measure_key !== 'congress:119:hr:102'),
          ...other,
        ],
      }).unresolved,
    ).toBe(1);
  });

  it('with no findings file the source is never read and the file is empty', async () => {
    const ctx = context();
    const result = await positionSummaryCandidates(ctx, () =>
      Promise.reject(new Error('never read')),
    );
    expect(result).toEqual({ rows: [], stale: 0 });
    expect(encodePositionSummaries([]).rows).toBe(0);
  });
});

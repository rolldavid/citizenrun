// `ai-submit --kind minutes` against FakeAi: the worst-case reservation on the `minutes` line, the
// manifest before the batch, the pair rule, and what leaves the queue.
import {
  AI_MODEL,
  MINUTES_A_RULES_V1,
  buildMinutesRequest,
  minutesCustomId,
  reservationMicroUsd,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FIXTURE_MINUTES,
  FIXTURE_MINUTES_ANSWER,
  FixtureMinutes,
  labelContext,
  labelEntry,
} from '../records/label-queue.fixtures.ts';
import { readLabelQueue, writeLabelQueue } from '../records/label-queue.ts';
import { OpenMarkerSchema, listOpenMarkers, readManifest } from './batch-files.ts';
import { readLedgerObjects, readMinutesStopped } from './ledger.ts';
import { MinutesManifestSchema } from './manifest.ts';
import { minutesRunId, runMinutesSubmit } from './minutes-submit.ts';
import { FIXTURE_NOW } from './queue.fixtures.ts';

const MONTH = '2026-11';

function fakeAi(): FakeAi {
  return new FakeAi({ now: () => FIXTURE_NOW });
}

describe('ai-submit --kind minutes', () => {
  it('reserves the worst case on the minutes line and writes the manifest before the batch', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(bucket);
    await writeLabelQueue(bucket, [
      labelEntry('minutes_a', sha, { population: 12_000 }),
      labelEntry('minutes_b', sha, { population: 12_000 }),
    ]);
    const ai = fakeAi();
    ai.scriptMinutes(sha, 'A', { kind: 'minutes', output: FIXTURE_MINUTES_ANSWER });
    ai.scriptMinutes(sha, 'B', { kind: 'minutes', output: FIXTURE_MINUTES_ANSWER });
    const report = await runMinutesSubmit(labelContext(bucket, { runId: 'submit-1' }), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    expect(report).toMatchObject({ reserved: 2, dropped: 0, stopped: null, exitCode: 0 });
    const [batchId] = report.batches;
    if (batchId === undefined) throw new Error('expected a batch');
    expect(ai.batches).toEqual([
      { batchId, customIds: [minutesCustomId(sha, 'A'), minutesCustomId(sha, 'B')] },
    ]);
    // Each request is the one buildMinutesRequest makes: thinking off, 3,000 tokens, no cache.
    const [a] = ai.requests;
    expect(a?.kind).toBe('minutes_a');
    expect(a?.request).toEqual(
      buildMinutesRequest(minutesCustomId(sha, 'A'), FIXTURE_MINUTES, { attempt: 1 }).request,
    );
    const params = a?.params as {
      max_tokens: number;
      thinking?: unknown;
      system: { text: string; cache_control?: unknown }[];
    };
    expect(params.max_tokens).toBe(3_000);
    expect(params.thinking).toEqual({ type: 'disabled' });
    expect(params.system[0]?.text).toBe(MINUTES_A_RULES_V1);
    expect(params.system[0]?.cache_control).toBeUndefined();

    const manifest = MinutesManifestSchema.parse(
      await readManifest(bucket, bucketKeys.aiBatchManifest(batchId)),
    );
    expect(manifest).toMatchObject({
      run_id: minutesRunId('submit-1'),
      purpose: 'minutes',
      model: AI_MODEL,
      prompt_versions: { A: 'minutes-a-v1', B: 'minutes-b-v1' },
      batch_id: batchId,
    });
    // The worst case of each pass: its estimated input and 3,000 output tokens at batch prices.
    const [worstA, worstB] = ai.requests.map((r) =>
      reservationMicroUsd(AI_MODEL, 'batch', r.request.estimatedPromptTokens, 3_000),
    );
    expect(manifest.items.map((item) => [item.kind, item.reserved_micro_usd])).toEqual([
      ['minutes_a', worstA],
      ['minutes_b', worstB],
    ]);
    expect(
      await bucket.head(bucketKeys.aiBatchPendingManifest(minutesRunId('submit-1'), 1)),
    ).toBeNull();
    expect(await listOpenMarkers(bucket)).toEqual([batchId]);
    expect(
      OpenMarkerSchema.parse(
        await bucket.getJson(bucketKeys.aiBatchOpen(batchId), OpenMarkerSchema),
      ).purpose,
    ).toBe('minutes');
    const reserves = (await readLedgerObjects(bucket, MONTH)).flatMap((object) => object.entries);
    expect(reserves.map((e) => [e.kind, e.line, e.micro_usd])).toEqual([
      ['reserve', 'minutes', worstA],
      ['reserve', 'minutes', worstB],
    ]);
    expect(await bucket.head('ai-ledger/2026-11/minutes-total.json')).not.toBeNull();
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('the two passes of one text wait together when the second is refused', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(bucket);
    await writeLabelQueue(bucket, [labelEntry('minutes_a', sha), labelEntry('minutes_b', sha)]);
    const ai = fakeAi();
    const { request } = buildMinutesRequest(minutesCustomId(sha, 'A'), FIXTURE_MINUTES, {
      attempt: 1,
    });
    const one = reservationMicroUsd(AI_MODEL, 'batch', request.estimatedPromptTokens, 3_000);
    // A cap that holds one pass and not two.
    const capUsd = (one + Math.floor(one / 2)) / 1_000_000;
    const report = await runMinutesSubmit(labelContext(bucket), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: capUsd,
      resolve: minutes.resolve,
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: 'minutes_exhausted' });
    expect(ai.batches).toEqual([]);
    expect(await readMinutesStopped(bucket, MONTH)).not.toBeNull();
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual(['minutes_a', 'minutes_b']);
    expect(await readLedgerObjects(bucket, MONTH)).toEqual([]);
  });

  it('a pass whose text is gone or too large leaves the queue; label entries stay', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const huge = await minutes.add(bucket, { ...FIXTURE_MINUTES, text: 'x'.repeat(160_000) });
    const gone = 'f'.repeat(64);
    const tag = labelEntry('tag_only', 'e'.repeat(64));
    await writeLabelQueue(bucket, [
      labelEntry('minutes_a', huge),
      labelEntry('minutes_a', gone),
      tag,
    ]);
    const ai = fakeAi();
    const report = await runMinutesSubmit(labelContext(bucket), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], dropped: 2, stopped: null });
    expect(ai.requests).toEqual([]);
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual(['tag_only']);
  });

  it('a dry run reserves in memory only', async () => {
    const inner = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(inner);
    await writeLabelQueue(inner, [labelEntry('minutes_a', sha), labelEntry('minutes_b', sha)]);
    const before = inner.keys();
    const bucket = Object.assign(Object.create(inner) as typeof inner, { dryRun: true });
    const { log, lines } = captureLogger();
    const ai = fakeAi();
    const report = await runMinutesSubmit(labelContext(bucket, { log }), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    expect(report).toMatchObject({ reserved: 2, batches: [], exitCode: 0 });
    expect(ai.batches).toEqual([]);
    expect(inner.keys()).toEqual(before);
    expect(lines.some((line) => line.parsed.event === 'minutes_submit.dry_run')).toBe(true);
  });
});

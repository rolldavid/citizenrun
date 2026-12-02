// TEST-records-label-flow, the submit half: the labels queue, its order and ids, the labels line
// and its stop file, the cache switch, the retry, and `ai-submit --kind label` without the key.
import { LedgerObjectSchema } from '@citizenrun/ai';
import type { AiBatchItem, LedgerObject } from '@citizenrun/ai';
import { AiLabelsTotalSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { LabelManifestSchema } from '../extract/manifest.ts';
import { aiCommands } from '../extract/commands.ts';
import { readLedgerObjects, readStopped, writeLedgerObject } from '../extract/ledger.ts';
import { customIdFor } from '../extract/prompts.ts';
import { FIXTURE_NOW, storedEntry } from '../extract/queue.fixtures.ts';
import { writeQueue } from '../extract/queue.ts';
import { runSubmit } from '../extract/submit.ts';
import { parseArgs } from '../lib/args.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FIXTURE_TEXT,
  FixtureLabels,
  fixtureMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from './label-queue.fixtures.ts';
import {
  LABEL_BODY_ORDER,
  compareLabelQueue,
  customIdForLabel,
  enqueueLabels,
  labelQueueKey,
  readLabelQueue,
  runLabelSubmit,
  writeLabelQueue,
} from './label-queue.ts';
import type { LabelQueueEntry } from './label-queue.ts';

const MONTH = '2026-11';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

function fakeAi(): FakeAi {
  return new FakeAi({ now: () => FIXTURE_NOW });
}

/** Scripts an empty answer for every entry, so a batch can be created. */
function scriptAll(ai: FakeAi, entries: readonly LabelQueueEntry[]): void {
  for (const entry of entries) {
    ai.script(customIdForLabel(entry), {
      kind: 'json',
      value: { labels: [], has_unrelated_provisions: { value: false, quote: null }, binding: true },
    });
  }
}

type SystemBlock = { readonly cache_control?: unknown };
function systemOf(params: unknown): SystemBlock {
  return (params as { system: SystemBlock[] }).system[0] ?? {};
}

describe('the labels queue', () => {
  it('the queue orders pass B, pass A, the screen, then body, then the newest vote', () => {
    expect(LABEL_BODY_ORDER).toEqual(['us-house', 'us-senate', 'wa-house', 'wa-senate']);
    const entries = [
      labelEntry('issue_screen', SHA_A, { body: 'wa-house' }),
      labelEntry('label_a', SHA_A, { body: 'zz-house' }),
      labelEntry('label_a', SHA_B, { body: null }),
      labelEntry('label_a', SHA_C, { body: 'wa-house' }),
      labelEntry('label_a', SHA_B, { body: 'us-senate', last_vote_on: null }),
      labelEntry('label_a', SHA_C, { body: 'us-senate', last_vote_on: '2026-09-01' }),
      labelEntry('label_a', SHA_A, { body: 'us-senate', last_vote_on: '2026-10-01' }),
      labelEntry('label_b', SHA_C, { body: 'wa-senate' }),
      labelEntry('label_a', SHA_B, { body: 'us-house' }),
    ];
    const sorted = [...entries].sort(compareLabelQueue);
    expect(sorted.map((e) => [e.kind, e.body, e.last_vote_on])).toEqual([
      ['label_b', 'wa-senate', '2026-10-01'],
      ['label_a', 'us-house', '2026-10-01'],
      ['label_a', 'us-senate', '2026-10-01'],
      ['label_a', 'us-senate', '2026-09-01'],
      ['label_a', 'us-senate', null],
      ['label_a', 'wa-house', '2026-10-01'],
      ['label_a', 'zz-house', '2026-10-01'],
      ['label_a', null, '2026-10-01'],
      ['issue_screen', 'wa-house', '2026-10-01'],
    ]);
  });

  it('custom ids are L, S and 40 hex with the pass letter', async () => {
    expect(customIdForLabel(labelEntry('label_a', SHA_A))).toBe(`L${'a'.repeat(40)}A`);
    expect(customIdForLabel(labelEntry('label_b', SHA_A))).toBe(`L${'a'.repeat(40)}B`);
    expect(customIdForLabel(labelEntry('issue_screen', SHA_B))).toBe(`S${'b'.repeat(40)}`);
    expect(labelQueueKey(labelEntry('label_b', SHA_A))).toBe(`label_b|${SHA_A}`);

    // Pass A and pass B of one text and a screen share no id inside one batch.
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const screen = labels.addScreen([
      {
        n: 1,
        body: 'wa-house',
        identifier: 'HB 1001',
        title: 'Fixture bill',
        subjects: ['Fixture subject'],
        excerpt: 'Fixture excerpt.',
      },
    ]);
    const entries = [
      labelEntry('label_a', sha),
      labelEntry('label_b', sha),
      labelEntry('issue_screen', screen, { items: ['wa-house:hb-1001'] }),
    ];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(report.batches).toHaveLength(1);
    const ids = ai.batches[0]?.customIds ?? [];
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(/^[LS][0-9a-f]{40}[AB]?$/);
    }
  });

  it('a text already labelled is not queued again', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.labelFindings(SHA_A, 'LA'),
      Buffer.from('{}'),
      'application/json',
    );
    const first = await enqueueLabels(bucket, [
      labelEntry('label_a', SHA_A),
      labelEntry('label_a', SHA_B),
      labelEntry('label_b', SHA_A),
    ]);
    expect(first).toEqual({ added: 2, skippedDone: 1 });
    // An entry already queued is kept over a new one, unless the new one is the retry.
    const again = await enqueueLabels(bucket, [
      labelEntry('label_a', SHA_B, { enqueued_at: '2026-11-20T10:00:00.000Z' }),
    ]);
    expect(again).toEqual({ added: 0, skippedDone: 0 });
    await enqueueLabels(bucket, [labelEntry('label_b', SHA_A, { attempt: 2 })]);
    const queue = await readLabelQueue(bucket);
    expect(queue.map((e) => [e.kind, e.text_sha256, e.attempt, e.enqueued_at])).toEqual([
      ['label_b', SHA_A, 2, '2026-11-19T10:00:00.000Z'],
      ['label_a', SHA_B, 1, '2026-11-19T10:00:00.000Z'],
    ]);
  });

  it('a reservation that would cross AI_LABELS_BUDGET_USD writes labels-stopped.json and leaves the page queue running', async () => {
    const bucket = createMemoryBucket();
    // 0.9999 dollars of the 1-dollar labels line are already settled this month.
    const spent: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'earlier-labels',
      workflow: 'ai-collect',
      created_at: '2026-11-10T10:00:00.000Z',
      entries: [
        {
          kind: 'settle',
          reservation_id: '00000000-0000-4000-8000-000000000001',
          micro_usd: 999_900,
          input_tokens: 1,
          output_tokens: 1,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          line: 'labels',
        },
      ],
    });
    await writeLedgerObject(bucket, MONTH, spent);
    const labels = new FixtureLabels();
    // About 8,000 input tokens: even at the measured 95th percentiles the reservation passes 100
    // micro-USD.
    const long = `${FIXTURE_TEXT}\n${'Fixture filler sentence. '.repeat(800)}`;
    const sha = await labels.addMeasure(bucket, fixtureMeasure({ text: long }));
    await writeLabelQueue(bucket, [labelEntry('label_a', sha)]);
    const ai = fakeAi();
    scriptAll(ai, [labelEntry('label_a', sha)]);
    const report = await runLabelSubmit(
      labelContext(bucket, { labelsUsd: 1 }),
      submitDeps(labels, ai, { labelsBudgetUsd: 1 }),
    );
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: 'labels_exhausted' });
    expect(ai.batches).toEqual([]);
    expect(await bucket.head(bucketKeys.aiLabelsStopped(MONTH))).not.toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();
    // The label entry waits in its queue.
    expect((await readLabelQueue(bucket)).length).toBe(1);

    // A later label run stops at the file; the page submit still creates its batch.
    const again = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(again.stopped).toBe('labels_exhausted');
    const page = await storedEntry(bucket, 'Council members are paid $52,941 per year.');
    await writeQueue(bucket, [page]);
    ai.script(customIdFor(page), { kind: 'findings', findings: [] });
    const pages = await runSubmit(labelContext(bucket, { runId: 'pages-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(pages.batches).toHaveLength(1);
    expect(pages.stopped).toBeNull();
  });

  it('with LABEL_CACHE off no request carries cache_control', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const screen = labels.addScreen([
      {
        n: 1,
        body: 'wa-house',
        identifier: 'HB 1001',
        title: 'Fixture bill',
        subjects: [],
        excerpt: 'Fixture excerpt.',
      },
    ]);
    const entries = [
      labelEntry('label_a', sha),
      labelEntry('label_b', sha),
      labelEntry('issue_screen', screen, { items: ['wa-house:hb-1001'] }),
    ];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai, { cache: false }));
    expect(ai.requests).toHaveLength(3);
    for (const request of ai.requests) {
      expect(systemOf(request.params)).not.toHaveProperty('cache_control');
    }
    const manifestKey = bucketKeys.aiBatchManifest(ai.batches[0]?.batchId ?? '');
    expect((await bucket.getJson(manifestKey, LabelManifestSchema))?.cache).toBe(false);
  });

  it('with the cache on pass A and B carry it and the screen never does', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const screen = labels.addScreen([
      {
        n: 1,
        body: 'wa-house',
        identifier: 'HB 1001',
        title: 'Fixture bill',
        subjects: [],
        excerpt: 'Fixture excerpt.',
      },
    ]);
    const entries = [
      labelEntry('label_a', sha),
      labelEntry('label_b', sha),
      labelEntry('issue_screen', screen, { items: ['wa-house:hb-1001'] }),
    ];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai, { cache: true }));
    const byKey = new Map(ai.requests.map((r) => [r.key, r.params]));
    const cache = { type: 'ephemeral', ttl: '1h' };
    expect(systemOf(byKey.get(`L${sha.slice(0, 40)}A`))).toMatchObject({ cache_control: cache });
    expect(systemOf(byKey.get(`L${sha.slice(0, 40)}B`))).toMatchObject({ cache_control: cache });
    expect(systemOf(byKey.get(`S${screen.slice(0, 40)}`))).not.toHaveProperty('cache_control');
  });

  it('a retry entry is built with 4,000 tokens', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const other = await labels.addMeasure(
      bucket,
      fixtureMeasure({ identifier: 'H.R. 9002', text: 'SEC. 1. Other fixture text.' }),
    );
    const entries = [labelEntry('label_a', sha, { attempt: 2 }), labelEntry('label_a', other)];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    const maxTokens = new Map(
      ai.requests.map((r) => [r.key, (r.params as { max_tokens: number }).max_tokens]),
    );
    expect(maxTokens.get(`L${sha.slice(0, 40)}A`)).toBe(4_000);
    expect(maxTokens.get(`L${other.slice(0, 40)}A`)).toBe(2_500);
  });

  it('ai-submit --kind label without the key logs ai.skipped and writes nothing', async () => {
    const bucket = createMemoryBucket();
    await writeLabelQueue(bucket, [labelEntry('label_a', SHA_A)]);
    const before = bucket.keys();
    const { log, lines } = captureLogger();
    const ctx = labelContext(bucket, { log });
    const noKey = { ...ctx, env: { ...ctx.env, ANTHROPIC_API_KEY: null } };
    lines.length = 0;
    let asked = 0;
    const [submit] = aiCommands({
      aiFor: () => null,
      labels: () => {
        asked += 1;
        return Promise.resolve(null);
      },
    });
    const exit = await submit?.run(noKey, parseArgs(['ai-submit', '--kind', 'label']), null);
    expect(exit).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'ai.skipped',
        command: 'ai-submit --kind label',
        reason: 'no_key',
      }),
    ]);
    expect(asked).toBe(0);
    expect(bucket.keys()).toEqual(before);
  });

  it('held entries are left for their spike run', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const held = await labels.addMeasure(bucket, fixtureMeasure());
    const free = await labels.addMeasure(
      bucket,
      fixtureMeasure({ identifier: 'H.R. 9002', text: 'SEC. 1. Other fixture text.' }),
    );
    const entries = [labelEntry('label_a', held), labelEntry('label_a', free)];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    const [submit] = aiCommands({
      aiFor: () => ai,
      labels: () =>
        Promise.resolve({
          resolve: labels.resolve,
          vocabulary: submitDeps(labels, ai).vocabulary,
          held: new Set([labelQueueKey(labelEntry('label_a', held))]),
        }),
    });
    const exit = await submit?.run(
      labelContext(bucket),
      parseArgs(['ai-submit', '--kind', 'label']),
      null,
    );
    expect(exit).toBe(0);
    expect(ai.batches.map((b) => b.customIds)).toEqual([[`L${free.slice(0, 40)}A`]]);
    expect((await readLabelQueue(bucket)).map((e) => e.text_sha256)).toEqual([held]);
  });

  it('the manifest is written before the batch exists', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const entries = [labelEntry('label_a', sha)];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    const pendingKey = bucketKeys.aiBatchPendingManifest('run-1-labels', 1);
    const create = ai.createBatch.bind(ai);
    let seen = false;
    ai.createBatch = async (items: readonly AiBatchItem[]) => {
      const pending = await bucket.getJson(pendingKey, LabelManifestSchema);
      expect(pending?.items.map((item) => item.custom_id)).toEqual([`L${sha.slice(0, 40)}A`]);
      expect(pending?.batch_id).toBeNull();
      seen = true;
      return create(items);
    };
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(seen).toBe(true);
    const batchId = report.batches[0] ?? '';
    const manifest = await bucket.getJson(bucketKeys.aiBatchManifest(batchId), LabelManifestSchema);
    expect(manifest).toMatchObject({
      purpose: 'labels',
      batch_id: batchId,
      prompt_versions: { label: 'label-v1', screen: 'screen-v1' },
    });
    expect(manifest?.items[0]).toMatchObject({ kind: 'label_a', attempt: 1, basis: 'whole' });
    expect(await bucket.head(pendingKey)).toBeNull();
    expect(await bucket.head(bucketKeys.aiBatchOpen(batchId))).not.toBeNull();
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('labels-total.json is written with the month total and validates', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const entries = [labelEntry('label_a', sha)];
    await writeLabelQueue(bucket, entries);
    const ai = fakeAi();
    scriptAll(ai, entries);
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(report.reserved).toBe(1);
    const [object] = await readLedgerObjects(bucket, MONTH);
    expect(object?.run_id).toBe('run-1-labels');
    const reserve = object?.entries[0];
    expect(reserve).toMatchObject({ kind: 'reserve', line: 'labels' });
    const total = await bucket.getJson(bucketKeys.aiLabelsTotal(MONTH), AiLabelsTotalSchema);
    expect(total).toEqual({
      month: MONTH,
      settled_micro_usd: 0,
      reserved_micro_usd: reserve?.micro_usd,
      cap_micro_usd: 5_000_000,
      updated_at: FIXTURE_NOW.toISOString(),
    });
  });
});

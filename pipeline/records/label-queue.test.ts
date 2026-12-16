// TEST-records-label-flow, the submit half: the labels queue, its order and ids, the labels line
// and its stop file, the cache switch, the retry, the tag entries, and `ai-submit --kind label`
// without the key.
import { LedgerObjectSchema } from '@citizenrun/ai';
import type { AiBatchItem, LedgerObject } from '@citizenrun/ai';
import { AiLabelsTotalSchema } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';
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
  FIXTURE_LOCAL_BODY,
  FIXTURE_TEXT,
  FixtureLabels,
  fixtureMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from './label-queue.fixtures.ts';
import {
  LABEL_BODY_ORDER,
  LabelQueueEntrySchema,
  TIER_RANK,
  bodyTierRank,
  compareLabelQueue,
  holderTierRank,
  customIdForLabel,
  enqueueLabels,
  labelAEntries,
  labelQueueKey,
  mergeLabelsQueue,
  orderLabelsQueue,
  ownWordsEntries,
  readLabelQueue,
  relabelPlan,
  runLabelSubmit,
  screenEntries,
  tagOnlyEntries,
  writeLabelQueue,
} from './label-queue.ts';
import type { LabelQueueEntry, TierRank } from './label-queue.ts';

// The commands-level cases here run with the rubric gate open (an empty issue list); the gate
// itself is covered in extract/submit.test.ts.
vi.mock('./rubric.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadRubricGateInputs: () => Promise.resolve({ issueIds: [], files: new Map() }),
}));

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
    expect(customIdForLabel(labelEntry('own_words', SHA_C))).toBe(`W${'c'.repeat(40)}`);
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
    const pageSha = await labels.addPage(
      bucket,
      `Fixture page.\n${'Fixture sentence. '.repeat(800)}`,
    );
    await writeLabelQueue(bucket, [labelEntry('label_a', sha), labelEntry('own_words', pageSha)]);
    const ai = fakeAi();
    scriptAll(ai, [labelEntry('label_a', sha)]);
    ai.scriptOwnWords(pageSha, { kind: 'quotes', quotes: [] });
    const report = await runLabelSubmit(
      labelContext(bucket, { labelsUsd: 1 }),
      submitDeps(labels, ai, { labelsBudgetUsd: 1 }),
    );
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: 'labels_exhausted' });
    expect(ai.batches).toEqual([]);
    expect(await bucket.head(bucketKeys.aiLabelsStopped(MONTH))).not.toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();
    // The label and own-words entries wait in their queue.
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual(['label_a', 'own_words']);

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
      prompt_versions: { label: 'label-v2', screen: 'screen-v1' },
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

  it('order', () => {
    const bodySort = new Map([
      ['us-house', 10],
      ['wa-house', 110],
    ]);
    const entries = [
      labelEntry('own_words', SHA_A),
      labelEntry('issue_screen', SHA_B, { body: 'wa-house' }),
      labelEntry('label_a', SHA_C, { body: 'wa-house', last_vote_on: '2026-10-01' }),
      labelEntry('label_a', SHA_B, { body: 'us-house', last_vote_on: '2026-09-01' }),
      labelEntry('label_a', SHA_A, { body: 'us-house', last_vote_on: '2026-09-01' }),
      labelEntry('label_a', SHA_C, { body: 'us-house', last_vote_on: '2026-10-01' }),
      labelEntry('label_a', SHA_A, { body: 'us-house', last_vote_on: null }),
      labelEntry('label_b', SHA_C, { body: 'wa-house' }),
      labelEntry('own_words', SHA_B, { body: 'zz-house' }),
    ];
    const ordered = orderLabelsQueue(entries, bodySort);
    expect(ordered.map((e) => [e.kind, e.body, e.last_vote_on, e.text_sha256[0]])).toEqual([
      ['label_b', 'wa-house', '2026-10-01', 'c'],
      ['label_a', 'us-house', '2026-10-01', 'c'],
      ['label_a', 'us-house', '2026-09-01', 'a'],
      ['label_a', 'us-house', '2026-09-01', 'b'],
      ['label_a', 'us-house', null, 'a'],
      ['label_a', 'wa-house', '2026-10-01', 'c'],
      ['issue_screen', 'wa-house', '2026-10-01', 'b'],
      ['own_words', 'zz-house', '2026-10-01', 'b'],
      ['own_words', null, '2026-10-01', 'a'],
    ]);
    // Deterministic: the same entries in another order give the same order.
    expect(orderLabelsQueue([...entries].reverse(), bodySort)).toEqual(ordered);
  });

  it('dedupe with findings', () => {
    const queued = labelEntry('label_a', SHA_C, { enqueued_at: '2026-11-01T10:00:00.000Z' });
    const added = [
      labelEntry('label_a', SHA_A),
      labelEntry('label_a', SHA_B),
      labelEntry('label_a', SHA_C),
      labelEntry('own_words', SHA_A),
    ];
    const done = new Set([`${SHA_A}|LA`, `${SHA_A}|W`]);
    const hasFindings = (sha: string, pass: string) => done.has(`${sha}|${pass}`);
    const merged = mergeLabelsQueue([queued], added, hasFindings, new Set());
    expect(merged.map((e) => [e.kind, e.text_sha256[0], e.enqueued_at])).toEqual([
      ['label_a', 'c', '2026-11-01T10:00:00.000Z'],
      ['label_a', 'b', '2026-11-19T10:00:00.000Z'],
    ]);
    const relabelled = mergeLabelsQueue([queued], added, hasFindings, new Set([SHA_A]));
    expect(relabelled.map((e) => [e.kind, e.text_sha256[0]])).toEqual([
      ['label_a', 'c'],
      ['label_a', 'a'],
      ['label_a', 'b'],
      ['own_words', 'a'],
    ]);
  });

  it('one entry per division', () => {
    const now = new Date('2026-11-20T10:00:00.000Z');
    const jobs = [SHA_A, SHA_B, SHA_C].map((sha) => ({
      body: 'us-house',
      versionKey: 'congress:118:hr:2882@enr',
      textSha256: sha,
      textChars: 1000,
      lastVoteOn: '2024-03-22',
    }));
    const entries = labelAEntries(jobs, 15_000, now);
    expect(entries.map((e) => [e.kind, e.text_sha256, e.version_key])).toEqual(
      jobs.map((job) => ['label_a', job.textSha256, job.versionKey]),
    );
    for (const entry of entries) {
      expect(entry).toMatchObject({
        items: null,
        page_url: null,
        attempt: 1,
        enqueued_at: now.toISOString(),
      });
    }
    const screens = screenEntries(
      [
        {
          body: 'wa-house',
          text: 'x'.repeat(100),
          sha256: SHA_A,
          items: ['k1', 'k2'],
          lastVoteOn: null,
        },
      ],
      0,
      now,
    );
    expect(screens).toMatchObject([
      { kind: 'issue_screen', version_key: null, items: ['k1', 'k2'], est_input_tokens: 40 },
    ]);
    const pages = ownWordsEntries(
      [{ pageUrl: 'https://fixture.example.test/p', textSha256: SHA_B, textChars: 250 }],
      0,
      now,
    );
    expect(pages).toMatchObject([
      {
        kind: 'own_words',
        body: null,
        version_key: null,
        page_url: 'https://fixture.example.test/p',
        est_input_tokens: 100,
      },
    ]);
    // Every built entry passes the queue's schema.
    for (const entry of [...entries, ...screens, ...pages]) {
      expect(() => LabelQueueEntrySchema.parse(entry)).not.toThrow();
    }
  });

  it('estimated tokens', () => {
    const [entry] = labelAEntries(
      [
        {
          body: 'us-house',
          versionKey: 'congress:118:hr:2882@enr',
          textSha256: SHA_A,
          textChars: 10_000,
          lastVoteOn: null,
        },
      ],
      15_000,
      new Date('2026-11-20T10:00:00.000Z'),
    );
    expect(entry?.est_input_tokens).toBe(10_000);
  });

  it('relabel only the edited issue', () => {
    const versionsAtLabel = {
      'defund-israel.military-aid-israel': '2026.1',
      'medicare-for-all.single-payer': '2026.1',
    };
    const labelled = [
      { textSha256: SHA_A, issueIds: ['defund-israel'], familyVersions: versionsAtLabel },
      { textSha256: SHA_B, issueIds: ['medicare-for-all'], familyVersions: versionsAtLabel },
    ];
    const families = new Map([
      ['defund-israel', ['defund-israel.military-aid-israel']],
      ['medicare-for-all', ['medicare-for-all.single-payer']],
    ]);
    const bumped = new Map([
      ['defund-israel.military-aid-israel', '2026.2'],
      ['medicare-for-all.single-payer', '2026.1'],
    ]);
    expect([...relabelPlan(labelled, bumped, families)]).toEqual([SHA_A]);
    // A family added to the issue changes its family set.
    const added = new Map([
      ...families,
      ['defund-israel', ['defund-israel.military-aid-israel', 'defund-israel.anti-boycott-laws']],
    ]);
    const current = new Map([
      ['defund-israel.military-aid-israel', '2026.1'],
      ['defund-israel.anti-boycott-laws', '2026.1'],
      ['medicare-for-all.single-payer', '2026.1'],
    ]);
    expect([...relabelPlan(labelled, current, added)]).toEqual([SHA_A]);
  });

  it('model change re-queues nothing', () => {
    const labelled = [
      {
        textSha256: SHA_A,
        issueIds: ['defund-israel'],
        familyVersions: { 'defund-israel.military-aid-israel': '2026.1' },
      },
    ];
    const families = new Map([['defund-israel', ['defund-israel.military-aid-israel']]]);
    const same = new Map([['defund-israel.military-aid-israel', '2026.1']]);
    // The plan takes no model: findings an older model made under the same rubric stay.
    expect(relabelPlan(labelled, same, families).size).toBe(0);
  });
});

describe('tag_only entries', () => {
  it('tag entries', () => {
    const job = {
      body: FIXTURE_LOCAL_BODY,
      versionKey: `${FIXTURE_LOCAL_BODY}:101@t${SHA_A.slice(0, 12)}`,
      textSha256: SHA_A,
      textChars: 10_000,
      lastVoteOn: '2026-11-03',
    };
    const [entry, ...rest] = tagOnlyEntries([job], 15_000, FIXTURE_NOW);
    expect(rest).toEqual([]);
    expect(entry).toEqual({
      kind: 'tag_only',
      text_sha256: SHA_A,
      body: FIXTURE_LOCAL_BODY,
      version_key: job.versionKey,
      items: null,
      page_url: null,
      last_vote_on: '2026-11-03',
      est_input_tokens: 10_000,
      attempt: 1,
      enqueued_at: FIXTURE_NOW.toISOString(),
    });
    expect(LabelQueueEntrySchema.safeParse(entry).success).toBe(true);
    expect(customIdForLabel({ kind: 'tag_only', text_sha256: SHA_A })).toBe(
      `T${SHA_A.slice(0, 40)}`,
    );
    // A tag entry names its body and its version.
    expect(LabelQueueEntrySchema.safeParse({ ...entry, version_key: null }).success).toBe(false);
    expect(LabelQueueEntrySchema.safeParse({ ...entry, body: null }).success).toBe(false);
    // Above the 60,000-token guard nothing is queued (D-282).
    expect(tagOnlyEntries([{ ...job, textChars: 150_001 }], 0, FIXTURE_NOW)).toEqual([]);
  });

  it('order', () => {
    const tag = (sha: string, body: string, lastVoteOn: string | null) =>
      labelEntry('tag_only', sha, {
        body,
        version_key: `${body}:1@t${sha.slice(0, 12)}`,
        last_vote_on: lastVoteOn,
      });
    const entries = [
      tag(SHA_A, 'legistar:fixture-town', '2026-10-01'),
      labelEntry('own_words', SHA_A),
      tag(SHA_B, 'legistar:fixture-city', '2026-09-01'),
      labelEntry('issue_screen', SHA_B, { body: 'wa-house' }),
      tag(SHA_C, 'legistar:fixture-city', '2026-10-01'),
      labelEntry('label_a', SHA_C, { body: 'wa-house' }),
      labelEntry('label_b', SHA_C, { body: 'wa-house' }),
    ];
    const bodySort = new Map([
      ['wa-house', 110],
      ['legistar:fixture-city', 5000],
      ['legistar:fixture-town', 5010],
    ]);
    const ordered = orderLabelsQueue(entries, bodySort);
    expect(ordered.map((e) => [e.kind, e.body, e.last_vote_on])).toEqual([
      ['label_b', 'wa-house', '2026-10-01'],
      ['label_a', 'wa-house', '2026-10-01'],
      ['issue_screen', 'wa-house', '2026-10-01'],
      ['own_words', null, '2026-10-01'],
      ['tag_only', 'legistar:fixture-city', '2026-10-01'],
      ['tag_only', 'legistar:fixture-city', '2026-09-01'],
      ['tag_only', 'legistar:fixture-town', '2026-10-01'],
    ]);
    expect(orderLabelsQueue([...entries].reverse(), bodySort)).toEqual(ordered);
    // The same order without bodies.yaml: tags come after every other kind.
    expect([...entries].sort(compareLabelQueue).map((e) => e.kind)).toEqual([
      'label_b',
      'label_a',
      'issue_screen',
      'own_words',
      'tag_only',
      'tag_only',
      'tag_only',
    ]);
  });

  it('dedupe with T findings', () => {
    const added = [labelEntry('tag_only', SHA_A), labelEntry('tag_only', SHA_B)];
    const done = new Set([`${SHA_A}|T`, `${SHA_B}|LA`]);
    const hasFindings = (sha: string, pass: string) => done.has(`${sha}|${pass}`);
    const merged = mergeLabelsQueue([], added, hasFindings, new Set());
    expect(merged.map((e) => [e.kind, e.text_sha256[0]])).toEqual([['tag_only', 'b']]);
  });

  it('a rubric version bump re-queues no tag', () => {
    // A rubric family edit names this text for the label passes; the tag on the same text stays.
    const labelled = [
      {
        textSha256: SHA_A,
        issueIds: ['defund-israel'],
        familyVersions: { 'defund-israel.military-aid-israel': '2026.1' },
      },
    ];
    const families = new Map([['defund-israel', ['defund-israel.military-aid-israel']]]);
    const bumped = new Map([['defund-israel.military-aid-israel', '2026.2']]);
    const relabel = relabelPlan(labelled, bumped, families);
    expect([...relabel]).toEqual([SHA_A]);
    const hasFindings = () => true;
    const merged = mergeLabelsQueue(
      [],
      [labelEntry('tag_only', SHA_A), labelEntry('label_a', SHA_A)],
      hasFindings,
      relabel,
    );
    expect(merged.map((e) => e.kind)).toEqual(['label_a']);
  });

  it('the sub-cap stops tags', async () => {
    const bucket = createMemoryBucket();
    // 0.9999 dollars of the 1-dollar labels line are already settled this month.
    await writeLedgerObject(
      bucket,
      MONTH,
      LedgerObjectSchema.parse({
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
      }),
    );
    const labels = new FixtureLabels();
    // Its 1,000 output tokens alone are reserved at 250 micro-USD.
    const sha = await labels.addMatter(bucket);
    const entry = labelEntry('tag_only', sha);
    await writeLabelQueue(bucket, [entry]);
    const ai = fakeAi();
    ai.scriptTagOnly(sha, { kind: 'tags', tags: [] });
    const report = await runLabelSubmit(
      labelContext(bucket, { labelsUsd: 1 }),
      submitDeps(labels, ai, { labelsBudgetUsd: 1 }),
    );
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: 'labels_exhausted' });
    expect(ai.batches).toEqual([]);
    expect(await bucket.head(bucketKeys.aiLabelsStopped(MONTH))).not.toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();
    expect(await readLabelQueue(bucket)).toEqual([entry]);
    // The page queue keeps running (O-42, PC12B-55).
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
});

describe('the tier order (5.2)', () => {
  const D = 'd'.repeat(64);
  const E = 'e'.repeat(64);
  // A state body sorted ahead of Congress, so only the tier can put Congress first.
  const bodySort = new Map([
    ['nc-house', 1],
    ['us-house', 10],
    ['legistar:fixture-county', 2],
    ['legistar:fixture-city', 3],
  ]);
  const bodyTiers = new Map<string, TierRank>([
    ['nc-house', TIER_RANK.state_legislature],
    ['us-house', TIER_RANK.federal],
    ['legistar:fixture-county', TIER_RANK.county],
    ['legistar:fixture-city', TIER_RANK.local],
  ]);
  const order = (entries: readonly LabelQueueEntry[]) =>
    orderLabelsQueue(entries, bodySort, bodyTiers).map((e) => [e.kind, e.body ?? e.tier]);

  it("a federal label_a precedes a state one whatever their bodies' sort", () => {
    const entries = [
      labelEntry('label_a', SHA_A, { body: 'nc-house', last_vote_on: '2026-11-01' }),
      labelEntry('label_a', SHA_B, { body: 'us-house', last_vote_on: '2026-01-01' }),
    ];
    expect(order(entries)).toEqual([
      ['label_a', 'us-house'],
      ['label_a', 'nc-house'],
    ]);
    // The same with the registry's tiers, and in the comparator the queue is written with.
    expect(orderLabelsQueue(entries, bodySort).map((e) => e.body)).toEqual([
      'us-house',
      'nc-house',
    ]);
    expect([...entries].sort(compareLabelQueue).map((e) => e.body)).toEqual([
      'us-house',
      'nc-house',
    ]);
  });

  it('a county own-words entry follows a state one; a federal one leads; no tier goes last', () => {
    const page = (sha: string, tier?: TierRank) =>
      labelEntry('own_words', sha, tier === undefined ? {} : { tier });
    const entries = [
      page(SHA_A, TIER_RANK.county),
      page(SHA_B),
      page(SHA_C, TIER_RANK.statewide),
      page(D, TIER_RANK.state_legislature),
      page(E, TIER_RANK.federal),
    ];
    expect(order(entries)).toEqual([
      ['own_words', TIER_RANK.federal],
      ['own_words', TIER_RANK.statewide],
      ['own_words', TIER_RANK.state_legislature],
      ['own_words', TIER_RANK.county],
      ['own_words', undefined],
    ]);
    expect(
      [...entries]
        .reverse()
        .sort(compareLabelQueue)
        .map((e) => e.tier),
    ).toEqual([0, 1, 2, 3, undefined]);
  });

  it('label_b still first; then each kind by tier, a county body before a city', () => {
    const entries = [
      labelEntry('tag_only', SHA_A, { body: 'legistar:fixture-city' }),
      labelEntry('tag_only', SHA_B, { body: 'legistar:fixture-county' }),
      labelEntry('issue_screen', SHA_C, { body: 'nc-house' }),
      labelEntry('label_a', SHA_A, { body: 'nc-house' }),
      labelEntry('label_b', SHA_B, { body: 'nc-house' }),
      labelEntry('label_a', SHA_C, { body: 'us-house' }),
      labelEntry('own_words', D, { tier: TIER_RANK.statewide }),
    ];
    expect(order(entries)).toEqual([
      ['label_b', 'nc-house'],
      ['label_a', 'us-house'],
      ['label_a', 'nc-house'],
      ['issue_screen', 'nc-house'],
      ['own_words', TIER_RANK.statewide],
      ['tag_only', 'legistar:fixture-county'],
      ['tag_only', 'legistar:fixture-city'],
    ]);
    expect(orderLabelsQueue([...entries].reverse(), bodySort, bodyTiers)).toEqual(
      orderLabelsQueue(entries, bodySort, bodyTiers),
    );
  });

  it('within a tier, the body sort, then the newest vote, then the hash', () => {
    const entries = [
      labelEntry('label_a', SHA_C, { body: 'tx-house', last_vote_on: '2026-10-01' }),
      labelEntry('label_a', SHA_B, { body: 'nc-house', last_vote_on: '2026-09-01' }),
      labelEntry('label_a', SHA_A, { body: 'nc-house', last_vote_on: '2026-10-01' }),
    ];
    expect(
      orderLabelsQueue(entries, new Map([...bodySort, ['tx-house', 5]])).map((e) => [
        e.body,
        e.last_vote_on,
      ]),
    ).toEqual([
      ['nc-house', '2026-10-01'],
      ['nc-house', '2026-09-01'],
      ['tx-house', '2026-10-01'],
    ]);
  });

  it("a holder's and a body's tier", () => {
    expect(holderTierRank('us-president', 'federal')).toBe(TIER_RANK.federal);
    expect(holderTierRank('governor', 'state')).toBe(TIER_RANK.statewide);
    expect(holderTierRank('state-senate', 'state')).toBe(TIER_RANK.state_legislature);
    expect(holderTierRank('sheriff', 'county')).toBe(TIER_RANK.county);
    expect(holderTierRank('mayor', 'local')).toBe(TIER_RANK.local);
    expect(holderTierRank('school-board', 'local')).toBe(TIER_RANK.local);
    expect(holderTierRank('water-district-board', 'special')).toBe(TIER_RANK.local);
    const levels = new Map([
      ['county-commission', 'county'],
      ['city-council', 'local'],
    ]);
    const levelOf = (id: string) => levels.get(id) ?? null;
    expect(bodyTierRank({ tier: 'congress', office_type_ids: ['us-house'] }, levelOf)).toBe(0);
    expect(bodyTierRank({ tier: 'state', office_type_ids: ['state-house'] }, levelOf)).toBe(2);
    expect(bodyTierRank({ tier: 'local', office_type_ids: ['county-commission'] }, levelOf)).toBe(
      3,
    );
    expect(bodyTierRank({ tier: 'local', office_type_ids: ['city-council'] }, levelOf)).toBe(4);
  });

  it('an own-words page carries its tier into the queue, which keeps it', () => {
    const [entry] = ownWordsEntries(
      [
        {
          pageUrl: 'https://fixture.example.test/p',
          textSha256: SHA_A,
          textChars: 10,
          tier: TIER_RANK.county,
        },
      ],
      0,
      new Date(FIXTURE_NOW),
    );
    expect(entry?.tier).toBe(TIER_RANK.county);
    expect(LabelQueueEntrySchema.parse(entry).tier).toBe(TIER_RANK.county);
    expect(() => LabelQueueEntrySchema.parse({ ...entry, tier: 5 })).toThrow();
  });
});

describe('minutes entries', () => {
  const minutesA = (sha: string, overrides: Partial<LabelQueueEntry> = {}) =>
    labelEntry('minutes_a', sha, overrides);
  const minutesB = (sha: string, overrides: Partial<LabelQueueEntry> = {}) =>
    labelEntry('minutes_b', sha, overrides);

  it('minutes entries follow tag_only and order by population then date', () => {
    const SHA_D = 'd'.repeat(64);
    const SHA_E = 'e'.repeat(64);
    const entries: LabelQueueEntry[] = [
      // A small town's newest meeting comes after a large city's older one.
      minutesA(SHA_A, { population: 5_000, last_vote_on: '2026-11-10' }),
      minutesB(SHA_A, { population: 5_000, last_vote_on: '2026-11-10' }),
      minutesB(SHA_B, { population: 900_000, last_vote_on: '2026-09-01' }),
      minutesA(SHA_B, { population: 900_000, last_vote_on: '2026-09-01' }),
      minutesA(SHA_C, { population: 900_000, last_vote_on: '2026-10-01' }),
      minutesB(SHA_C, { population: 900_000, last_vote_on: '2026-10-01' }),
      // No population known: after every known one; no date: after every dated one.
      minutesA(SHA_D, { last_vote_on: '2026-11-15' }),
      minutesA(SHA_E, { population: 5_000, last_vote_on: null }),
      labelEntry('tag_only', SHA_E),
      labelEntry('label_a', SHA_D),
    ];
    const order = [...entries].sort(compareLabelQueue);
    expect(order.map((e) => [e.kind, e.text_sha256.slice(0, 1)])).toEqual([
      ['label_a', 'd'],
      ['tag_only', 'e'],
      ['minutes_a', 'c'],
      ['minutes_b', 'c'],
      ['minutes_a', 'b'],
      ['minutes_b', 'b'],
      ['minutes_a', 'a'],
      ['minutes_b', 'a'],
      ['minutes_a', 'e'],
      ['minutes_a', 'd'],
    ]);
    // orderLabelsQueue keeps the same minutes order whatever the body sort.
    const ordered = orderLabelsQueue(entries, new Map([[FIXTURE_LOCAL_BODY, 1]]));
    expect(ordered.map((e) => `${e.kind}|${e.text_sha256}`)).toEqual(
      order.map((e) => `${e.kind}|${e.text_sha256}`),
    );
  });

  it('a minutes entry names its body, holds no version or items, and alone carries a population', () => {
    expect(LabelQueueEntrySchema.parse(minutesA(SHA_A, { population: 12 })).population).toBe(12);
    expect(() => LabelQueueEntrySchema.parse(minutesA(SHA_A, { body: null }))).toThrow();
    expect(() =>
      LabelQueueEntrySchema.parse(minutesB(SHA_A, { version_key: 'legistar:x:1@t1' })),
    ).toThrow();
    expect(() => LabelQueueEntrySchema.parse(minutesB(SHA_A, { items: ['x'] }))).toThrow();
    expect(() => LabelQueueEntrySchema.parse(minutesA(SHA_A, { population: -1 }))).toThrow();
    expect(() =>
      LabelQueueEntrySchema.parse(labelEntry('tag_only', SHA_A, { population: 10 })),
    ).toThrow();
  });

  it('custom ids are M, 40 hex and the pass', () => {
    expect(customIdForLabel(minutesA(SHA_A))).toBe(`M${'a'.repeat(40)}A`);
    expect(customIdForLabel(minutesB(SHA_A))).toBe(`M${'a'.repeat(40)}B`);
    expect(labelQueueKey(minutesA(SHA_A))).not.toBe(labelQueueKey(minutesB(SHA_A)));
  });

  it('a text whose findings exist is not queued again', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      `labels/findings/${SHA_A}/MA.json`,
      Buffer.from('{}'),
      'application/json',
    );
    const first = await enqueueLabels(bucket, [minutesA(SHA_A), minutesB(SHA_A)]);
    expect(first).toEqual({ added: 1, skippedDone: 1 });
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual(['minutes_b']);
    // mergeLabelsQueue never re-queues a minutes pass that has findings, relabel or not.
    const merged = mergeLabelsQueue(
      [],
      [minutesA(SHA_B), minutesB(SHA_B)],
      (_sha, pass) => pass === 'MA',
      new Set([SHA_B]),
    );
    expect(merged.map((e) => e.kind)).toEqual(['minutes_b']);
  });

  it('ai-submit --kind label leaves the minutes passes in the queue, untouched', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const label = labelEntry('label_a', sha);
    await writeLabelQueue(bucket, [label, minutesA(SHA_B), minutesB(SHA_B)]);
    const ai = fakeAi();
    scriptAll(ai, [label]);
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(report.reserved).toBe(1);
    expect(report.dropped).toBe(0);
    expect(ai.batches.flatMap((b) => b.customIds)).toEqual([customIdForLabel(label)]);
    expect((await readLabelQueue(bucket)).map((e) => [e.kind, e.text_sha256])).toEqual([
      ['minutes_a', SHA_B],
      ['minutes_b', SHA_B],
    ]);
  });
});

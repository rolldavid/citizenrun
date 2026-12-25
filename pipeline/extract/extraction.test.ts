// The submit half of the batch flow (TEST-pipeline-extraction `batch flow`), against FakeAi.
import { ProviderError, reservationMicroUsd } from '@citizenrun/ai';
import type { AiBatchItem, LedgerObject } from '@citizenrun/ai';
import { LedgerObjectSchema } from '@citizenrun/ai';
import { AiMonthTotalSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { ManifestSchema, OpenMarkerSchema, listOpenMarkers, readManifest } from './batch-files.ts';
import { readLedgerObjects, readStopped } from './ledger.ts';
import { customIdFor } from './prompts.ts';
import { queueKey, readQueue, writeIncoming, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { BATCH_MAX_BYTES, BATCH_MAX_REQUESTS, groupBatches, runSubmit } from './submit.ts';
import type { Reserved } from './submit.ts';
import {
  FIXTURE_NOW,
  fixtureContext,
  fixtureEntry,
  fixtureSha,
  storedEntry,
  textForTokens,
} from './queue.fixtures.ts';

const MONTH = '2026-11';
/** 5,500 prompt tokens and 2,500 output tokens at the batch rates: 275 + 625 micro-USD. */
const TOKENS_900 = 5500;

/** `count` stored pass A entries of 5,500 estimated tokens, urgency 1, 2, ... in that order. */
async function seedEntries(bucket: DataBucket, count: number): Promise<QueueEntry[]> {
  const entries: QueueEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = fixtureEntry({ urgency_days: i + 1 });
    entries.push(await storedEntry(bucket, textForTokens(base, TOKENS_900, `p${String(i)}`), base));
  }
  return entries;
}

function scripted(
  entries: readonly QueueEntry[],
  ai = new FakeAi({ now: () => FIXTURE_NOW }),
): FakeAi {
  for (const entry of entries) {
    ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
  }
  return ai;
}

function ledgerKeys(bucket: MemoryBucket): string[] {
  return bucket.keys().filter((key) => key.startsWith(`ai-ledger/${MONTH}/pipeline/`));
}

/** Records the method and key of every write and delete, in order. */
function recordingBucket(inner: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  const recorded = new Set(['putBytes', 'putJson', 'putStream', 'delete', 'copyFrom']);
  const bucket = new Proxy(inner, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop === 'string' && recorded.has(prop) && typeof value === 'function') {
        return (...args: unknown[]) => {
          const first = args[0];
          writes.push(`${prop} ${Array.isArray(first) ? first.join(',') : String(first)}`);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { bucket, writes };
}

describe('submit', () => {
  it('submit writes the manifest before the batch exists', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeIncoming(bucket, 'ZZ', 'crawl-1', entries);
    const pendingKey = bucketKeys.aiBatchPendingManifest('run-1', 1);
    const seenPending: boolean[] = [];
    class CheckingAi extends FakeAi {
      override async createBatch(items: readonly AiBatchItem[]) {
        seenPending.push((await bucket.head(pendingKey)) !== null);
        return super.createBatch(items);
      }
    }
    const ai = scripted(entries, new CheckingAi({ now: () => FIXTURE_NOW }));
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(seenPending).toEqual([true]);
    expect(report).toEqual({
      reserved: 2,
      batches: ['msgbatch_fake_1'],
      droppedTooLarge: 0,
      stopped: null,
      exitCode: 0,
    });
    const manifest = await readManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_fake_1'));
    expect(manifest?.batch_id).toBe('msgbatch_fake_1');
    expect(manifest?.purpose).toBe('extract');
    expect(manifest?.items.map((item) => item.custom_id)).toEqual(entries.map(customIdFor));
    expect(manifest?.items.map((item) => item.reserved_micro_usd)).toEqual([900, 900]);
    expect(manifest?.items[0]?.entry).toEqual(entries[0]);
    expect(ManifestSchema.safeParse(manifest).success).toBe(true);
    const marker = await bucket.getJson(
      bucketKeys.aiBatchOpen('msgbatch_fake_1'),
      OpenMarkerSchema,
    );
    expect(marker).toEqual({
      batch_id: 'msgbatch_fake_1',
      created_at: FIXTURE_NOW.toISOString(),
      purpose: 'extract',
      items: 2,
    });
    expect(await listOpenMarkers(bucket)).toEqual(['msgbatch_fake_1']);
    expect(await bucket.head(pendingKey)).toBeNull();
    expect(await readQueue(bucket)).toEqual([]);
    expect(bucket.keys().some((key) => key.startsWith('pipeline-state/ai/incoming/'))).toBe(false);
    // The ledger object holds both reservations with the batch id.
    const [object] = await readLedgerObjects(bucket, MONTH);
    expect(object?.workflow).toBe('ai-submit');
    expect(object?.entries).toEqual([
      expect.objectContaining({
        kind: 'reserve',
        custom_id: customIdFor(entries[0] as QueueEntry),
        batch_id: 'msgbatch_fake_1',
        micro_usd: 900,
      }),
      expect.objectContaining({
        kind: 'reserve',
        custom_id: customIdFor(entries[1] as QueueEntry),
        batch_id: 'msgbatch_fake_1',
        micro_usd: 900,
      }),
    ]);
    // The request sent is the stored text's extraction request.
    expect(ai.requests.map((r) => r.key)).toEqual(entries.map(customIdFor));
  });

  it('submit reserves each entry and stops at the share', async () => {
    expect(reservationMicroUsd('claude-haiku-5-5', 'batch', TOKENS_900, 2500)).toBe(900);
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 3);
    await writeQueue(bucket, entries);
    const ai = scripted(entries);
    // 0.001 dollars is 1,000 micro-USD: one reservation of 900 fits, a second would reach 1,800.
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 0.001,
      purpose: 'extract',
    });
    expect(report.reserved).toBe(1);
    expect(report.stopped).toBe('share_exhausted');
    expect(report.exitCode).toBe(0);
    expect(await readStopped(bucket, MONTH)).toEqual({
      at: FIXTURE_NOW.toISOString(),
      reason: 'share_exhausted',
    });
    expect((await readQueue(bucket)).map(queueKey)).toEqual(entries.slice(1).map(queueKey));
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(objects).toHaveLength(1);
    expect(objects[0]?.entries).toEqual([
      expect.objectContaining({
        kind: 'reserve',
        custom_id: customIdFor(entries[0] as QueueEntry),
        micro_usd: 900,
      }),
    ]);
    expect(ai.batches).toEqual([
      { batchId: 'msgbatch_fake_1', customIds: [customIdFor(entries[0] as QueueEntry)] },
    ]);
  });

  it('a share reached exactly is still reserved', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    // 0.0018 dollars: two reservations of 900 reach the share exactly.
    const report = await runSubmit(fixtureContext(bucket), {
      ai: scripted(entries),
      budgetUsd: 0.0018,
      purpose: 'extract',
    });
    expect(report.reserved).toBe(2);
    expect(report.stopped).toBeNull();
    expect(await readStopped(bucket, MONTH)).toBeNull();
  });

  it('the workspace limit stops submitting for the month', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    let creates = 0;
    class CountingAi extends FakeAi {
      override createBatch(items: readonly AiBatchItem[]) {
        creates += 1;
        return super.createBatch(items);
      }
    }
    const ai = scripted(entries, new CountingAi({ now: () => FIXTURE_NOW }));
    ai.failNextCreate('workspace_limit');
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({
      reserved: 0,
      batches: [],
      stopped: 'workspace_limit',
      exitCode: 0,
    });
    expect(await readStopped(bucket, MONTH)).toEqual({
      at: FIXTURE_NOW.toISOString(),
      reason: 'workspace_limit',
    });
    expect(ledgerKeys(bucket)).toEqual([]);
    expect(bucket.keys().some((key) => key.startsWith('ai-batches/'))).toBe(false);
    expect((await readQueue(bucket)).map(queueKey)).toEqual(entries.map(queueKey));
    expect(creates).toBe(1);

    const { log, lines } = captureLogger();
    const again = await runSubmit(fixtureContext(bucket, { log, runId: 'run-2' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(again).toMatchObject({
      reserved: 0,
      batches: [],
      stopped: 'workspace_limit',
      exitCode: 0,
    });
    expect(creates).toBe(1);
    expect(ai.requests).toEqual([]);
    expect(lines.filter((line) => line.parsed.event === 'ai_submit.stopped')).toHaveLength(1);
  });

  it('a rejected batch drops its reservations and exits 1', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    class RejectingAi extends FakeAi {
      override createBatch(): Promise<{ readonly batchId: string }> {
        return Promise.reject(new ProviderError(400, false, 'invalid_request_error'));
      }
    }
    const { log, lines } = captureLogger();
    const report = await runSubmit(fixtureContext(bucket, { log }), {
      ai: new RejectingAi(),
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], stopped: null, exitCode: 1 });
    expect(bucket.keys().some((key) => key.startsWith('ai-batches/'))).toBe(false);
    expect(ledgerKeys(bucket)).toEqual([]);
    expect(await readStopped(bucket, MONTH)).toBeNull();
    expect((await readQueue(bucket)).map(queueKey)).toEqual(entries.map(queueKey));
    const rejected = lines.filter((line) => line.parsed.event === 'ai_submit.batch_rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.parsed).toMatchObject({
      level: 'error',
      status: 400,
      errorType: 'invalid_request_error',
    });
    expect(Object.keys(rejected[0]?.parsed ?? {}).sort()).toEqual(
      ['errorType', 'event', 'level', 'service', 'status', 'time'].sort(),
    );
  });

  it('a server error keeps the pending manifest for collect', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    const ai = scripted(entries);
    ai.failNextCreate('server_error');
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], exitCode: 1 });
    const pending = await readManifest(bucket, bucketKeys.aiBatchPendingManifest('run-1', 1));
    expect(pending?.batch_id).toBeNull();
    expect(pending?.items.map((item) => item.custom_id)).toEqual(entries.map(customIdFor));
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(ledgerKeys(bucket)).toEqual([]);
    expect((await readQueue(bucket)).map(queueKey)).toEqual(entries.map(queueKey));
  });

  it('an entry whose not_before is after today waits', async () => {
    const bucket = createMemoryBucket();
    const [waiting, ready] = await seedEntries(bucket, 2);
    if (waiting === undefined || ready === undefined) throw new Error('two entries');
    const later = { ...waiting, not_before: '2026-12-01' };
    await writeQueue(bucket, [later, ready]);
    const ai = scripted([ready]);
    const report = await runSubmit(fixtureContext(bucket), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report.reserved).toBe(1);
    expect(ai.batches).toEqual([{ batchId: 'msgbatch_fake_1', customIds: [customIdFor(ready)] }]);
    expect(await readQueue(bucket)).toEqual([later]);
    const [object] = await readLedgerObjects(bucket, MONTH);
    expect(object?.entries.map((entry) => entry.kind === 'reserve' && entry.custom_id)).toEqual([
      customIdFor(ready),
    ]);
  });

  it('an entry whose text is missing or too large leaves the queue', async () => {
    const bucket = createMemoryBucket();
    const missing = fixtureEntry({ text_sha256: fixtureSha('gone'), urgency_days: 1 });
    const base = fixtureEntry({ urgency_days: 2 });
    const large = await storedEntry(bucket, textForTokens(base, 60_002, 'large'), base);
    await writeQueue(bucket, [missing, large]);
    const { log, lines } = captureLogger();
    const report = await runSubmit(fixtureContext(bucket, { log }), {
      ai: new FakeAi(),
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], droppedTooLarge: 1, exitCode: 0 });
    expect(await readQueue(bucket)).toEqual([]);
    expect(lines.find((line) => line.parsed.event === 'ai_submit.done')?.parsed).toMatchObject({
      entries: 2,
      reserved: 0,
      batches: 0,
      droppedTooLarge: 1,
      textMissing: 1,
    });
  });

  it('a prompt of exactly 60,000 estimated tokens is sent', async () => {
    const bucket = createMemoryBucket();
    const base = fixtureEntry();
    const limit = await storedEntry(bucket, textForTokens(base, 60_000, 'limit'), base);
    await writeQueue(bucket, [limit]);
    const report = await runSubmit(fixtureContext(bucket), {
      ai: scripted([limit]),
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 1, droppedTooLarge: 0 });
  });

  it('the month total is the last write', async () => {
    const inner = createMemoryBucket();
    const entries = await seedEntries(inner, 2);
    await writeQueue(inner, entries);
    const { bucket, writes } = recordingBucket(inner);
    await runSubmit(fixtureContext(bucket), {
      ai: scripted(entries),
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(writes.at(-1)).toBe(`putJson ${bucketKeys.aiLedgerTotal(MONTH)}`);
    expect(writes.at(-2)).toBe(`putJson ${bucketKeys.aiLedgerRun(MONTH, 'run-1')}`);
    // The pending manifest, then the copy, the marker, the delete and the queue.
    expect(writes.slice(0, 5)).toEqual([
      `putJson ${bucketKeys.aiBatchPendingManifest('run-1', 1)}`,
      `putJson ${bucketKeys.aiBatchManifest('msgbatch_fake_1')}`,
      `putJson ${bucketKeys.aiBatchOpen('msgbatch_fake_1')}`,
      `delete ${bucketKeys.aiBatchPendingManifest('run-1', 1)}`,
      `putBytes ${bucketKeys.aiQueue()}`,
    ]);
    const total = await inner.getJson(bucketKeys.aiLedgerTotal(MONTH), AiMonthTotalSchema);
    expect(total).toMatchObject({ settled_micro_usd: 0, reserved_micro_usd: 1800 });
  });

  it('a calibration submit writes its purpose and the ai-calibrate ledger workflow', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    const report = await runSubmit(fixtureContext(bucket), {
      ai: scripted(entries),
      budgetUsd: 42,
      purpose: 'calibration',
      select: (queue) => queue.filter((entry) => entry.text_sha256 === entries[1]?.text_sha256),
    });
    expect(report.reserved).toBe(1);
    const manifest = await readManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_fake_1'));
    expect(manifest?.purpose).toBe('calibration');
    const objects: LedgerObject[] = await readLedgerObjects(bucket, MONTH);
    expect(objects.map((object) => LedgerObjectSchema.parse(object).workflow)).toEqual([
      'ai-calibrate',
    ]);
    expect((await readQueue(bucket)).map(queueKey)).toEqual([queueKey(entries[0] as QueueEntry)]);
  });

  it('a dry run makes no provider call and no bucket write', async () => {
    const inner = createMemoryBucket();
    const entries = await seedEntries(inner, 2);
    await writeIncoming(inner, 'ZZ', 'crawl-1', entries);
    const before = inner.keys();
    const dry: DataBucket = new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === 'dryRun') return true;
        if (
          prop === 'putBytes' ||
          prop === 'putJson' ||
          prop === 'putStream' ||
          prop === 'delete'
        ) {
          return () => Promise.reject(new Error('a dry run writes nothing'));
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    let creates = 0;
    class CountingAi extends FakeAi {
      override createBatch(items: readonly AiBatchItem[]) {
        creates += 1;
        return super.createBatch(items);
      }
    }
    const { log, lines } = captureLogger();
    const report = await runSubmit(fixtureContext(dry, { log }), {
      ai: scripted(entries, new CountingAi()),
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report).toMatchObject({ reserved: 2, batches: [], exitCode: 0 });
    expect(creates).toBe(0);
    expect(inner.keys()).toEqual(before);
    expect(lines.find((line) => line.parsed.event === 'ai_submit.dry_run')?.parsed).toMatchObject({
      entries: 2,
      reserved: 2,
      batches: 1,
      reservedMicroUsd: 1800,
    });
  });

  it('submits in chunks, stops cleanly on time budget, and a rerun submits none of the completed entries again', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 6);
    await writeQueue(bucket, entries);
    const ai = scripted(entries);
    let nowMs = 1_000_000;
    let createCount = 0;
    const textReads = new Map<string, number>();
    const watched: DataBucket = new Proxy(bucket, {
      get(target, prop, receiver) {
        if (prop === 'getBytes') {
          return (key: string) => {
            if (key.startsWith('cache/text/')) {
              textReads.set(key, (textReads.get(key) ?? 0) + 1);
            }
            return target.getBytes(key);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    class AdvancingAi extends FakeAi {
      override createBatch(items: readonly AiBatchItem[]) {
        createCount += 1;
        // Advance clock by 40 seconds per batch so budget of 1 minute (60s) stops after chunk 2.
        nowMs += 40_000;
        return super.createBatch(items);
      }
    }
    const timedAi = scripted(entries, new AdvancingAi({ now: () => FIXTURE_NOW }));
    const first = await runSubmit(fixtureContext(watched, { runId: 'run-chunk-1' }), {
      ai: timedAi,
      budgetUsd: 42,
      purpose: 'extract',
      chunkSize: 2,
      budgetMinutes: 1,
      clock: () => nowMs,
    });
    expect(first).toEqual({
      reserved: 4,
      batches: ['msgbatch_fake_1', 'msgbatch_fake_2'],
      droppedTooLarge: 0,
      stopped: 'time_budget',
      exitCode: 0,
    });
    expect(createCount).toBe(2);
    // A time budget stop does not write pipeline-stopped.json.
    expect(await readStopped(bucket, MONTH)).toBeNull();
    // Each processed text was read exactly once (no double-build).
    expect([...textReads.values()]).toEqual([1, 1, 1, 1]);
    // Exactly two batches and two append-only ledger objects exist, and only chunk 3 remains queued.
    expect(await listOpenMarkers(bucket)).toEqual(['msgbatch_fake_1', 'msgbatch_fake_2']);
    expect(await readLedgerObjects(bucket, MONTH)).toHaveLength(2);
    expect((await readQueue(bucket)).map(queueKey)).toEqual(entries.slice(4).map(queueKey));

    // A rerun submits only the remaining 2 entries and never re-submits chunk 1 or chunk 2 entries.
    const second = await runSubmit(fixtureContext(bucket, { runId: 'run-chunk-2' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
      chunkSize: 2,
    });
    expect(second).toEqual({
      reserved: 2,
      batches: ['msgbatch_fake_1'],
      droppedTooLarge: 0,
      stopped: null,
      exitCode: 0,
    });
    expect(ai.batches).toEqual([
      { batchId: 'msgbatch_fake_1', customIds: entries.slice(4).map(customIdFor) },
    ]);
    expect(await readQueue(bucket)).toEqual([]);
  });
});

describe('batches', () => {
  function reserved(n: number, bytes: number): Reserved[] {
    return Array.from({ length: n }, (_, i) => {
      const entry = fixtureEntry({ text_sha256: fixtureSha(`g${String(i)}`) });
      return {
        entry,
        customId: customIdFor(entry),
        microUsd: 1,
        bytes,
        reservationId: `r${String(i)}`,
      };
    });
  }

  it('cuts at 10,000 requests', () => {
    const groups = groupBatches(reserved(BATCH_MAX_REQUESTS + 1, 10));
    expect(groups.map((g) => g.length)).toEqual([BATCH_MAX_REQUESTS, 1]);
  });

  it('cuts before 200,000,000 bytes are passed', () => {
    const groups = groupBatches(reserved(5, BATCH_MAX_BYTES / 2));
    expect(groups.map((g) => g.length)).toEqual([2, 2, 1]);
    expect(groupBatches(reserved(3, BATCH_MAX_BYTES / 2 + 1)).map((g) => g.length)).toEqual([
      1, 1, 1,
    ]);
  });

  it('refuses two items of one custom id in a batch', () => {
    const [one] = reserved(1, 10);
    if (one === undefined) throw new Error('one item');
    expect(() => groupBatches([one, { ...one, reservationId: 'other' }])).toThrow();
  });
});

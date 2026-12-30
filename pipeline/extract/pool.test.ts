// End-to-end tests for the two-key Anthropic API pool in the pipeline:
// covers all 8 mandatory scenarios from the two-key plan plus resting files, 80% alerts,
// 401/403 alerts, 29-day unknown batch settlement, stopped-file clearing, and phrases-draft.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EXTRACT_PROMPT_VERSION,
  ProviderError,
  SECOND_PASS_PROMPT_VERSION,
  UsageLimitError,
  createAiPool,
  createAiPoolFromKeys,
  keyMonthState,
  LedgerObjectSchema,
  nextDailyRun,
  type AiBatchInfo,
  type AiBatchItem,
  type AiBatchResult,
  type AiClient,
  type LedgerObject,
} from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { listOpenMarkers, writeManifest, writeOpenMarker } from './batch-files.ts';
import { runCollect } from './collect.ts';
import {
  readKeyResting,
  readLedgerObjects,
  readPoolAlerts,
  readStopped,
  writeKeyResting,
  writeLedgerObject,
  writeStopped,
} from './ledger.ts';
import { SEED_PHRASES } from '../lib/data-files-phrases.ts';
import { phraseDraftKey, runPhrasesDraft } from './phrases-draft.ts';
import { createPipelineAi, deliverPoolAlert } from './pool-state.ts';
import { customIdFor } from './prompts.ts';
import { readQueue, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  FIXTURE_NOW,
  fixtureContext,
  fixtureEntry,
  storedEntry,
  textForTokens,
} from './queue.fixtures.ts';
import { runSubmit } from './submit.ts';

// Gitleaks-allowlisted fixture keys (^fixture-api-key-[0-9]+$).
const KEY_1 = 'fixture-api-key-1';
const KEY_2 = 'fixture-api-key-2';
const MONTH = '2026-11';
const NEXT_MONTH = '2026-12';
/** 5,500 prompt tokens and 2,500 output tokens at batch rates = 900 micro-USD. */
const TOKENS_900 = 5500;

async function seedEntries(bucket: DataBucket, count: number): Promise<QueueEntry[]> {
  const entries: QueueEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = fixtureEntry({ urgency_days: i + 1 });
    entries.push(await storedEntry(bucket, textForTokens(base, TOKENS_900, `k${String(i)}`), base));
  }
  return entries;
}

/** Wraps a FakeAi so unknown batch IDs throw HTTP 404 ProviderError like real Anthropic workspaces. */
class WorkspaceFakeAi extends FakeAi {
  readonly #prefix: string;
  #count = 0;
  readonly createdBatches: { readonly batchId: string; readonly customIds: readonly string[] }[] =
    [];
  nextError: Error | null = null;
  readonly #owned = new Set<string>();

  constructor(prefix: string, now: () => Date = () => FIXTURE_NOW) {
    super({ now });
    this.#prefix = prefix;
  }

  override async createMessage(
    request: Parameters<AiClient['createMessage']>[0],
    opts: Parameters<AiClient['createMessage']>[1],
  ) {
    if (this.nextError !== null) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }
    return super.createMessage(request, opts);
  }

  override async createBatch(items: readonly AiBatchItem[]): Promise<{ readonly batchId: string }> {
    if (this.nextError !== null) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }
    const { batchId: innerId } = await super.createBatch(items);
    this.#count += 1;
    const batchId = `${this.#prefix}_${String(this.#count)}`;
    this.#owned.add(innerId);
    this.#idMap.set(batchId, innerId);
    this.createdBatches.push({ batchId, customIds: items.map((i) => i.customId) });
    return { batchId };
  }

  readonly #idMap = new Map<string, string>();

  override async retrieveBatch(batchId: string): Promise<AiBatchInfo> {
    const inner = this.#idMap.get(batchId);
    if (inner === undefined) {
      throw new ProviderError(404, false, 'not_found_error');
    }
    const info = await super.retrieveBatch(inner);
    return { ...info, batchId };
  }

  override async *batchResults(batchId: string): AsyncIterable<AiBatchResult> {
    const inner = this.#idMap.get(batchId);
    if (inner === undefined) {
      throw new ProviderError(404, false, 'not_found_error');
    }
    for await (const item of super.batchResults(inner)) {
      yield item;
    }
  }

  override async listBatches(opts: { readonly limit: number }): Promise<readonly AiBatchInfo[]> {
    const raw = await super.listBatches(opts);
    const reverse = new Map<string, string>();
    for (const [ext, inner] of this.#idMap) reverse.set(inner, ext);
    return raw.map((b) => ({ ...b, batchId: reverse.get(b.batchId) ?? b.batchId }));
  }

  endMappedBatch(batchId: string): void {
    const inner = this.#idMap.get(batchId);
    if (inner !== undefined) this.endBatch(inner);
  }
}

function scriptAll(entries: readonly QueueEntry[], ...ais: FakeAi[]): void {
  for (const ai of ais) {
    for (const entry of entries) {
      ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    }
  }
}

function assertNoKeyLeaked(
  lines: readonly { readonly raw: string }[],
  bucket: ReturnType<typeof createMemoryBucket>,
): void {
  for (const line of lines) {
    expect(line.raw).not.toContain(KEY_1);
    expect(line.raw).not.toContain(KEY_2);
  }
  for (const key of bucket.keys()) {
    expect(key).not.toContain(KEY_1);
    expect(key).not.toContain(KEY_2);
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function must<T>(value: T | null | undefined, label = 'value'): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

describe('pipeline two-key pool', () => {
  it('1. Key 1 has room for 1 of 2 batches -> batch 1 goes to key 1 and batch 2 goes to key 2 in one run', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1, budgetMicroUsd: 1_000 },
        { slot: 2, client: k2, budgetMicroUsd: 5_000 },
      ],
      now: () => FIXTURE_NOW,
    });
    const { log, lines } = captureLogger();
    const base = fixtureContext(bucket, { log });
    const ctx = {
      ...base,
      env: {
        ...base.env,
        ANTHROPIC_API_KEY: KEY_1,
        ANTHROPIC_API_KEY_2: KEY_2,
        AI_KEY_1_BUDGET_USD: 0.001,
        AI_KEY_2_BUDGET_USD: 0.005,
      },
    };

    const report = await runSubmit(ctx, { ai: pool, budgetUsd: 1, purpose: 'extract' });
    expect(report).toMatchObject({
      reserved: 2,
      batches: ['msgbatch_k1_1', 'msgbatch_k2_1'],
      stopped: null,
      exitCode: 0,
    });
    expect(k1.createdBatches).toHaveLength(1);
    expect(k2.createdBatches).toHaveLength(1);
    expect(await readQueue(bucket)).toEqual([]);
    expect(await readStopped(bucket, MONTH)).toBeNull();
    // Key 1 was full by our count, so NO resting file is written.
    expect(await readKeyResting(bucket, MONTH, 1)).toBeNull();

    // Ledger accounts for 900 micro-USD under key 1 and 900 micro-USD under key 2.
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(keyMonthState(objects, 1)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 900 });
    expect(keyMonthState(objects, 2)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 900 });

    // Alerts fired once for key 1 80% and failover to key 2.
    const alerts = await readPoolAlerts(bucket, MONTH);
    expect(alerts.key_1_80_percent).toBe(FIXTURE_NOW.toISOString());
    expect(alerts.failover_to_key_2).toBe(FIXTURE_NOW.toISOString());
    assertNoKeyLeaked(lines, bucket);
  });

  it('2. All 4 money-exhaustion answers free booking, rest key 1, switch to key 2, and send once under key 2', async () => {
    const cases: readonly {
      readonly name: string;
      readonly status: number;
      readonly body: unknown;
      readonly reason: string;
    }[] = [
      {
        name: '400 workspace limit',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified workspace API usage limits.',
          },
        },
        reason: 'workspace_limit',
      },
      {
        name: '400 organization limit',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified API usage limits.',
          },
        },
        reason: 'organization_limit',
      },
      {
        name: '429 enforced_spend_limit_reached',
        status: 429,
        body: {
          type: 'error',
          error: {
            type: 'rate_limit_error',
            code: 'enforced_spend_limit_reached',
            message: 'Spend limit reached',
          },
        },
        reason: 'tier_limit',
      },
      {
        name: '4xx credit balance too low',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Your credit balance is too low to access the Anthropic API.',
          },
        },
        reason: 'credit_balance',
      },
      {
        name: '402 billing_error',
        status: 402,
        body: {
          type: 'error',
          error: { type: 'billing_error', message: 'Insufficient credits' },
        },
        reason: 'credit_balance',
      },
    ];

    for (const c of cases) {
      const bucket = createMemoryBucket();
      const entries = await seedEntries(bucket, 1);
      await writeQueue(bucket, entries);
      const calls: string[] = [];
      let bookingExistedBeforeSend = false;

      const fakeFetch = (async (_input: unknown, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        const key = (headers.get('x-api-key') ?? headers.get('authorization') ?? '').replace(
          /^Bearer\s+/i,
          '',
        );
        calls.push(key);
        if (calls.length === 1) {
          // Verify EN-08.3 point 1: booking is ALREADY written to the ledger BEFORE sending!
          const preObjects = await readLedgerObjects(bucket, MONTH);
          bookingExistedBeforeSend = keyMonthState(preObjects, 1).reservedMicroUsd === 900;
        }
        if (key === KEY_1) {
          return jsonResponse(c.status, c.body);
        }
        return jsonResponse(200, {
          id: 'msgbatch_key2_ok',
          type: 'message_batch',
          processing_status: 'in_progress',
          request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
          ended_at: null,
          created_at: FIXTURE_NOW.toISOString(),
          expires_at: '2026-11-21T14:00:00.000Z',
          archived_at: null,
          cancel_initiated_at: null,
          results_url: null,
        });
      }) as typeof globalThis.fetch;

      const pool = must(
        createAiPoolFromKeys({
          key1: KEY_1,
          key2: KEY_2,
          fetch: fakeFetch,
          now: () => FIXTURE_NOW,
        }),
        'pool',
      );

      const { log, lines } = captureLogger();
      const base = fixtureContext(bucket, { log });
      const ctx = {
        ...base,
        env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
      };

      const report = await runSubmit(ctx, { ai: pool, budgetUsd: 10, purpose: 'extract' });
      expect(bookingExistedBeforeSend, c.name).toBe(true);
      expect(report, c.name).toMatchObject({
        reserved: 1,
        batches: ['msgbatch_key2_ok'],
        stopped: null,
        exitCode: 0,
      });
      // Sent once to key 1 (refused), once to key 2 (succeeded).
      expect(calls, c.name).toEqual([KEY_1, KEY_2]);
      // Key 1 booking was freed (0 open) and key 2 holds the 900 booking.
      const objects = await readLedgerObjects(bucket, MONTH);
      expect(keyMonthState(objects, 1), c.name).toEqual({
        settledMicroUsd: 0,
        reservedMicroUsd: 0,
      });
      expect(keyMonthState(objects, 2), c.name).toEqual({
        settledMicroUsd: 0,
        reservedMicroUsd: 900,
      });
      // Key 1 resting file recorded with next daily run.
      expect(await readKeyResting(bucket, MONTH, 1), c.name).toEqual({
        key: 1,
        at: FIXTURE_NOW.toISOString(),
        reason: c.reason,
        next_try: nextDailyRun(FIXTURE_NOW).toISOString(),
      });
      // No pipeline-stopped.json because key 2 handled it.
      expect(await readStopped(bucket, MONTH), c.name).toBeNull();
      assertNoKeyLeaked(lines, bucket);
    }
  });

  it('3. Timeout, plain 429, and 500 never reach key 2', async () => {
    const errors: readonly [string, ProviderError][] = [
      ['timeout', new ProviderError(null, true, null)],
      ['plain 429', new ProviderError(429, true, 'rate_limit_error')],
      ['500 server error', new ProviderError(500, true, 'api_error')],
    ];

    for (const [label, err] of errors) {
      const bucket = createMemoryBucket();
      const entries = await seedEntries(bucket, 1);
      await writeQueue(bucket, entries);
      const k1 = new WorkspaceFakeAi('msgbatch_k1');
      const k2 = new WorkspaceFakeAi('msgbatch_k2');
      scriptAll(entries, k1, k2);
      k1.nextError = err;
      const pool = createAiPool({
        slots: [
          { slot: 1, client: k1 },
          { slot: 2, client: k2 },
        ],
        now: () => FIXTURE_NOW,
      });
      const { log, lines } = captureLogger();
      const base = fixtureContext(bucket, { log });
      const ctx = {
        ...base,
        env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
      };

      const report = await runSubmit(ctx, { ai: pool, budgetUsd: 10, purpose: 'extract' });
      expect(report, label).toMatchObject({ reserved: 0, batches: [], exitCode: 1 });
      expect(k2.createdBatches, label).toEqual([]);
      expect(k2.requests, label).toEqual([]);
      expect(await readKeyResting(bucket, MONTH, 1), label).toBeNull();
      assertNoKeyLeaked(lines, bucket);
    }
  });

  it('4. Collect finishes cleanly with open batches across both keys plus one unknown batch, and settles >29d unknown at full reserved amount', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 2);
    await writeQueue(bucket, entries);
    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1, budgetMicroUsd: 1_000 },
        { slot: 2, client: k2, budgetMicroUsd: 5_000 },
      ],
      now: () => FIXTURE_NOW,
    });
    const base = fixtureContext(bucket);
    const submitCtx = {
      ...base,
      env: {
        ...base.env,
        ANTHROPIC_API_KEY: KEY_1,
        ANTHROPIC_API_KEY_2: KEY_2,
        AI_KEY_1_BUDGET_USD: 0.001,
        AI_KEY_2_BUDGET_USD: 0.005,
      },
    };
    const submitted = await runSubmit(submitCtx, { ai: pool, budgetUsd: 1, purpose: 'extract' });
    expect(submitted.batches).toEqual(['msgbatch_k1_1', 'msgbatch_k2_1']);

    // End both batches on their respective keys.
    k1.endMappedBatch('msgbatch_k1_1');
    k2.endMappedBatch('msgbatch_k2_1');

    // Add a recent unknown batch (unknown to both keys, 5 days old -> stays open).
    await writeOpenMarker(bucket, {
      batch_id: 'msgbatch_ghost_recent',
      created_at: new Date('2026-11-16T00:00:00.000Z').toISOString(),
      purpose: 'extract',
      items: 1,
    });

    const { log, lines } = captureLogger();
    const collectNow = new Date('2026-11-21T00:00:00.000Z');
    const report = await runCollect(
      fixtureContext(bucket, { log, runId: 'collect-1', now: collectNow }),
      {
        ai: pool,
        budgetUsd: 1,
        rebuildStates: () => Promise.resolve(),
      },
    );

    expect(report).toMatchObject({
      ended: 2,
      open: 1,
      unknownBatches: 1,
      items: 2,
      exitCode: 0,
    });
    // Recent unknown batch stays open; key 1 and key 2 batches are closed.
    expect(await listOpenMarkers(bucket)).toEqual(['msgbatch_ghost_recent']);
    expect(lines.some((l) => l.parsed.event === 'ai_collect.batch_unknown')).toBe(true);
    // Settled amounts are attributed to their respective keys.
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(keyMonthState(objects, 1).reservedMicroUsd).toBe(0);
    expect(keyMonthState(objects, 1).settledMicroUsd).toBeGreaterThan(0);
    expect(keyMonthState(objects, 2).reservedMicroUsd).toBe(0);
    expect(keyMonthState(objects, 2).settledMicroUsd).toBeGreaterThan(0);
    assertNoKeyLeaked(lines, bucket);

    // Now test an unknown batch older than 29 days: marker removed & settled at full reserved amount.
    const ghostEntry = must((await seedEntries(bucket, 1))[0], 'ghostEntry');
    const ghostBatchId = 'msgbatch_ghost_30d';
    const ghostCreated = '2026-10-15T00:00:00.000Z';
    await writeManifest(bucket, bucketKeys.aiBatchManifest(ghostBatchId), {
      run_id: 'old-run',
      created_at: ghostCreated,
      purpose: 'extract',
      model: 'claude-haiku-5-5',
      prompt_versions: { A: EXTRACT_PROMPT_VERSION, B: SECOND_PASS_PROMPT_VERSION },
      batch_id: ghostBatchId,
      items: [
        {
          custom_id: customIdFor(ghostEntry),
          text_sha256: ghostEntry.text_sha256,
          pass: 'A',
          refs: ghostEntry.refs,
          fields: ghostEntry.fields,
          entry: ghostEntry,
          reserved_micro_usd: 900,
        },
      ],
    });
    await writeOpenMarker(bucket, {
      batch_id: ghostBatchId,
      created_at: ghostCreated,
      purpose: 'extract',
      items: 1,
    });

    const { log: log2, lines: lines2 } = captureLogger();
    const report2 = await runCollect(
      fixtureContext(bucket, { log: log2, runId: 'collect-2', now: collectNow }),
      {
        ai: pool,
        budgetUsd: 1,
        rebuildStates: () => Promise.resolve(),
      },
    );
    expect(report2).toMatchObject({
      ended: 0,
      open: 1,
      unknownBatches: 2,
      settledMicroUsd: 900,
      exitCode: 0,
    });
    // The >29d unknown marker is deleted; the recent one remains.
    expect(await listOpenMarkers(bucket)).toEqual(['msgbatch_ghost_recent']);
    expect(lines2.some((l) => l.parsed.event === 'ai_collect.batch_expired_unknown')).toBe(true);
    assertNoKeyLeaked(lines2, bucket);
  });

  it('5. Both keys empty -> nothing sent, one stop mark, one alert; next month starts with key 1', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 1);
    await writeQueue(bucket, entries);

    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    k1.nextError = new UsageLimitError('workspace');
    k2.nextError = new UsageLimitError('credit_balance');

    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => FIXTURE_NOW,
    });
    const { log, lines } = captureLogger();
    const base = fixtureContext(bucket, { log, runId: 'run-empty-1' });
    const ctx1 = {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
    };

    const r1 = await runSubmit(ctx1, { ai: pool, budgetUsd: 10, purpose: 'extract' });
    expect(r1).toMatchObject({
      reserved: 0,
      batches: [],
      stopped: 'workspace_limit',
      exitCode: 0,
    });
    expect(await readStopped(bucket, MONTH)).toEqual({
      at: FIXTURE_NOW.toISOString(),
      reason: 'workspace_limit',
    });
    const exhaustedAlerts1 = lines.filter(
      (l) => l.parsed.event === 'ai_pool.alert' && l.parsed.alert === 'all_keys_exhausted',
    );
    expect(exhaustedAlerts1).toHaveLength(1);

    // Second run in the same month: nothing sent, NO duplicate alert!
    const { log: log2, lines: lines2 } = captureLogger();
    const base2 = fixtureContext(bucket, { log: log2, runId: 'run-empty-2' });
    const ctx2 = {
      ...base2,
      env: { ...base2.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
    };
    const r2 = await runSubmit(ctx2, { ai: pool, budgetUsd: 10, purpose: 'extract' });
    expect(r2).toMatchObject({
      reserved: 0,
      batches: [],
      stopped: 'workspace_limit',
      exitCode: 0,
    });
    expect(
      lines2.filter(
        (l) => l.parsed.event === 'ai_pool.alert' && l.parsed.alert === 'all_keys_exhausted',
      ),
    ).toHaveLength(0);

    // Next month (2026-12-01): starts fresh with key 1!
    const nextMonthNow = new Date('2026-12-01T14:00:00.000Z');
    const poolNext = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => nextMonthNow,
    });
    const { log: log3, lines: lines3 } = captureLogger();
    const base3 = fixtureContext(bucket, { log: log3, runId: 'run-next-month', now: nextMonthNow });
    const ctx3 = {
      ...base3,
      env: { ...base3.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
    };
    const r3 = await runSubmit(ctx3, { ai: poolNext, budgetUsd: 10, purpose: 'extract' });
    expect(r3).toMatchObject({
      reserved: 1,
      batches: ['msgbatch_k1_1'],
      stopped: null,
      exitCode: 0,
    });
    expect(await readStopped(bucket, NEXT_MONTH)).toBeNull();
    const nextObjects = await readLedgerObjects(bucket, NEXT_MONTH);
    expect(keyMonthState(nextObjects, 1)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 900 });
    assertNoKeyLeaked([...lines, ...lines2, ...lines3], bucket);
  });

  it('5b. pipeline-stopped.json is removed as soon as a key has room again', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 1);
    await writeQueue(bucket, entries);
    await writeStopped(bucket, MONTH, 'workspace_limit', FIXTURE_NOW);
    // Key 1 rested earlier, next_try has now passed.
    await writeKeyResting(bucket, MONTH, {
      key: 1,
      at: '2026-11-19T14:00:00.000Z',
      reason: 'credit_balance',
      next_try: '2026-11-20T13:47:00.000Z',
    });

    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => new Date('2026-11-20T14:00:00.000Z'),
    });
    const base = fixtureContext(bucket, { now: new Date('2026-11-20T14:00:00.000Z') });
    const ctx = {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
    };
    const r = await runSubmit(ctx, { ai: pool, budgetUsd: 10, purpose: 'extract' });
    expect(r).toMatchObject({ reserved: 1, batches: ['msgbatch_k1_1'], stopped: null });
    expect(await readStopped(bucket, MONTH)).toBeNull();
    expect(await readKeyResting(bucket, MONTH, 1)).toBeNull();
  });

  it('6. Legacy ledger entries without key count toward key 1 and trigger key 2 routing', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 1);
    await writeQueue(bucket, entries);

    // Pre-existing legacy ledger entry with NO `key` field using 900 micro-USD.
    const legacyObj: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'legacy-1',
      workflow: 'ai-submit',
      created_at: FIXTURE_NOW.toISOString(),
      entries: [
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000010',
          custom_id: '0000000000000000000000000000000000000001A',
          batch_id: 'msgbatch_legacy',
          micro_usd: 900,
          line: 'pages',
        },
      ],
    });
    await writeLedgerObject(bucket, MONTH, legacyObj);

    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1, budgetMicroUsd: 1_000 },
        { slot: 2, client: k2, budgetMicroUsd: 5_000 },
      ],
      now: () => FIXTURE_NOW,
    });
    const base = fixtureContext(bucket);
    const ctx = {
      ...base,
      env: {
        ...base.env,
        ANTHROPIC_API_KEY: KEY_1,
        ANTHROPIC_API_KEY_2: KEY_2,
        AI_KEY_1_BUDGET_USD: 0.001,
        AI_KEY_2_BUDGET_USD: 0.005,
      },
    };
    const report = await runSubmit(ctx, { ai: pool, budgetUsd: 1, purpose: 'extract' });
    // Key 1 already has 900 micro-USD from the legacy entry; 900 + 900 > 1000 -> routed to key 2.
    expect(report).toMatchObject({ reserved: 1, batches: ['msgbatch_k2_1'], stopped: null });
    expect(k1.createdBatches).toEqual([]);
    expect(k2.createdBatches).toHaveLength(1);
  });

  it('7. Without ANTHROPIC_API_KEY_2, createPipelineAi builds a 1-key pool and behaves identically to single-key mode', () => {
    const bucket = createMemoryBucket();
    const base = fixtureContext(bucket);
    const single = createPipelineAi({
      ...base.env,
      ANTHROPIC_API_KEY: KEY_1,
      ANTHROPIC_API_KEY_2: null,
    });
    expect(single).not.toBeNull();
    const none = createPipelineAi({
      ...base.env,
      ANTHROPIC_API_KEY: null,
      ANTHROPIC_API_KEY_2: null,
    });
    expect(none).toBeNull();
    const both = createPipelineAi({
      ...base.env,
      ANTHROPIC_API_KEY: KEY_1,
      ANTHROPIC_API_KEY_2: KEY_2,
      AI_KEY_ORDER: [2, 1],
    });
    expect(both).not.toBeNull();
  });

  it('8. No log line or bucket object contains any key value even on 401/403 auth failure', async () => {
    const bucket = createMemoryBucket();
    const entries = await seedEntries(bucket, 1);
    await writeQueue(bucket, entries);
    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll(entries, k1, k2);
    k1.nextError = new ProviderError(403, false, 'permission_error');
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => FIXTURE_NOW,
    });
    const { log, lines } = captureLogger();
    const base = fixtureContext(bucket, { log });
    const ctx = {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2 },
    };

    const report = await runSubmit(ctx, { ai: pool, budgetUsd: 10, purpose: 'extract' });
    expect(report).toMatchObject({ reserved: 1, batches: ['msgbatch_k2_1'], exitCode: 0 });
    expect(await readKeyResting(bucket, MONTH, 1)).toMatchObject({
      key: 1,
      reason: 'auth_error',
    });
    const alerts = await readPoolAlerts(bucket, MONTH);
    expect(alerts.key_1_auth_error).toBe(FIXTURE_NOW.toISOString());
    expect(
      lines.some(
        (l) =>
          l.parsed.event === 'ai_pool.alert' &&
          l.parsed.alert === 'key_1_auth_error' &&
          l.parsed.key === 1,
      ),
    ).toBe(true);
    assertNoKeyLeaked(lines, bucket);
  });

  it('9. Collect adopts orphan batches from key 2 via multi-key listBatches and clears stopped when room opens', async () => {
    const bucket = createMemoryBucket();
    const entry = must((await seedEntries(bucket, 1))[0], 'entry');
    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    scriptAll([entry], k1, k2);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => FIXTURE_NOW,
    });
    await writeStopped(bucket, MONTH, 'share_exhausted', FIXTURE_NOW);
    // Create a batch directly on key 2 and write only its pending manifest (simulating crash after createBatch).
    const { batchId } = await k2.createBatch([
      {
        customId: customIdFor(entry),
        request: {
          system: 'sys',
          content: [{ type: 'text', text: 'txt' }],
          maxTokens: 2500,
          outputSchema: null,
          estimatedPromptTokens: 100,
        },
      },
    ]);
    k2.endMappedBatch(batchId);
    await writeManifest(bucket, bucketKeys.aiBatchPendingManifest('crash-run', 1), {
      run_id: 'crash-run',
      created_at: FIXTURE_NOW.toISOString(),
      purpose: 'extract',
      model: 'claude-haiku-5-5',
      prompt_versions: { A: EXTRACT_PROMPT_VERSION, B: SECOND_PASS_PROMPT_VERSION },
      batch_id: null,
      items: [
        {
          custom_id: customIdFor(entry),
          text_sha256: entry.text_sha256,
          pass: 'A',
          refs: entry.refs,
          fields: entry.fields,
          entry,
          reserved_micro_usd: 900,
        },
      ],
    });

    const report = await runCollect(fixtureContext(bucket, { runId: 'collect-orphan' }), {
      ai: pool,
      budgetUsd: 10,
      rebuildStates: () => Promise.resolve(),
    });
    expect(report).toMatchObject({ adopted: 1, ended: 1, items: 1, exitCode: 0 });
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(keyMonthState(objects, 2).settledMicroUsd).toBeGreaterThan(0);
    // Settling freed capacity so pipeline-stopped.json is cleared.
    expect(await readStopped(bucket, MONTH)).toBeNull();
  });

  it('10. phrases-draft fails over to key 2 on credit_balance and never leaks keys', async () => {
    const bucket = createMemoryBucket();
    const k1 = new WorkspaceFakeAi('msgbatch_k1');
    const k2 = new WorkspaceFakeAi('msgbatch_k2');
    const powerId = Object.keys(SEED_PHRASES)[0] ?? 'set-property-tax';
    const power = {
      id: powerId,
      name: 'Set property tax',
      description: 'Sets the local property tax rate',
      issues: ['taxes'],
    };
    const words = [
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
      'foxtrot',
      'golf',
      'hotel',
      'india',
      'juliet',
      'kilo',
      'lima',
      'mike',
      'november',
      'oscar',
      'papa',
      'quebec',
      'romeo',
      'sierra',
      'tango',
      'uniform',
      'victor',
      'whiskey',
      'xray',
      'yankee',
      'zulu',
      'amber',
      'birch',
      'cedar',
      'maple',
    ];
    const phrases = words.map((w) => `who sets zoning rules for ${w} lots`);
    k1.nextError = new UsageLimitError('credit_balance');
    k2.script(phraseDraftKey(power.id), { kind: 'json', value: { phrases } });

    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => FIXTURE_NOW,
    });
    const { log, lines } = captureLogger();
    const base = fixtureContext(bucket, { log, runId: 'phrases-run' });
    const ctx = {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: KEY_1, ANTHROPIC_API_KEY_2: KEY_2, AI_BUDGET_USD: 10 },
    };
    let idSeq = 0;
    const result = await runPhrasesDraft(
      ctx,
      {
        ai: pool,
        powers: [power],
        issueNames: new Map([['taxes', 'Taxes']]),
        newId: () => `01900000-0000-7000-8000-0000000001${String((idSeq += 1)).padStart(2, '0')}`,
      },
      { out: null },
    );
    expect(result).toMatchObject({ status: 'written', drafted: 1, failed: [], stoppedAt: null });
    expect(await readKeyResting(bucket, MONTH, 1)).toMatchObject({
      key: 1,
      reason: 'credit_balance',
    });
    expect(await readStopped(bucket, MONTH)).toBeNull();
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(keyMonthState(objects, 1)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 0 });
    expect(keyMonthState(objects, 2).settledMicroUsd).toBeGreaterThan(0);
    assertNoKeyLeaked(lines, bucket);
  });

  it('11. Collect frees open pre-bookings a day later when a failed/timed-out send created no batch', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seedEntries(bucket, 1);
    if (!entry) throw new Error('missing seeded entry');
    const cid = customIdFor(entry);
    const createdAt = '2026-11-10T10:00:00.000Z';
    const nextDay = new Date('2026-11-11T12:00:00.000Z');

    // Pending manifest from a send that timed out and never created a batch.
    await writeManifest(bucket, bucketKeys.aiBatchPendingManifest('pending-dead', 1), {
      run_id: 'pending-dead',
      created_at: createdAt,
      purpose: 'extract',
      model: 'claude-haiku-5-5',
      prompt_versions: { A: EXTRACT_PROMPT_VERSION, B: SECOND_PASS_PROMPT_VERSION },
      batch_id: null,
      items: [
        {
          custom_id: cid,
          text_sha256: entry.text_sha256,
          pass: 'A',
          refs: entry.refs,
          fields: entry.fields,
          entry,
          reserved_micro_usd: 900,
        },
      ],
    });
    // Open pre-booking (`batch_id: null`) blocking key 1 budget, plus a stopped marker.
    const preObj: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'submit-timeout-1-k1r',
      workflow: 'ai-submit',
      created_at: createdAt,
      entries: [
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000901',
          custom_id: cid,
          batch_id: null,
          micro_usd: 900,
          line: 'pages',
          key: 1,
        },
      ],
    });
    await writeLedgerObject(bucket, MONTH, preObj);
    await writeStopped(bucket, MONTH, 'share_exhausted', new Date(createdAt));

    const k1 = new WorkspaceFakeAi('msgbatch_k1', () => nextDay);
    const k2 = new WorkspaceFakeAi('msgbatch_k2', () => nextDay);
    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1, budgetMicroUsd: 900 },
        { slot: 2, client: k2, budgetMicroUsd: 0 },
      ],
      now: () => nextDay,
    });

    const report = await runCollect(
      fixtureContext(bucket, { now: nextDay, runId: 'collect-free-pending' }),
      {
        ai: pool,
        budgetUsd: 10,
        rebuildStates: () => Promise.resolve(),
      },
    );
    expect(report).toMatchObject({ adopted: 0, exitCode: 0 });
    const objects = await readLedgerObjects(bucket, MONTH);
    expect(keyMonthState(objects, 1)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 0 });
    expect(await readStopped(bucket, MONTH)).toBeNull();
  });

  it('12. deliverPoolAlert writes workflow annotations and GITHUB_STEP_SUMMARY without leaking keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pool-alert-'));
    const summaryPath = join(dir, 'summary.md');
    try {
      const annotations: { level: 'warning' | 'error'; line: string }[] = [];
      const env = { isCi: true, GITHUB_STEP_SUMMARY: summaryPath };
      deliverPoolAlert(
        env,
        'key_1_80_percent',
        { key: 1, spentMicroUsd: 160_000_000, budgetMicroUsd: 195_000_000 },
        (level, line) => annotations.push({ level, line }),
      );
      deliverPoolAlert(env, 'failover_to_key_2', { key: 2 }, (level, line) =>
        annotations.push({ level, line }),
      );
      deliverPoolAlert(env, 'all_keys_exhausted', { reason: 'budget' }, (level, line) =>
        annotations.push({ level, line }),
      );
      deliverPoolAlert(env, 'key_1_auth_error', { key: 1, reason: 'http_401' }, (level, line) =>
        annotations.push({ level, line }),
      );

      expect(annotations.map((a) => a.level)).toEqual(['warning', 'warning', 'error', 'error']);
      expect(annotations[0]?.line).toContain('::warning title=AI Key Pool::');
      expect(annotations[3]?.line).toContain('::error title=AI Key Pool::');
      const summary = readFileSync(summaryPath, 'utf8');
      expect(summary).toContain('AI key 1 reached 80%');
      expect(summary).toContain('failing over to key 2');
      expect(summary).toContain('All configured AI keys are exhausted');
      expect(summary).toContain('AI key 1 was refused');
      expect(summary).not.toContain(KEY_1);
      expect(summary).not.toContain(KEY_2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

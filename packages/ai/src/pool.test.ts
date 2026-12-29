import { APIError } from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { SYNTHETIC_PAGE } from './__fixtures__/synthetic-page.ts';
import type { AiBatchInfo, AiBatchItem, AiBatchResult, AiClient } from './client.ts';
import {
  classifyProviderError,
  isAuthFailure,
  isNotFoundError,
  isTimeoutError,
  ProviderError,
  UsageLimitError,
} from './errors.ts';
import { buildExtractionRequest } from './extraction.ts';
import {
  entryKey,
  keyMonthState,
  LedgerObjectSchema,
  LedgerSession,
  type LedgerObject,
} from './ledger.ts';
import {
  AllKeysExhaustedError,
  createAiPool,
  createAiPoolFromKeys,
  isAiPool,
  nextDailyRun,
  type KeyRestState,
  type PoolAlert,
} from './pool.ts';
import type { AiOutcome } from './types.ts';

// Gitleaks-allowlisted fixture keys (^fixture-api-key-[0-9]+$).
const KEY_1 = 'fixture-api-key-1';
const KEY_2 = 'fixture-api-key-2';
const NOW = new Date('2026-11-20T14:00:00.000Z');
const SAMPLE_REQUEST = buildExtractionRequest(SYNTHETIC_PAGE);

function sampleItem(customId: string): AiBatchItem {
  return { customId, request: SAMPLE_REQUEST };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function batchCreatedBody(id: string) {
  return {
    id,
    type: 'message_batch',
    processing_status: 'in_progress',
    request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 },
    ended_at: null,
    created_at: NOW.toISOString(),
    expires_at: '2026-11-21T14:00:00.000Z',
    archived_at: null,
    cancel_initiated_at: null,
    results_url: null,
  };
}

function batchEndedBody(id: string, count = 1) {
  return {
    ...batchCreatedBody(id),
    processing_status: 'ended',
    request_counts: { processing: 0, succeeded: count, errored: 0, canceled: 0, expired: 0 },
    ended_at: NOW.toISOString(),
    results_url: `https://api.anthropic.com/v1/messages/batches/${id}/results`,
  };
}

function batchResultLine(customId: string): string {
  return JSON.stringify({
    custom_id: customId,
    result: {
      type: 'succeeded',
      message: {
        id: `msg_${customId}`,
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: '{"findings":[]}', citations: null }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
        },
      },
    },
  });
}

function authHeaderKey(init?: RequestInit): string {
  const headers = new Headers(init?.headers);
  const auth = headers.get('x-api-key') ?? headers.get('authorization') ?? '';
  return auth.replace(/^Bearer\s+/i, '');
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('expected rejection');
}

function must<T>(value: T | null | undefined, label = 'value'): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

describe('error classification for all four money-exhaustion answers and auth/not-found', () => {
  it('a limit phrase further on in the message, as an echoed post, is no limit', () => {
    for (const phrase of [
      'You have reached your specified workspace API usage limits',
      'You have reached your specified API usage limits',
      'Your credit balance is too low to access the Anthropic API',
    ]) {
      const refusal = (message: string) =>
        classifyProviderError(
          APIError.generate(
            400,
            { type: 'error', error: { type: 'invalid_request_error', message } },
            undefined,
            new Headers(),
          ),
        );
      expect(refusal(phrase), phrase).toBeInstanceOf(UsageLimitError);
      const echoed = refusal(`messages.0.content: invalid text "${phrase}"`);
      expect(echoed, phrase).not.toBeInstanceOf(UsageLimitError);
      expect(echoed, phrase).toMatchObject({ status: 400, retryable: false });
    }
  });

  it('classifies all four money-exhaustion responses as UsageLimitError', () => {
    const workspace = classifyProviderError(
      APIError.generate(
        400,
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message:
              'You have reached your specified workspace API usage limits. You will regain access on 2026-12-01.',
          },
        },
        undefined,
        new Headers(),
      ),
    );
    expect(workspace).toBeInstanceOf(UsageLimitError);
    expect((workspace as UsageLimitError).scope).toBe('workspace');

    const organization = classifyProviderError(
      APIError.generate(
        400,
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified API usage limits. You will regain access.',
          },
        },
        undefined,
        new Headers(),
      ),
    );
    expect(organization).toBeInstanceOf(UsageLimitError);
    expect((organization as UsageLimitError).scope).toBe('organization');

    const tier = classifyProviderError(
      APIError.generate(
        429,
        {
          type: 'error',
          error: {
            type: 'rate_limit_error',
            code: 'enforced_spend_limit_reached',
            message: 'Monthly spend limit reached',
          },
        },
        undefined,
        new Headers(),
      ),
    );
    expect(tier).toBeInstanceOf(UsageLimitError);
    expect((tier as UsageLimitError).scope).toBe('tier');

    // Credit balance too low on any 4xx (400, 402, 403, 429).
    for (const status of [400, 402, 403, 429]) {
      const credit = classifyProviderError(
        APIError.generate(
          status,
          {
            type: 'error',
            error: {
              type: 'invalid_request_error',
              message:
                'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.',
            },
          },
          undefined,
          new Headers(),
        ),
      );
      expect(credit, `status ${String(status)}`).toBeInstanceOf(UsageLimitError);
      expect((credit as UsageLimitError).scope).toBe('credit_balance');
    }

    // 402 billing_error with any message.
    const billing = classifyProviderError(
      APIError.generate(
        402,
        { type: 'error', error: { type: 'billing_error', message: 'Payment required' } },
        undefined,
        new Headers(),
      ),
    );
    expect(billing).toBeInstanceOf(UsageLimitError);
    expect((billing as UsageLimitError).scope).toBe('credit_balance');
  });

  it('does not classify plain 429, 500, or 401/403 as UsageLimitError', () => {
    const plain429 = classifyProviderError(
      APIError.generate(
        429,
        { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limit exceeded' } },
        undefined,
        new Headers(),
      ),
    );
    expect(plain429).toBeInstanceOf(ProviderError);
    expect(plain429).toMatchObject({ status: 429, retryable: true });

    const err500 = classifyProviderError(
      APIError.generate(
        500,
        { type: 'error', error: { type: 'api_error', message: 'Internal error' } },
        undefined,
        new Headers(),
      ),
    );
    expect(err500).toBeInstanceOf(ProviderError);
    expect(err500).toMatchObject({ status: 500, retryable: true });

    const err401 = classifyProviderError(
      APIError.generate(
        401,
        { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } },
        undefined,
        new Headers(),
      ),
    );
    expect(isAuthFailure(err401)).toBe(true);

    const err403 = classifyProviderError(
      APIError.generate(
        403,
        { type: 'error', error: { type: 'permission_error', message: 'forbidden' } },
        undefined,
        new Headers(),
      ),
    );
    expect(isAuthFailure(err403)).toBe(true);

    const err404 = classifyProviderError(
      APIError.generate(
        404,
        { type: 'error', error: { type: 'not_found_error', message: 'batch not found' } },
        undefined,
        new Headers(),
      ),
    );
    expect(isNotFoundError(err404)).toBe(true);
    expect(isTimeoutError(new ProviderError(null, true, null))).toBe(true);
  });
});

describe('AiPool two-key routing, failover, and lookup', () => {
  it('routes batch 1 to key 1 and batch 2 to key 2 when key 1 has room for only one batch', async () => {
    const seenKeys: string[] = [];
    let batchCounter = 0;
    const fakeFetch = ((_input: unknown, init?: RequestInit) => {
      seenKeys.push(authHeaderKey(init));
      batchCounter += 1;
      return Promise.resolve(
        jsonResponse(200, batchCreatedBody(`msgbatch_${String(batchCounter)}`)),
      );
    }) as typeof globalThis.fetch;

    const alerts: PoolAlert[] = [];
    const pool = must(
      createAiPoolFromKeys({
        key1: KEY_1,
        key2: KEY_2,
        key1BudgetMicroUsd: 1_000,
        key2BudgetMicroUsd: 5_000,
        fetch: fakeFetch,
        now: () => NOW,
        onAlert: (a) => {
          alerts.push(a);
        },
      }),
      'pool',
    );
    expect(isAiPool(pool)).toBe(true);

    const first = await pool.sendBatch([sampleItem('item1')], { costMicroUsd: 900 });
    const second = await pool.sendBatch([sampleItem('item2')], { costMicroUsd: 900 });

    expect(first).toEqual({ batchId: 'msgbatch_1', key: 1 });
    expect(second).toEqual({ batchId: 'msgbatch_2', key: 2 });
    expect(seenKeys).toEqual([KEY_1, KEY_2]);
    // Key 1 reached 90% (>= 80%), and failover to key 2 alerted once.
    expect(alerts.map((a) => [a.kind, a.key])).toEqual([
      ['key_80_percent', 1],
      ['failover_to_key_2', 2],
    ]);
    expect(JSON.stringify(alerts)).not.toContain(KEY_1);
    expect(JSON.stringify(alerts)).not.toContain(KEY_2);
  });

  it('switches to key 2 and sends exactly once for each of the four money-exhaustion answers', async () => {
    const moneyErrors: readonly {
      readonly name: string;
      readonly status: number;
      readonly body: unknown;
      readonly expectedReason: KeyRestState['reason'];
    }[] = [
      {
        name: 'workspace limit (400)',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified workspace API usage limits.',
          },
        },
        expectedReason: 'workspace_limit',
      },
      {
        name: 'organization limit (400)',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'You have reached your specified API usage limits.',
          },
        },
        expectedReason: 'organization_limit',
      },
      {
        name: 'tier spend cap (429 enforced_spend_limit_reached)',
        status: 429,
        body: {
          type: 'error',
          error: {
            type: 'rate_limit_error',
            code: 'enforced_spend_limit_reached',
            message: 'Spend limit reached',
          },
        },
        expectedReason: 'tier_limit',
      },
      {
        name: 'credit balance low (400)',
        status: 400,
        body: {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Your credit balance is too low to access the Anthropic API.',
          },
        },
        expectedReason: 'credit_balance',
      },
      {
        name: 'billing error (402)',
        status: 402,
        body: {
          type: 'error',
          error: { type: 'billing_error', message: 'Billing limit' },
        },
        expectedReason: 'credit_balance',
      },
    ];

    for (const scenario of moneyErrors) {
      const callsByKey: Record<string, number> = { [KEY_1]: 0, [KEY_2]: 0 };
      const booked: number[] = [];
      const released: number[] = [];
      const rested: KeyRestState[] = [];
      const fakeFetch = ((_input: unknown, init?: RequestInit) => {
        const key = authHeaderKey(init);
        callsByKey[key] = (callsByKey[key] ?? 0) + 1;
        if (key === KEY_1) {
          return Promise.resolve(jsonResponse(scenario.status, scenario.body));
        }
        return Promise.resolve(jsonResponse(200, batchCreatedBody('msgbatch_k2')));
      }) as typeof globalThis.fetch;

      const pool = must(
        createAiPoolFromKeys({
          key1: KEY_1,
          key2: KEY_2,
          fetch: fakeFetch,
          now: () => NOW,
          onKeyRest: (state) => {
            rested.push(state);
          },
        }),
        'pool',
      );

      const result = await pool.sendBatch([sampleItem('b1')], {
        costMicroUsd: 500,
        onBook: (slot) => {
          booked.push(slot);
        },
        onRelease: (slot) => {
          released.push(slot);
        },
      });

      expect(result, scenario.name).toEqual({ batchId: 'msgbatch_k2', key: 2 });
      expect(callsByKey[KEY_1], scenario.name).toBe(1);
      expect(callsByKey[KEY_2], scenario.name).toBe(1);
      expect(booked, scenario.name).toEqual([1, 2]);
      expect(released, scenario.name).toEqual([1]);
      expect(rested, scenario.name).toEqual([
        {
          key: 1,
          at: NOW.toISOString(),
          reason: scenario.expectedReason,
          next_try: nextDailyRun(NOW).toISOString(),
        },
      ]);
    }
  });

  it('never reaches key 2 on timeout, plain 429, or 500', async () => {
    const nonSwitchCases: readonly {
      readonly name: string;
      readonly respond: () => Promise<Response>;
      readonly expectedStatus: number | null;
    }[] = [
      {
        name: 'timeout / connection drop',
        respond: () => Promise.reject(new TypeError('fetch failed')),
        expectedStatus: null,
      },
      {
        name: 'plain 429 without enforced_spend_limit_reached',
        respond: () =>
          Promise.resolve(
            jsonResponse(429, {
              type: 'error',
              error: { type: 'rate_limit_error', message: 'Too many requests' },
            }),
          ),
        expectedStatus: 429,
      },
      {
        name: '500 server error',
        respond: () =>
          Promise.resolve(
            jsonResponse(500, {
              type: 'error',
              error: { type: 'api_error', message: 'Internal server error' },
            }),
          ),
        expectedStatus: 500,
      },
    ];

    for (const scenario of nonSwitchCases) {
      const callsByKey: Record<string, number> = { [KEY_1]: 0, [KEY_2]: 0 };
      const fakeFetch = ((input: unknown, init?: RequestInit) => {
        const key = authHeaderKey(init);
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : '';
        callsByKey[key] = (callsByKey[key] ?? 0) + 1;
        // On timeout lookup, listBatches returns empty list on key 1.
        if (init?.method === 'GET' && url.includes('/v1/messages/batches')) {
          return Promise.resolve(
            jsonResponse(200, { data: [], has_more: false, first_id: null, last_id: null }),
          );
        }
        return scenario.respond();
      }) as typeof globalThis.fetch;

      const pool = must(
        createAiPoolFromKeys({
          key1: KEY_1,
          key2: KEY_2,
          fetch: fakeFetch,
          sleep: () => Promise.resolve(),
          now: () => NOW,
        }),
        'pool',
      );

      const err = await rejectionOf(pool.sendBatch([sampleItem('t1')], { costMicroUsd: 500 }));
      expect(err, scenario.name).toBeInstanceOf(ProviderError);
      expect((err as ProviderError).status, scenario.name).toBe(scenario.expectedStatus);
      // Key 2 must NEVER be called.
      expect(callsByKey[KEY_2], scenario.name).toBe(0);
      expect(pool.isResting(1, NOW), scenario.name).toBe(false);
    }
  });

  it('after a timeout, looks up the batch by custom IDs under the same key first without touching key 2', async () => {
    const calls: { key: string; method: string; url: string }[] = [];
    const fakeFetch = ((input: unknown, init?: RequestInit) => {
      const key = authHeaderKey(init);
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      const method = init?.method ?? 'GET';
      calls.push({ key, method, url });
      if (method === 'POST' && url.endsWith('/v1/messages/batches')) {
        return Promise.reject(new TypeError('socket hang up'));
      }
      if (method === 'GET' && url.includes('/v1/messages/batches?')) {
        return Promise.resolve(
          jsonResponse(200, {
            data: [batchEndedBody('msgbatch_recovered', 1)],
            has_more: false,
            first_id: 'msgbatch_recovered',
            last_id: 'msgbatch_recovered',
          }),
        );
      }
      if (method === 'GET' && url.endsWith('/v1/messages/batches/msgbatch_recovered')) {
        return Promise.resolve(jsonResponse(200, batchEndedBody('msgbatch_recovered', 1)));
      }
      if (method === 'GET' && url.endsWith('/v1/messages/batches/msgbatch_recovered/results')) {
        return Promise.resolve(
          new Response(`${batchResultLine('cid_recover')}\n`, {
            status: 200,
            headers: { 'content-type': 'application/x-jsonl' },
          }),
        );
      }
      throw new Error(`Unexpected call: ${method} ${url}`);
    }) as typeof globalThis.fetch;

    const pool = must(
      createAiPoolFromKeys({
        key1: KEY_1,
        key2: KEY_2,
        fetch: fakeFetch,
        sleep: () => Promise.resolve(),
        now: () => NOW,
      }),
      'pool',
    );

    const res = await pool.sendBatch([sampleItem('cid_recover')], { costMicroUsd: 500 });
    expect(res).toEqual({ batchId: 'msgbatch_recovered', key: 1 });
    expect(calls.every((c) => c.key === KEY_1)).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('rests a 401/403 key, emits an immediate auth alert without leaking the key, and switches to key 2', async () => {
    const alerts: PoolAlert[] = [];
    const rested: KeyRestState[] = [];
    const fakeFetch = ((_input: unknown, init?: RequestInit) => {
      const key = authHeaderKey(init);
      if (key === KEY_1) {
        return Promise.resolve(
          jsonResponse(401, {
            type: 'error',
            error: { type: 'authentication_error', message: `invalid key ${KEY_1}` },
          }),
        );
      }
      return Promise.resolve(jsonResponse(200, batchCreatedBody('msgbatch_after_401')));
    }) as typeof globalThis.fetch;

    const pool = must(
      createAiPoolFromKeys({
        key1: KEY_1,
        key2: KEY_2,
        fetch: fakeFetch,
        now: () => NOW,
        onAlert: (a) => {
          alerts.push(a);
        },
        onKeyRest: (s) => {
          rested.push(s);
        },
      }),
      'pool',
    );

    const res = await pool.sendBatch([sampleItem('a1')], { costMicroUsd: 100 });
    expect(res).toEqual({ batchId: 'msgbatch_after_401', key: 2 });
    expect(rested).toEqual([
      {
        key: 1,
        at: NOW.toISOString(),
        reason: 'auth_error',
        next_try: nextDailyRun(NOW).toISOString(),
      },
    ]);
    expect(alerts).toContainEqual({ kind: 'key_auth_error', key: 1, reason: 'http_401' });
    expect(JSON.stringify(alerts)).not.toContain(KEY_1);
    expect(JSON.stringify(alerts)).not.toContain(KEY_2);
  });

  it('looks up batches across both keys, lists both keys, and returns 404 when unknown to all keys', async () => {
    const makeStub = (ownedBatchId: string): AiClient => ({
      createMessage: () => Promise.reject(new Error('unused')),
      createBatch: () => Promise.resolve({ batchId: ownedBatchId }),
      retrieveBatch: (batchId) => {
        if (batchId !== ownedBatchId) {
          return Promise.reject(new ProviderError(404, false, 'not_found_error'));
        }
        return Promise.resolve<AiBatchInfo>({
          batchId,
          status: 'ended',
          createdAt: NOW.toISOString(),
          endedAt: NOW.toISOString(),
          requestCount: 1,
        });
      },
      async *batchResults(batchId): AsyncIterable<AiBatchResult> {
        if (batchId !== ownedBatchId) {
          throw new ProviderError(404, false, 'not_found_error');
        }
        await Promise.resolve();
        const outcome: AiOutcome = {
          kind: 'end_turn',
          blocks: [{ text: '{}', citedTexts: [] }],
          usage: {
            inputTokens: 10,
            outputTokens: 5,
            cacheWrite5mTokens: 0,
            cacheWrite1hTokens: 0,
            cacheReadTokens: 0,
          },
        };
        yield { customId: `c_${batchId}`, type: 'succeeded', outcome };
      },
      listBatches: () =>
        Promise.resolve([
          {
            batchId: ownedBatchId,
            status: 'ended',
            createdAt: NOW.toISOString(),
            endedAt: NOW.toISOString(),
            requestCount: 1,
          },
        ]),
      countTokens: () => Promise.resolve({ inputTokens: 10 }),
    });

    const pool = createAiPool({
      slots: [
        { slot: 1, client: makeStub('msgbatch_from_1') },
        { slot: 2, client: makeStub('msgbatch_from_2') },
      ],
    });

    expect((await pool.retrieveBatch('msgbatch_from_1')).batchId).toBe('msgbatch_from_1');
    expect(pool.slotOfBatch('msgbatch_from_1')).toBe(1);

    expect((await pool.retrieveBatch('msgbatch_from_2')).batchId).toBe('msgbatch_from_2');
    expect(pool.slotOfBatch('msgbatch_from_2')).toBe(2);

    const results2: AiBatchResult[] = [];
    for await (const r of pool.batchResults('msgbatch_from_2')) results2.push(r);
    expect(results2.map((r) => r.customId)).toEqual(['c_msgbatch_from_2']);

    const unknownErr = await rejectionOf(pool.retrieveBatch('msgbatch_unknown'));
    expect(isNotFoundError(unknownErr)).toBe(true);

    const listed = await pool.listBatches({ limit: 50 });
    expect(listed.map((b) => b.batchId).sort()).toEqual(['msgbatch_from_1', 'msgbatch_from_2']);
  });

  it('throws AllKeysExhaustedError and alerts once when both keys are empty', async () => {
    const alerts: PoolAlert[] = [];
    const pool = must(
      createAiPoolFromKeys({
        key1: KEY_1,
        key2: KEY_2,
        key1BudgetMicroUsd: 100,
        key2BudgetMicroUsd: 100,
        fetch: () => Promise.reject(new Error('must not call fetch')),
        now: () => NOW,
        onAlert: (a) => {
          alerts.push(a);
        },
      }),
      'pool',
    );

    const err1 = await rejectionOf(pool.sendBatch([sampleItem('x1')], { costMicroUsd: 500 }));
    const err2 = await rejectionOf(pool.sendBatch([sampleItem('x2')], { costMicroUsd: 500 }));
    expect(err1).toBeInstanceOf(AllKeysExhaustedError);
    expect(err2).toBeInstanceOf(AllKeysExhaustedError);
    expect(alerts).toEqual([{ kind: 'all_keys_exhausted', reason: 'budget' }]);
  });

  it('legacy ledger entries without key count toward key 1', () => {
    const legacy: LedgerObject = LedgerObjectSchema.parse({
      run_id: 'legacy-run-1',
      workflow: 'ai-submit',
      created_at: NOW.toISOString(),
      entries: [
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000001',
          custom_id: 'legacy1',
          batch_id: 'msgbatch_old_1',
          micro_usd: 1_500,
          line: 'pages',
        },
        {
          kind: 'settle',
          reservation_id: '01900000-0000-7000-8000-000000000001',
          micro_usd: 400,
          input_tokens: 100,
          output_tokens: 20,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
          line: 'pages',
        },
        {
          kind: 'reserve',
          reservation_id: '01900000-0000-7000-8000-000000000002',
          custom_id: 'legacy2',
          batch_id: 'msgbatch_old_2',
          micro_usd: 900,
          line: 'pages',
        },
      ],
    });

    expect(entryKey(must(legacy.entries[0]))).toBe(1);
    expect(keyMonthState([legacy], 1)).toEqual({ settledMicroUsd: 400, reservedMicroUsd: 900 });
    expect(keyMonthState([legacy], 2)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 0 });

    // Key 2 entries count only toward key 2.
    const session = new LedgerSession({
      runId: 'key2-run',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd: 100_000,
      state: { settledMicroUsd: 400, reservedMicroUsd: 900 },
      labelsCapMicroUsd: null,
      labelsState: { settledMicroUsd: 0, reservedMicroUsd: 0 },
      newId: () => '01900000-0000-7000-8000-000000000003',
    });
    const res = session.reserve('k2item', 700, 'pages', undefined, 2);
    expect(res.ok).toBe(true);
    const obj2 = must(session.toObject());
    expect(keyMonthState([legacy, obj2], 1)).toEqual({
      settledMicroUsd: 400,
      reservedMicroUsd: 900,
    });
    expect(keyMonthState([legacy, obj2], 2)).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 700 });
  });

  it('recovers an in-progress batch on the same key after a timeout by request count and send window', async () => {
    let k2Calls = 0;
    const emptyBatchResults = (): AsyncIterable<AiBatchResult> => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ done: true as const, value: undefined }),
      }),
    });
    const k1: AiClient = {
      createMessage: () => Promise.reject(new Error('unused')),
      createBatch: () => Promise.reject(new ProviderError(null, true, 'timeout')),
      retrieveBatch: () => Promise.reject(new ProviderError(404, false, 'not_found_error')),
      batchResults: emptyBatchResults,
      listBatches: () =>
        Promise.resolve([
          {
            batchId: 'msgbatch_inprog_1',
            status: 'in_progress',
            requestCount: 2,
            createdAt: NOW.toISOString(),
            endedAt: null,
          },
        ]),
      countTokens: () => Promise.resolve({ inputTokens: 10 }),
    };
    const k2: AiClient = {
      createMessage: () => Promise.reject(new Error('unused')),
      createBatch: () => {
        k2Calls += 1;
        return Promise.resolve({ batchId: 'msgbatch_k2_1' });
      },
      retrieveBatch: () => Promise.reject(new ProviderError(404, false, 'not_found_error')),
      batchResults: emptyBatchResults,
      listBatches: () => Promise.resolve([]),
      countTokens: () => Promise.resolve({ inputTokens: 10 }),
    };

    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => NOW,
    });

    const sent = await pool.sendBatch([sampleItem('a1'), sampleItem('a2')], { costMicroUsd: 100 });
    expect(sent).toEqual({ batchId: 'msgbatch_inprog_1', key: 1 });
    expect(k2Calls).toBe(0);
    expect(pool.slotOfBatch('msgbatch_inprog_1')).toBe(1);
  });

  it('surfaces key 1 auth refusal (401) over key 2 404 in retrieveBatch and batchResults and emits onAlert', async () => {
    const alerts: PoolAlert[] = [];
    const rejectingBatchResults = (err: Error): AsyncIterable<AiBatchResult> => ({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(err),
      }),
    });
    const k1: AiClient = {
      createMessage: () => Promise.reject(new Error('unused')),
      createBatch: () => Promise.reject(new Error('unused')),
      retrieveBatch: () => Promise.reject(new ProviderError(401, false, 'authentication_error')),
      batchResults: () =>
        rejectingBatchResults(new ProviderError(401, false, 'authentication_error')),
      listBatches: () => Promise.reject(new ProviderError(401, false, 'authentication_error')),
      countTokens: () => Promise.resolve({ inputTokens: 10 }),
    };
    const k2: AiClient = {
      createMessage: () => Promise.reject(new Error('unused')),
      createBatch: () => Promise.reject(new Error('unused')),
      retrieveBatch: () => Promise.reject(new ProviderError(404, false, 'not_found_error')),
      batchResults: () => rejectingBatchResults(new ProviderError(404, false, 'not_found_error')),
      listBatches: () => Promise.resolve([]),
      countTokens: () => Promise.resolve({ inputTokens: 10 }),
    };

    const pool = createAiPool({
      slots: [
        { slot: 1, client: k1 },
        { slot: 2, client: k2 },
      ],
      now: () => NOW,
      onAlert: (alert) => {
        alerts.push(alert);
      },
    });

    await expect(pool.retrieveBatch('msgbatch_missing')).rejects.toMatchObject({
      status: 401,
      errorType: 'authentication_error',
    });
    const drain = async () => {
      const seen: AiBatchResult[] = [];
      for await (const item of pool.batchResults('msgbatch_missing')) {
        seen.push(item);
      }
      return seen;
    };
    await expect(drain()).rejects.toMatchObject({
      status: 401,
      errorType: 'authentication_error',
    });
    expect(alerts).toEqual([{ kind: 'key_auth_error', key: 1, reason: 'http_401' }]);
  });
});

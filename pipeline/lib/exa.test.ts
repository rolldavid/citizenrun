import { ExaError, createExaClient } from '@citizenrun/ai';
import type { ExaClient, ExaSearchRequest, ExaSearchResponse } from '@citizenrun/ai';
import { describe, expect, it, vi } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { bucketKeys } from './bucket.ts';
import {
  EXA_CACHE_HIT_TTL_MS,
  EXA_CACHE_MISS_TTL_MS,
  EXA_MIN_REQUEST_SPACING_MS,
  ExaCacheEntrySchema,
  ExaLedgerSchema,
  ExaRunAuditSchema,
  ExaStoppedSchema,
  createPipelineExa,
  detectSoft200BotChallenge,
  verifyExaHtmlNotBotBlocked,
} from './exa.ts';

function fakeClient(
  handler: (req: ExaSearchRequest) => Promise<ExaSearchResponse>,
): ExaClient & { calls: ExaSearchRequest[] } {
  const calls: ExaSearchRequest[] = [];
  let open = false;
  let reason: string | null = null;
  return {
    calls,
    async search(req) {
      calls.push(req);
      try {
        return await handler(req);
      } catch (err) {
        if (err instanceof ExaError && err.trippedCircuit) {
          open = true;
          reason = err.code;
        }
        throw err;
      }
    },
    getContents() {
      return Promise.reject(new Error('not used'));
    },
    circuitState() {
      return { open, reason, consecutiveFailures: open ? 1 : 0 };
    },
    resetCircuit() {
      open = false;
      reason = null;
    },
  };
}

const BASE_ENV = {
  EXA_API_KEY: 'fixture-exa-key-1',
  EXA_MAX_REQUESTS_PER_RUN: 50,
  EXA_MAX_DOLLARS_PER_RUN: 0.75,
  EXA_DAILY_BUDGET_USD: 1,
  EXA_MONTHLY_BUDGET_USD: 5,
};

describe('createPipelineExa', () => {
  it('makes 0 HTTP calls in --dry-run mode even when EXA_API_KEY is unset and writes nothing to R2', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const exa = createPipelineExa({
      bucket,
      env: { ...BASE_ENV, EXA_API_KEY: undefined },
      log,
      runId: 'run-dry-1',
      dryRun: true,
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    });

    const res = await exa.search({ query: 'City of Fixture NC official site', type: 'lite' });
    expect(res).toMatchObject({
      ok: true,
      cached: false,
      dryRun: true,
      costMicroUsd: 0,
      estimatedMicroUsd: 4_000,
      results: [],
    });
    expect(exa.stats()).toMatchObject({
      liveRequests: 0,
      dryRunPlanned: 1,
      estimatedDryRunMicroUsd: 4_000,
    });
    await exa.flushAudit();
    expect(bucket.keys()).toEqual([]);
  });

  it('caches hits for 30 days and empty misses for 14 days, returning costMicroUsd:0 on cache hit', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    let currentTime = Date.parse('2026-12-30T10:00:00.000Z');
    const client = fakeClient((req) =>
      Promise.resolve({
        requestId: 'req-1',
        results: req.query.includes('empty')
          ? []
          : [
              {
                id: 'r-1',
                url: 'https://www.fixture-city.gov/',
                title: 'City of Fixture',
                publishedDate: null,
                author: null,
                score: 0.99,
                text: null,
                highlights: [],
              },
            ],
        costMicroUsd: 4_000,
        costEstimated: false,
        status: 200,
      }),
    );

    const exa = createPipelineExa({
      bucket,
      env: BASE_ENV,
      log,
      runId: 'run-cache-1',
      dryRun: false,
      client,
      now: () => new Date(currentTime),
      sleep: () => Promise.resolve(),
    });

    // First call hits live API and caches with 30d TTL.
    const first = await exa.search({ query: 'City of Fixture NC', type: 'lite' });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.cached).toBe(false);
    expect(first.costMicroUsd).toBe(4_000);
    expect(client.calls).toHaveLength(1);

    const cacheHitEntry = await bucket.getJson(
      bucketKeys.exaCache(first.queryHash),
      ExaCacheEntrySchema,
    );
    expect(cacheHitEntry).not.toBeNull();
    expect(
      Date.parse(cacheHitEntry?.expires_at ?? '') - Date.parse(cacheHitEntry?.fetched_at ?? ''),
    ).toBe(EXA_CACHE_HIT_TTL_MS);

    // Second identical call returns cache hit with 0 cost and 0 additional API calls.
    currentTime += 60_000;
    const second = await exa.search({ query: '  City of Fixture NC  ', type: 'lite' });
    expect(second).toMatchObject({
      ok: true,
      cached: true,
      costMicroUsd: 0,
    });
    expect(client.calls).toHaveLength(1);

    // Empty miss caches with 14d TTL.
    const miss = await exa.search({ query: 'empty fixture query', type: 'lite' });
    expect(miss.ok).toBe(true);
    const cacheMissEntry = await bucket.getJson(
      bucketKeys.exaCache(miss.queryHash),
      ExaCacheEntrySchema,
    );
    expect(
      Date.parse(cacheMissEntry?.expires_at ?? '') - Date.parse(cacheMissEntry?.fetched_at ?? ''),
    ).toBe(EXA_CACHE_MISS_TTL_MS);

    // After 15 days, empty miss expires and re-fetches, while 30d hit is still warm.
    currentTime += 15 * 24 * 60 * 60 * 1000;
    const stillWarm = await exa.search({ query: 'City of Fixture NC', type: 'lite' });
    expect(stillWarm).toMatchObject({ ok: true, cached: true, costMicroUsd: 0 });
    expect(client.calls).toHaveLength(2);

    const refetchedMiss = await exa.search({ query: 'empty fixture query', type: 'lite' });
    expect(refetchedMiss).toMatchObject({ ok: true, cached: false, costMicroUsd: 4_000 });
    expect(client.calls).toHaveLength(3);
  });

  it('reserves before send, settles after response, enforces <=5 QPS spacing, and writes run audit', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    let nowMs = Date.parse('2026-12-30T10:00:00.000Z');
    const slept: number[] = [];
    let observedReservedDuringCall = 0;

    const client = fakeClient(async () => {
      const ledgerDuring = await bucket.getJson(bucketKeys.exaLedger('2026-12'), ExaLedgerSchema);
      observedReservedDuringCall = ledgerDuring?.reserved_micro_usd ?? 0;
      return {
        requestId: 'req-ledger-1',
        results: [],
        costMicroUsd: 3_500,
        costEstimated: false,
        status: 200,
      };
    });

    const exa = createPipelineExa({
      bucket,
      env: BASE_ENV,
      log,
      runId: 'run-ledger-1',
      dryRun: false,
      client,
      now: () => new Date(nowMs),
      sleep: (ms) => {
        slept.push(ms);
        nowMs += ms;
        return Promise.resolve();
      },
    });

    const r1 = await exa.search({ query: 'q1', type: 'lite' });
    expect(r1).toMatchObject({ ok: true, costMicroUsd: 3_500 });
    expect(observedReservedDuringCall).toBe(4_000);

    // Second call 50ms later must sleep 150ms to maintain <= 5 QPS (200ms spacing).
    nowMs += 50;
    const r2 = await exa.search({ query: 'q2', type: 'lite' });
    expect(r2).toMatchObject({ ok: true, costMicroUsd: 3_500 });
    expect(slept).toEqual([EXA_MIN_REQUEST_SPACING_MS - 50]);

    const ledger = await bucket.getJson(bucketKeys.exaLedger('2026-12'), ExaLedgerSchema);
    expect(ledger).toMatchObject({
      month: '2026-12',
      total_requests: 2,
      total_micro_usd: 7_000,
      reserved_micro_usd: 0,
      by_day: {
        '2026-12-30': { requests: 2, micro_usd: 7_000, reserved_micro_usd: 0 },
      },
    });

    const audit = await bucket.getJson(
      bucketKeys.exaRun('2026-12', 'run-ledger-1'),
      ExaRunAuditSchema,
    );
    expect(audit).toMatchObject({
      run_id: 'run-ledger-1',
      live_requests: 2,
      spent_micro_usd: 7_000,
    });
    expect(audit?.entries).toHaveLength(2);

    // Zero API key leaks in logs.
    expect(lines.map((l) => l.raw).join('\n')).not.toContain('fixture-exa-key-1');
  });

  it('enforces per-run request cap, daily cap, monthly cap (writing stop-file), and HTTP 402 stop-file', async () => {
    // 1. Per-run request cap
    {
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      const client = fakeClient(() =>
        Promise.resolve({
          requestId: null,
          results: [],
          costMicroUsd: 4_000,
          costEstimated: false,
          status: 200,
        }),
      );
      const exa = createPipelineExa({
        bucket,
        env: { ...BASE_ENV, EXA_MAX_REQUESTS_PER_RUN: 1 },
        log,
        runId: 'run-cap-1',
        dryRun: false,
        client,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
        sleep: () => Promise.resolve(),
      });
      expect((await exa.search({ query: 'one', type: 'lite' })).ok).toBe(true);
      expect(await exa.search({ query: 'two', type: 'lite' })).toMatchObject({
        ok: false,
        blocked: true,
        reason: 'run_request_cap',
      });
      expect(client.calls).toHaveLength(1);
    }

    // 2. Daily budget cap
    {
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      await bucket.putJson(
        bucketKeys.exaLedger('2026-12'),
        {
          month: '2026-12',
          total_requests: 200,
          total_micro_usd: 998_000,
          reserved_micro_usd: 0,
          by_day: { '2026-12-30': { requests: 200, micro_usd: 998_000, reserved_micro_usd: 0 } },
          updated_at: '2026-12-30T09:00:00.000Z',
        },
        ExaLedgerSchema,
      );
      const client = fakeClient(() => Promise.reject(new Error('should not call')));
      const exa = createPipelineExa({
        bucket,
        env: BASE_ENV,
        log,
        runId: 'run-day-cap',
        dryRun: false,
        client,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      });
      expect(await exa.search({ query: 'over daily', type: 'lite' })).toMatchObject({
        ok: false,
        blocked: true,
        reason: 'daily_budget_exhausted',
      });
      expect(client.calls).toHaveLength(0);
    }

    // 3. Monthly budget cap writes stop-file
    {
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      await bucket.putJson(
        bucketKeys.exaLedger('2026-12'),
        {
          month: '2026-12',
          total_requests: 999,
          total_micro_usd: 4_998_000,
          reserved_micro_usd: 0,
          by_day: {},
          updated_at: '2026-12-29T09:00:00.000Z',
        },
        ExaLedgerSchema,
      );
      const client = fakeClient(() => Promise.reject(new Error('should not call')));
      const exa = createPipelineExa({
        bucket,
        env: BASE_ENV,
        log,
        runId: 'run-month-cap',
        dryRun: false,
        client,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      });
      expect(await exa.search({ query: 'over monthly', type: 'lite' })).toMatchObject({
        ok: false,
        blocked: true,
        reason: 'monthly_budget_exhausted',
      });
      const stopFile = await bucket.getJson(bucketKeys.exaStopped('2026-12'), ExaStoppedSchema);
      expect(stopFile).toMatchObject({
        month: '2026-12',
        reason: 'monthly_budget_exhausted',
        run_id: 'run-month-cap',
      });

      // Subsequent run sees stop-file immediately.
      const exa2 = createPipelineExa({
        bucket,
        env: BASE_ENV,
        log,
        runId: 'run-month-cap-2',
        dryRun: false,
        client,
        now: () => new Date('2026-12-30T11:00:00.000Z'),
      });
      expect(await exa2.search({ query: 'blocked by stop file', type: 'lite' })).toMatchObject({
        ok: false,
        blocked: true,
        reason: 'stopped_file',
      });
    }

    // 4. HTTP 402 trips circuit AND writes stop-file
    {
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      const fakeFetch = vi.fn<typeof globalThis.fetch>(() =>
        Promise.resolve(new Response(JSON.stringify({ error: 'no credits' }), { status: 402 })),
      );
      const client = createExaClient({ apiKey: 'fixture-exa-key-402', fetch: fakeFetch });
      const exa = createPipelineExa({
        bucket,
        env: BASE_ENV,
        log,
        runId: 'run-402',
        dryRun: false,
        client,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      });
      expect(await exa.search({ query: 'triggers 402', type: 'auto' })).toMatchObject({
        ok: false,
        blocked: true,
        reason: 'billing_exhausted',
      });
      const stopFile = await bucket.getJson(bucketKeys.exaStopped('2026-12'), ExaStoppedSchema);
      expect(stopFile).toMatchObject({ month: '2026-12', reason: 'http_402', run_id: 'run-402' });
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    }
  });

  it('enforces the held-address-first hard gate (refuses paid Exa search until every held address is read)', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const client = fakeClient(() =>
      Promise.resolve({
        requestId: 'req-after-read',
        results: [],
        costMicroUsd: 4_000,
        costEstimated: false,
        status: 200,
      }),
    );

    const exa = createPipelineExa({
      bucket,
      env: BASE_ENV,
      log,
      runId: 'run-held-gate',
      dryRun: false,
      client,
      heldAddressLookup: (key) =>
        key === 'census:194726' ? ['https://www.charlottenc.gov/City-Council'] : [],
      now: () => new Date('2026-12-30T10:00:00.000Z'),
      sleep: () => Promise.resolve(),
    });

    // Unread held URL from explicit heldUrls refuses search with 0 API calls and $0 spend.
    const blockedDirect = await exa.search(
      { query: 'City of Fixture council', type: 'lite' },
      { heldUrls: ['https://www.fixture.gov/council/'], readUrls: [] },
    );
    expect(blockedDirect).toMatchObject({
      ok: false,
      blocked: true,
      reason: 'held_address_unread',
      costMicroUsd: 0,
    });

    // Unread held URL from registry lookup via unitKey also refuses search.
    const blockedLookup = await exa.search(
      { query: 'Charlotte NC city council', type: 'lite' },
      { unitKey: 'census:194726', readUrls: [] },
    );
    expect(blockedLookup).toMatchObject({
      ok: false,
      blocked: true,
      reason: 'held_address_unread',
      costMicroUsd: 0,
    });
    expect(client.calls).toHaveLength(0);

    // Once the held URL has been read, paid search is allowed.
    const allowed = await exa.search(
      { query: 'Charlotte NC city council', type: 'lite' },
      { unitKey: 'census:194726', readUrls: ['https://www.charlottenc.gov/City-Council/'] },
    );
    expect(allowed.ok).toBe(true);
    expect(client.calls).toHaveLength(1);
  });

  it('enforces the soft-200 bot-challenge guard and never accepts or re-pays for a bot-blocked host', async () => {
    const samples = [
      '<html><head><title>Just a moment...</title></head><body></body></html>',
      '<html><body>Client Challenge required</body></html>',
      '<div id="cf-browser-verification">Checking...</div>',
      '<h1>Access Denied</h1><p>Reference #18.abc</p>',
      '<p>Checking your browser before accessing this site.</p>',
      '<title>Verify you are human</title>',
    ];
    for (const html of samples) {
      expect(detectSoft200BotChallenge(html)).not.toBeNull();
    }
    expect(
      detectSoft200BotChallenge('<html><body><h1>City Council Members</h1></body></html>'),
    ).toBeNull();

    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const client = fakeClient(() => Promise.reject(new Error('must not pay for bot-blocked host')));
    const exa = createPipelineExa({
      bucket,
      env: BASE_ENV,
      log,
      runId: 'run-soft-200',
      dryRun: false,
      client,
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    });

    // Even on HTTP 200, a Cloudflare/WAF interstitial marks the host bot-blocked.
    const check1 = verifyExaHtmlNotBotBlocked(
      'https://blocked-county.example.gov/officials',
      200,
      '<html><title>Just a moment...</title></html>',
      exa,
    );
    expect(check1).toMatchObject({
      ok: false,
      reason: 'bot_blocked',
      host: 'blocked-county.example.gov',
    });
    expect(exa.isBotBlockedHost('blocked-county.example.gov')).toBe(true);
    expect(exa.botBlockedHosts()).toEqual(['blocked-county.example.gov']);

    // Subsequent verification on the same host is immediately rejected even if clean HTML is passed.
    const check2 = verifyExaHtmlNotBotBlocked(
      'https://blocked-county.example.gov/other-page',
      200,
      '<html><body>Clean page</body></html>',
      exa,
    );
    expect(check2).toMatchObject({ ok: false, reason: 'bot_blocked' });

    // Paid Exa search targeting the bot-blocked host is refused with 0 API calls.
    const refused = await exa.search(
      {
        query: 'Blocked County elected officials',
        type: 'auto',
        includeDomains: ['blocked-county.example.gov'],
      },
      { targetHost: 'blocked-county.example.gov' },
    );
    expect(refused).toMatchObject({
      ok: false,
      blocked: true,
      reason: 'bot_blocked_host',
      costMicroUsd: 0,
    });
    expect(client.calls).toHaveLength(0);
  });
});

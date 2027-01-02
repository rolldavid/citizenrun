import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { CONSECUTIVE_REFUSAL_STOP_THRESHOLD } from '../lib/fetch/fetcher.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Handler, Scripted } from '../lib/fetch/test-fakes.ts';
import {
  FinanceAllSkippedError,
  ensureSummaryEdition,
  isAllSkippedFinanceCounts,
} from '../sources/finance/common.ts';
import { emptySummaryCounts } from '../sources/finance/types.ts';
import type { FinanceSummaryCounts } from '../sources/finance/types.ts';
import { evaluateFinanceAllSkippedAlarm } from './s07-money.ts';
import {
  RESULTS_ZERO_PLACED_CONTEST_THRESHOLD,
  evaluateResultsExportChecksForSilentZeroPlaced,
  evaluateResultsZeroPlacedAlarm,
} from './s07-results.ts';
import {
  attachMeasuredDirectoryBytes,
  countsOf,
  fetchBody,
  withDirectoryFetchBytes,
} from '../sources/state-local-rosters/types.ts';
import {
  SUBSTANTIAL_EMPTY_PAGE_BYTES,
  buildNonOkDirectoryReadLogFields,
  collectNightlyFunnelDirectories,
  detectSilentEmptyDirectoryRead,
} from './s09-local.ts';
import type { RunContext } from '../lib/runner.ts';

afterEach(async () => {
  await removeStateDirs();
});

describe('silent-empty green-job alarms', () => {
  it('stops a host for the rest of the run after five consecutive refusals following an earlier 200', async () => {
    let sent = 0;
    const statuses = [200, 403, 403, 403, 403, 403, 200];
    const handler: Handler = (_req, url): Scripted => {
      if (url.pathname === '/robots.txt') {
        return robotsAnswer(url, {});
      }
      const status = statuses[sent] ?? 403;
      sent += 1;
      return {
        status,
        headers: { 'content-type': 'text/html' },
        body: status === 200 ? '<html>ok</html>' : 'forbidden',
      };
    };

    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({ log, handler });

    // First request succeeds so `first_request_403` does not apply to subsequent 403s.
    const first = await fetcher.fetch({
      url: 'https://fixture-school-host.example/page-0',
      class: 'crawl',
      state: 'TX',
    });
    expect(first.kind).toBe('ok');

    // Five consecutive plain 403 refusals end this host for the rest of the run.
    for (let i = 1; i <= CONSECUTIVE_REFUSAL_STOP_THRESHOLD; i += 1) {
      const res = await fetcher.fetch({
        url: `https://fixture-school-host.example/page-${String(i)}`,
        class: 'crawl',
        state: 'TX',
      });
      expect(res.kind).toBe('error');
      if (res.kind === 'error') {
        expect(res.status).toBe(403);
      }
    }

    // 7th request MUST NOT hit the network; it returns disallowed(blocked_host) immediately.
    const sentBeforeBlock = sent;
    const afterStop = await fetcher.fetch({
      url: 'https://fixture-school-host.example/page-6',
      class: 'crawl',
      state: 'TX',
    });
    expect(sent).toBe(sentBeforeBlock);
    expect(afterStop).toMatchObject({ kind: 'disallowed', reason: 'blocked_host' });
    expect(
      lines.some(
        (l) =>
          l.parsed.event === 'fetch.host_blocked' && l.parsed.reason === 'consecutive_refusals',
      ),
    ).toBe(true);
  });

  it('flags an active directory reader returning zero rows from a substantial fetched page as a silent-empty alarm', () => {
    const alarm = detectSilentEmptyDirectoryRead({
      kind: 'ok',
      directory: 'tx-counties',
      rows: [],
      counts: countsOf([], 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
      fetchedBytes: SUBSTANTIAL_EMPTY_PAGE_BYTES + 2048,
    });
    expect(alarm).toMatchObject({
      directory: 'tx-counties',
      fetchedBytes: SUBSTANTIAL_EMPTY_PAGE_BYTES + 2048,
    });

    // Small/empty response below threshold with 0 rows does NOT falsely trigger substantial-page alarm.
    expect(
      detectSilentEmptyDirectoryRead({
        kind: 'ok',
        directory: 'small-dir',
        rows: [],
        counts: countsOf([], 1, 0, 0),
        refused: [],
        failed: [],
        unreadLines: [],
        fetchedBytes: 120,
      }),
    ).toBeNull();

    // Non-seating candidate filing wrappers intentionally emit 0 officeholder rows.
    expect(
      detectSilentEmptyDirectoryRead({
        kind: 'ok',
        directory: 'mn-rice-town-candidates',
        rows: [],
        counts: countsOf([], 1, 0, 1),
        refused: [],
        failed: [],
        unreadLines: ['status:ok Rice County candidate story 2027-01-18: 5 contests'],
        fetchedBytes: 42_000,
      }),
    ).toBeNull();
  });

  it('flags a results reader that parses >50 contests and places 0 into canonical offices as a failing check', () => {
    const alarm = evaluateResultsZeroPlacedAlarm({
      sourceId: 'il-sbe',
      state: 'IL',
      contests: RESULTS_ZERO_PLACED_CONTEST_THRESHOLD + 25,
      placed: 0,
    });
    expect(alarm).toEqual({
      sourceId: 'il-sbe',
      state: 'IL',
      contests: 75,
      placed: 0,
    });

    // <= 50 contests or >= 1 placed contest is not a silent-zero-placed alarm.
    expect(
      evaluateResultsZeroPlacedAlarm({
        sourceId: 'small-reader',
        state: 'IL',
        contests: RESULTS_ZERO_PLACED_CONTEST_THRESHOLD,
        placed: 0,
      }),
    ).toBeNull();
    expect(
      evaluateResultsZeroPlacedAlarm({
        sourceId: 'working-reader',
        state: 'IL',
        contests: 200,
        placed: 12,
      }),
    ).toBeNull();

    // Flips an otherwise-green export check to failed with clear detail and preserves unplaced reasons.
    const checked = evaluateResultsExportChecksForSilentZeroPlaced('IL', [
      {
        name: 'results_export:IL:il-sbe',
        passed: true,
        detail: JSON.stringify({
          contests: 75,
          mapped: 0,
          reasons: {
            empty: 2,
            writeInOnly: 1,
            unresolved: 68,
            magnitude: 0,
            turnout: 4,
            sharedKey: 0,
          },
        }),
      },
      {
        name: 'results_export:IL:il-cook',
        passed: true,
        detail: JSON.stringify({ contests: 120, mapped: 118 }),
      },
    ]);
    expect(checked.alarms).toEqual([
      {
        sourceId: 'il-sbe',
        state: 'IL',
        contests: 75,
        placed: 0,
        reasons: {
          empty: 2,
          writeInOnly: 1,
          unresolved: 68,
          magnitude: 0,
          turnout: 4,
          sharedKey: 0,
        },
      },
    ]);
    expect(checked.checks[0]?.passed).toBe(false);
    expect(checked.checks[1]?.passed).toBe(true);
  });

  it('flags an all-skipped campaign-finance summary file as a failure alarm and refuses to write a blank edition', async () => {
    const counts: FinanceSummaryCounts = {
      ...emptySummaryCounts(),
      rowsRead: 420,
      rowsEmitted: 0,
      incompleteSkipped: 420,
    };
    expect(isAllSkippedFinanceCounts(counts)).toBe(true);
    expect(
      evaluateFinanceAllSkippedAlarm({
        state: 'GA',
        adapterId: 'ga-ethics-cf',
        counts,
      }),
    ).toEqual({
      state: 'GA',
      adapterId: 'ga-ethics-cf',
      rowsRead: 420,
      incompleteSkipped: 420,
    });

    // Non-zero emitted rows pass cleanly.
    expect(isAllSkippedFinanceCounts({ rowsRead: 420, rowsEmitted: 310 })).toBe(false);

    // ensureSummaryEdition throws FinanceAllSkippedError instead of silently publishing 0 balances.
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = {
      bucket,
      log,
      today: '2026-12-30',
      now: new Date('2026-12-30T12:00:00.000Z'),
      isCi: false,
      runId: 'test-run',
      fetcher: {} as RunContext['fetcher'],
    } as unknown as RunContext;

    await expect(
      ensureSummaryEdition({
        ctx,
        dataset: 'zz-ethics-cf',
        sourceUrl: 'https://finance.fixture.example/summary',
        fetchPayload: () =>
          Promise.resolve({
            sourceId: 'zz-ethics-cf',
            state: 'GA' as const,
            fetchedOn: '2026-12-30',
            balances: [],
            summaries: [],
            counts,
          }),
      }),
    ).rejects.toBeInstanceOf(FinanceAllSkippedError);
  });

  it('logs first-night non-ok reads, includes 0-row outcomes in funnel directories, and measures fetchedBytes via the shared fetch helper', async () => {
    const firstNightFields = buildNonOkDirectoryReadLogFields({
      state: 'WI',
      read: {
        kind: 'refused',
        directory: 'wi-sample-new-reader',
        url: 'https://example.invalid/list',
        status: 403,
      },
      outcome: 'refused',
      previousRows: 0,
      cachedRows: 0,
    });
    expect(firstNightFields).toEqual({
      state: 'WI',
      directory: 'wi-sample-new-reader',
      kind: 'refused',
      status: 403,
      outcome: 'refused',
      previousRows: 0,
      cachedRows: 0,
    });

    const funnelDirs = collectNightlyFunnelDirectories({
      telemetryDirectories: ['dir-with-rows'],
      judgeDirectories: [],
      rowDirectories: ['dir-with-rows'],
      outcomeDirectories: ['dir-with-rows', 'dir-zero-rows', 'dir-first-night-refused'],
    });
    expect([...funnelDirs].sort()).toEqual([
      'dir-first-night-refused',
      'dir-with-rows',
      'dir-zero-rows',
    ]);

    // Shared fetch helper + attachMeasuredDirectoryBytes automatically records fetchedBytes
    // so a 0-row reader that downloaded a substantial page triggers detectSilentEmptyDirectoryRead.
    const bucket = createMemoryBucket();
    const bigHtml = `<html><body>${'x'.repeat(SUBSTANTIAL_EMPTY_PAGE_BYTES + 512)}</body></html>`;
    const bigBytes = Buffer.from(bigHtml, 'utf8');
    await bucket.putBytes('cache/big', bigBytes, 'text/html');

    const stubCtx = {
      bucket,
      log: captureLogger().log,
      today: '2026-12-31',
      now: new Date('2026-12-31T03:17:00.000Z'),
      isCi: false,
      runId: 'test-bytes',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok' as const,
            status: 200,
            finalUrl: 'https://example.invalid/empty-list',
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: '0'.repeat(64),
            bytes: bigBytes.byteLength,
            cacheKey: 'cache/big',
          }),
        download: () => Promise.reject(new Error('unused')),
        stream: () => Promise.reject(new Error('unused')),
      },
    } as unknown as RunContext;

    const directMeasured = await withDirectoryFetchBytes(() =>
      fetchBody(stubCtx, 'https://example.invalid/empty-list', {
        class: 'adapter',
        maxBytes: 100_000,
        state: 'WI',
      }),
    );
    expect(directMeasured.fetchedBytes).toBe(bigBytes.byteLength);

    const wrappedRead = await attachMeasuredDirectoryBytes(stubCtx, async (trackedCtx) => {
      const res = await fetchBody(trackedCtx, 'https://example.invalid/empty-list', {
        class: 'adapter',
        maxBytes: 100_000,
        state: 'WI',
      });
      expect(res.kind).toBe('ok');
      return {
        kind: 'ok',
        directory: 'wi-empty-page-reader',
        rows: [],
        counts: countsOf([], 1, 0, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      };
    });
    expect(wrappedRead.kind).toBe('ok');
    if (wrappedRead.kind === 'ok') {
      expect(wrappedRead.fetchedBytes).toBe(bigBytes.byteLength);
    }
    expect(detectSilentEmptyDirectoryRead(wrappedRead)).toEqual({
      directory: 'wi-empty-page-reader',
      fetchedBytes: bigBytes.byteLength,
      documents: 1,
    });
  });
});

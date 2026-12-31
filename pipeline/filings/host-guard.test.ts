import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import { akApocRegistrations } from './adapters/ak-apoc-registrations/adapter.ts';
import { akElections } from './adapters/ak-elections/adapter.ts';
import { coSos } from './adapters/co-sos/adapter.ts';
import { coTracerCandidates } from './adapters/co-tracer-candidates/adapter.ts';
import { createKsSos } from './adapters/ks-sos/adapter.ts';
import { neSos } from './adapters/ne-sos/adapter.ts';
import { createNmSos } from './adapters/nm-sos/adapter.ts';
import { okSbe } from './adapters/ok-sbe/adapter.ts';
import { tnSos } from './adapters/tn-sos/adapter.ts';
import { wySos, wySosPrimaryElection } from './adapters/wy-sos/adapter.ts';
import { BrowserExportError } from '../lib/fetch/browser.ts';
import {
  assertHostAvailable,
  classifyFetchFailure,
  hostGuardState,
  isAccessStopReason,
  recordHostFailure,
} from './host-guard.ts';
import { FilingFetchError } from './types.ts';
import type { ParseContext } from './types.ts';

const EMPTY_PARSE: ParseContext = {
  state: 'ZZ',
  today: '2026-12-29',
  checkedAt: '2026-12-29T09:29:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

function stubFetcher(handler: (req: FetchRequest) => FetchResult): {
  fetcher: Fetcher;
  calls: string[];
} {
  const calls: string[] = [];
  const fetcher: Fetcher = {
    fetch(req) {
      calls.push(req.url);
      return Promise.resolve(handler(req));
    },
    download(req) {
      calls.push(req.url);
      return Promise.resolve(handler(req));
    },
    stream(req) {
      calls.push(req.url);
      const res = handler(req);
      return Promise.resolve(
        res.kind === 'ok' ? { kind: 'error', status: 500, reason: 'network' } : res,
      );
    },
  };
  return { fetcher, calls };
}

describe('filing host guard and failure classification', () => {
  it('strictly separates access stops (disallowed, challenge, HTTP 403) from temporary backoff (503/network)', () => {
    expect(classifyFetchFailure({ kind: 'disallowed', reason: 'blocked_host' })).toMatchObject({
      failureClass: 'access_stop',
      reason: 'disallowed',
    });
    expect(classifyFetchFailure({ kind: 'challenge', status: 403 })).toMatchObject({
      failureClass: 'access_stop',
      reason: 'challenge',
    });
    expect(
      classifyFetchFailure({ kind: 'error', status: 403, reason: 'http_status' }),
    ).toMatchObject({
      failureClass: 'access_stop',
      reason: 'disallowed',
      status: 403,
    });
    expect(
      classifyFetchFailure({ kind: 'error', status: 503, reason: 'http_status' }),
    ).toMatchObject({
      failureClass: 'temporary_backoff',
      reason: 'fetch_failed',
      status: 503,
    });
    expect(classifyFetchFailure({ kind: 'disallowed', reason: 'retry_later' })).toMatchObject({
      failureClass: 'temporary_backoff',
      reason: 'fetch_failed',
      status: null,
      detail: 'temporary_backoff:retry_later',
    });
    expect(
      classifyFetchFailure({ kind: 'error', status: 404, reason: 'http_status' }),
    ).toMatchObject({
      failureClass: 'source_moved',
      reason: 'fetch_failed',
      status: 404,
    });
    expect(isAccessStopReason('disallowed')).toBe(true);
    expect(isAccessStopReason('challenge')).toBe(true);
    expect(isAccessStopReason('fetch_failed')).toBe(false);
    expect(isAccessStopReason('parse_errors')).toBe(false);
  });

  it('WY 503 triggers per-host temporary backoff so wy-sos-primary-election fast-fails without hitting sos.wyo.gov again', async () => {
    const { fetcher, calls } = stubFetcher(() => ({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    }));
    const run = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher,
    };
    await expect(wySos.fetch({ run, parse: EMPTY_PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    expect(calls).toHaveLength(1);
    expect(hostGuardState(run, 'https://sos.wyo.gov/Elections/Default.aspx')).toMatchObject({
      failureClass: 'temporary_backoff',
      status: 503,
    });
    // Second WY adapter sharing sos.wyo.gov fast-fails with zero additional requests.
    await expect(
      wySosPrimaryElection.fetch({ run, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    expect(calls).toHaveLength(1);
  });

  it('AK HTTP 403 maps cleanly to an access stop (disallowed) and never retries into a loop', async () => {
    const { fetcher, calls } = stubFetcher(() => ({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    }));
    const run = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher,
    };
    await expect(
      akApocRegistrations.fetch({ run, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'disallowed',
    });
    expect(calls).toHaveLength(1);
    // Repeat call on the same host within the run fast-fails immediately with zero extra requests.
    await expect(
      akApocRegistrations.fetch({ run, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'disallowed',
    });
    expect(calls).toHaveLength(1);

    const ak2 = stubFetcher(() => ({ kind: 'error', status: 403, reason: 'http_status' }));
    const run2 = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher: ak2.fetcher,
    };
    await expect(
      akElections.fetch({ run: run2, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'disallowed',
    });
    expect(ak2.calls).toHaveLength(1);
  });

  it('CO and NE enabled adapters issue HTTP requests and classify upstream 403 as an access stop', async () => {
    const { fetcher, calls } = stubFetcher(() => ({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    }));
    const run = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher,
    };
    for (const adapter of [coSos, coTracerCandidates, neSos]) {
      await expect(
        adapter.fetch({ run, parse: EMPTY_PARSE, previous: null }),
      ).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
    }
    expect(calls.length).toBe(3);
  });

  it('KS and TN challenge stops record an access stop and block repeat host requests in the run', async () => {
    let ksOpens = 0;
    const ks = createKsSos({
      openSession() {
        ksOpens += 1;
        return Promise.reject(new BrowserExportError('challenge', 'waf challenge'));
      },
    });
    const run = filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' });
    await expect(ks.fetch({ run, parse: EMPTY_PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'challenge',
    });
    await expect(ks.fetch({ run, parse: EMPTY_PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'challenge',
    });
    expect(ksOpens).toBe(1);

    const tnStub = stubFetcher(() => ({ kind: 'challenge', status: 403 }));
    const tnRun = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher: tnStub.fetcher,
    };
    await expect(
      tnSos.fetch({ run: tnRun, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'challenge',
    });
    await expect(
      tnSos.fetch({ run: tnRun, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'challenge',
    });
    expect(tnStub.calls).toHaveLength(1);
  });

  it('NM and OK temporary fetch failures stay distinct from access stops', async () => {
    const nm = createNmSos({
      openSession() {
        return Promise.reject(new BrowserExportError('error', 'timeout'));
      },
    });
    const run = filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' });
    await expect(nm.fetch({ run, parse: EMPTY_PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });

    const okStub = stubFetcher(() => ({ kind: 'error', status: null, reason: 'timeout' }));
    const okRun = {
      ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-29T09:29:00.000Z' }),
      fetcher: okStub.fetcher,
    };
    await expect(
      okSbe.fetch({ run: okRun, parse: EMPTY_PARSE, previous: null }),
    ).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    // Timeout on one URL does not mark the host as an access_stop.
    expect(() => {
      assertHostAvailable(okRun, 'https://oklahoma.gov/elections/candidates/candidate-filing.html');
    }).not.toThrow();
    // Recording a 404 on one path does NOT block another path on the same host (CA official index fallback).
    const err = recordHostFailure(
      okRun,
      'https://www.sos.ca.gov/elections/upcoming-elections/old-page',
      {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      },
    );
    expect(err).toBeInstanceOf(FilingFetchError);
    expect(() => {
      assertHostAvailable(okRun, 'https://www.sos.ca.gov/elections/upcoming-elections');
    }).not.toThrow();
  });
});

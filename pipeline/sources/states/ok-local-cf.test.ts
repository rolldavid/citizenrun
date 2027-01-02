import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import {
  OK_LOCAL_PUBLIC_FILINGS_URL,
  OK_LOCAL_SEARCH_URL,
  OK_LOCAL_SOURCE_ID,
  SOURCE_IDS,
  parseOkLocalPublicFilings,
  readOkLocalFiledReports,
} from './ok-local-cf.ts';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const TODAY = '2026-12-26';

function mockContext(body: string | null) {
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(req, consume) {
      requests.push(req);
      if (body === null) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.from(body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'ok-local-unit' },
    now: NOW,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, requests };
}

describe('ok-local-cf summary reader', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([OK_LOCAL_SOURCE_ID]);
  });

  it('parses local summaries, deduplicates to newest reviewed filing, withholds negative cash, and strips PII', () => {
    const payload = {
      sessions: [
        {
          id: 'sess-old',
          filerName: 'Jordan Redbud',
          filerEmail: 'private.candidate@example.test',
          homeAddress: '742 Evergreen Terrace',
          committeeName: 'Jordan Redbud for City Council 2026',
          officeSought: 'Oklahoma City Council, Ward 4',
          county: 'Oklahoma City',
          reviewedAt: '2026-07-15T12:00:00.000Z',
          updatedAt: '2026-07-15T12:00:00.000Z',
          totalContributions: 12000.0,
          totalExpenditures: 4500.0,
          endingBalance: 7500.0,
        },
        {
          id: 'sess-new',
          filerName: 'Jordan Redbud',
          filerEmail: 'private.candidate@example.test',
          committeeName: 'Jordan Redbud for City Council 2026',
          officeSought: 'Oklahoma City Council, Ward 4',
          county: 'Oklahoma City',
          reviewedAt: '2026-10-20T18:30:00.000Z',
          updatedAt: '2026-10-20T18:30:00.000Z',
          totalContributions: 25000.5,
          totalExpenditures: 14000.25,
          endingBalance: 11000.25,
        },
        {
          id: 'sess-neg-cash',
          filerName: 'Morgan Chisholm',
          committeeName: 'Chisholm for Tulsa Mayor 2026',
          officeSought: 'Mayor of Tulsa',
          county: 'Tulsa',
          reviewedAt: '2026-10-18T10:00:00.000Z',
          totalContributions: 8000,
          totalExpenditures: 9500,
          endingBalance: -1500,
        },
        {
          id: 'sess-pii-name',
          filerName: 'leaked@example.test',
          committeeName: 'Contact 405-555-0199',
          officeSought: 'County Commissioner, District 2',
          county: 'Oklahoma',
          reviewedAt: '2026-10-15T10:00:00.000Z',
          totalContributions: 500,
          totalExpenditures: 100,
          endingBalance: 400,
        },
        {
          id: 'sess-neg-spent',
          filerName: 'Casey Sooner',
          committeeName: 'Sooner for School Board 2026',
          officeSought: 'School Board, District 1',
          county: 'Norman',
          reviewedAt: '2026-10-10T10:00:00.000Z',
          totalContributions: 1000,
          totalExpenditures: -50,
          endingBalance: 1050,
        },
      ],
    };

    const parsed = parseOkLocalPublicFilings(payload, TODAY);
    expect(parsed.rowsRead).toBe(5);
    expect(parsed.duplicatesDropped).toBe(1);
    expect(parsed.personalDataRejected).toBe(1);
    expect(parsed.incompleteSkipped).toBe(1);
    expect(parsed.summaries).toHaveLength(2);
    expect(parsed.reports).toHaveLength(2);

    const okc = parsed.summaries.find((s) => s.jurisdiction === 'Oklahoma City');
    expect(okc).toMatchObject({
      sessionId: 'sess-new',
      filerName: 'Jordan Redbud',
      district: '4',
      electionYear: 2026,
      raisedCents: 2_500_050,
      spentCents: 1_400_025,
      closingCashCents: 1_100_025,
    });

    const tulsa = parsed.summaries.find((s) => s.jurisdiction === 'Tulsa');
    expect(tulsa).toMatchObject({
      sessionId: 'sess-neg-cash',
      raisedCents: 800_000,
      spentCents: 950_000,
      closingCashCents: null,
    });

    const serialised = JSON.stringify(parsed);
    expect(serialised).not.toContain('private.candidate@example.test');
    expect(serialised).not.toContain('742 Evergreen Terrace');
    expect(serialised).not.toContain('405-555-0199');
    expect(looksPersonal(serialised)).toBe(false);
  });

  it('fetches the public list endpoint and filters by election cycle cleanly', async () => {
    const body = JSON.stringify({
      sessions: [
        {
          id: 'ok-2026-1',
          filerName: 'Avery Plains',
          committeeName: 'Plains for City Council 2026',
          officeSought: 'Oklahoma City Council, Ward 2',
          county: 'Oklahoma City',
          reviewedAt: '2026-11-01T12:00:00.000Z',
          totalContributions: 15000,
          totalExpenditures: 9000,
          endingBalance: 6000,
        },
        {
          id: 'ok-2022-1',
          filerName: 'Taylor Legacy',
          committeeName: 'Legacy for Council 2022',
          officeSought: 'Tulsa City Council, District 5',
          county: 'Tulsa',
          reviewedAt: '2022-10-15T12:00:00.000Z',
          totalContributions: 4000,
          totalExpenditures: 3500,
          endingBalance: 500,
        },
      ],
    });
    const { ctx, requests } = mockContext(body);
    const result = await readOkLocalFiledReports(ctx, { electionYears: [2026] });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(OK_LOCAL_PUBLIC_FILINGS_URL);
    expect(result?.reports).toHaveLength(1);
    expect(result?.reports[0]).toMatchObject({
      reportId: 'ok-2026-1',
      openingCashCents: null,
      raisedCents: 1_500_000,
      spentCents: 900_000,
      closingCashCents: 600_000,
      sourceUrl: OK_LOCAL_SEARCH_URL,
    });
  });
});

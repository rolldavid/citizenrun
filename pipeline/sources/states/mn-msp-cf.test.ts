import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import {
  MN_MSP_ELECTION_CYCLES_URL,
  MN_MSP_PORTAL_URL,
  MN_MSP_SOURCE_ID,
  SOURCE_IDS,
  mnMspCandidatesUrl,
  mnMspCashOnHandUrl,
  mnMspContributionsTotalUrl,
  mnMspExpendituresTotalUrl,
  parseMnMspCandidates,
  parseMnMspCycles,
  parseMnMspEffectiveDate,
  readMnMspFiledReports,
} from './mn-msp-cf.ts';

const NOW = new Date('2026-12-26T12:00:00.000Z');
const TODAY = '2026-12-26';

function mockContext(handler: (req: FetchRequest) => unknown) {
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(req, consume) {
      requests.push(req);
      const payload = handler(req);
      if (payload === null || payload === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.from(
        typeof payload === 'string' ? payload : JSON.stringify(payload),
        'utf8',
      );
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
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'mn-msp-unit' },
    now: NOW,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, requests };
}

describe('mn-msp-cf Minneapolis campaign finance summary reader', () => {
  it('declares registered source id and normalises MapLight narrow no-break space timestamps', () => {
    expect(SOURCE_IDS).toEqual([MN_MSP_SOURCE_ID]);
    expect(parseMnMspEffectiveDate('12/31/2025 6:00:00\u202FAM', TODAY)).toBe('2025-12-31');
    expect(parseMnMspEffectiveDate('2026-10-15T06:00:00', TODAY)).toBe('2026-10-15');
    expect(parseMnMspEffectiveDate('2028-01-01T00:00:00', TODAY)).toBeNull();
  });

  it('strips candidate address/contact fields and rejects personal-data values', () => {
    const cycles = parseMnMspCycles(
      [
        {
          electionCycleId: 6,
          name: '2025 Election',
          startDate: '2025-01-01T06:00:00',
          endDate: '2025-12-31T06:00:00',
          electionDate: '2025-11-04T06:00:00',
        },
      ],
      TODAY,
    );
    expect(cycles).toHaveLength(1);
    const cycle = cycles[0];
    expect(cycle).toBeDefined();
    if (cycle === undefined) return;

    const parsed = parseMnMspCandidates(
      [
        {
          fullName: 'Hennepin Synthetic',
          committeeId: 160,
          filerId: 60,
          officeSought: 'City Council',
          district: '8',
          address1: '1234 Private Lake St',
          email: 'hidden@example.test',
          phone: '612-555-0199',
        },
        {
          fullName: 'bad.email@example.test',
          committeeId: 161,
          filerId: 61,
          officeSought: 'Mayor',
          district: '',
        },
      ],
      cycle,
    );
    expect(parsed.candidates).toHaveLength(1);
    expect(parsed.personalDataRejected).toBe(1);
    expect(parsed.candidates[0]).toEqual({
      filerId: 60,
      committeeId: 160,
      fullName: 'Hennepin Synthetic',
      officeSought: 'City Council',
      district: '8',
      electionCycleId: 6,
      electionYear: 2025,
    });
    const text = JSON.stringify(parsed);
    expect(text).not.toContain('1234 Private Lake St');
    expect(text).not.toContain('hidden@example.test');
    expect(text).not.toContain('612-555-0199');
    expect(looksPersonal(text)).toBe(false);
  });

  it('reads summary totals and cash-on-hand end-to-end without requesting any transaction/donor endpoint', async () => {
    const { ctx, requests } = mockContext((req) => {
      if (req.url === MN_MSP_ELECTION_CYCLES_URL) {
        return [
          {
            electionCycleId: 6,
            name: '2025 Election',
            startDate: '2025-01-01T06:00:00',
            endDate: '2025-12-31T06:00:00',
            electionDate: '2025-11-04T06:00:00',
          },
        ];
      }
      if (req.url === mnMspCandidatesUrl(6)) {
        return [
          {
            fullName: 'Northstar Synthetic',
            committeeId: 160,
            filerId: 60,
            officeSought: 'Park & Recreation Board',
            district: '6',
            address1: 'Redacted',
          },
        ];
      }
      if (req.url === mnMspContributionsTotalUrl(60, 6)) {
        return { total: 36039.05 };
      }
      if (req.url === mnMspExpendituresTotalUrl(60, 6)) {
        return { total: 38212.55 };
      }
      if (req.url === mnMspCashOnHandUrl(60)) {
        return { effectiveDate: '12/31/2025 6:00:00\u202FAM', cashOnHand: 583.99 };
      }
      return null;
    });

    const result = await readMnMspFiledReports(ctx, { electionYears: [2026] });
    expect(result).not.toBeNull();
    expect(result?.reports).toHaveLength(1);
    expect(result?.reports[0]).toMatchObject({
      filerId: 'mn-msp:60',
      reportId: 'mn-msp:6:60',
      periodFrom: '2025-01-01',
      periodTo: '2025-12-31',
      reportDate: '2025-12-31',
      openingCashCents: null,
      raisedCents: 3_603_905,
      spentCents: 3_821_255,
      closingCashCents: 58_399,
      sourceUrl: MN_MSP_PORTAL_URL,
    });
    expect(requests.some((r) => /transaction/iu.test(r.url))).toBe(false);
    expect(looksPersonal(JSON.stringify(result))).toBe(false);
  });
});

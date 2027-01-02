import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import {
  CIVIX_CFIS_PORTALS,
  SOURCE_IDS,
  civixCandidateSummaryUrl,
  civixSiteReportsUrl,
  parseCivixCandidateSummary,
  parseCivixSiteReports,
  readCoAurFiledReports,
  readNmAbqFiledReports,
} from './civix-cfis-local.ts';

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
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'civix-cfis-unit' },
    now: NOW,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, requests };
}

describe('civix-cfis-local shared municipal reader (NM-ABQ + CO-AUR)', () => {
  it('declares both registered municipal source ids and portal configs', () => {
    expect(SOURCE_IDS).toEqual(['nm-abq-cf', 'co-aur-cf']);
    expect(CIVIX_CFIS_PORTALS['NM-ABQ'].baseUrl).toBe('https://campaignfinance.cabq.gov');
    expect(CIVIX_CFIS_PORTALS['CO-AUR'].baseUrl).toBe('https://campaignfinance.auroragov.org');
  });

  it('filters candidate filings, rejects personal contact strings, and combines monetary + in-kind totals', () => {
    const parsed = parseCivixSiteReports(
      [
        {
          ReportId: 801,
          MemberId: 'MEM-ABQ-1',
          FilerName: 'Sandia, Elena',
          FilerType: 'Privately Financed Candidate',
          Office: 'CITY COUNCIL',
          Jurisdiction: 'City of Albuquerque',
          District: 'DISTRICT 3',
          StartofPeriod: '2026-01-01T00:00:00',
          EndOfPeriod: '2026-06-30T00:00:00',
          FiledDate: '2026-07-10T10:00:00',
          Amended: 'Original',
          ElectionYear: 2026,
          TotalRows: 3,
        },
        {
          ReportId: 802,
          MemberId: 'MEM-PAC-9',
          FilerName: 'Mesa Civic Measure Committee',
          FilerType: 'Measure Finance Committee',
          Office: '',
          Jurisdiction: 'City of Albuquerque',
          District: '',
          StartofPeriod: '2026-01-01T00:00:00',
          EndOfPeriod: '2026-06-30T00:00:00',
          FiledDate: '2026-07-10T10:00:00',
          Amended: 'Original',
          ElectionYear: 2026,
          TotalRows: 3,
        },
        {
          ReportId: 803,
          MemberId: 'MEM-PII-1',
          FilerName: 'leaked.user@example.test',
          FilerType: 'Candidate',
          Office: 'MAYOR',
          Jurisdiction: 'City of Albuquerque',
          District: '',
          StartofPeriod: '2026-01-01T00:00:00',
          EndOfPeriod: '2026-06-30T00:00:00',
          FiledDate: '2026-07-10T10:00:00',
          Amended: 'Original',
          ElectionYear: 2026,
          TotalRows: 3,
        },
      ],
      'NM-ABQ',
      TODAY,
    );

    expect(parsed.entries).toHaveLength(1);
    expect(parsed.personalDataRejected).toBe(1);
    expect(parsed.entries[0]).toMatchObject({
      memberId: 'MEM-ABQ-1',
      filerName: 'Sandia, Elena',
      office: 'CITY COUNCIL',
      district: '3',
      periodFrom: '2026-01-01',
      periodTo: '2026-06-30',
      filedDate: '2026-07-10',
    });

    const summary = parseCivixCandidateSummary([
      {
        TotalContributions: 40000.5,
        TotalInkindContributions: 1200.25,
        TotalExpenditures: 25000.0,
        TotalInkindExpenditures: 500.0,
        TotalCashonHand: 15700.75,
        TotalDebtBalance: 250.0,
      },
    ]);
    expect(summary).toEqual({
      raisedCents: 4_120_075,
      spentCents: 2_550_000,
      closingCashCents: 1_570_075,
      debtsCents: 25_000,
    });

    // Negative closing cash is withheld as null (never clamped to 0).
    const deficit = parseCivixCandidateSummary([
      {
        TotalContributions: 1000.0,
        TotalInkindContributions: 0,
        TotalExpenditures: 1200.0,
        TotalInkindExpenditures: 0,
        TotalCashonHand: -200.0,
        TotalDebtBalance: 0,
      },
    ]);
    expect(deficit?.closingCashCents).toBeNull();
  });

  it('reads NM-ABQ and CO-AUR end-to-end without calling any candidate contact or donor endpoint', async () => {
    const abqSiteUrl = civixSiteReportsUrl('NM-ABQ');
    const abqSumUrl = civixCandidateSummaryUrl('NM-ABQ', 'ABQ-M1', 0);
    const abqRun = mockContext((req) => {
      if (req.url === abqSiteUrl) {
        return [
          {
            ReportId: 910,
            MemberId: 'ABQ-M1',
            FilerName: 'Rio, Synthetic',
            FilerType: 'Candidate',
            Office: 'MAYOR',
            Jurisdiction: 'City of Albuquerque',
            District: '',
            StartofPeriod: '2026-01-01T00:00:00',
            EndOfPeriod: '2026-09-30T00:00:00',
            FiledDate: '2026-10-12T14:00:00',
            Amended: 'Amended',
            ElectionYear: 2026,
            TotalRows: 1,
          },
        ];
      }
      if (req.url === abqSumUrl) {
        return [
          {
            TotalContributions: 55000.0,
            TotalInkindContributions: 0,
            TotalExpenditures: 31000.0,
            TotalInkindExpenditures: 0,
            TotalCashonHand: 24000.0,
            TotalDebtBalance: 0,
          },
        ];
      }
      return null;
    });
    const abqRes = await readNmAbqFiledReports(abqRun.ctx, { electionYears: [2026] });
    expect(abqRes?.reports).toHaveLength(1);
    expect(abqRes?.reports[0]).toMatchObject({
      filerId: 'ABQ-M1',
      raisedCents: 5_500_000,
      spentCents: 3_100_000,
      closingCashCents: 2_400_000,
      openingCashCents: null,
    });
    expect(abqRun.requests.some((r) => r.url.includes('GetCandidatesInformation'))).toBe(false);
    expect(looksPersonal(JSON.stringify(abqRes))).toBe(false);

    const aurSiteUrl = civixSiteReportsUrl('CO-AUR');
    const aurSumUrl = civixCandidateSummaryUrl('CO-AUR', 'AUR-M2', 0);
    const aurRun = mockContext((req) => {
      if (req.url === aurSiteUrl) {
        return [
          {
            ReportId: 945,
            MemberId: 'AUR-M2',
            FilerName: 'Frontrange, Dakota',
            FilerType: 'Candidate Campaign Committee (RC)',
            Office: 'City Council',
            Jurisdiction: 'Aurora',
            District: '4',
            StartofPeriod: '2026-07-01T00:00:00',
            EndOfPeriod: '2026-12-15T00:00:00',
            FiledDate: '2026-12-20T15:00:00',
            Amended: 'Original',
            ElectionYear: 2026,
            TotalRows: 1,
          },
        ];
      }
      if (req.url === aurSumUrl) {
        return [
          {
            TotalContributions: 12000.5,
            TotalInkindContributions: 0,
            TotalExpenditures: 4500.25,
            TotalInkindExpenditures: 0,
            TotalCashonHand: 7500.25,
            TotalDebtBalance: 0,
          },
        ];
      }
      return null;
    });
    const aurRes = await readCoAurFiledReports(aurRun.ctx, { electionYears: [2026] });
    expect(aurRes?.reports).toHaveLength(1);
    expect(aurRes?.reports[0]).toMatchObject({
      filerId: 'AUR-M2',
      raisedCents: 1_200_050,
      spentCents: 450_025,
      closingCashCents: 750_025,
    });
    expect(aurRun.requests.some((r) => r.url.includes('GetCandidatesInformation'))).toBe(false);
    expect(looksPersonal(JSON.stringify(aurRes))).toBe(false);
  });
});

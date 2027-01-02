import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NM_PUBLIC_PORTAL_URL,
  NM_SEARCH_CANDIDATES_URL,
  buildNmFiledReport,
  isNmStateOffice,
  nmCandidateFilingsUrl,
  nmCandidateSummaryUrl,
  nmStatewideOfficeOf,
  parseNmCandidateFilings,
  parseNmCandidateSummary,
  parseNmCandidatesPage,
  readNmFiledReports,
  resolveNmFinanceOffice,
} from './nm-summary.ts';

function mockContext(handler: (req: FetchRequest) => string | null, today = '2027-01-02') {
  const requests: FetchRequest[] = [];
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('unexpected fetch'));
    },
    download() {
      return Promise.reject(new Error('unexpected download'));
    },
    async stream(req, consume) {
      requests.push(req);
      const body = handler(req);
      if (body === null) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      const bytes = Buffer.from(body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status: 200,
        etag: null,
        lastModified: null,
        contentType: 'application/json',
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'test-nm-summary' },
    now: new Date(`${today}T12:00:00Z`),
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
  });
  return { ctx, requests };
}

describe('nm-summary', () => {
  it('classifies New Mexico state legislative and statewide offices and excludes local offices', () => {
    expect(isNmStateOffice('State Representative')).toBe(true);
    expect(isNmStateOffice('State Senator')).toBe(true);
    expect(isNmStateOffice('Governor')).toBe(true);
    expect(isNmStateOffice('Attorney General')).toBe(true);
    expect(isNmStateOffice('Commissioner of Public Lands')).toBe(true);
    expect(isNmStateOffice('Justice of the Supreme Court')).toBe(true);
    expect(isNmStateOffice('Judge of the Court of Appeals')).toBe(true);
    expect(isNmStateOffice('County Commissioner')).toBe(false);
    expect(isNmStateOffice('Probate Judge')).toBe(false);

    expect(nmStatewideOfficeOf('Governor')).toBe('governor');
    expect(nmStatewideOfficeOf('Secretary of State')).toBe('secretary-of-state');
    expect(nmStatewideOfficeOf('State Treasurer')).toBe('state-treasurer');
    expect(nmStatewideOfficeOf('State Auditor')).toBe('statewide-executive-other');
    expect(nmStatewideOfficeOf('State Senator')).toBeNull();
    expect(nmStatewideOfficeOf(null)).toBeNull();
  });

  it('parses SearchCandidates pages, keeps state offices, drops local offices and contact PII', () => {
    const parsed = parseNmCandidatesPage(
      [
        {
          IDNumber: 'NM-CAND-101',
          CandidateName: 'Sandia, Elena',
          OfficeName: 'State Representative',
          District: 'DISTRICT 69',
          ElectionYear: 2026,
          FinanceType: 'Candidate',
          OfficeId: 14,
          DistrictId: 113,
          TotalRows: 4,
          CandidateAddress: '1234 Secret St, Santa Fe, NM 87501',
          PublicPhoneNumber: '505-555-0199',
          CandidateEmail: 'private@example.test',
          TreasurerName: 'Private Treasurer',
        },
        {
          IDNumber: 'NM-CAND-102',
          CandidateName: 'Gila, Mateo',
          OfficeName: 'State Senator',
          District: 'DISTRICT 17',
          ElectionYear: 2024,
          FinanceType: 'Candidate',
          OfficeId: 13,
          DistrictId: 17,
          TotalRows: 4,
        },
        {
          IDNumber: 'NM-LOCAL-200',
          CandidateName: 'Rio, Local',
          OfficeName: 'County Sheriff',
          District: '',
          ElectionYear: 2026,
          FinanceType: 'Candidate',
          TotalRows: 4,
        },
        {
          IDNumber: 'NM-PII-300',
          CandidateName: 'leaked@example.test',
          OfficeName: 'Governor',
          District: '',
          ElectionYear: 2026,
          FinanceType: 'Candidate',
          TotalRows: 4,
        },
      ],
      '2027-01-02',
    );

    expect(parsed.totalRows).toBe(4);
    expect(parsed.rowsRead).toBe(4);
    expect(parsed.personalDataRejected).toBe(1);
    expect(parsed.candidates).toEqual([
      {
        memberId: 'NM-CAND-101',
        candidateName: 'Sandia, Elena',
        officeName: 'State Representative',
        district: '69',
        electionYear: 2026,
        officeId: 14,
        districtId: 113,
      },
      {
        memberId: 'NM-CAND-102',
        candidateName: 'Gila, Mateo',
        officeName: 'State Senator',
        district: '17',
        electionYear: 2024,
        officeId: 13,
        districtId: 17,
      },
    ]);
    expect(looksPersonal(JSON.stringify(parsed.candidates))).toBe(false);
    expect(JSON.stringify(parsed.candidates)).not.toContain('Secret St');
    expect(JSON.stringify(parsed.candidates)).not.toContain('505-555-0199');
  });

  it('parses summary totals including in-kind and withholds negative cash and debt balances', () => {
    const ok = parseNmCandidateSummary([
      {
        TotalContributions: 155017.45,
        TotalInkindContributions: 95767.99,
        TotalExpenditures: 154970.3,
        TotalInkindExpenditures: 0,
        TotalCashonHand: 47.15,
        TotalDebtBalance: 31300.0,
      },
    ]);
    expect(ok).toEqual({
      raisedCents: 25_078_544,
      spentCents: 15_497_030,
      closingCashCents: 4_715,
      debtsCents: 3_130_000,
    });

    const negCash = parseNmCandidateSummary([
      {
        TotalContributions: 1000,
        TotalInkindContributions: 0,
        TotalExpenditures: 1250,
        TotalCashonHand: -250.0,
        TotalDebtBalance: -50.0,
      },
    ]);
    expect(negCash).toEqual({
      raisedCents: 100_000,
      spentCents: 125_000,
      closingCashCents: null,
      debtsCents: null,
    });

    expect(
      parseNmCandidateSummary([
        { TotalContributions: -100, TotalExpenditures: 50, TotalCashonHand: 0 },
      ]),
    ).toBeNull();
  });

  it('parses GetFilings into covered date bounds and newest filed report metadata', () => {
    const window = parseNmCandidateFilings(
      [
        {
          ReportID: 74714,
          ReportName: 'Third General Report',
          FilingStartDate: '2026-10-06T00:00:00',
          FilingEndDate: '2026-10-27T00:00:00',
          FiledDate: '2026-10-29T00:00:00',
          Amended: 1,
          ElectionYear: 2026,
        },
        {
          ReportID: 71001,
          ReportName: 'First General Report',
          FilingStartDate: '2026-04-07T00:00:00',
          FilingEndDate: '2026-09-07T00:00:00',
          FiledDate: '2026-09-14T00:00:00',
          Amended: 0,
          ElectionYear: 2026,
        },
        {
          ReportID: 61001,
          ReportName: 'Prior Cycle Report',
          FilingStartDate: '2024-01-01T00:00:00',
          FilingEndDate: '2024-12-31T00:00:00',
          FiledDate: '2025-01-10T00:00:00',
          Amended: 0,
          ElectionYear: 2024,
        },
      ],
      '2027-01-02',
      2026,
    );

    expect(window).toEqual({
      reportId: 'nm-cfis:74714',
      reportName: 'Third General Report',
      isAmendment: true,
      coveredFrom: '2026-04-07',
      periodTo: '2026-10-27',
      reportDate: '2026-10-29',
    });
    if (window === null) {
      throw new Error('expected non-null filing window');
    }

    const report = buildNmFiledReport(
      {
        memberId: 'NM-CAND-101',
        candidateName: 'Sandia, Elena',
        officeName: 'State Representative',
        district: '69',
        electionYear: 2026,
        officeId: 14,
        districtId: 113,
      },
      {
        raisedCents: 25_078_544,
        spentCents: 15_497_030,
        closingCashCents: 4_715,
        debtsCents: 3_130_000,
      },
      window,
    );
    expect(report).toMatchObject({
      filerId: 'NM-CAND-101',
      reportId: 'nm-cfis:74714',
      isAmendment: true,
      periodFrom: '2026-04-07',
      periodTo: '2026-10-27',
      reportDate: '2026-10-29',
      openingCashCents: null,
      raisedCents: 25_078_544,
      spentCents: 15_497_030,
      closingCashCents: 4_715,
      debtsCents: 3_130_000,
      sourceUrl: NM_PUBLIC_PORTAL_URL,
    });
  });

  it('reads end-to-end NM CFIS state legislative and statewide summaries with zero donor PII', async () => {
    const { ctx } = mockContext((req) => {
      if (req.url === NM_SEARCH_CANDIDATES_URL) {
        const body = req.body
          ? (JSON.parse(Buffer.from(req.body).toString('utf8')) as { ElectionYear?: string })
          : {};
        if (body.ElectionYear === '2026') {
          return JSON.stringify([
            {
              IDNumber: 'NM-REP-69',
              CandidateName: 'Mesilla, Clara',
              OfficeName: 'State Representative',
              District: 'DISTRICT 69',
              ElectionYear: 2026,
              FinanceType: 'Candidate',
              OfficeId: 14,
              DistrictId: 113,
              TotalRows: 1,
              CandidateAddress: '999 Private Ave, Albuquerque, NM 87101',
            },
          ]);
        }
        if (body.ElectionYear === '2024') {
          return JSON.stringify([
            {
              IDNumber: 'NM-SEN-17',
              CandidateName: 'Taos, Hector',
              OfficeName: 'State Senator',
              District: 'DISTRICT 17',
              ElectionYear: 2024,
              FinanceType: 'Candidate',
              OfficeId: 13,
              DistrictId: 17,
              TotalRows: 1,
            },
          ]);
        }
      }
      if (req.url === nmCandidateSummaryUrl('NM-REP-69', 0)) {
        return JSON.stringify([
          {
            TotalContributions: 40000,
            TotalInkindContributions: 2500,
            TotalExpenditures: 22500,
            TotalInkindExpenditures: 0,
            TotalCashonHand: 20000,
            TotalDebtBalance: 0,
          },
        ]);
      }
      if (
        req.url ===
        nmCandidateFilingsUrl({ officeId: 14, committeeId: 'NM-REP-69', districtId: 113 })
      ) {
        return JSON.stringify([
          {
            ReportID: 8801,
            ReportName: 'Third General Report',
            FilingStartDate: '2026-01-01T00:00:00',
            FilingEndDate: '2026-10-27T00:00:00',
            FiledDate: '2026-10-29T00:00:00',
            Amended: 0,
            ElectionYear: 2026,
          },
        ]);
      }
      if (req.url === nmCandidateSummaryUrl('NM-SEN-17', 0)) {
        return JSON.stringify([
          {
            TotalContributions: 75000,
            TotalInkindContributions: 0,
            TotalExpenditures: 78000,
            TotalCashonHand: -3000,
            TotalDebtBalance: 5000,
          },
        ]);
      }
      if (
        req.url ===
        nmCandidateFilingsUrl({ officeId: 13, committeeId: 'NM-SEN-17', districtId: 17 })
      ) {
        return JSON.stringify([
          {
            ReportID: 6602,
            ReportName: 'Fourth General Report',
            FilingStartDate: '2024-01-01T00:00:00',
            FilingEndDate: '2024-12-31T00:00:00',
            FiledDate: '2025-01-07T00:00:00',
            Amended: 0,
            ElectionYear: 2024,
          },
        ]);
      }
      return null;
    });

    const result = await readNmFiledReports(ctx, { electionYears: [2024, 2026] });
    expect(result).not.toBeNull();
    expect(result?.candidates).toHaveLength(2);
    expect(result?.reports).toHaveLength(2);
    expect(result?.held).toEqual([]);

    const repReport = result?.reports.find((r) => r.filerId === 'NM-REP-69');
    expect(repReport).toMatchObject({
      reportId: 'nm-cfis:8801',
      raisedCents: 4_250_000,
      spentCents: 2_250_000,
      closingCashCents: 2_000_000,
      periodFrom: '2026-01-01',
      periodTo: '2026-10-27',
    });

    const senReport = result?.reports.find((r) => r.filerId === 'NM-SEN-17');
    expect(senReport).toMatchObject({
      reportId: 'nm-cfis:6602',
      raisedCents: 7_500_000,
      spentCents: 7_800_000,
      closingCashCents: null,
      debtsCents: 500_000,
    });

    expect(looksPersonal(JSON.stringify(result))).toBe(false);
  });

  it('resolves New Mexico legislative and statewide offices into office slugs', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'nm-governor',
        title: 'Governor of New Mexico',
        officeTypeId: 'governor',
        districtKey: 'state:NM',
        jurisdictionKey: 'state:NM',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'nm-house-69',
        title: 'New Mexico House of Representatives District 69',
        officeTypeId: 'state-house',
        districtKey: 'sldl:nm:69',
        jurisdictionKey: 'state:NM',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'nm-senate-17',
        title: 'New Mexico State Senate District 17',
        officeTypeId: 'state-senate',
        districtKey: 'sldu:nm:17',
        jurisdictionKey: 'state:NM',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveNmFinanceOffice('Governor||', offices)).toBe('nm-governor');
    expect(resolveNmFinanceOffice('State Representative|69|', offices)).toBe('nm-house-69');
    expect(resolveNmFinanceOffice('State Senator|17|', offices)).toBe('nm-senate-17');
  });
});

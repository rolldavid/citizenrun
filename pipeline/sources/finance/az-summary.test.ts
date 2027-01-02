import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { BUILD_ENV } from '../../money/build-testing.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AZ_FORM_BODY,
  AZ_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  aggregateAzPersonRows,
  azTableDataUrl,
  extractAzDatedBalances,
  fetchAzSummaries,
  parseAzEntityLastName,
  parseAzEntityReportDate,
  parseAzTableData,
  resolveAzFinanceOffice,
} from './az-summary.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('az-summary', () => {
  it('declares registered source id and caps endYear at today year', () => {
    expect(SOURCE_IDS).toEqual([AZ_SUMMARY_SOURCE_ID]);
    const url = azTableDataUrl(2025, 2028, TODAY);
    expect(url).toContain('startYear=2025');
    expect(url).toContain('endYear=2026');
    expect(url).not.toContain('endYear=2028');
  });

  it('holds undated cash as null, emits dated balances only, and NEVER adds cash across repeated rows', () => {
    const counts = emptySummaryCounts();
    const payload = JSON.stringify({
      data: [
        // Undated row from GetNEWTableData: raised & spent kept, cash MUST be held null!
        {
          EntityID: '10001',
          CandidateName: 'Undated, Arizona',
          OfficeName: 'Senator Dist 19',
          Income: '25570.00',
          Expense: '9719.15',
          CashOnHand: '247495.82',
        },
        // Dated row for a filer appearing on two offices: cash must NEVER be summed across rows!
        {
          EntityID: '10002',
          CandidateName: 'Dated, MultiOffice',
          OfficeName: 'Rep Dist 5',
          Income: '18284.78',
          Expense: '4765.21',
          CashOnHand: '22884.09',
          ReportEndDate: '2026-10-15',
        },
        {
          EntityID: '10002',
          CandidateName: 'Dated, MultiOffice',
          OfficeName: 'Senator Dist 5',
          Income: '18284.78',
          Expense: '4765.21',
          CashOnHand: '22884.09',
          ReportEndDate: '2026-10-15',
        },
        // Negative balance row: withheld as null (never clamped to 0).
        {
          EntityID: '10003',
          CandidateName: 'Negative, Arizona',
          OfficeName: 'Rep Dist 23',
          Income: '1000.00',
          Expense: '5000.00',
          CashOnHand: '-4000.00',
          ReportEndDate: '2026-10-15',
        },
      ],
    });

    const rows = parseAzTableData({ text: payload, today: TODAY, electionYear: 2026, counts });
    expect(rows).toHaveLength(4);

    const undated = rows.find((r) => r.filerId === '10001');
    expect(undated).toMatchObject({
      raisedCents: 2557000,
      spentCents: 971915,
      cashOnHandCents: null,
      reportDate: null,
    });
    expect(counts.undatedCashHeld).toBe(1);

    const neg = rows.find((r) => r.filerId === '10003');
    expect(neg?.cashOnHandCents).toBeNull();
    expect(counts.negativeWithheld).toBe(1);

    // Extracting dated balances produces exactly ONE balance for 10002 (NOT summed to 45768.18!).
    const balances = extractAzDatedBalances(rows, TODAY);
    expect(balances).toHaveLength(1);
    expect(balances[0]?.endingBalanceCents).toBe(2288409);
    expect(balances[0]?.reportDate).toBe('2026-10-15');
  });

  it('refuses and strips personal contact data (email, phone, home address) and drops transfers', () => {
    const counts = emptySummaryCounts();
    const payload = JSON.stringify({
      data: [
        {
          EntityID: '20001',
          FirstName: 'Clean',
          LastName: 'Arizonan',
          OfficeName: 'Governor',
          Income: '500000.00',
          Expense: '200000.00',
          Email: 'az.private@example.test',
          Phone: '602-555-0155',
          HomeAddress: '1700 W Washington St, Phoenix AZ',
        },
        {
          EntityID: '20002',
          CandidateName: 'Transfer, Skip',
          OfficeName: 'Governor',
          TransactionType: 'Transfer in Surplus from Prev Committee',
          Income: '10000.00',
        },
        {
          EntityID: '20003',
          CandidateName: '602-555-0199',
          OfficeName: 'Governor',
          Income: '1000.00',
        },
      ],
    });
    const rows = parseAzTableData({ text: payload, today: TODAY, counts });
    expect(rows).toHaveLength(1);
    expect(counts.transfersDropped).toBe(1);
    expect(counts.personalDataRejected).toBe(1);

    const body = JSON.stringify(rows);
    expect(body).not.toContain('az.private@example.test');
    expect(body).not.toContain('602-555-0155');
    expect(body).not.toContain('1700 W Washington St');
    expect(body).not.toContain('602-555-0199');
  });

  it('resolves Arizona legislative and statewide offices', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'az-senate-19',
        title: 'State Senator, District 19',
        jurisdictionKey: 'state:AZ',
        districtKey: 'tiger:sldu:04019',
        officeTypeId: 'state-senate',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'az-governor',
        title: 'Governor of Arizona',
        jurisdictionKey: 'state:AZ',
        districtKey: 'state:AZ',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveAzFinanceOffice('Senator Dist 19|19|', offices)).toBe('az-senate-19');
    expect(resolveAzFinanceOffice('Governor||', offices)).toBe('az-governor');
  });

  it('sends form POST body, parses EntityLastName HTML, resolves report dates, and aggregates multi-office rows', async () => {
    expect(parseAzEntityLastName('Synthetic, Alex<br>(44001)')).toEqual({
      name: 'Synthetic, Alex',
      embeddedId: '44001',
    });

    const reportList = JSON.stringify({
      data: [
        { ReportEndDate: '2026-06-30', FilingDate: '2026-07-15', HasPreviousVersions: false },
        { ReportEndDate: '2026-09-30', FilingDate: '2026-10-10', HasPreviousVersions: false },
        { ReportEndDate: '2026-09-30', FilingDate: '2026-10-18', HasPreviousVersions: true },
      ],
    });
    expect(parseAzEntityReportDate(reportList, TODAY)).toBe('2026-09-30');

    const tablePayload = JSON.stringify({
      data: [
        {
          EntityLastName: 'Synthetic, Alex<br>(44001)',
          OfficeName: 'Rep Dist 12',
          Income: '12000.00',
          Expense: '4000.00',
          CashBalance: '35000.00',
        },
        {
          EntityLastName: 'Synthetic, Alex<br>(44001)',
          OfficeName: 'Senator Dist 12',
          Income: '8000.00',
          Expense: '2500.00',
          CashBalance: '35000.00',
        },
      ],
    });

    const seenRequests: { url: string; contentType: string | undefined; body: string }[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      async stream(req: FetchRequest, consume) {
        const body = req.body instanceof Uint8Array ? Buffer.from(req.body).toString('utf8') : '';
        seenRequests.push({
          url: req.url,
          contentType: req.headers?.['content-type'],
          body,
        });
        const response = req.url.includes('Page=11') ? reportList : tablePayload;
        await consume(Readable.from([Buffer.from(response, 'utf8')]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: Buffer.byteLength(response, 'utf8'),
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: Buffer.byteLength(response, 'utf8'),
          aborted: false,
        };
      },
    };
    const { log } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-az-form' },
      now: new Date(`${TODAY}T12:00:00.000Z`),
      bucket: createMemoryBucket(),
      fetcher,
      log,
    });

    const summaries = await fetchAzSummaries(ctx, 2025, 2026);
    expect(seenRequests[0]?.contentType).toBe('application/x-www-form-urlencoded');
    expect(seenRequests[0]?.body).toBe(AZ_FORM_BODY);
    expect(seenRequests.some((r) => r.url.includes('Page=11') && r.url.includes('1%7E44001'))).toBe(
      true,
    );

    // Income and Expense summed across both offices; CashBalance taken once (not doubled!).
    expect(summaries).toHaveLength(1);
    expect(summaries?.[0]).toMatchObject({
      filerId: '44001',
      filerName: 'Synthetic, Alex',
      raisedCents: 2_000_000,
      spentCents: 650_000,
      cashOnHandCents: 3_500_000,
      reportDate: '2026-09-30',
    });

    // Pure aggregation helper matches identical behavior directly.
    const rawRows = parseAzTableData({
      text: tablePayload,
      today: TODAY,
      reportDatesByEntityId: new Map([['44001', '2026-09-30']]),
    });
    expect(rawRows).toHaveLength(2);
    const agg = aggregateAzPersonRows(rawRows);
    expect(agg).toHaveLength(1);
    expect(agg[0]).toMatchObject({
      raisedCents: 2_000_000,
      spentCents: 650_000,
      cashOnHandCents: 3_500_000,
    });
  });
});

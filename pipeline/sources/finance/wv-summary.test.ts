import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  SOURCE_IDS,
  WV_SUMMARY_SOURCE_ID,
  buildWvCashOnlyRow,
  decodeWvDocumentPdf,
  parseWvPdfCashText,
  resolveWvFinanceOffice,
  selectWvNewestReports,
  wvDocumentUrl,
} from './wv-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('wv-summary', () => {
  it('declares registered source id', () => {
    expect(SOURCE_IDS).toEqual([WV_SUMMARY_SOURCE_ID]);
  });

  it('publishes CLOSING CASH ONLY and NEVER reports 18-day period raised/spent as campaign totals', () => {
    const counts = emptySummaryCounts();
    const reports = selectWvNewestReports(
      [
        {
          entityId: 7001,
          documentBarCode: 'WV-OLD-001',
          candidateName: 'Delegate, West Virginia',
          office: 'House of Delegates',
          district: '67',
          periodEndDate: '2026-09-30',
          filedDate: '2026-10-07',
        },
        {
          entityId: 7001,
          documentBarCode: 'WV-NEW-002',
          candidateName: 'Delegate, West Virginia',
          office: 'House of Delegates',
          district: '67',
          periodEndDate: '2026-10-18',
          filedDate: '2026-10-23',
        },
      ],
      TODAY,
      counts,
    );
    expect(reports).toHaveLength(1);
    expect(reports[0]?.documentBarCode).toBe('WV-NEW-002');

    // Matches samples.csv WV House 67 (1 to 18 Oct 2026: 2898.49 + 3080.30 - 411.42 = 5567.37).
    const pdfText = `
      West Virginia Campaign Finance Statement
      Reporting Period: 10/01/2026 through 10/18/2026
      Beginning Balance: $2,898.49
      Total Contributions Received: $3,080.30
      Total Expenditures This Period: $411.42
      Ending Cash Balance: $5,567.37
    `;
    const reading = parseWvPdfCashText(pdfText, TODAY, reports[0]?.periodEndDate ?? null);
    expect(reading).toEqual({
      closingCents: 556737,
      reportDate: '2026-10-18',
      balancesWithinTolerance: true,
    });

    const [firstReport] = reports;
    expect(firstReport).toBeDefined();
    expect(reading).not.toBeNull();
    if (firstReport === undefined || reading === null) {
      return;
    }
    const row = buildWvCashOnlyRow({ report: firstReport, reading, counts });
    expect(row).toMatchObject({
      state: 'WV',
      filerId: '7001',
      officeText: 'House of Delegates|67|',
      // CRITICAL: raised and spent MUST be null because the report covers only 18 days!
      raisedCents: null,
      spentCents: null,
      cashOnHandCents: 556737,
      reportDate: '2026-10-18',
      sourceUrl: wvDocumentUrl('WV-NEW-002'),
    });
    if (row !== null) {
      expect(datedCashBalance(row, TODAY)).not.toBeNull();
    }
  });

  it('decodes base64 PDFs, rejects non-PDF payloads, skips unbalanced PDFs, and withholds negative cash', () => {
    const validPdf = Buffer.from('%PDF-1.7\nfixture\n', 'ascii').toString('base64');
    const decoded = decodeWvDocumentPdf(JSON.stringify({ responseData: { document: validPdf } }));
    expect(decoded).not.toBeNull();
    expect(
      decodeWvDocumentPdf(JSON.stringify({ responseData: { document: 'not-a-pdf' } })),
    ).toBeNull();

    const counts = emptySummaryCounts();
    const report = {
      filerId: '7002',
      documentBarCode: 'WV-NEG-003',
      filerName: 'Senator, Negative',
      office: 'State Senator',
      district: '8',
      periodEndDate: '2026-10-18',
      filedDate: '2026-10-23',
    };
    const negRow = buildWvCashOnlyRow({
      report,
      reading: { closingCents: -2500, reportDate: '2026-10-18', balancesWithinTolerance: true },
      counts,
    });
    expect(negRow).toBeNull();
    expect(counts.negativeWithheld).toBe(1);

    const badRow = buildWvCashOnlyRow({
      report,
      reading: { closingCents: 5000, reportDate: '2026-10-18', balancesWithinTolerance: false },
      counts,
    });
    expect(badRow).toBeNull();
    expect(counts.unbalancedSkipped).toBe(1);
  });

  it('refuses and strips personal contact data (email, phone, home address)', () => {
    const counts = emptySummaryCounts();
    const reports = selectWvNewestReports(
      [
        {
          entityId: 7101,
          documentBarCode: 'WV-PII-1',
          candidateFirstName: 'Clean',
          candidateLastName: 'Candidate',
          office: 'House of Delegates',
          district: '2',
          periodEndDate: '2026-10-18',
          candidateEmail: 'wv.private@example.test',
          phone: '304-555-0190',
          residentialAddress: '1900 Kanawha Blvd, Charleston WV',
        },
        {
          entityId: 7102,
          documentBarCode: 'WV-PII-2',
          candidateName: 'wv.bad@example.test',
          office: 'House of Delegates',
          district: '3',
          periodEndDate: '2026-10-18',
        },
      ],
      TODAY,
      counts,
    );
    expect(reports).toHaveLength(1);
    expect(counts.personalDataRejected).toBe(1);

    const [cleanReport] = reports;
    expect(cleanReport).toBeDefined();
    if (cleanReport === undefined) {
      return;
    }
    const row = buildWvCashOnlyRow({
      report: cleanReport,
      reading: { closingCents: 1339156, reportDate: '2026-10-18', balancesWithinTolerance: true },
    });
    const body = JSON.stringify(row);
    expect(body).not.toContain('wv.private@example.test');
    expect(body).not.toContain('304-555-0190');
    expect(body).not.toContain('1900 Kanawha Blvd');
    expect(body).not.toContain('wv.bad@example.test');
  });

  it('resolves West Virginia legislative offices', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'wv-house-67',
        title: 'House of Delegates, District 67',
        jurisdictionKey: 'state:WV',
        districtKey: 'tiger:sldl:54067',
        officeTypeId: 'state-house',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveWvFinanceOffice('House of Delegates|67|', offices)).toBe('wv-house-67');
  });
});

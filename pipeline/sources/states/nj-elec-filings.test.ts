import { describe, expect, it } from 'vitest';
import {
  NJ_ALL_OFFICE_CODES,
  NJ_DEFAULT_FILING_YEARS,
  NJ_FILING_CSV_URL,
  isNjLateNotice,
  njReportDownloadUrl,
  parseNjEntityFilingDocId,
  parseNjEntityFilingRecords,
  parseNjReportPdfText,
} from './nj-elec-filings.ts';

const TODAY = '2026-12-31';

const HEADER = [
  'ENTITY_S',
  'ENTITY_NAME',
  'OFFICE',
  'LOCATION',
  'ELECTION_YEAR',
  'ELECTION_TYPE',
  'FORM',
  'PERIOD',
  'AMENDMENT_NUMBER',
  'DATE_RECEIVED',
  'RECEIVED_AMT',
  'EXPENDED_AMT',
  'DOCID',
] as const;

describe('nj-elec-filings', () => {
  it('covers all 12 office codes across 2025, 2026, and 2027 via DownlodDataCSV', () => {
    expect(NJ_FILING_CSV_URL).toBe(
      'https://www.njelecefilesearch.com/api/VWEntityFiling/DownlodDataCSV',
    );
    expect(NJ_ALL_OFFICE_CODES).toEqual([
      '0',
      '_',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '8',
      'G',
      '9',
      'B',
    ]);
    expect(NJ_DEFAULT_FILING_YEARS).toEqual([2025, 2026, 2027]);
    expect(njReportDownloadUrl('DOC-7788')).toBe(
      'https://www.njelecefilesearch.com/SearchCandidateReports?handler=DownloadReport&docId=DOC-7788',
    );
  });

  it('keeps highest amendment per form+period, drops 72/24 notices, emits A-1/A-2 under-limit marks, and never sums CSV receipts', () => {
    const parsed = parseNjEntityFilingRecords(
      HEADER,
      [
        // Original R-1 29-Day Pre-Election (superseded by amendment 2)
        [
          'E100',
          'HARBOR, MORGAN',
          'STATE SENATE',
          '19TH LEGISLATIVE DISTRICT',
          '2027',
          'GENERAL',
          'R-1',
          '29-Day Pre-Election',
          '0',
          '10/05/2026',
          '12000.00',
          '4000.00',
          '1001',
        ],
        // Amended R-1 29-Day Pre-Election (highest amendment -> kept)
        [
          'E100',
          'HARBOR, MORGAN',
          'STATE SENATE',
          '19TH LEGISLATIVE DISTRICT',
          '2027',
          'GENERAL',
          'R-1',
          '29-Day Pre-Election',
          '2',
          '10/08/2026',
          '12500.00',
          '4200.00',
          '1002',
        ],
        // Newer R-1 11-Day Pre-Election (carryover included in CSV, so newest R-1 wins without summing!)
        [
          'E100',
          'HARBOR, MORGAN',
          'STATE SENATE',
          '19TH LEGISLATIVE DISTRICT',
          '2027',
          'GENERAL',
          'R-1',
          '11-Day Pre-Election',
          '0',
          '10/25/2026',
          '18000.00',
          '9000.00',
          '1003',
        ],
        // 72/24-hour notice -> MUST be excluded!
        [
          'E100',
          'HARBOR, MORGAN',
          'STATE SENATE',
          '19TH LEGISLATIVE DISTRICT',
          '2027',
          'GENERAL',
          '72/24 HR',
          '72-Hour Notice',
          '0',
          '10/28/2026',
          '3000.00',
          '0.00',
          '1004',
        ],
        // A-1 sworn under-limit form for municipal council candidate (no R-1) -> under-limit mark
        [
          'E200',
          'SHORE, CASEY',
          'COUNCIL',
          'MAPLEWOOD TOWNSHIP',
          '2026',
          'GENERAL',
          'A-1',
          'Certification',
          '0',
          '09/15/2026',
          '0.00',
          '0.00',
          '2001',
        ],
        // A-2 sworn under-limit form for school board candidate -> under-limit mark
        [
          'E201',
          'PINE, JORDAN',
          'SCHOOL BOARD',
          'RIVERTON BOROUGH',
          '2025',
          'SCHOOL',
          'A-2',
          'Certification',
          '0',
          '10/01/2025',
          '0.00',
          '0.00',
          '2002',
        ],
        // Personal contact string in name -> rejected
        [
          'E202',
          'private.nj@example.test',
          'MAYOR',
          'FIXTURE CITY',
          '2026',
          'GENERAL',
          'R-1',
          '20-Day Post',
          '0',
          '11/20/2026',
          '500.00',
          '200.00',
          '2003',
        ],
      ],
      TODAY,
    );

    expect(isNjLateNotice('72/24 HR', '72-Hour Notice')).toBe(true);
    expect(parsed.dropped['late_notice_72_24']).toBe(1);
    expect(parsed.dropped['superseded_amendment']).toBe(1);
    expect(parsed.dropped['personal_data_rejected']).toBe(1);
    expect(parsed.newestDateReceived).toBe('2026-10-25');

    // E100 has 2 surviving R-1 periods (amendment 2 for 29-day + original for 11-day),
    // and newestReports picks ONLY the newest R-1 (1003) without summing 12500 + 18000!
    expect(parsed.newestReports).toHaveLength(1);
    expect(parsed.newestReports[0]).toMatchObject({
      entityId: 'E100',
      docId: '1003',
      form: 'R-1',
      period: '11-Day Pre-Election',
      dateReceived: '2026-10-25',
    });

    // A-1 and A-2 emit declared_under marks.
    expect(parsed.underLimitMarks).toHaveLength(2);
    expect(parsed.underLimitMarks.map((m) => [m.filerId, m.printedMark, m.reason])).toEqual([
      ['E200', 'A-1', 'declared_under'],
      ['E201', 'A-2', 'declared_under'],
    ]);
  });

  it('extracts newest R-1/RQ DOCID from GetEntityFilingData JSON', () => {
    const docId = parseNjEntityFilingDocId(
      {
        data: [
          { FORM: '72/24', DATE_RECEIVED: '11/01/2026', AMENDMENT_NUMBER: 0, DOCID: '9999' },
          { FORM: 'R-1', DATE_RECEIVED: '10/20/2026', AMENDMENT_NUMBER: 0, DOCID: '5001' },
          { FORM: 'R-1', DATE_RECEIVED: '10/20/2026', AMENDMENT_NUMBER: 1, DOCID: '5002' },
        ],
      },
      TODAY,
    );
    expect(docId).toBe('5002');
  });

  it('parses cumulative receipts, cumulative expenditures, and closing balance from R-1 PDF and holds imbalanced reports', () => {
    // R-1 prints This Period then Cumulative:
    // Opening ($5,000) + Period Receipts ($3,000) - Period Expenditures ($1,200) = Closing ($6,800)
    // Cumulative Receipts = $18,000, Cumulative Expenditures = $11,200
    const balancedPdf = `
      NEW JERSEY ELECTION LAW ENFORCEMENT COMMISSION - FORM R-1
      Reporting Period: 09/15/2026 to 10/20/2026
      Opening Balance: $5,000.00
      Total Receipts: $3,000.00   $18,000.00
      Total Expenditures: $1,200.00   $11,200.00
      Closing Balance: $6,800.00
    `;
    const ok = parseNjReportPdfText(balancedPdf, {
      filerId: 'E100',
      reportId: '1003',
      reportDate: '2026-10-25',
      sourceUrl: njReportDownloadUrl('1003'),
      today: TODAY,
    });
    expect(ok.kind).toBe('report');
    if (ok.kind === 'report') {
      expect(ok.report).toMatchObject({
        filerId: 'E100',
        reportId: '1003',
        raisedCents: 1800000,
        spentCents: 1120000,
        closingCashCents: 680000,
        periodFrom: '2026-09-15',
        periodTo: '2026-10-20',
        carryForwardIncludedInRaised: false,
      });
    }

    // Imbalanced period cash equation -> held!
    const brokenPdf = `
      FORM R-1
      Reporting Period: 09/15/2026 to 10/20/2026
      Opening Balance: $5,000.00
      Total Receipts: $3,000.00   $18,000.00
      Total Expenditures: $1,200.00   $11,200.00
      Closing Balance: $9,999.00
    `;
    const held = parseNjReportPdfText(brokenPdf, {
      filerId: 'E100',
      reportId: '1004',
      reportDate: '2026-10-25',
      sourceUrl: njReportDownloadUrl('1004'),
      today: TODAY,
    });
    expect(held.kind).toBe('held');
    if (held.kind === 'held') {
      expect(held.held.reason).toBe('imbalanced_four_figures');
    }
  });
});

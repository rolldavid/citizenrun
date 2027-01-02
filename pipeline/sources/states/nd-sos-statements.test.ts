import { describe, expect, it } from 'vitest';
import {
  ND_FILED_REPORTS_URL,
  ndDocumentMetadataUrl,
  parseNdCandidateDirectory,
  parseNdDocumentFileUrl,
  parseNdStatementPdfText,
  selectNdLatestStatements,
} from './nd-sos-statements.ts';

const TODAY = '2026-12-31';

describe('nd-sos-statements', () => {
  it('builds official North Dakota filed reports and document metadata URLs', () => {
    expect(ND_FILED_REPORTS_URL).toBe(
      'https://cfrs.sos.nd.gov/api/Public-Service/AccessReport/getAllFiledReportDataListForPublic',
    );
    expect(ndDocumentMetadataUrl('BC-2026-001')).toBe(
      'https://cfrs.sos.nd.gov/api/Common-Service/Document/getFileMetadata/BC-2026-001',
    );
    expect(
      parseNdDocumentFileUrl({
        responseData: {
          fileUrl:
            'https://nd-cfs-prd-cfrs-p0s3z2da.s3.us-gov-west-1.amazonaws.com/docs/statement.pdf',
        },
      }),
    ).toBe('https://nd-cfs-prd-cfrs-p0s3z2da.s3.us-gov-west-1.amazonaws.com/docs/statement.pdf');
    // Unlisted external host rejected
    expect(
      parseNdDocumentFileUrl({
        responseData: { fileUrl: 'https://untrusted.example/statement.pdf' },
      }),
    ).toBeNull();
  });

  it('filters to Campaign Financial Statement and picks newest endDate then highest reportVersionID', () => {
    const { statements, newestFiledDate } = selectNdLatestStatements(
      [
        // Non-statement form -> excluded
        {
          orgID: 501,
          reportFormType: '48-Hour Contribution Statement',
          reportVersionID: 1,
          endDate: '2026-10-25',
          filedDate: '2026-10-26',
          documentBarCode: 'BC-48HR',
        },
        // April statement (older endDate)
        {
          orgID: 501,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Pre-Primary Statement',
          reportVersionID: 1,
          endDate: '2026-04-30',
          filedDate: '2026-05-05',
          documentBarCode: 'BC-APR',
        },
        // September original (version 1)
        {
          orgID: 501,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Pre-General Statement',
          reportVersionID: 1,
          endDate: '2026-09-30',
          filedDate: '2026-10-05',
          documentBarCode: 'BC-SEP-V1',
        },
        // September amended (version 2 -> replaces version 1!)
        {
          orgID: 501,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Pre-General Statement',
          reportVersionID: 2,
          endDate: '2026-09-30',
          filedDate: '2026-10-12',
          documentBarCode: 'BC-SEP-V2',
        },
      ],
      TODAY,
    );

    expect(newestFiledDate).toBe('2026-10-12');
    expect(statements).toHaveLength(1);
    expect(statements[0]).toMatchObject({
      orgId: '501',
      reportVersionId: 2,
      endDate: '2026-09-30',
      documentBarCode: 'BC-SEP-V2',
      isYearEnd: false,
    });
  });

  it('leaves legislative cash empty (never 0) and holds $0 spending on April/September interim statements', () => {
    const directory = parseNdCandidateDirectory([
      {
        entityId: 501,
        candidateName: 'Prairie, Morgan',
        office: 'State Representative',
        district: 'District 14',
      },
      {
        entityId: 502,
        candidateName: 'Dakota, Casey',
        office: 'Governor and Lt. Governor',
        district: 'Statewide',
      },
    ]);

    // 1. Legislative September Pre-General statement: cash MUST be null (never 0) and $0 spent MUST be held!
    const legInterim = parseNdStatementPdfText(
      `
        CAMPAIGN FINANCIAL STATEMENT - OVERVIEW
        Total Receipts: $14,250.00
        Total Expenditures: $0.00
      `,
      {
        ref: {
          orgId: '501',
          reportId: 'R-501',
          reportVersionId: 2,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Pre-General Statement',
          endDate: '2026-09-30',
          filedDate: '2026-10-12',
          documentBarCode: 'BC-SEP-V2',
          year: 2026,
          isYearEnd: false,
        },
        candidate: directory.get('501') ?? null,
      },
    );
    expect(legInterim.kind).toBe('statement');
    if (legInterim.kind === 'statement') {
      expect(legInterim.statement).toMatchObject({
        orgId: '501',
        candidateName: 'Prairie, Morgan',
        office: 'State Representative',
        district: 'District 14',
        periodFrom: '2026-01-01',
        periodTo: '2026-09-30',
        raisedCents: 1425000,
        spentCents: null,
        spentHeldForInterim: true,
        openingCashCents: null,
        closingCashCents: null,
      });
    }

    // 2. Statewide Year-End statement with all 4 balanced figures -> emits cash + StateFiledReport!
    const statewideYearEnd = parseNdStatementPdfText(
      `
        CAMPAIGN FINANCIAL STATEMENT - OVERVIEW
        Starting Balance: $25,000.00
        Total Receipts: $80,000.00
        Total Expenditures: $60,000.00
        Ending Balance: $45,000.00
      `,
      {
        ref: {
          orgId: '502',
          reportId: 'R-502',
          reportVersionId: 1,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Year-End Statement',
          endDate: '2026-12-31',
          filedDate: '2026-12-31',
          documentBarCode: 'BC-YE-502',
          year: 2026,
          isYearEnd: true,
        },
        candidate: directory.get('502') ?? null,
      },
    );
    expect(statewideYearEnd.kind).toBe('statement');
    if (statewideYearEnd.kind === 'statement') {
      expect(statewideYearEnd.statement).toMatchObject({
        periodFrom: '2026-01-01',
        raisedCents: 8000000,
        spentCents: 6000000,
        spentHeldForInterim: false,
        openingCashCents: 2500000,
        closingCashCents: 4500000,
      });
      expect(statewideYearEnd.filedReport?.closingCashCents).toBe(4500000);
    }

    // 3. Imbalanced statewide statement -> held!
    const imbalanced = parseNdStatementPdfText(
      `
        Starting Balance: $25,000.00
        Total Receipts: $80,000.00
        Total Expenditures: $60,000.00
        Ending Balance: $99,999.00
      `,
      {
        ref: {
          orgId: '502',
          reportId: 'R-503',
          reportVersionId: 1,
          reportFormType: 'Campaign Financial Statement',
          reportName: 'Year-End Statement',
          endDate: '2026-12-31',
          filedDate: '2026-12-31',
          documentBarCode: 'BC-YE-503',
          year: 2026,
          isYearEnd: true,
        },
        candidate: directory.get('502') ?? null,
      },
    );
    expect(imbalanced.kind).toBe('held');
  });
});

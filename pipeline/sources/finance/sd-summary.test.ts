import { describe, expect, it } from 'vitest';
import type { ContestOffice } from '../../filings/types.ts';
import {
  SD_SUMMARY_SOURCE_ID,
  SOURCE_IDS,
  buildSdSummaryRow,
  parseSdCommitteeFilingsHtml,
  parseSdCommitteeListHtml,
  parseSdPdfSummaryText,
  resolveSdFinanceOffice,
  sdDocumentUrl,
} from './sd-summary.ts';
import { datedCashBalance } from './common.ts';
import { emptySummaryCounts } from './types.ts';

const TODAY = '2026-12-24';

describe('sd-summary', () => {
  it('declares registered source id and builds root /Document.aspx URLs (never under /Search/)', () => {
    expect(SOURCE_IDS).toEqual([SD_SUMMARY_SOURCE_ID]);
    expect(sdDocumentUrl('98765')).toBe(
      'https://sdcfr.sdsos.gov/Document.aspx?DocumentID=98765&type=doc',
    );
    expect(sdDocumentUrl('98765')).not.toContain('/Search/Document.aspx');
  });

  it('parses committee list, flags type=img scans, and verifies PDF balance arithmetic', () => {
    const searchHtml = `
      <table>
        <tr><td><a href="SearchResults.aspx?cid=421">Fixture House Candidate</a></td><td>State Representative</td><td>District 27</td></tr>
        <tr><td><a href="SearchResults.aspx?cid=422">private.email@example.test</a></td><td>State Senator</td><td>District 15</td></tr>
      </table>
    `;
    const committees = parseSdCommitteeListHtml(searchHtml);
    expect(committees).toHaveLength(1);
    expect(committees[0]).toMatchObject({
      cid: '421',
      name: 'Fixture House Candidate',
      officeText: 'State Representative',
      district: '27',
    });

    const filingsHtml = `
      <table>
        <tr><td><a href="/Document.aspx?DocumentID=9002&type=img">2026 Pre-General Scan</a></td><td>10/20/2026</td></tr>
        <tr><td><a href="/Document.aspx?DocumentID=9001&type=doc">2026 Pre-General Report</a></td><td>10/19/2026</td></tr>
      </table>
    `;
    const filings = parseSdCommitteeFilingsHtml(filingsHtml, TODAY);
    expect(filings).toHaveLength(2);
    expect(filings.find((f) => f.documentId === '9002')?.isScan).toBe(true);
    const docFiling = filings.find((f) => f.documentId === '9001');
    expect(docFiling?.isScan).toBe(false);

    // Balanced PDF text matching samples.csv (SD House 27: 6546.63 + 1100.00 - 500.00 = 7146.63).
    const balancedPdfText = `
      2026 Pre-General Campaign Finance Disclosure Statement
      Reporting Period Ending: 10/19/2026
      Beginning Balance: $6,546.63
      Total Contributions: $1,100.00
      Total Expenditures: $500.00
      Ending Cash Balance: $7,146.63
    `;
    const parsed = parseSdPdfSummaryText(balancedPdfText, TODAY);
    expect(parsed).toMatchObject({
      openingCents: 654663,
      raisedCents: 110000,
      spentCents: 50000,
      closingCents: 714663,
      reportDate: '2026-10-19',
      electionYear: 2026,
      balancesWithinTolerance: true,
    });

    const [firstCommittee] = committees;
    expect(firstCommittee).toBeDefined();
    expect(docFiling).toBeDefined();
    expect(parsed).not.toBeNull();
    if (firstCommittee === undefined || docFiling === undefined || parsed === null) {
      return;
    }
    const counts = emptySummaryCounts();
    const row = buildSdSummaryRow({
      committee: firstCommittee,
      filing: docFiling,
      pdf: parsed,
      counts,
    });
    expect(row).toMatchObject({
      state: 'SD',
      filerId: '421',
      raisedCents: 110000,
      spentCents: 50000,
      cashOnHandCents: 714663,
      reportDate: '2026-10-19',
    });
    expect(row).not.toBeNull();
    if (row !== null) {
      expect(datedCashBalance(row, TODAY)).not.toBeNull();
    }
  });

  it('skips unbalanced PDFs and withholds negative closing balances without clamping to 0', () => {
    const unbalancedText = `
      2026 Pre-General Report
      Reporting Period Ending: 10/19/2026
      Beginning Balance: $1,000.00
      Total Contributions: $500.00
      Total Expenditures: $200.00
      Ending Cash Balance: $9,999.00
    `;
    const unbalanced = parseSdPdfSummaryText(unbalancedText, TODAY);
    expect(unbalanced?.balancesWithinTolerance).toBe(false);

    const counts = emptySummaryCounts();
    const committee = {
      cid: '421',
      name: 'Fixture House Candidate',
      officeText: 'State Representative',
      district: '27',
    };
    const filing = {
      documentId: '9001',
      reportName: '2026 Pre-General Report',
      filedDate: '2026-10-19',
      isScan: false,
      url: sdDocumentUrl('9001'),
    };
    expect(unbalanced).not.toBeNull();
    if (unbalanced !== null) {
      expect(buildSdSummaryRow({ committee, filing, pdf: unbalanced, counts })).toBeNull();
    }
    expect(counts.unbalancedSkipped).toBe(1);

    // Negative closing cash balances arithmetically (0 + 100 - 250 = -150) -> cash withheld as null!
    const negativeText = `
      2026 Pre-General Report
      Reporting Period Ending: 10/19/2026
      Beginning Balance: $0.00
      Total Contributions: $100.00
      Total Expenditures: $250.00
      Ending Cash Balance: -$150.00
    `;
    const negParsed = parseSdPdfSummaryText(negativeText, TODAY);
    expect(negParsed?.balancesWithinTolerance).toBe(true);
    expect(negParsed).not.toBeNull();
    if (negParsed !== null) {
      const negRow = buildSdSummaryRow({ committee, filing, pdf: negParsed, counts });
      expect(negRow?.cashOnHandCents).toBeNull();
      expect(negRow?.reportDate).toBeNull();
    }
    expect(counts.negativeWithheld).toBe(1);
  });

  it('refuses and strips personal contact data (email, phone, home address) from PDF text and HTML', () => {
    const pdfWithPii = `
      2026 Pre-General Campaign Finance Disclosure Statement
      Candidate Email: private.sd@example.test
      Treasurer Phone: 605-555-0177
      Home Address: 200 Capitol Avenue, Pierre SD 57501
      Reporting Period Ending: 10/19/2026
      Beginning Balance: $573.05
      Total Contributions: $530.00
      Total Expenditures: $128.49
      Ending Cash Balance: $974.56
    `;
    const parsed = parseSdPdfSummaryText(pdfWithPii, TODAY);
    expect(parsed?.closingCents).toBe(97456);
    if (parsed === null) {
      return;
    }
    const row = buildSdSummaryRow({
      committee: { cid: '500', name: 'Clean Senator', officeText: 'State Senator', district: '15' },
      filing: {
        documentId: '9050',
        reportName: '2026 Pre-General',
        filedDate: '2026-10-19',
        isScan: false,
        url: sdDocumentUrl('9050'),
      },
      pdf: parsed,
    });
    const body = JSON.stringify(row);
    expect(body).not.toContain('private.sd@example.test');
    expect(body).not.toContain('605-555-0177');
    expect(body).not.toContain('200 Capitol Avenue');
  });

  it('resolves South Dakota legislative and statewide offices', () => {
    const offices: ContestOffice[] = [
      {
        slug: 'sd-attorney-general',
        title: 'Attorney General of South Dakota',
        jurisdictionKey: 'state:SD',
        districtKey: 'state:SD',
        officeTypeId: 'attorney-general',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveSdFinanceOffice('Attorney General||', offices)).toBe('sd-attorney-general');
  });
});

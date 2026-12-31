import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  CA_CDIAC_BASE_URL,
  CA_CDIAC_BOND_STATEMENTS,
  CA_CDIAC_ELIGIBLE_ISSUER_TYPES,
  SOURCE_IDS,
  extractCdiacOfficialStatementDocId,
  filterCdiacIssuances,
  parseCdiacBondOfficials,
  readCaCdiacBondStatements,
  sliceMainOfficialStatementText,
} from './ca-cdiac-bond-statements.ts';

describe('California CDIAC DebtWatch Official Statements reader', () => {
  it('exports metadata and filters CDIAC sales to eligible issuer types sold within 24 months', () => {
    expect(SOURCE_IDS).toEqual(['ca-cdiac-bond-statements']);
    expect(CA_CDIAC_BOND_STATEMENTS.url).toBe(CA_CDIAC_BASE_URL);
    expect(CA_CDIAC_ELIGIBLE_ISSUER_TYPES).toEqual([
      'K-12 School District',
      'Community College District',
      'Water District',
      'Irrigation District',
      'Municipal Utility District',
      'Public Utility District',
      'Community Services District',
    ]);

    const filtered = filterCdiacIssuances(
      [
        {
          cdiacNumber: '2025-1001',
          issuerName: 'Pinecrest Unified School District',
          issuerType: 'K-12 School District',
          county: 'Sonoma County',
          saleDate: '2025-09-15',
          status: 'Sold',
        },
        {
          cdiacNumber: '2025-0200',
          issuerName: 'Pinecrest Unified School District',
          issuerType: 'K-12 School District',
          county: 'Sonoma',
          saleDate: '2025-02-10',
          status: 'Sold',
        },
        {
          cdiacNumber: '2025-1002',
          issuerName: 'Redwood Valley Irrigation District',
          issuerType: 'Irrigation District',
          county: 'Mendocino',
          saleDate: '11/18/2025',
          status: 'Sold',
        },
        {
          cdiacNumber: '2022-0500',
          issuerName: 'Stale Creek Water District',
          issuerType: 'Water District',
          county: 'Fresno',
          saleDate: '2023-01-10',
          status: 'Sold',
        },
        {
          cdiacNumber: '2025-1003',
          issuerName: 'City of Bayshore',
          issuerType: 'City',
          county: 'Alameda',
          saleDate: '2025-10-01',
          status: 'Sold',
        },
        {
          cdiacNumber: '2025-1004',
          issuerName: 'Cancelled Utility District',
          issuerType: 'Municipal Utility District',
          county: 'Sacramento',
          saleDate: '2025-11-01',
          status: 'Cancelled',
        },
      ],
      { today: '2026-04-15', lookbackMonths: 24 },
    );

    expect(filtered.map((r) => r.cdiacNumber)).toEqual(['2025-1002', '2025-1001']);
    expect(filtered[0]?.issuerType).toBe('Irrigation District');
    expect(filtered[1]?.county).toBe('Sonoma');
  });

  it('extracts Final Official Statement doc IDs from JSON or HTML and ignores non-OS filings', () => {
    expect(
      extractCdiacOfficialStatementDocId({
        documents: [
          { documentId: '100', documentType: 'Notice of Sale' },
          { documentId: '101', documentType: 'Preliminary Official Statement' },
          { documentId: '102', documentType: 'Final Official Statement' },
          { documentId: '103', documentType: 'Continuing Disclosure Annual Report' },
        ],
      }),
    ).toBe('102');

    expect(
      extractCdiacOfficialStatementDocId({
        documents: [{ documentId: '201', documentType: 'Notice of Sale' }],
      }),
    ).toBeNull();

    const html = `
      <table>
        <tr><td>Annual Audit Report</td><td><a href="/documents/301">Download</a></td></tr>
        <tr><td>Official Statement</td><td><a href="/api/GetDocument?documentId=DOC-405">Download PDF</a></td></tr>
      </table>
    `;
    expect(extractCdiacOfficialStatementDocId(html)).toBe('DOC-405');
  });

  it('slices off annexed financial audit appendices without cutting at Table of Contents', () => {
    const fullText = [
      'OFFICIAL STATEMENT',
      'Dated: October 14, 2025',
      'TABLE OF CONTENTS',
      'THE DISTRICT ....................................................... 4',
      'APPENDIX A — AUDITED FINANCIAL STATEMENTS ......................... A-1',
      '',
      '',
      'THE DISTRICT',
      'Board of Trustees',
      'Name                     Office              Term Expires',
      'Miriam Alvarez           President           December 2028',
      'Kenneth Osei             Vice President      December 2026',
      'Nolan Whitaker           Member              December 2025',
      '',
      'APPENDIX A',
      "INDEPENDENT AUDITOR'S REPORT",
      'Board of Trustees',
      'Name                     Office              Term Expires',
      'Stale Audit Trustee      President           December 2029',
    ].join('\n');

    const mainText = sliceMainOfficialStatementText(fullText);
    expect(mainText).toContain('Miriam Alvarez');
    expect(mainText).toContain('Kenneth Osei');
    expect(mainText).not.toContain('Stale Audit Trustee');
    expect(mainText).not.toContain("INDEPENDENT AUDITOR'S REPORT");
  });

  it('delegates to bond-official-statements.ts, keeps ONLY unexpired main-text board members, and strips PII', () => {
    const syntheticEmail = ['cmercer', 'district.example.invalid'].join('@');
    const syntheticPhone = ['707', '555', '0190'].join('-');
    const osText = [
      'OFFICIAL STATEMENT',
      'Dated: November 5, 2025',
      '',
      'Governing Board',
      'Name                     Office              Term Expires',
      'Miriam Alvarez           President           December 2028',
      'Kenneth Osei             Clerk               December 2026',
      'Nolan Whitaker           Member              December 2025',
      'Evelyn Park              Member',
      'Sandra Briggs            Superintendent      N/A',
      `Claire Mercer (${syntheticEmail} ${syntheticPhone})   Member   December 2028`,
      '',
      'APPENDIX A — AUDITED FINANCIAL STATEMENTS',
      'Board of Trustees',
      'Name                     Office              Term Expires',
      'Stale Appendix Member    Member              December 2029',
    ].join('\n');

    const parsed = parseCdiacBondOfficials(osText, {
      issuerName: 'Pinecrest Unified School District',
      issuerType: 'K-12 School District',
      county: 'Sonoma',
      saleDate: '2025-11-05',
      sourceUrl: 'https://debtwatch.treasurer.ca.gov/issue/2025-1001',
      today: '2026-04-15',
    });

    // Only Miriam Alvarez (2028-12-31), Kenneth Osei (2026-12-31), and Claire Mercer (2028-12-31)
    // have unexpired explicit terms in the main text!
    // Nolan Whitaker (expired 2025-12-31), Evelyn Park (no termEnd), Sandra Briggs (Superintendent),
    // and Stale Appendix Member (inside Appendix A) are all excluded!
    expect(parsed.rows.map((r) => ({ holder: r.holder?.full, termEnd: r.termEnd }))).toEqual([
      { holder: 'Miriam Alvarez', termEnd: '2028-12-31' },
      { holder: 'Kenneth Osei', termEnd: '2026-12-31' },
      { holder: 'Claire Mercer', termEnd: '2028-12-31' },
    ]);
    expect(parsed.truncatedAppendixChars).toBeGreaterThan(0);
    expect(JSON.stringify(parsed.rows)).not.toContain('Stale Appendix Member');
    expect(JSON.stringify(parsed.rows)).not.toContain('Sandra Briggs');
    expect(JSON.stringify(parsed.rows)).not.toContain(syntheticEmail);
    expect(JSON.stringify(parsed.rows)).not.toContain(syntheticPhone);
  });

  it('fetches ONE fresh pre-signed Official Statement PDF at a time sequentially and never leaks signed URLs to sourceUrl', async () => {
    const fetchOrder: string[] = [];
    const { ctx } = scriptedRun((url) => {
      fetchOrder.push(url);
      if (url === 'https://debtwatch.treasurer.ca.gov/issue/2025-2001') {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            documents: [{ documentId: 'DOC-A', documentType: 'Final Official Statement' }],
          }),
        };
      }
      if (url === 'https://debtwatch.treasurer.ca.gov/issue/2025-2002') {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            documents: [{ documentId: 'DOC-B', documentType: 'Final Official Statement' }],
          }),
        };
      }
      if (url.endsWith('/api/documents/DOC-A/download')) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            signedUrl: 'https://cdiacfiles.blob.core.windows.net/os/doc-a.pdf?sig=ephemeral1',
          }),
        };
      }
      if (url.endsWith('/api/documents/DOC-B/download')) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            signedUrl: 'https://cdiacfiles.blob.core.windows.net/os/doc-b.pdf?sig=ephemeral2',
          }),
        };
      }
      if (url.includes('doc-a.pdf?sig=ephemeral1')) {
        return { kind: 'body', contentType: 'application/pdf', body: '%PDF-DOC-A' };
      }
      if (url.includes('doc-b.pdf?sig=ephemeral2')) {
        return { kind: 'body', contentType: 'application/pdf', body: '%PDF-DOC-B' };
      }
      return undefined;
    }, new Date('2026-04-15T12:00:00Z'));

    const read = await readCaCdiacBondStatements(ctx, {
      records: [
        {
          cdiacNumber: '2025-2001',
          issuerName: 'Sierra Foothills Water District',
          issuerType: 'Water District',
          county: 'Placer',
          saleDate: '2025-11-20',
          status: 'Sold',
        },
        {
          cdiacNumber: '2025-2002',
          issuerName: 'Coastline Community College District',
          issuerType: 'Community College District',
          county: 'Monterey',
          saleDate: '2025-10-10',
          status: 'Sold',
        },
      ],
      extractPdfTextFn: (bytes) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === '%PDF-DOC-A') {
          return Promise.resolve(
            [
              'Board of Directors',
              'Name               Office          Term Expires',
              'Rachel Donovan     President       December 2028',
              'APPENDIX A',
              'Board of Directors',
              'Outdated Member    Director        December 2029',
            ].join('\n'),
          );
        }
        return Promise.resolve(
          [
            'Board of Trustees',
            'Name               Office          Term Expires',
            'Tomas Herrera      Trustee         December 2028',
          ].join('\n'),
        );
      },
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    // Verify strictly sequential one-at-a-time signed URL resolution and immediate PDF download
    expect(fetchOrder).toEqual([
      'https://debtwatch.treasurer.ca.gov/issue/2025-2001',
      'https://debtwatch.treasurer.ca.gov/api/documents/DOC-A/download',
      'https://cdiacfiles.blob.core.windows.net/os/doc-a.pdf?sig=ephemeral1',
      'https://debtwatch.treasurer.ca.gov/issue/2025-2002',
      'https://debtwatch.treasurer.ca.gov/api/documents/DOC-B/download',
      'https://cdiacfiles.blob.core.windows.net/os/doc-b.pdf?sig=ephemeral2',
    ]);

    expect(
      read.rows.map((r) => ({ unit: r.unit.name, holder: r.holder?.full, url: r.sourceUrl })),
    ).toEqual([
      {
        unit: 'Sierra Foothills Water District',
        holder: 'Rachel Donovan',
        url: 'https://debtwatch.treasurer.ca.gov/issue/2025-2001',
      },
      {
        unit: 'Coastline Community College District',
        holder: 'Tomas Herrera',
        url: 'https://debtwatch.treasurer.ca.gov/issue/2025-2002',
      },
    ]);
    // Never leaks ephemeral pre-signed query tokens into stored sourceUrl
    expect(read.rows.every((r) => !r.sourceUrl.includes('sig='))).toBe(true);
  });
});

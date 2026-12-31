import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  FL_AUDITOR_MUNICIPAL,
  FL_AUDITOR_MUNICIPAL_INDEX_URL,
  FL_AUDITOR_MUNICIPAL_KEY,
  SOURCE_IDS,
  extractFlAuditCityOfficials,
  parseFlCityEfilePageHtml,
  parseFlMunicipalIndexHtml,
  readFlAuditorMunicipal,
} from './fl-auditor-municipal.ts';
import { extractOfficersFromPdfPages } from './officer-page-extract.ts';

describe('Florida Auditor General municipal audit roster adapter', () => {
  it('exports source metadata and parses the municipal e-files index strictly on flauditor.gov', () => {
    expect(SOURCE_IDS).toEqual(['fl-auditor-municipal']);
    expect(FL_AUDITOR_MUNICIPAL_KEY).toBe('fl-auditor-municipal');
    expect(FL_AUDITOR_MUNICIPAL.url).toBe(FL_AUDITOR_MUNICIPAL_INDEX_URL);

    const indexHtml = `
      <html>
        <body>
          <nav><a href="/index.html">Home</a><a href="/pages/contact.html">Contact</a></nav>
          <main>
            <table>
              <tr><td><a href="/pages/mun_efile_pages/winter_haven.html">City of Winter Haven</a></td><td>Polk County</td></tr>
              <tr><td><a href="http://www.flauditor.gov/pages/mun_efile_pages/sarasota.html">City of Sarasota</a></td><td>Sarasota</td></tr>
              <tr><td><a href="/pages/mun_efile_pages/havana.html">Town of Havana</a></td><td>Gadsden</td></tr>
              <tr><td><a href="https://offsite.example.test/pages/fake_city.html">City of Offsite</a></td><td>Nowhere</td></tr>
            </table>
          </main>
        </body>
      </html>
    `;

    const entries = parseFlMunicipalIndexHtml(indexHtml, FL_AUDITOR_MUNICIPAL_INDEX_URL);
    expect(entries).toEqual([
      {
        unitName: 'Winter Haven',
        unitKind: 'city',
        county: 'Polk',
        efileUrl: 'https://flauditor.gov/pages/mun_efile_pages/winter_haven.html',
      },
      {
        unitName: 'Sarasota',
        unitKind: 'city',
        county: 'Sarasota',
        efileUrl: 'https://www.flauditor.gov/pages/mun_efile_pages/sarasota.html',
      },
      {
        unitName: 'Havana',
        unitKind: 'town',
        county: 'Gadsden',
        efileUrl: 'https://flauditor.gov/pages/mun_efile_pages/havana.html',
      },
    ]);
  });

  it('selects the newest FY 2025+ annual financial audit report and skips cities with only older reports', () => {
    const cityHtml = `
      <html><body>
        <ul>
          <li><a href="/pages/pdf_files/2024-081.pdf">FY 2024 Annual Financial Audit Report</a></li>
          <li><a href="/pages/pdf_files/2025-112.pdf">FY 2025 Annual Financial Audit Report</a></li>
          <li><a href="/pages/pdf_files/2026-019.pdf">FY 2026 Annual Financial Audit Report</a></li>
          <li><a href="/pages/pdf_files/2026-cra.pdf">FY 2026 Community Redevelopment Agency Audit</a></li>
          <li><a href="https://external.example.test/2027-audit.pdf">FY 2027 Annual Financial Audit Report</a></li>
        </ul>
      </body></html>
    `;

    const parsed = parseFlCityEfilePageHtml(
      cityHtml,
      'https://flauditor.gov/pages/mun_efile_pages/winter_haven.html',
    );
    expect(parsed.selected).toEqual({
      title: 'FY 2026 Annual Financial Audit Report',
      fiscalYear: 2026,
      fyEndDate: '2026-09-30',
      pdfUrl: 'https://flauditor.gov/pages/pdf_files/2026-019.pdf',
      isAnnualFinancialAudit: true,
    });
    expect(parsed.skippedBelowMinFy).toBe(false);

    const oldOnlyHtml = `
      <html><body>
        <ul>
          <li><a href="/pages/pdf_files/2024-044.pdf">FY 2024 Annual Financial Audit Report</a></li>
          <li><a href="/pages/pdf_files/2023-031.pdf">FY 2023 Annual Financial Audit Report</a></li>
        </ul>
      </body></html>
    `;
    const skipped = parseFlCityEfilePageHtml(
      oldOnlyHtml,
      'https://flauditor.gov/pages/mun_efile_pages/old_town.html',
    );
    expect(skipped.selected).toBeNull();
    expect(skipped.skippedBelowMinFy).toBe(true);
  });

  it('scans at most 20 pages, sets FY-end baseline asOf (2025-09-30), rejects staff-only pages like Sarasota, and strips PII', async () => {
    // Build a 25-page synthetic PDF where elected officials appear on page 3 and a decoy on page 22.
    const pages: string[] = Array.from(
      { length: 25 },
      (_, i) => `Filler financial note page ${String(i + 1)}`,
    );
    pages[0] =
      'CITY OF WINTER HAVEN, FLORIDA\nANNUAL COMPREHENSIVE FINANCIAL REPORT\nFor the Fiscal Year Ended September 30, 2025';
    const syntheticEmail = ['mayor', 'winterhaven.example.invalid'].join('@');
    const syntheticPhone = ['863', '555', '0192'].join('-');
    pages[2] = [
      'CITY OF WINTER HAVEN — PRINCIPAL OFFICIALS',
      'Elected Officials',
      `Mayor                         Marcus Halstead          ${syntheticEmail}`,
      `Commissioner                  Evelyn Delgado           ${syntheticPhone}`,
      'City Manager                  Harold Vance',
      'Finance Director              Tessa Sterling',
      'City Attorney                 Gordon Whitaker',
      'City Clerk                    Pauline Mercer',
    ].join('\n');
    pages[21] = ['ELECTED OFFICIALS', 'Commissioner                  Page TwentyTwo Decoy'].join(
      '\n',
    );

    const extracted = await extractFlAuditCityOfficials(new Uint8Array(), {
      unitName: 'Winter Haven',
      unitKind: 'city',
      county: 'Polk',
      fiscalYear: 2025,
      sourceUrl: 'https://flauditor.gov/pages/pdf_files/2025-112.pdf',
      today: '2026-04-15',
      pages,
    });

    expect(extracted.pagesScanned).toBeLessThanOrEqual(20);
    expect(extracted.rejectedStaffOnly).toBe(false);
    expect(extracted.asOfDate).toBe('2025-09-30');
    expect(
      extracted.rows.map((r) => ({ title: r.officeTitle, holder: r.holder?.full, asOf: r.asOf })),
    ).toEqual([
      { title: 'Mayor', holder: 'Marcus Halstead', asOf: '2025-09-30' },
      { title: 'Commissioner', holder: 'Evelyn Delgado', asOf: '2025-09-30' },
    ]);
    // Appointed municipal staff and beyond-page-20 decoy are excluded; inline PII stripped.
    expect(JSON.stringify(extracted.rows)).not.toContain('Harold Vance');
    expect(JSON.stringify(extracted.rows)).not.toContain('Pauline Mercer');
    expect(JSON.stringify(extracted.rows)).not.toContain('Page TwentyTwo Decoy');
    expect(JSON.stringify(extracted.rows)).not.toContain(syntheticEmail);
    expect(JSON.stringify(extracted.rows)).not.toContain(syntheticPhone);

    // Staff-only audit officer page (e.g., Sarasota listing only administrative officers) is rejected cleanly.
    const staffOnlyPages = [
      'CITY OF SARASOTA, FLORIDA\nANNUAL COMPREHENSIVE FINANCIAL REPORT\nFor the Fiscal Year Ended September 30, 2025',
      [
        'CITY OF SARASOTA — PRINCIPAL OFFICIALS',
        'City Manager                  Leonard Briggs',
        'Finance Director              Nadia Morales',
        'City Attorney                 Quentin Foster',
        'City Auditor and Clerk        Sonia Lindqvist',
      ].join('\n'),
    ];
    const staffOnly = await extractFlAuditCityOfficials(new Uint8Array(), {
      unitName: 'Sarasota',
      unitKind: 'city',
      county: 'Sarasota',
      fiscalYear: 2025,
      sourceUrl: 'https://flauditor.gov/pages/pdf_files/2025-sarasota.pdf',
      today: '2026-04-15',
      pages: staffOnlyPages,
    });
    expect(staffOnly.rows).toHaveLength(0);
    expect(staffOnly.rejectedStaffOnly).toBe(true);
    expect(staffOnly.rejectedReason).toBe('staff_only_officer_page');
  });

  it('reads index, city e-file pages, and audit PDFs end-to-end while letting 2026 elections beat FY 2025 asOf', async () => {
    const { ctx } = scriptedRun((url) => {
      if (url === FL_AUDITOR_MUNICIPAL_INDEX_URL) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `<html><body><table>
            <tr><td><a href="/pages/mun_efile_pages/havana.html">Town of Havana</a></td><td>Gadsden</td></tr>
            <tr><td><a href="/pages/mun_efile_pages/sarasota.html">City of Sarasota</a></td><td>Sarasota</td></tr>
            <tr><td><a href="/pages/mun_efile_pages/stale_city.html">City of Stale</a></td><td>Bay</td></tr>
          </table></body></html>`,
        };
      }
      if (url.endsWith('/havana.html')) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `<a href="/pages/pdf_files/2025-havana.pdf">FY 2025 Annual Financial Audit Report</a>`,
        };
      }
      if (url.endsWith('/sarasota.html')) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `<a href="/pages/pdf_files/2025-sarasota.pdf">FY 2025 Annual Financial Audit Report</a>`,
        };
      }
      if (url.endsWith('/stale_city.html')) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `<a href="/pages/pdf_files/2024-stale.pdf">FY 2024 Annual Financial Audit Report</a>`,
        };
      }
      if (url.endsWith('/2025-havana.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'PDF_HAVANA' };
      }
      if (url.endsWith('/2025-sarasota.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'PDF_SARASOTA' };
      }
      return undefined;
    }, new Date('2026-04-20T12:00:00Z'));

    const read = await readFlAuditorMunicipal(ctx, {
      extractPdf: (bytes, opts) => {
        expect(opts.maxPages).toBe(20);
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag === 'PDF_HAVANA') {
          return Promise.resolve(
            extractOfficersFromPdfPages(
              [
                'TOWN OF HAVANA, FLORIDA\nFor the Fiscal Year Ended September 30, 2025',
                [
                  'ELECTED OFFICIALS',
                  'Mayor                         Celia Donovan',
                  'Councilmember                 Darius Bennett',
                ].join('\n'),
              ],
              opts,
            ),
          );
        }
        return Promise.resolve(
          extractOfficersFromPdfPages(
            [
              'CITY OF SARASOTA, FLORIDA\nFor the Fiscal Year Ended September 30, 2025',
              [
                'PRINCIPAL OFFICIALS',
                'City Manager                  Leonard Briggs',
                'Finance Director              Nadia Morales',
                'City Attorney                 Quentin Foster',
              ].join('\n'),
            ],
            opts,
          ),
        );
      },
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(FL_AUDITOR_MUNICIPAL_KEY);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => r.holder?.full)).toEqual(['Celia Donovan', 'Darius Bennett']);
    expect(read.rows.every((r) => r.asOf === '2025-09-30')).toBe(true);
    expect(read.unreadLines.some((l) => l.includes('Sarasota'))).toBe(true);
  });
});

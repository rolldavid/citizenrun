import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES,
  FL_AUDITOR_MUNICIPAL,
  FL_AUDITOR_MUNICIPAL_INDEX_URL,
  FL_AUDITOR_MUNICIPAL_KEY,
  SOURCE_IDS,
  buildFlCityVoteDayResolver,
  extractFlAuditCityOfficials,
  mergeFlAuditorMunicipalRows,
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

  it('normalizes inverted "<Name>, City/Town/Village of" labels, enforces city vote-day freshness, and rotates nightly slices', async () => {
    expect(DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES).toBe(40);
    const indexHtml = `<html><body><table>
      <tr><td><a href="/pages/mun_efile_pages/bonifay.html">Bonifay, City of</a></td><td>Holmes County</td></tr>
      <tr><td><a href="/pages/mun_efile_pages/havana.html">Havana, Town of</a></td><td>Gadsden</td></tr>
      <tr><td><a href="/pages/mun_efile_pages/bal_harbour.html">Bal Harbour, Village of</a></td><td>Miami-Dade</td></tr>
    </table></body></html>`;

    const entries = parseFlMunicipalIndexHtml(indexHtml, FL_AUDITOR_MUNICIPAL_INDEX_URL);
    expect(entries).toEqual([
      {
        unitName: 'Bonifay',
        unitKind: 'city',
        county: 'Holmes',
        efileUrl: 'https://flauditor.gov/pages/mun_efile_pages/bonifay.html',
      },
      {
        unitName: 'Havana',
        unitKind: 'town',
        county: 'Gadsden',
        efileUrl: 'https://flauditor.gov/pages/mun_efile_pages/havana.html',
      },
      {
        unitName: 'Bal Harbour',
        unitKind: 'village',
        county: 'Miami-Dade',
        efileUrl: 'https://flauditor.gov/pages/mun_efile_pages/bal_harbour.html',
      },
    ]);

    const resolver = buildFlCityVoteDayResolver([
      {
        unit_key: 'census:120001',
        name: 'Bonifay city',
        county: 'Holmes County',
        last_vote_date: '2026-03-10',
        next_vote_date: null,
        possible_runoff_date: null,
        held_runoff_only: false,
      },
      {
        unit_key: 'census:120002',
        name: 'Bal Harbour village',
        county: 'Miami-Dade County',
        last_vote_date: '2026-11-17',
        next_vote_date: null,
        possible_runoff_date: null,
        held_runoff_only: false,
      },
    ]);
    const [bonifayEntry, havanaEntry, balHarbourEntry] = entries;
    if (bonifayEntry === undefined || havanaEntry === undefined || balHarbourEntry === undefined) {
      throw new Error('expected 3 parsed FL municipal entries');
    }
    expect(resolver(bonifayEntry)).toBe('2026-03-10');
    expect(resolver(havanaEntry)).toBeNull();
    expect(resolver(balHarbourEntry)).toBe('2026-11-17');

    const pages = [
      'CITY OF BONIFAY, FLORIDA\nFor the Fiscal Year Ended September 30, 2025',
      ['ELECTED OFFICIALS', 'Mayor                         Avery Vance'].join('\n'),
    ];
    // FY 2025 audit (asOf 2025-09-30) MUST be held when city voted in March 2026!
    const heldPreVote = await extractFlAuditCityOfficials(new Uint8Array(), {
      unitName: 'Bonifay',
      unitKind: 'city',
      county: 'Holmes',
      fiscalYear: 2025,
      sourceUrl: 'https://flauditor.gov/pages/pdf_files/2025-bonifay.pdf',
      today: '2026-12-30',
      lastElectionDate: resolver(bonifayEntry),
      pages,
    });
    expect(heldPreVote.rows).toHaveLength(0);

    // Unknown vote date (null) MUST also hold undated audit rows rather than passing a stale default.
    const heldUnknownVote = await extractFlAuditCityOfficials(new Uint8Array(), {
      unitName: 'Havana',
      unitKind: 'town',
      county: 'Gadsden',
      fiscalYear: 2025,
      sourceUrl: 'https://flauditor.gov/pages/pdf_files/2025-havana.pdf',
      today: '2026-12-30',
      lastElectionDate: resolver(havanaEntry),
      pages,
    });
    expect(heldUnknownVote.rows).toHaveLength(0);

    // FY 2026 audit (asOf 2026-09-30) AFTER the March 2026 vote passes cleanly!
    const passedPostVote = await extractFlAuditCityOfficials(new Uint8Array(), {
      unitName: 'Bonifay',
      unitKind: 'city',
      county: 'Holmes',
      fiscalYear: 2026,
      sourceUrl: 'https://flauditor.gov/pages/pdf_files/2026-bonifay.pdf',
      today: '2026-12-30',
      lastElectionDate: resolver(bonifayEntry),
      pages,
    });
    expect(passedPostVote.rows.map((r) => [r.unit.name, r.holder?.full, r.asOf])).toEqual([
      ['Bonifay', 'Avery Vance', '2026-09-30'],
    ]);

    // Rotating slice + incremental merge across two nights preserves unvisited cities.
    const runNight = async (
      isoNow: string,
      priorRows: readonly (typeof passedPostVote.rows)[number][] = [],
    ) => {
      const { ctx } = scriptedRun((url) => {
        if (url === FL_AUDITOR_MUNICIPAL_INDEX_URL) {
          return { kind: 'body', contentType: 'text/html', body: indexHtml };
        }
        if (url.endsWith('/bonifay.html')) {
          return {
            kind: 'body',
            contentType: 'text/html',
            body: `<a href="/pages/pdf_files/2026-bonifay.pdf">FY 2026 Annual Financial Audit Report</a>`,
          };
        }
        if (url.endsWith('/havana.html')) {
          return {
            kind: 'body',
            contentType: 'text/html',
            body: `<a href="/pages/pdf_files/2026-havana.pdf">FY 2026 Annual Financial Audit Report</a>`,
          };
        }
        if (url.endsWith('/bal_harbour.html')) {
          return {
            kind: 'body',
            contentType: 'text/html',
            body: `<a href="/pages/pdf_files/2026-bal_harbour.pdf">FY 2026 Annual Financial Audit Report</a>`,
          };
        }
        return { kind: 'body', contentType: 'application/pdf', body: url };
      }, new Date(isoNow));
      return readFlAuditorMunicipal(ctx, {
        maxMunicipalities: 2,
        rotateByDay: true,
        priorRows,
        resolveLastElectionDate: () => '2026-03-10',
        extractPdf: (bytes, opts) => {
          const url = Buffer.from(bytes).toString('utf8');
          const holder = url.includes('bonifay')
            ? 'Avery Vance'
            : url.includes('havana')
              ? 'Elena Brooks'
              : 'Nadia Okafor';
          return Promise.resolve(
            extractOfficersFromPdfPages(
              [`ELECTED OFFICIALS\nMayor                         ${holder}`],
              opts,
            ),
          );
        },
      });
    };

    const night1 = await runNight('2026-12-30T12:00:00Z');
    expect(night1.kind).toBe('ok');
    if (night1.kind !== 'ok') return;
    expect(night1.rows).toHaveLength(2);

    const night2 = await runNight('2026-12-31T12:00:00Z', night1.rows);
    expect(night2.kind).toBe('ok');
    if (night2.kind !== 'ok') return;
    expect(night2.rows.map((r) => r.unit.name).sort()).toEqual([
      'Bal Harbour',
      'Bonifay',
      'Havana',
    ]);
    expect(mergeFlAuditorMunicipalRows(night1.rows, [])).toHaveLength(2);
  });
});

import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  discoverPikeRoadCommissionersPdfUrl,
  parseGreeneHighwayCommissionersHtml,
  parsePikeRoadCommissionersPdf,
  parseRichlandRoadDistrictsPdf,
  parseSalineTownshipAssessorsHtml,
  parseWillHighwayCommissionersHtml,
  splitExplicitMultiTownships,
} from './il-township-single-office.ts';

function makeEntry(overrides: Partial<CountyLocalDirectoryEntry>): CountyLocalDirectoryEntry {
  return {
    directory: 'il-pike-highway-commissioners',
    state: 'IL',
    county: 'Pike',
    county_geoid: '17149',
    publisher: 'Pike County Highway Department',
    landing_url: 'https://www.pikecountyil.org/county-highway-department/',
    edition_link: {
      href_pattern: 'Road[-_ ]?Commissioners.*\\.pdf$',
      text_pattern: null,
      direct_url:
        'https://www.pikecountyil.org/wp-content/uploads/2025/07/Road-Commissioners-by-Township-2025-2029-updated-07.25.2025.pdf',
      pick: 'newest_year',
    },
    format: 'pdf',
    shape: 'il_county_book',
    voter_report_kind: null,
    term_date_order: 'none',
    term_end_day: null,
    skip_words: [],
    expected_refresh_by: '2027-12-31',
    turnover_hold_on: null,
    edition_date: '2025-07-25',
    last_election_date: '2025-04-01',
    effective_from: null,
    expected_kinds: ['township'],
    county_board: null,
    column_split: false,
    title_after_name: false,
    name_order: 'first_last',
    max_bytes: null,
    notes: null,
    ...overrides,
  };
}

function pdfLine(y: number, cols: readonly [number, string][]): PdfLine {
  return cols.map(([x, str]) => ({ str, x, y, width: str.length * 5 }));
}

describe('Illinois single-office-per-township readers', () => {
  it('discovers the newest Pike County Road Commissioners PDF edition link dynamically', () => {
    const html = `
      <main>
        <a href="/wp-content/uploads/2025/06/Road-Commissioners-by-Township-2025-2029-updated-06.04.2025.pdf">Road Commissioners June</a>
        <a href="/wp-content/uploads/2025/07/Road-Commissioners-by-Township-2025-2029-updated-07.25.2025.pdf">Road Commissioners July</a>
        <a href="https://example.invalid/Road-Commissioners-2029.pdf">Off-host PDF</a>
      </main>
    `;
    expect(
      discoverPikeRoadCommissionersPdfUrl(
        html,
        'https://www.pikecountyil.org/county-highway-department/',
      ),
    ).toBe(
      'https://www.pikecountyil.org/wp-content/uploads/2025/07/Road-Commissioners-by-Township-2025-2029-updated-07.25.2025.pdf',
    );
  });

  it('parses Pike County Road Commissioners PDF with title term years and zero PII', () => {
    const entry = makeEntry({});
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [[40, 'PIKE COUNTY ROAD COMMISSIONERS BY TOWNSHIP 2025-2029']]),
        pdfLine(710, [
          [40, 'Township'],
          [160, 'Commissioner'],
          [320, 'Address'],
          [480, 'Phone'],
        ]),
        pdfLine(690, [
          [40, 'Barry'],
          [160, 'Avery Sample'],
          [320, '100 Main St, Barry IL 62312'],
          [480, '217-555-0101'],
        ]),
        pdfLine(670, [
          [40, 'Chambersburg'],
          [160, 'Jordan Example'],
          [320, 'PO Box 42, Example IL'],
          [480, '217-555-0102'],
        ]),
      ],
    ];
    const rows = parsePikeRoadCommissionersPdf(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['Barry', 'Highway Commissioner', 'Avery Sample', '2025', '2029'],
      ['Chambersburg', 'Highway Commissioner', 'Jordan Example', '2025', '2029'],
    ]);
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('100 Main St');
    expect(serialized).not.toContain('PO Box');
    expect(serialized).not.toContain('555-0101');
  });

  it('parses Richland County multi-line PDF with street lines before and after the name', () => {
    const entry = makeEntry({
      directory: 'il-richland-highway-commissioners',
      county: 'Richland',
      county_geoid: '17159',
      edition_date: '2026-02-11',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url:
          'https://richlandcounty.illinois.gov/wp-content/uploads/2025/07/Road-District-Commissioner-List-2026.pdf',
        pick: 'direct',
      },
    });
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [[40, 'Richland County Road District Commissioner List']]),
        pdfLine(710, [[40, 'Bonpas Road District']]),
        pdfLine(695, [[160, '100 County Road 400']]),
        pdfLine(680, [[160, 'Morgan Fixture']]),
        pdfLine(665, [[160, 'Olney, IL 62450']]),
        pdfLine(650, [[160, '618-555-0111']]),
        pdfLine(620, [[40, 'Denver Township']]),
        pdfLine(605, [[160, 'Casey Example']]),
        pdfLine(590, [[160, '200 Rural Route 2']]),
      ],
    ];
    const rows = parseRichlandRoadDistrictsPdf(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bonpas', 'Highway Commissioner', 'Morgan Fixture'],
      ['Denver', 'Highway Commissioner', 'Casey Example'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('County Road 400');
    expect(JSON.stringify(rows)).not.toContain('555-0111');
  });

  it('parses Greene County highway commissioners and ignores the city contacts table below', () => {
    const entry = makeEntry({
      directory: 'il-greene-highway-commissioners',
      county: 'Greene',
      county_geoid: '17061',
      format: 'html',
      edition_date: null,
    });
    const html = `
      <main>
        <h2>Township Highway Commissioners</h2>
        <table>
          <tr><th>Township</th><th>Commissioner</th><th>Phone</th></tr>
          <tr><td>Athensville</td><td>Riley Sample</td><td>217-555-0121</td></tr>
          <tr><td>Bluffdale</td><td>Quinn Example</td><td>217-555-0122</td></tr>
        </table>
        <h2>City Contacts</h2>
        <table>
          <tr><th>City</th><th>Contact</th><th>Phone</th></tr>
          <tr><td>Carrollton</td><td>Pat Citystaff</td><td>217-555-0129</td></tr>
          <tr><td>White Hall</td><td>Sam Citystaff</td><td>217-555-0128</td></tr>
        </table>
      </main>
    `;
    const rows = parseGreeneHighwayCommissionersHtml(
      html,
      entry,
      'https://greenecountyil.org/highway-department/',
      '2026-12-29',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Athensville', 'Highway Commissioner', 'Riley Sample'],
      ['Bluffdale', 'Highway Commissioner', 'Quinn Example'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('Citystaff');
    expect(JSON.stringify(rows)).not.toContain('555-0121');
  });

  it('parses Saline County multi-township shared assessors and drops phones', () => {
    expect(splitExplicitMultiTownships('Brushy / Long Branch / Rector')).toEqual([
      'Brushy',
      'Long Branch',
      'Rector',
    ]);
    const entry = makeEntry({
      directory: 'il-saline-township-assessors',
      county: 'Saline',
      county_geoid: '17165',
      format: 'html',
      edition_date: null,
    });
    const html = `
      <main>
        <table>
          <tr><th>Township</th><th>Assessor</th><th>Phone</th></tr>
          <tr><td>Brushy / Long Branch / Rector</td><td>Taylor Shared</td><td>618-555-0141</td></tr>
          <tr><td>Harrisburg</td><td>Jordan Single</td><td>618-555-0142</td></tr>
        </table>
      </main>
    `;
    const rows = parseSalineTownshipAssessorsHtml(
      html,
      entry,
      'https://salinecounty.illinois.gov/assessor/township-assessors/',
      '2026-12-29',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.bodyName, r.holder?.full])).toEqual([
      [
        'Brushy',
        'Assessor',
        'Multi-Township Assessment District (Brushy, Long Branch, Rector)',
        'Taylor Shared',
      ],
      [
        'Long Branch',
        'Assessor',
        'Multi-Township Assessment District (Brushy, Long Branch, Rector)',
        'Taylor Shared',
      ],
      [
        'Rector',
        'Assessor',
        'Multi-Township Assessment District (Brushy, Long Branch, Rector)',
        'Taylor Shared',
      ],
      ['Harrisburg', 'Assessor', null, 'Jordan Single'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('555-0141');
  });

  it('parses Will County township highway commissioners HTML table and drops addresses/phones', () => {
    const entry = makeEntry({
      directory: 'il-will-highway-commissioners',
      county: 'Will',
      county_geoid: '17197',
      format: 'html',
      edition_date: null,
    });
    const html = `
      <main>
        <table>
          <tr><th>Township</th><th>Highway Commissioner</th><th>Address</th><th>Phone</th></tr>
          <tr><td>Channahon Township</td><td>Avery Sample</td><td>100 Road St</td><td>815-555-0161</td></tr>
          <tr><td>Crete Township</td><td>Morgan Fixture</td><td>200 Lane Ave</td><td>815-555-0162</td></tr>
        </table>
      </main>
    `;
    const rows = parseWillHighwayCommissionersHtml(
      html,
      entry,
      'https://willcounty.gov/County-Offices/Economic-Development/Division-of-Transportation/Township-Highway-Commissioners',
      '2026-12-29',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Channahon', 'Highway Commissioner', 'Avery Sample'],
      ['Crete', 'Highway Commissioner', 'Morgan Fixture'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('100 Road St');
    expect(JSON.stringify(rows)).not.toContain('555-0161');
  });
});

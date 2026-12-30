import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  isAllowedMcDonoughUrl,
  isStaleIlAssessorEdition,
  joinMultiTownshipDistrictName,
  parseIlCountyAssessorsHtml,
  parseIlCountyAssessorsPdf,
} from './il-county-assessors.ts';

function makeEntry(overrides: Partial<CountyLocalDirectoryEntry>): CountyLocalDirectoryEntry {
  return {
    directory: 'il-edgar-township-assessors',
    state: 'IL',
    county: 'Edgar',
    county_geoid: '17045',
    publisher: 'Edgar County Supervisor of Assessments',
    landing_url: 'https://edgarcountyillinois.com/offices/assessor/',
    edition_link: {
      href_pattern: null,
      text_pattern: null,
      direct_url: 'https://edgarcountyillinois.com/offices/assessor/',
      pick: 'direct',
    },
    format: 'html',
    shape: 'il_county_book',
    voter_report_kind: null,
    term_date_order: 'none',
    term_end_day: null,
    skip_words: [],
    expected_refresh_by: '2027-12-31',
    turnover_hold_on: null,
    edition_date: '2026',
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

describe('Illinois 13-county assessment office readers', () => {
  it('distinguishes elected, contracted (never elected), and vacant assessors while joining multi-township lines', () => {
    const entry = makeEntry({});
    const html = `
      <main>
        <table>
          <tr><th>Township</th><th>Assessor</th><th>Status</th><th>Address</th><th>Phone</th></tr>
          <tr><td>Paris</td><td>Avery Sample</td><td>Elected</td><td>100 Main St</td><td>217-555-0101</td></tr>
          <tr><td>Brouilletts Creek / Edgar / Prairie</td><td>Jordan Example</td><td>Contracted</td><td>200 Oak Ave</td><td>217-555-0102</td></tr>
          <tr><td>Symmes</td><td>No Candidate - Assessed by County</td><td>Vacant</td><td></td><td></td></tr>
        </table>
      </main>
    `;

    const parsed = parseIlCountyAssessorsHtml(
      html,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(parsed.staleRefused).toBe(false);
    expect(parsed.electedCount).toBe(1);
    expect(parsed.contractedCount).toBe(3);
    expect(parsed.vacantTownships).toEqual(['Symmes']);

    const paris = parsed.rows.find((r) => r.unit.name === 'Paris');
    expect(paris?.selection).toBe('elected');
    expect(paris?.holder?.full).toBe('Avery Sample');
    expect(paris?.bodyName).toBeNull();

    const shared = parsed.rows.filter((r) => r.holder?.full === 'Jordan Example');
    expect(shared).toHaveLength(3);
    expect(shared.every((r) => r.selection === 'appointed')).toBe(true);
    expect(shared.every((r) => r.selection !== 'elected')).toBe(true);
    expect(shared[0]?.bodyName).toBe(
      joinMultiTownshipDistrictName(['Brouilletts Creek', 'Edgar', 'Prairie']),
    );

    // Vacant seat is NEVER emitted as a holder.
    expect(parsed.rows.find((r) => r.unit.name === 'Symmes')).toBeUndefined();
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('100 Main St');
    expect(serialized).not.toContain('555-0101');
  });

  it('parses Iroquois PDF with elected, contracted, and vacant assessors and zero PII', () => {
    const entry = makeEntry({
      directory: 'il-iroquois-township-assessors',
      county: 'Iroquois',
      county_geoid: '17075',
      format: 'pdf',
      edition_date: '2026-01',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url:
          'https://iroquoiscountyil.gov/wp-content/uploads/2026/01/Current-Assessor-List2026.pdf',
        pick: 'direct',
      },
    });
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [[40, 'IROQUOIS COUNTY CURRENT ASSESSOR LIST 2026']]),
        pdfLine(710, [
          [40, 'Township'],
          [180, 'Assessor'],
          [340, 'Status'],
          [460, 'Phone'],
        ]),
        pdfLine(690, [
          [40, 'Middleport'],
          [180, 'Morgan Sample'],
          [340, 'Elected'],
          [460, '815-555-0151'],
        ]),
        pdfLine(670, [
          [40, 'Milford & Lovejoy'],
          [180, 'Casey Fixture'],
          [340, 'Contracted'],
          [460, '815-555-0152'],
        ]),
        pdfLine(650, [
          [40, 'Papineau'],
          [180, 'Vacant'],
          [340, 'Assessed by County'],
          [460, ''],
        ]),
      ],
    ];
    const parsed = parseIlCountyAssessorsPdf(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(parsed.electedCount).toBe(1);
    expect(parsed.contractedCount).toBe(2);
    expect(parsed.vacantTownships).toEqual(['Papineau']);
    expect(parsed.rows.filter((r) => r.selection === 'appointed')).toHaveLength(2);
    expect(JSON.stringify(parsed.rows)).not.toContain('555-0151');
  });

  it('refuses stale 2025-ending Sangamon lists and forbids McDonough directory listing URLs', () => {
    expect(isStaleIlAssessorEdition('Township Assessors', 'Sangamon')).toBe(true);
    expect(isStaleIlAssessorEdition('Terms ending 2025', 'Fulton')).toBe(true);
    expect(isStaleIlAssessorEdition('Terms ending 2029', 'Fulton')).toBe(false);

    expect(
      isAllowedMcDonoughUrl('https://mcg.mcdonough.il.us/documents/Assessors/assessors.pdf'),
    ).toBe(true);
    expect(isAllowedMcDonoughUrl('https://mcg.mcdonough.il.us/documents/Assessors/')).toBe(false);
    expect(isAllowedMcDonoughUrl('https://mcg.mcdonough.il.us/documents/')).toBe(false);
  });
});

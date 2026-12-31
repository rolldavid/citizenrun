import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  MT_COUNTY_BOARDS_WAVE2,
  MT_FALLON_BOARDS_URL,
  MT_PONDERA_BOARDS_URL,
  MT_VALLEY_BOARDS_URL,
  MT_WAVE2_EXCLUDED_COUNTIES,
  SOURCE_IDS,
  extractFallonBoardsPdfLink,
  parseMtFallonCountyBoardsText,
  parseMtPonderaCountyBoardsHtml,
  parseMtValleyCountyBoardsHtml,
} from './mt-county-boards-wave2.ts';
import { rowCarriesContact } from './types.ts';

describe('mt-county-boards-wave2 (Valley, Fallon, Pondera county boards)', () => {
  it('declares source metadata and explicitly excludes Hill County and Granite County', () => {
    expect(SOURCE_IDS).toEqual(['mt-county-boards-wave2']);
    expect(MT_COUNTY_BOARDS_WAVE2.state).toBe('MT');
    expect(MT_COUNTY_BOARDS_WAVE2.hosts).toEqual([
      'www.valleycountymt.gov',
      'falloncountymt.gov',
      'www.ponderacountymt.gov',
    ]);
    expect(MT_WAVE2_EXCLUDED_COUNTIES.map((c) => c.county)).toEqual([
      'Hill County',
      'Granite County',
    ]);
    expect(MT_COUNTY_BOARDS_WAVE2.hosts.some((h) => /hill|granite/iu.test(h))).toBe(false);
  });

  it('parses Valley County Hinsdale and Saint Marie fire boards with null terms and zero contact PII', () => {
    const html = `
      <html><body><main>
        <h2>Fair Board</h2>
        <p>Skip Advisory</p>
        <h2>Hinsdale Rural Fire District</h2>
        <ul>
          <li>Avery Hollow - Chairman (406) 555-0111</li>
          <li>Jordan Brook</li>
        </ul>
        <h2>St. Marie Fire District</h2>
        <ul>
          <li>Casey Vale</li>
          <li>Morgan Pine | 100 Prairie Rd, Glasgow, MT 59230</li>
        </ul>
        <h2>Museum Board</h2>
        <p>Ignore Member</p>
      </main></body></html>
    `;

    const parsed = parseMtValleyCountyBoardsHtml(html, {
      sourceUrl: MT_VALLEY_BOARDS_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.map((r) => r.unit.name)).toEqual([
      'Hinsdale Rural Fire District',
      'Hinsdale Rural Fire District',
      'Saint Marie Rural Fire District',
      'Saint Marie Rural Fire District',
    ]);
    for (const row of parsed.rows) {
      expect(row.unit.county).toBe('Valley County');
      expect(row.termStart).toBeNull();
      expect(row.termEnd).toBeNull();
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('strips home addresses in Fallon County January 2025 document and seats ONLY terms ending after 2026', () => {
    const pdfLink = extractFallonBoardsPdfLink(
      `<a href="/wp-content/uploads/2025/01/County-Boards-2025.pdf">2025 County Boards Roster</a>`,
      MT_FALLON_BOARDS_URL,
    );
    expect(pdfLink).toBe(
      'https://falloncountymt.gov/wp-content/uploads/2025/01/County-Boards-2025.pdf',
    );

    const lines = [
      'Fallon County Boards Directory - January 2025',
      'Baker Rural Fire District',
      'Avery Hollow | 200 Example Ave, Baker, MT 59313 | 406-555-0120 | Term Expires 2027',
      'Jordan Brook | PO Box 100, Example, MT 59313 | Term Expires 2026',
      'Casey Vale | Term Expires 2025',
      'Plevna Rural Fire District',
      'Morgan Pine | 100 Sample St, Plevna, MT 59344 | 2025-2028',
      'Taylor Reed | 12/31/2026',
      'Fallon County Water and Sewer District',
      'Quinn Cedar, Chairperson | 200 Sample Rd, Baker, MT 59313 | Term Expires 2028',
      'Rowan Frost, Secretary/Treasurer | Term Expires 2028',
      'North Baker Water and Sewer District',
      'Sage Meadow | 300 Sample Rd, Baker, MT 59313 | 05/31/2027',
      'Skyler Birch | No term printed',
    ];

    const parsed = parseMtFallonCountyBoardsText(lines, {
      sourceUrl: MT_FALLON_BOARDS_URL,
      readOn: '2026-12-30',
    });

    // Only terms ending after 2026 (2027, 2028) are seated; 2025, 2026, unprinted, and Secretary are dropped.
    expect(parsed.droppedEndedTerms).toBe(4);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Avery Hollow',
      'Quinn Cedar',
      'Sage Meadow',
      'Morgan Pine',
    ]);

    for (const row of parsed.rows) {
      expect(row.unit.county).toBe('Fallon County');
      expect(row.asOf).toBe('2025-01');
      expect(Number(row.termEnd?.slice(0, 4))).toBeGreaterThan(2026);
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Example|Sample|PO Box|555-01|59313|59344/iu);
    }

    for (const line of parsed.unread) {
      expect(looksPersonal(line)).toBe(false);
    }
  });

  it('parses Pondera County Rural Fire District board and skips advisory boards and expired terms', () => {
    const html = `
      <html><body><main>
        <h2>Airport Board</h2>
        <p>Ignore Advisory (2025–2028)</p>
        <h2>Rural Fire District Board</h2>
        <ul>
          <li>Avery Hollow (2022–2024)</li>
          <li>Jordan Brook (2025–2028)</li>
          <li>Casey Vale (2024–2027)</li>
        </ul>
        <h2>Weed Board</h2>
        <p>Ignore Weed (2025–2028)</p>
      </main></body></html>
    `;

    const parsed = parseMtPonderaCountyBoardsHtml(html, {
      sourceUrl: MT_PONDERA_BOARDS_URL,
      readOn: '2026-12-30',
    });

    expect(parsed.droppedEndedTerms).toBe(1);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual(['Casey Vale', 'Jordan Brook']);
    for (const row of parsed.rows) {
      expect(row.unit).toEqual({
        state: 'MT',
        name: 'Pondera County Rural Fire District',
        kind: 'special_district',
        county: 'Pondera County',
      });
      expect(rowCarriesContact(row)).toBe(false);
    }
  });
});

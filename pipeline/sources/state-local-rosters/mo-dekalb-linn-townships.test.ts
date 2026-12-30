import { describe, expect, it } from 'vitest';
import type { PdfLine } from './batch23-shared.ts';
import { HELD_COUNTY_LOCAL_DIRECTORIES } from './county-local-directories.ts';
import {
  discoverMoDeKalbTownshipPdfUrl,
  parseMoDeKalbTownshipsPdfPages,
  parseMoLinnTownshipsHtml,
} from './mo-local-directories.ts';

function pdfRow(y: number, cols: readonly [number, string][]): PdfLine {
  return cols.map(([x, str]) => ({ str, x, y, width: str.length * 5 }));
}

describe('Missouri DeKalb and Linn County township board readers', () => {
  it('discovers the DeKalb April 2025 text PDF link while skipping the scanned PDF', () => {
    const html = `
      <main>
        <a href="/uploads/dekalb-township-map-scan.pdf">Township Map Scan</a>
        <a href="/uploads/DeKalb-Township-Officials-April-2025.pdf">April 2025 Township Officials</a>
      </main>
    `;
    expect(
      discoverMoDeKalbTownshipPdfUrl(html, 'https://www.dekalbcountymo.com/townships.html'),
    ).toBe('https://www.dekalbcountymo.com/uploads/DeKalb-Township-Officials-April-2025.pdf');
  });

  it('parses DeKalb grid PDF (place on first row only without Township word, skips 3 county officers, maps Trustee-Treasurer, strips contacts)', () => {
    const pages = [
      [
        pdfRow(760, [
          [40, 'DeKalb County Officials'],
          [160, 'County One'],
          [320, 'Presiding Commissioner'],
        ]),
        pdfRow(745, [
          [40, ''],
          [160, 'County Two'],
          [320, 'Associate Commissioner'],
        ]),
        pdfRow(730, [
          [40, ''],
          [160, 'County Three'],
          [320, 'County Clerk'],
        ]),
        pdfRow(700, [
          [40, 'Adams'],
          [160, 'Avery Sample'],
          [320, 'Trustee-Treasurer'],
          [470, '100 Main St'],
          [560, '816-555-0101'],
        ]),
        pdfRow(685, [
          [160, 'Jordan Example'],
          [320, 'Clerk'],
          [470, '200 Oak Rd'],
          [560, '816-555-0102'],
        ]),
        pdfRow(670, [
          [160, 'Casey Fixture'],
          [320, 'Board Member'],
          [470, '300 Elm Ln'],
        ]),
        pdfRow(655, [
          [160, 'Morgan Test'],
          [320, 'Board Member'],
          [470, '400 Pine Ave'],
        ]),
        pdfRow(625, [
          [40, 'Camden'],
          [160, 'Riley North'],
          [320, 'Trustee-Treasurer'],
        ]),
        pdfRow(610, [
          [160, 'Quinn South'],
          [320, 'Clerk'],
        ]),
        pdfRow(595, [
          [160, 'Taylor East'],
          [320, 'Board Member'],
        ]),
        pdfRow(580, [
          [160, 'Dana West'],
          [320, 'Board Member'],
        ]),
      ],
    ];

    const rows = parseMoDeKalbTownshipsPdfPages(
      pages,
      'https://www.dekalbcountymo.com/uploads/DeKalb-Township-Officials-April-2025.pdf',
      '2026-12-29',
    );
    expect(rows).toHaveLength(8);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams', 'Trustee and Treasurer', 'Avery Sample'],
      ['Adams', 'Clerk', 'Jordan Example'],
      ['Adams', 'Board Member', 'Casey Fixture'],
      ['Adams', 'Board Member', 'Morgan Test'],
      ['Camden', 'Trustee and Treasurer', 'Riley North'],
      ['Camden', 'Clerk', 'Quinn South'],
      ['Camden', 'Board Member', 'Taylor East'],
      ['Camden', 'Board Member', 'Dana West'],
    ]);
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('County One');
    expect(serialized).not.toContain('100 Main St');
    expect(serialized).not.toContain('555-0101');
  });

  it('parses Linn County offices-as-column-heads table AND holds mo-linn-townships-directory while undated', () => {
    expect(HELD_COUNTY_LOCAL_DIRECTORIES.has('mo-linn-townships-directory')).toBe(true);

    const html = `
      <main>
        <table>
          <tr><th>Township</th><th>Trustee</th><th>Clerk</th><th>Member</th><th>Member</th></tr>
          <tr><td>Baker</td><td>Avery One</td><td>Jordan Two</td><td>Casey Three</td><td>Morgan Four</td></tr>
          <tr><td>Benton</td><td>Riley Five</td><td>Quinn Six</td><td>Taylor Seven</td><td>Dana Eight</td></tr>
        </table>
      </main>
    `;
    const rows = parseMoLinnTownshipsHtml(
      html,
      'https://linncomo.com/township-officials/',
      '2026-12-29',
    );
    expect(rows).toHaveLength(8);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Baker', 'Trustee and Treasurer', 'Avery One'],
      ['Baker', 'Clerk', 'Jordan Two'],
      ['Baker', 'Board Member', 'Casey Three'],
      ['Baker', 'Board Member', 'Morgan Four'],
      ['Benton', 'Trustee and Treasurer', 'Riley Five'],
      ['Benton', 'Clerk', 'Quinn Six'],
      ['Benton', 'Board Member', 'Taylor Seven'],
      ['Benton', 'Board Member', 'Dana Eight'],
    ]);
  });
});

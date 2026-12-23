import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  extractAtlanticXlsxLink,
  extractMorrisPdfLinks,
  NJ_PARTY_BATCH2_SOURCES,
  parseAtlanticCommitteeXlsx,
  parseHunterdonDemocraticChairs,
  parseMorrisCommitteeText,
} from './nj-party-batch2.ts';

describe('nj-party-batch2', () => {
  it('registers all five NJ sources', () => {
    expect(NJ_PARTY_BATCH2_SOURCES.map((s) => s.key)).toEqual([
      'nj-morris-democratic-committee',
      'nj-morris-republican-committee',
      'nj-atlantic-democratic-committee',
      'nj-atlantic-republican-committee',
      'nj-hunterdon-democratic-municipal-chairs',
    ]);
  });

  it('extracts Morris PDF links and parses sitting members while stripping IDs and addresses', () => {
    const html = `<html><body>
      <a href="/files/sharedassets/clerk/v/79/elections/past-results/democratic-county-committee-100826.pdf">Democratic County Committee (PDF, 671KB)</a>
      <a href="/files/sharedassets/clerk/v/31/elections/past-results/republican-county-committee-100826.pdf">Republican County Committee (PDF, 619KB)</a>
    </body></html>`;
    const links = extractMorrisPdfLinks(html);
    expect(links).not.toBeNull();
    if (!links) return;
    expect(links.democratic).toContain('democratic-county-committee-100826.pdf');
    expect(links.republican).toContain('republican-county-committee-100826.pdf');

    const sampleText = `
      10/08/2026 County Committee
      Morris County
      Party: Democratic
      A1234567890 SAMPLE, JANE M A F 123 MAIN ST BOONTON, NJ 07005 Boonton Town-01-01 ELECTED DEM CC
      B9876543210 EXAMPLE, ROBERT A M 456 OAK AVE PARSIPPANY, NJ 07054 Parsippany- Troy Hills Township-00-02 APPOINTED DEM CC
    `;
    const res = parseMorrisCommitteeText({
      fullText: sampleText,
      party: 'democratic',
      bodyPage: links.democratic,
      today: '2026-12-22',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('JANE M SAMPLE');
    expect(res.rows[0]?.seat).toBe('Boonton Town-01-01');
    expect(res.rows[0]?.selection).toBe('elected');
    expect(res.rows[0]?.quote).not.toContain('MAIN ST');
    expect(res.rows[1]?.seat).toBe('Parsippany-Troy Hills Township-00-02');
    expect(res.rows[1]?.selection).toBe('appointed');
  });

  it('extracts Atlantic XLSX link and parses Democrat & Republican sheets without PII', async () => {
    const html = `<a href="https://www.atlanticcountyclerk.org/wp-content/uploads/2026/07/Atlantic-County-Committee-2026-List.xlsx">Atlantic County Committee 2026 List</a>`;
    const url = extractAtlanticXlsxLink(html);
    expect(url).toContain('Atlantic-County-Committee-2026-List.xlsx');
    if (!url) return;

    const wb = new ExcelJS.Workbook();
    const dem = wb.addWorksheet('Democrat');
    dem.addRow([
      'Atlantic County Democrat County Committee',
      '',
      'Street Address',
      'City, State & Zip',
      'Email Address',
    ]);
    dem.addRow(['Absecon']);
    dem.addRow(['Male', 'Alex Sample', '100 Main St', 'Absecon, NJ 08201', 'alex@example.com']);
    dem.addRow([
      'Female',
      'Morgan Example',
      '200 Oak Ave',
      'Absecon, NJ 08201',
      'morgan@example.com',
    ]);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());

    const res = await parseAtlanticCommitteeXlsx({
      bytes: buf,
      party: 'democratic',
      bodyPage: url,
      today: '2026-12-22',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Alex Sample');
    expect(res.rows[0]?.seat).toBe('Absecon');
    expect(res.rows[0]?.quote).not.toContain('example.com');
  });

  it('parses Hunterdon Democratic municipal chairs and skips vacancies and co-chairs', () => {
    const rows = Array.from({ length: 16 }, (_, i) => {
      if (i === 0)
        return '<tr><td>Alexandria Township</td><td>Jordan Sample</td><td>Casey Example</td></tr>';
      if (i === 1) return '<tr><td>Bloomsbury Borough</td><td>Vacant</td><td>Vacant</td></tr>';
      if (i === 2)
        return '<tr><td>Glen Gardner Borough</td><td>Pat Tester</td><td>Sam One / Lee Two</td></tr>';
      return `<tr><td>Town ${String(i)}</td><td>Vacant</td><td>Vacant</td></tr>`;
    }).join('');
    const html = `<html><head><title>Municipal Chairs &amp; Vice Chairs | Hunterdon County Democrats</title></head><body>
      <table><tr><th>Municipality</th><th>Chair</th><th>Vice Chair</th></tr>${rows}</table>
    </body></html>`;
    const res = parseHunterdonDemocraticChairs(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(3);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Jordan Sample',
      'Casey Example',
      'Pat Tester',
    ]);
  });
});

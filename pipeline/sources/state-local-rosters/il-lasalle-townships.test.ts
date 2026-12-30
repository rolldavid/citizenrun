import { describe, expect, it } from 'vitest';
import {
  IL_LASALLE_HIGHWAY_MAP_URL,
  IL_LASALLE_TOWNSHIPS_INDEX_URL,
  corroborateLaSalleTownshipsWithHighwayMap,
  flipLaSalleLastFirstName,
  parseIlLaSalleHighwayMapHtml,
  parseIlLaSalleTownshipIndexHtml,
  parseIlLaSalleTownshipPageHtml,
} from './il-lasalle-townships.ts';

describe('LaSalle County 37-township officials reader', () => {
  it('flips Last, First names including Jr./Sr. standing first or after comma', () => {
    expect(flipLaSalleLastFirstName('Sample, Avery')?.full).toBe('Avery Sample');
    expect(flipLaSalleLastFirstName('Jr., Sample, Pat')?.full).toBe('Pat Sample Jr.');
    expect(flipLaSalleLastFirstName('Sample, Jr., Pat')?.full).toBe('Pat Sample Jr.');
    expect(flipLaSalleLastFirstName('Sample, Pat, Jr.')?.full).toBe('Pat Sample Jr.');
    expect(flipLaSalleLastFirstName('EXAMPLE, MORGAN R.')?.full).toBe('Morgan R. Example');
    expect(flipLaSalleLastFirstName('Vacant')).toBeNull();
    expect(flipLaSalleLastFirstName('')).toBeNull();
    expect(flipLaSalleLastFirstName('555-0100')).toBeNull();
  });

  it('follows only same-host /306..366 township links and ignores side-menu county links', () => {
    const html = `
      <html>
        <body>
          <aside class="sideNav">
            <a href="/305/Townships-Officials">Townships Officials</a>
            <a href="/310/County-Board">County Board</a>
          </aside>
          <main>
            <ul>
              <li><a href="/306/Adams-Township">Adams Township</a></li>
              <li><a href="/307/Allen-Township">Allen Township</a></li>
              <li><a href="https://example.invalid/308/Foreign-Township">Foreign Township</a></li>
              <li><a href="/100/County-Clerk">County Clerk</a></li>
            </ul>
          </main>
        </body>
      </html>
    `;
    const links = parseIlLaSalleTownshipIndexHtml(html, IL_LASALLE_TOWNSHIPS_INDEX_URL);
    expect(links).toEqual([
      {
        township: 'Adams',
        url: 'https://www.lasallecountyil.gov/306/Adams-Township',
        pageId: 306,
      },
      {
        township: 'Allen',
        url: 'https://www.lasallecountyil.gov/307/Allen-Township',
        pageId: 307,
      },
    ]);
  });

  it('parses township tables, flips names, strips home addresses and phones, and tolerates blank seats', () => {
    const html = `
      <html>
        <body>
          <nav><a href="/200/County-Officials">County Clerk</a></nav>
          <main>
            <table>
              <tr><th>Office</th><th>Name</th><th>Address</th><th>Town</th><th>Zip</th><th>Phone</th><th>Phone 2</th></tr>
              <tr><td>Supervisor</td><td>Sample, Jordan</td><td>100 Oak St</td><td>Exampleville</td><td>61301</td><td>815-555-0101</td><td>815-555-0102</td></tr>
              <tr><td>Clerk</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
              <tr><td>Assessor</td><td>Example, Casey</td><td>200 Elm Ave</td><td>Exampleville</td><td>61301</td><td>815-555-0103</td><td></td></tr>
              <tr><td>Highway Commissioner</td><td>Jr., Fixture, Riley</td><td>300 Pine Rd</td><td>Exampleville</td><td>61301</td><td>815-555-0104</td><td></td></tr>
              <tr><td>Trustee</td><td>Alpha, Morgan</td><td>400 Birch Ln</td><td>Exampleville</td><td>61301</td><td>815-555-0105</td><td></td></tr>
              <tr><td>Trustee</td><td>Beta, Quinn</td><td>500 Maple Dr</td><td>Exampleville</td><td>61301</td><td>815-555-0106</td><td></td></tr>
              <tr><td>Trustee</td><td>Gamma, Avery</td><td>600 Cedar Ct</td><td>Exampleville</td><td>61301</td><td>815-555-0107</td><td></td></tr>
              <tr><td>Trustee</td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
            </table>
          </main>
        </body>
      </html>
    `;
    const parsed = parseIlLaSalleTownshipPageHtml(
      html,
      'Adams Township',
      'https://www.lasallecountyil.gov/306/Adams-Township',
      '2026-12-29',
    );
    expect(parsed.blankSeats).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Adams', 'Supervisor', 'Jordan Sample'],
      ['Adams', 'Assessor', 'Casey Example'],
      ['Adams', 'Highway Commissioner', 'Riley Fixture Jr.'],
      ['Adams', 'Trustee', 'Morgan Alpha'],
      ['Adams', 'Trustee', 'Quinn Beta'],
      ['Adams', 'Trustee', 'Avery Gamma'],
    ]);
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('100 Oak St');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('61301');
  });

  it('corroborates township pages with the 2026 highway map and fills omitted highway commissioners', () => {
    const adamsHtml = `
      <main><table>
        <tr><td>Supervisor</td><td>Sample, Jordan</td><td>100 Oak St</td></tr>
        <tr><td>Highway Commissioner</td><td>Fixture, Riley</td><td>200 Elm St</td></tr>
      </table></main>
    `;
    const allenHtml = `
      <main><table>
        <tr><td>Supervisor</td><td>Placeholder, Dana</td><td>300 Pine St</td></tr>
        <tr><td>Highway Commissioner</td><td></td><td></td></tr>
      </table></main>
    `;
    const townRows = [
      ...parseIlLaSalleTownshipPageHtml(
        adamsHtml,
        'Adams',
        'https://www.lasallecountyil.gov/306/Adams-Township',
        '2026-12-29',
      ).rows,
      ...parseIlLaSalleTownshipPageHtml(
        allenHtml,
        'Allen',
        'https://www.lasallecountyil.gov/307/Allen-Township',
        '2026-12-29',
      ).rows,
    ];

    const highwayHtml = `
      <main><table>
        <tr><th>Township</th><th>Commissioner</th><th>Address</th><th>Phone</th></tr>
        <tr><td>Adams</td><td>R. Fixture</td><td>100 Road Way</td><td>815-555-0199</td></tr>
        <tr><td>Allen</td><td>Taylor North</td><td>200 Road Way</td><td>815-555-0198</td></tr>
      </table></main>
    `;
    const hwyRows = parseIlLaSalleHighwayMapHtml(
      highwayHtml,
      IL_LASALLE_HIGHWAY_MAP_URL,
      '2026-12-29',
    );
    expect(hwyRows).toHaveLength(2);
    expect(JSON.stringify(hwyRows)).not.toContain('100 Road Way');
    expect(JSON.stringify(hwyRows)).not.toContain('555-0199');

    const corroborated = corroborateLaSalleTownshipsWithHighwayMap(townRows, hwyRows);
    expect(corroborated.corroboratedBy2026HighwayMap).toBe(true);
    expect(corroborated.agreedHighwayCommissioners).toBe(1);
    expect(corroborated.spellingVariantMatches).toBe(1);
    expect(corroborated.filledFromHighwayMap).toBe(1);
    expect(corroborated.conflictingTownships).toEqual([]);
    expect(corroborated.rows.every((r) => r.asOf === '2026')).toBe(true);
    expect(
      corroborated.rows.find(
        (r) => r.unit.name === 'Allen' && r.officeTitle === 'Highway Commissioner',
      )?.holder?.full,
    ).toBe('Taylor North');
  });
});

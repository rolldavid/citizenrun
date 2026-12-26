import { describe, expect, it } from 'vitest';
import {
  OTSEGO_RESULTS_INDEX_URL,
  decodeOtsegoText,
  nyOtsegoResults,
  parseOtsegoResults,
  parseOtsegoResultsLinks,
} from './ny-otsego.ts';
import { ResultsFormatError } from './types.ts';

function encodeUtf16LeWithBom(text: string): Uint8Array {
  const body = Buffer.from(text, 'utf16le');
  const out = new Uint8Array(body.length + 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  out.set(body, 2);
  return out;
}

describe('ny-otsego-results', () => {
  it('registers as a county-scoped NY export source', () => {
    expect(nyOtsegoResults).toMatchObject({
      id: 'ny-otsego-results',
      state: 'NY',
      status: 'export',
      resolver: 'inventory',
      countyScoped: true,
    });
  });

  it('extracts certified general election links and rejects unofficial files', () => {
    const html = `<html><body>
      <a href="/departments/a-c/board_of_elections/docs/2026_General_Unofficial.html">2026 General Election Unofficial Results</a>
      <a href="/departments/a-c/board_of_elections/docs/2026_General_Cumulative_Official.html">2026 General Election Official Cumulative</a>
      <a href="/departments/a-c/board_of_elections/docs/2026_General_Certified.pdf">2026 General Election Certified Results (PDF)</a>
      <a href="/departments/a-c/board_of_elections/docs/2026_Primary_Official.pdf">2026 Primary Official</a>
    </body></html>`;
    const links = parseOtsegoResultsLinks(html, OTSEGO_RESULTS_INDEX_URL);
    expect([...links.entries()]).toEqual([
      [
        '2026-11-03',
        'https://www.otsegocountyny.gov/departments/a-c/board_of_elections/docs/2026_General_Certified.pdf',
      ],
    ]);
  });

  it('decodes UTF-16LE cumulative pages and fuses NY multi-party candidate vote lines', async () => {
    const report = `<html><body>
      <h1>Otsego County Board of Elections</h1>
      <h2>Official Certified General Election Results - November 3, 2026</h2>
      <table>
        <tr><th colspan="3">County Representative District 1 (Vote for 1)</th></tr>
        <tr><td>Jordan Ellis (REP)</td><td>1,240</td><td>62.0%</td></tr>
        <tr><td>Jordan Ellis (CON)</td><td>160</td><td>8.0%</td></tr>
        <tr><td>Morgan Brooks (DEM)</td><td>580</td><td>29.0%</td></tr>
        <tr><td>Write-in</td><td>20</td><td>1.0%</td></tr>
        <tr><th colspan="3">County Representative District 2</th></tr>
        <tr><td colspan="3">Vote For 1</td></tr>
        <tr><td>Avery Bennett (DEM)</td><td>810</td><td>54.0%</td></tr>
        <tr><td>Avery Bennett (WFP)</td><td>90</td><td>6.0%</td></tr>
        <tr><td>Casey Howard (REP)</td><td>600</td><td>40.0%</td></tr>
      </table>
    </body></html>`;

    const utf16 = encodeUtf16LeWithBom(report);
    expect(decodeOtsegoText(utf16)).toContain('County Representative District 1');

    const parsed = await parseOtsegoResults(utf16, '2026-11-03');
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toHaveLength(2);

    const d1 = parsed.tallies.find((t) => t.contestName === 'County Representative District 1');
    expect(d1).toMatchObject({
      jurisdictionText: 'Otsego County',
      magnitude: 1,
      writeInTotal: 20,
      candidates: [
        { name: 'Jordan Ellis', partyText: 'REP', votes: 1400, writeIn: false },
        { name: 'Morgan Brooks', partyText: 'DEM', votes: 580, writeIn: false },
      ],
    });

    const d2 = parsed.tallies.find((t) => t.contestName === 'County Representative District 2');
    expect(d2).toMatchObject({
      jurisdictionText: 'Otsego County',
      magnitude: 1,
      candidates: [
        { name: 'Avery Bennett', partyText: 'DEM', votes: 900, writeIn: false },
        { name: 'Casey Howard', partyText: 'REP', votes: 600, writeIn: false },
      ],
    });
  });

  it('refuses unofficial cumulative reports', async () => {
    const unofficial = encodeUtf16LeWithBom(
      '<html><body><h1>Unofficial Results - November 3, 2026</h1><p>County Representative District 1</p><p>Jordan Ellis (REP) 100</p></body></html>',
    );
    await expect(parseOtsegoResults(unofficial, '2026-11-03')).rejects.toThrow(ResultsFormatError);
  });
});

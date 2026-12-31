import { describe, expect, it } from 'vitest';
import {
  NV_EUREKA_BOARDS_PDF_URL,
  NV_EUREKA_TV_URL,
  NV_MINERAL_ELECTION_URL,
  parseEurekaBoardsPdfLines,
  parseEurekaTvDistrictHtml,
  parseMineralDistrictResultsHtml,
} from './nv-mineral-eureka.ts';

const DAY = '2026-12-29';

describe('Nevada Mineral County and Eureka County special-district readers', () => {
  it('parses Mineral County official election results for Television District 1 (3 seats) and Walker Lake GID (2 seats)', () => {
    const html = `
      <html><body>
        <h1>Official General Election Results - November 3, 2026</h1>
        <h3>Mineral County Television District #1</h3>
        <p>Vote for 3</p>
        <table>
          <tr><td>Alex Basin</td><td>812</td><td>31.2%</td></tr>
          <tr><td>Bailey Range</td><td>745</td><td>28.6%</td></tr>
          <tr><td>Casey Ridge</td><td>610</td><td>23.4%</td></tr>
          <tr><td>Devin Canyon</td><td>438</td><td>16.8%</td></tr>
        </table>
        <h3>Walker Lake General Improvement District</h3>
        <p>Vote for 2</p>
        <table>
          <tr><td>Eli Valley</td><td>194</td><td>44.0%</td></tr>
          <tr><td>Jordan Mesa</td><td>155</td><td>35.1%</td></tr>
          <tr><td>Morgan Arroyo</td><td>92</td><td>20.9%</td></tr>
        </table>
        <h3>County Commissioner</h3>
        <table><tr><td>Quinn Summit</td><td>900</td></tr></table>
      </body></html>
    `;
    const res = parseMineralDistrictResultsHtml(html, {
      sourceUrl: NV_MINERAL_ELECTION_URL,
      readOn: DAY,
    });
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual([
        ['Mineral Television District 1', 'Alex Basin', '2027-01-04', '2031-01-06'],
        ['Mineral Television District 1', 'Bailey Range', '2027-01-04', '2031-01-06'],
        ['Mineral Television District 1', 'Casey Ridge', '2027-01-04', '2031-01-06'],
        [
          'Walker Lake (Water) General Improvement District',
          'Eli Valley',
          '2027-01-04',
          '2031-01-06',
        ],
        [
          'Walker Lake (Water) General Improvement District',
          'Jordan Mesa',
          '2027-01-04',
          '2031-01-06',
        ],
      ]);
    }
  });

  it('refuses Mineral County page when no official/certified marker is present', () => {
    const html = `
      <html><body>
        <h1>Election Night Unofficial Tally</h1>
        <h3>Mineral County Television District #1</h3>
        <p>Alex Basin 100</p>
      </body></html>
    `;
    const res = parseMineralDistrictResultsHtml(html, {
      sourceUrl: NV_MINERAL_ELECTION_URL,
      readOn: DAY,
    });
    expect(res.kind).toBe('format');
  });

  it('parses Eureka Conservation District running terms (2027+), drops expired 2026 terms and Devil’s Gate GID, and strips all private emails/phones', () => {
    const pdfLines = [
      "Devil's Gate General Improvement District",
      'Pat Commissioner | pat@example.org | 775-555-0100 | 2028',
      'Eureka Conservation District',
      'Robin Sage | robin.personal@example.org | 775-555-0101 | 2028',
      'Jamie Juniper | jamie.personal@example.org | 775-555-0102 | 2028',
      'Sam Pinon | sam.personal@example.org | 775-555-0103 | 2026',
      'Lee Cedar | lee.personal@example.org | 775-555-0104 | 2026',
      'Drew Aspen | drew.personal@example.org | 775-555-0105 | 2026',
      'Eureka County Television District',
      'Taylor Nevada | taylor@example.org | 2028',
    ];
    const parsedPdf = parseEurekaBoardsPdfLines(pdfLines, {
      sourceUrl: NV_EUREKA_BOARDS_PDF_URL,
      readOn: DAY,
    });
    expect(parsedPdf.conservationRows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual(
      [
        ['Eureka Conservation District', 'Robin Sage', '2028'],
        ['Eureka Conservation District', 'Jamie Juniper', '2028'],
      ],
    );
    for (const row of parsedPdf.conservationRows) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('775-555');
    }
    expect(parsedPdf.tvTermYears.get('taylor nevada')).toBe('2028');

    const tvHtml = `
      <html><body>
        <h2>Television District Board Members</h2>
        <ul>
          <li>Taylor Nevada, Chair - taylor@example.org</li>
          <li>Riley Desert - 775-555-0199</li>
          <li>Avery Silver</li>
          <li>Skyler Quartz</li>
          <li>Kendall Canyon</li>
          <li>Rowan Clerk - Secretary</li>
        </ul>
      </body></html>
    `;
    const tvRows = parseEurekaTvDistrictHtml(
      tvHtml,
      { sourceUrl: NV_EUREKA_TV_URL, readOn: DAY },
      parsedPdf.tvTermYears,
    );
    expect(tvRows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Taylor Nevada', 'Chair', '2028'],
      ['Riley Desert', null, null],
      ['Avery Silver', null, null],
      ['Skyler Quartz', null, null],
      ['Kendall Canyon', null, null],
    ]);
  });
});

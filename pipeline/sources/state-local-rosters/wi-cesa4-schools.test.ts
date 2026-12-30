import { describe, expect, it } from 'vitest';
import type { PdfLine } from './batch23-shared.ts';
import {
  WI_CESA4_DIRECTORY_URL,
  parseWiCesa4DirectoryPages,
  parseWiCms4SchoolsBoardHtml,
} from './wi-cesa4-schools.ts';

function pdfLines(texts: readonly string[]): PdfLine[] {
  return texts.map((text, idx) => [
    { str: text, x: 40, y: 750 - idx * 15, width: text.length * 5 },
  ]);
}

describe('Wisconsin CESA 4 school directory and CMS4Schools board parsers', () => {
  it('parses CESA 4 pages across 3-to-9 member boards, ignores wrong address place names, and excludes staff', () => {
    const pages: PdfLine[][] = [
      // 5-member board (Alma)
      pdfLines([
        'School District of Alma',
        '100 Main St, Alma, WI 54610',
        'Phone: 608-555-0100',
        'School Board Members',
        'Avery One - President',
        'Jordan Two - Vice President',
        'Casey Three - Clerk',
        'Morgan Four - Treasurer',
        'Riley Five - Member',
        'Pat Admin - District Administrator',
        'Administration',
        'Sam Principal - Principal',
      ]),
      // 7-member board (Bangor — address line intentionally names a different place)
      pdfLines([
        'Bangor School District',
        '200 Oak Rd, Othertown, WI 54614',
        'School Board Members',
        'Quinn Alpha - President',
        'Taylor Beta - Vice President',
        'Dana Gamma - Clerk',
        'Alex Delta - Treasurer',
        'Jamie Epsilon - Member',
        'Robin Zeta - Member',
        'Drew Eta - Member',
        'Kelly Staff - Board Secretary',
      ]),
      // 8-member parsed page of 9-seat board (La Crosse)
      pdfLines([
        'La Crosse School District',
        '300 Pine Ave, La Crosse, WI 54601',
        'School Board Members',
        'Rowan First - President',
        'Skyler Second - Vice President',
        'Parker Third - Clerk',
        'Hayden Fourth - Treasurer',
        'Finley Fifth - Member',
        'Emery Sixth - Member',
        'Reese Seventh - Member',
        'Sage Eighth - Member',
      ]),
    ];

    const parsed = parseWiCesa4DirectoryPages(pages, {
      sourceUrl: WI_CESA4_DIRECTORY_URL,
      readOn: '2026-12-29',
    });
    expect(parsed.turnoverHoldActive).toBe(false);
    expect(parsed.districtsParsed).toBe(3);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.rows.filter((r) => r.unit.name === 'Alma School District')).toHaveLength(5);
    expect(parsed.rows.filter((r) => r.unit.name === 'Bangor School District')).toHaveLength(7);
    expect(parsed.rows.filter((r) => r.unit.name === 'La Crosse School District')).toHaveLength(8);
    expect(JSON.stringify(parsed.rows)).not.toContain('Othertown');
    expect(JSON.stringify(parsed.rows)).not.toContain('District Administrator');
    expect(JSON.stringify(parsed.rows)).not.toContain('Board Secretary');
    expect(JSON.stringify(parsed.rows)).not.toContain('555-0100');
  });

  it('holds pre-election CESA 4 directory rows on April 26, 2027 turnover', () => {
    const pages: PdfLine[][] = [
      pdfLines([
        'Alma School District',
        'School Board Members',
        'Avery One - President',
        'Jordan Two - Clerk',
        'Casey Three - Treasurer',
      ]),
    ];
    const onHold = parseWiCesa4DirectoryPages(pages, { readOn: '2027-04-26' });
    expect(onHold.turnoverHoldActive).toBe(true);
    expect(onHold.rows).toHaveLength(0);
  });

  it('parses CMS4Schools Last, First tables, skips TBD seats, and respects term ends past April 26, 2027', () => {
    const html = `
      <main>
        <table>
          <tr><th>Name</th><th>Role</th><th>Term Ends</th></tr>
          <tr><td>Sample, Avery</td><td>President</td><td>2028</td></tr>
          <tr><td>Example, Jordan</td><td>Clerk</td><td>2027</td></tr>
          <tr><td>Fixture, Casey</td><td>Treasurer</td><td>2029</td></tr>
          <tr><td>TBD</td><td>Member</td><td>2028</td></tr>
          <tr><td>Helper, Pat</td><td>Board Secretary</td><td>2028</td></tr>
        </table>
      </main>
    `;
    const beforeTurnover = parseWiCms4SchoolsBoardHtml(html, {
      directory: 'wi-hustisford-school-board',
      districtName: 'Hustisford School District',
      sourceUrl: 'https://www.hustisford.k12.wi.us/district/board-meetings.cfm',
      readOn: '2026-12-29',
    });
    expect(beforeTurnover.vacantCount).toBe(1);
    expect(beforeTurnover.rows.map((r) => [r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Avery Sample', 'President', '2028'],
      ['Jordan Example', 'Clerk', '2027'],
      ['Casey Fixture', 'Treasurer', '2029'],
    ]);

    // Within the one-year reader floor (2027-04-26), the 2027 seat stays for Stage 9b turnover
    // adjudication; strictly beyond one year (2028-04-27), the 2027 seat drops.
    const onTurnover = parseWiCms4SchoolsBoardHtml(html, {
      directory: 'wi-hustisford-school-board',
      districtName: 'Hustisford School District',
      sourceUrl: 'https://www.hustisford.k12.wi.us/district/board-meetings.cfm',
      readOn: '2027-04-26',
    });
    expect(onTurnover.rows.map((r) => r.holder?.full)).toEqual([
      'Avery Sample',
      'Jordan Example',
      'Casey Fixture',
    ]);
    const pastFloor = parseWiCms4SchoolsBoardHtml(html, {
      directory: 'wi-hustisford-school-board',
      districtName: 'Hustisford School District',
      sourceUrl: 'https://www.hustisford.k12.wi.us/district/board-meetings.cfm',
      readOn: '2028-04-27',
    });
    expect(pastFloor.rows.map((r) => r.holder?.full)).toEqual(['Avery Sample', 'Casey Fixture']);
  });
});

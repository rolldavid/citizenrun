import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  MT_FLATHEAD_CANDIDATES_URL,
  MT_SCHOOL_ELECTION_DATE,
  MT_SCHOOL_FILING_CLOSE_DATE,
  MT_SCHOOL_FILING_OPEN_DATE,
  MT_YELLOWSTONE_CANDIDATES_URL,
  discoverFlatheadFilingPdfUrls,
  discoverYellowstoneSchoolXlsxUrl,
  parseFlatheadFilingPdfLines,
  parseYellowstoneSchoolXlsx,
} from './mt-school-filings.ts';

async function buildSyntheticYellowstoneWorkbook(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const s1 = wb.addWorksheet('Pinewood Elementary #2');
  s1.addRow([
    'Office',
    'Term',
    'Open Positions',
    'Candidate Name',
    'Mailing Address',
    'Phone',
    'Email',
    'Date Filed',
  ]);
  s1.addRow([
    'School Trustee',
    '3-Year Term',
    2,
    'Alex Mercer',
    '100 Cedar Lane, Billings MT 59101',
    '406-555-0142',
    'alex.mercer@example.test',
    '12/18/2026',
  ]);
  s1.addRow(['School Trustee', '1-Year Unexpired Term', 1, 'No Filings', '', '', '', '']);

  const s2 = wb.addWorksheet('Riverbend High #7');
  s2.addRow(['Position', 'Term Length', 'Seats Open', 'Candidate', 'Home Address', 'Filed']);
  s2.addRow([
    'District Trustee',
    '3 Years',
    1,
    'Jordan Hale',
    '200 Aspen Way, Laurel MT 59044',
    '2026-12-22',
  ]);

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

describe('Montana county school and special district filing readers', () => {
  it('discovers Yellowstone xlsx and Flathead dynamically numbered PDF links', () => {
    const yHtml = `
      <html><body>
        <a href="/elections/files/2027SchoolDistrictFilings.xlsx">2027 School District Filings</a>
      </body></html>
    `;
    expect(discoverYellowstoneSchoolXlsxUrl(yHtml, MT_YELLOWSTONE_CANDIDATES_URL)).toBe(
      'https://www.yellowstonecountymt.gov/elections/files/2027SchoolDistrictFilings.xlsx',
    );

    const fHtml = `
      <html><body>
        <a href="/files/8921743/2027-School-District-Candidate-Filing.pdf">2027 School District Candidate Filing</a>
        <a href="/files/5519032/2027-Special-District-Candidate-Filing.pdf">2027 Special District Candidate Filing</a>
      </body></html>
    `;
    expect(discoverFlatheadFilingPdfUrls(fHtml, MT_FLATHEAD_CANDIDATES_URL)).toEqual({
      schoolPdfUrl:
        'https://flatheadcounty.gov/files/8921743/2027-School-District-Candidate-Filing.pdf',
      specialDistrictPdfUrl:
        'https://flatheadcounty.gov/files/5519032/2027-Special-District-Candidate-Filing.pdf',
    });
  });

  it('parses Yellowstone multi-tab workbook, stores openings and terms, and drops all contact fields in memory', async () => {
    const bytes = await buildSyntheticYellowstoneWorkbook();
    const parsed = await parseYellowstoneSchoolXlsx(
      bytes,
      'https://www.yellowstonecountymt.gov/elections/files/2027SchoolDistrictFilings.xlsx',
    );

    expect(parsed.county).toBe('Yellowstone');
    expect(parsed.personalFieldsDropped).toBeGreaterThanOrEqual(4);
    expect(parsed.openings).toHaveLength(3);

    const regular = parsed.openings.find(
      (o) => o.districtName === 'Pinewood Elementary #2' && !o.unexpiredTerm,
    );
    expect(regular).toMatchObject({
      districtKind: 'school',
      termYears: 3,
      seatsOpen: 2,
      filingOpensOn: MT_SCHOOL_FILING_OPEN_DATE,
      filingClosesOn: MT_SCHOOL_FILING_CLOSE_DATE,
      electionDate: MT_SCHOOL_ELECTION_DATE,
      asListedByCounty: true,
      candidates: [{ name: 'Alex Mercer', filedOn: '2026-12-18' }],
    });

    const unexpired = parsed.openings.find(
      (o) => o.districtName === 'Pinewood Elementary #2' && o.unexpiredTerm,
    );
    expect(unexpired).toMatchObject({
      termYears: 1,
      unexpiredTerm: true,
      seatsOpen: 1,
      candidates: [],
    });

    // Guarantee zero personal contact data leaks anywhere in serialized output.
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('Cedar Lane');
    expect(serialized).not.toContain('406-555-0142');
    expect(serialized).not.toContain('example.test');
    expect(serialized).not.toContain('Aspen Way');
  });

  it('parses Flathead school and special district PDF lines while stripping home addresses, phones, and emails', () => {
    const schoolLines = [
      '2027 School District Candidate Filing',
      'Candidate Name | Mailing Address | Phone | Email | Date Filed',
      'Meadowbrook School District #12 — 2 Trustee Positions (3-year term)',
      'Morgan Ellis | 100 Birch St, Kalispell MT 59901 | 406-555-0199 | morgan@example.test | 12/19/2026',
      '1 Position - 2 Year Unexpired Term',
      'Taylor Quinn | 300 Pine Rd, Whitefish MT 59937 | 12/28/2026',
    ];
    const parsedSchool = parseFlatheadFilingPdfLines(schoolLines, {
      districtKind: 'school',
      sourceUrl:
        'https://flatheadcounty.gov/files/8921743/2027-School-District-Candidate-Filing.pdf',
    });
    expect(parsedSchool.openings).toHaveLength(2);
    expect(parsedSchool.openings[0]).toMatchObject({
      county: 'Flathead',
      districtKind: 'school',
      districtName: 'Meadowbrook School District #12',
      seatsOpen: 2,
      termYears: 3,
      unexpiredTerm: false,
      asListedByCounty: true,
      candidates: [{ name: 'Morgan Ellis', filedOn: '2026-12-19' }],
    });
    expect(parsedSchool.openings[1]).toMatchObject({
      districtName: 'Meadowbrook School District #12',
      seatsOpen: 1,
      termYears: 2,
      unexpiredTerm: true,
      candidates: [{ name: 'Taylor Quinn', filedOn: '2026-12-28' }],
    });
    expect(parsedSchool.personalFieldsDropped).toBeGreaterThanOrEqual(2);
    const schoolJson = JSON.stringify(parsedSchool);
    expect(schoolJson).not.toContain('Birch St');
    expect(schoolJson).not.toContain('406-555-0199');
    expect(schoolJson).not.toContain('example.test');

    const specialLines = [
      '2027 Special District Candidate Filing',
      'North Valley Fire District — 2 Trustee Positions (3-year term)',
      'Casey Brooks | 123 Oak Ave, Columbia Falls MT 59912 | 12/21/2026',
    ];
    const parsedSpecial = parseFlatheadFilingPdfLines(specialLines, {
      districtKind: 'special_district',
      sourceUrl:
        'https://flatheadcounty.gov/files/5519032/2027-Special-District-Candidate-Filing.pdf',
    });
    expect(parsedSpecial.openings).toHaveLength(1);
    expect(parsedSpecial.openings[0]).toMatchObject({
      districtKind: 'special_district',
      districtName: 'North Valley Fire District',
      seatsOpen: 2,
      termYears: 3,
      candidates: [{ name: 'Casey Brooks', filedOn: '2026-12-21' }],
    });
  });
});

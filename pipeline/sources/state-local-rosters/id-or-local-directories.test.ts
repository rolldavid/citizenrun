import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  cleanIdOrName,
  computeOregonOcvrTermEnd,
  discoverBinghamPdfLinks,
  isIdOrTermCurrent,
  parseBinghamDistrictPdf,
  parseBrokenMonthYear,
  parseCassiaTaxingDistrictHtml,
  parseClatsopSpecialDistrictsPdf,
  parseHoodRiverVisualPages,
  parseIdahoCountyDistrictsPdf,
  parsePowerCountyOfficersPdf,
  readIdOrLocalDirectory,
  type IdOrParseContext,
  type VisualPdfRow,
} from './id-or-local-directories.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, str: string, y = 500): PdfItem {
  return { x, y, width: str.length * 5, str };
}

function pdfLine(entries: readonly (readonly [number, string])[], y = 500): PdfLine {
  return entries.map(([x, str]) => item(x, str, y));
}

function vRow(row: number, entries: readonly (readonly [number, string])[]): VisualPdfRow {
  return { row, items: entries.map(([col, str]) => ({ col, str })) };
}

function makeCtx(
  state: 'ID' | 'OR',
  directory: string,
  county: string,
  readOn = '2026-12-27',
): IdOrParseContext {
  return {
    directory,
    state,
    county,
    sourceUrl: `https://example.gov/${directory}`,
    readOn,
  };
}

describe('Idaho & Oregon shared helpers', () => {
  it('rejoins kerning-broken election years and validates term freshness', () => {
    expect(parseBrokenMonthYear('November 202 9')).toEqual({ month: 11, year: 2029 });
    expect(parseBrokenMonthYear('November 20 2 9')).toEqual({ month: 11, year: 2029 });
    expect(parseBrokenMonthYear('May 20 31')).toEqual({ month: 5, year: 2031 });
    expect(parseBrokenMonthYear('November, 2027')).toEqual({ month: 11, year: 2027 });

    expect(isIdOrTermCurrent('2026-12-31', '2026-12-27')).toBe(false);
    expect(isIdOrTermCurrent('2026-12-31', '2026-06-01')).toBe(true);
    expect(isIdOrTermCurrent('2027-06-30', '2026-12-27')).toBe(true);
    expect(isIdOrTermCurrent('2025-12-31', '2026-12-27')).toBe(false);
  });

  it('cleans appointment annotations, nicknames, and last-first names while rejecting vacancies and contact text', () => {
    expect(cleanIdOrName('Jane Doe-Appointed')?.full).toBe('Jane Doe');
    expect(cleanIdOrName('Robert Fair (Appointed)')?.full).toBe('Robert Fair');
    expect(cleanIdOrName('Maria "Gabby" Gonzalez')?.full).toBe('Maria Gonzalez');
    expect(cleanIdOrName('James (Jim) Gibson')?.full).toBe('James Gibson');
    expect(cleanIdOrName('Kade Smith*')?.full).toBe('Kade Smith');
    expect(cleanIdOrName('April Christensen')?.full).toBe('April Christensen');
    expect(cleanIdOrName('De la Torre, Laura A', true)?.full).toBe('Laura A De la Torre');
    expect(cleanIdOrName('Vacant-')).toBeNull();
    expect(cleanIdOrName('(Vacant)')).toBeNull();
    expect(cleanIdOrName('clerk@example.gov')).toBeNull();
    expect(cleanIdOrName('208-555-1234')).toBeNull();
  });

  it('computes statutory Oregon OCVR term ends including mid-term appointments', () => {
    expect(computeOregonOcvrTermEnd('Special', 4, 2001, '2025-07-01')).toBe('2029-06-30');
    expect(computeOregonOcvrTermEnd('Special', 4, 2003, '2023-07-01')).toBe('2027-06-30');
    expect(computeOregonOcvrTermEnd('Special', 4, 2003, '2025-07-01')).toBe('2027-06-30');
    expect(computeOregonOcvrTermEnd('General', 4, 2004, '2025-01-01')).toBe('2028-12-31');
    expect(computeOregonOcvrTermEnd('General', 2, 2004, '2025-01-01')).toBe('2026-12-31');
    expect(computeOregonOcvrTermEnd('General', 4, 2002, '2025-08-12')).toBe('2026-12-31');
  });
});

describe('Clatsop County, OR Special Districts PDF parser', () => {
  const pages: readonly (readonly PdfLine[])[] = [
    [
      pdfLine([
        [52, 'POSITION NAME'],
        [333, 'POSITION HOLDER FIRSTNAME'],
        [446, 'POSITION HOLDER LASTNAME'],
        [556, 'RESULT STATE'],
        [608, 'APPOINTED'],
        [654, 'START DATE'],
        [699, 'END DATE'],
      ]),
      pdfLine([
        [52, 'Arch Cape Domestic Water Supply District, Commissioner, Position 1'],
        [333, 'Alice'],
        [446, 'Carter III'],
        [556, 'CURRENT'],
        [608, 'N'],
        [667, '7/1/2023'],
        [705, '6/30/2027'],
      ]),
      pdfLine([
        [52, 'Astoria School District 1C, Director, Pos. 2'],
        [333, 'James (Jim)'],
        [446, 'Gibson'],
        [556, 'CURRENT'],
        [608, 'N'],
        [667, '7/1/2025'],
        [705, '6/30/2029'],
      ]),
      pdfLine([
        [52, 'John Day Water District, Commissioner, Position 5'],
        [333, 'Elena'],
        [446, 'Rivera'],
        [556, 'CURRENT'],
        [608, 'Y'],
        [667, '7/7/2025'],
        [705, '6/30/2029'],
      ]),
      // Expiring Dec 2026 SWCD row: filtered on 2026-12-27, active on 2026-06-01
      pdfLine([
        [52, 'Clatsop Soil and Water Conservation District, Director, Zone 1'],
        [333, 'Clara'],
        [446, 'Nguyen'],
        [556, 'CURRENT'],
        [608, 'Y'],
        [667, '1/8/2025'],
        [701, '12/31/2026'],
      ]),
      // Non-CURRENT row must always be excluded
      pdfLine([
        [52, 'Port of Astoria, Commissioner, Position 3'],
        [333, 'Former'],
        [446, 'Holder'],
        [556, 'EXPIRED'],
        [608, 'N'],
        [667, '7/1/2021'],
        [705, '6/30/2029'],
      ]),
    ],
  ];

  it('keeps CURRENT school and special district seats with active terms and filters Dec 2026 expiring terms', () => {
    const rowsDec = parseClatsopSpecialDistrictsPdf(
      pages,
      makeCtx('OR', 'or-clatsop-local-directory', 'Clatsop', '2026-12-27'),
    );
    expect(rowsDec).toHaveLength(3);
    expect(rowsDec.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rowsDec[0]).toMatchObject({
      unit: {
        state: 'OR',
        county: 'Clatsop',
        name: 'Arch Cape Domestic Water Supply District',
        kind: 'special_district',
      },
      officeTitle: 'Commissioner',
      seat: 'Position 1',
      termStart: '2023-07-01',
      termEnd: '2027-06-30',
    });
    expect(rowsDec[1]).toMatchObject({
      unit: { name: 'Astoria School District 1C', kind: 'school_district' },
      officeTitle: 'Director',
      seat: 'Position 2',
      holder: { full: 'James Gibson' },
    });
    expect(rowsDec[2]?.holder?.full).toBe('Elena Rivera');

    const rowsJune = parseClatsopSpecialDistrictsPdf(
      pages,
      makeCtx('OR', 'or-clatsop-local-directory', 'Clatsop', '2026-06-01'),
    );
    expect(rowsJune).toHaveLength(4);
  });
});

describe('Hood River County, OR rotated OCVR PDF parser', () => {
  it('parses wrapped district and position rows, excludes federal/county/expired rows, and normalizes school/SWCD bodies', () => {
    const pages: readonly (readonly VisualPdfRow[])[] = [
      [
        vRow(57, [[39, 'County: HOOD RIVER']]),
        vRow(67, [
          [39, 'User Name : Clerk, Staff'],
          [356, 'Current Elected Officials'],
        ]),
        vRow(115, [
          [35, 'District Name'],
          [147, 'Shared'],
          [187, 'Position Name'],
          [552, 'Position Holder'],
        ]),
        // Federal row — excluded
        vRow(145, [
          [35, 'Federal'],
          [151, 'Yes'],
          [184, 'US Senator'],
          [408, 'General'],
          [498, '6'],
          [525, '2008'],
          [552, 'Smith,'],
          [590, 'Alex'],
          [673, 'DEM'],
          [701, '01/03/2023'],
        ]),
        // County commissioner — excluded
        vRow(170, [
          [35, 'Hood River County,'],
          [151, 'No'],
          [184, 'Hood River County, Commissioner'],
          [408, 'General'],
          [498, '4'],
          [525, '2004'],
          [552, 'Jones,'],
          [590, 'Pat'],
          [701, '01/01/2025'],
        ]),
        vRow(178, [
          [35, 'Commissioner District 1'],
          [184, 'District 1'],
        ]),
        // City council: one current (2028), one mid-term appointment on 2002 cycle ending 2026 (filtered)
        vRow(210, [
          [35, 'City of Cascade Locks'],
          [151, 'No'],
          [184, 'City of Cascade Locks, Council'],
          [408, 'General'],
          [498, '4'],
          [525, '2004'],
          [552, 'Bump,'],
          [585, 'Marianne'],
          [701, '01/01/2025'],
        ]),
        vRow(218, [[184, 'Members']]),
        vRow(230, [
          [184, 'City of Cascade Locks, Council'],
          [408, 'General'],
          [498, '4'],
          [525, '2002'],
          [552, 'Old,'],
          [585, 'Appointee'],
          [701, '08/12/2025'],
        ]),
        vRow(238, [[184, 'Members']]),
        // School board normalized
        vRow(260, [
          [35, 'School Board Position 4'],
          [151, 'No'],
          [184, 'School Board Member Pos 4'],
          [408, 'Special'],
          [498, '4'],
          [525, '2001'],
          [552, 'Robles,'],
          [588, 'Jesenia "Jese"'],
          [701, '07/01/2025'],
        ]),
        // Wrapped special district + wrapped position
        vRow(290, [
          [35, 'Port of Hood River'],
          [151, 'No'],
          [184, 'Port of Hood River, Commissioner,'],
          [408, 'Special'],
          [498, '4'],
          [525, '2003'],
          [552, 'Chapman,'],
          [600, 'Kristi'],
          [701, '07/01/2023'],
        ]),
        vRow(298, [[184, 'Position 4']]),
        vRow(315, [
          [35, 'Total Positions:'],
          [125, '5'],
        ]),
      ],
    ];

    const rows = parseHoodRiverVisualPages(
      pages,
      makeCtx('OR', 'or-hood-river-local-directory', 'Hood River', '2026-12-27'),
    );
    expect(rows).toHaveLength(3);
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['City of Cascade Locks', 'city', 'City Councilor', null, 'Marianne Bump', '2028-12-31'],
      [
        'Hood River County School District',
        'school_district',
        'School Board Director',
        'Position 4',
        'Jesenia Robles',
        '2029-06-30',
      ],
      [
        'Port of Hood River',
        'special_district',
        'Commissioner',
        'Position 4',
        'Kristi Chapman',
        '2027-06-30',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

describe('Bingham County, ID index discovery and per-district PDF parser', () => {
  it('discovers SpecialDistricts PDF URLs from category index HTML', () => {
    const html = `<html><body>
      <a href="/media/Departments/Elections/SpecialDistricts/Cemetery/2026/Aberdeen%20Cemetery%20District.pdf">Aberdeen</a>
      <a href="/departments/elections/other">Not PDF</a>
    </body></html>`;
    expect(
      discoverBinghamPdfLinks(
        html,
        'https://www.binghamid.gov/departments/elections/CemeteryDistricts',
      ),
    ).toEqual([
      'https://www.binghamid.gov/media/Departments/Elections/SpecialDistricts/Cemetery/2026/Aberdeen%20Cemetery%20District.pdf',
    ]);
  });

  it('ignores District Election Official PII block, rejoins split years, handles multi-line names, and excludes appointed/vacant/2026 rows', () => {
    const sewerPages: readonly (readonly PdfLine[])[] = [
      [
        pdfLine([[98, 'Eastern Idaho Regional Sewer District']]),
        pdfLine([[72, 'Address of District:']]),
        pdfLine([[72, '100 Main St']]),
        pdfLine([[72, 'District Election Official:']]),
        pdfLine([[72, 'Hired Clerk']]),
        pdfLine([[72, '208-555-0100']]),
        pdfLine([[72, 'clerk@example.org']]),
        pdfLine([[72, 'Date of Next Election:']]),
        pdfLine([[72, 'May 18, 2027']]),
        pdfLine([[375, 'Term of']]),
        pdfLine([
          [69, 'Current Office Holders'],
          [286, 'Position'],
          [453, 'Next Election'],
        ]),
        pdfLine([[381, 'Office']]),
        pdfLine([
          [69, 'Craig Cutler'],
          [278, 'Seat'],
          [306, '1'],
          [316, '-'],
          [323, 'Vice'],
          [381, '6'],
          [391, 'years'],
          [468, 'May'],
          [496, '202'],
          [517, '7'],
        ]),
        pdfLine([[69, 'Bingham County']]),
        pdfLine([[69, 'Jeffrey Theo Cox']]),
        pdfLine([
          [275, 'Seat 2'],
          [313, '–'],
          [323, 'B.M.'],
          [381, '6 years'],
          [468, 'May'],
          [496, '2031'],
        ]),
        pdfLine([[69, 'Bonneville County']]),
        pdfLine([
          [69, 'Vacant'],
          [275, 'Seat 3'],
          [381, '6 years'],
          [468, 'May'],
          [496, '2029'],
        ]),
        // Appointed non-elected seat with no Next Election must be excluded
        pdfLine([
          [69, 'Appointed Member'],
          [275, 'Seat 4'],
        ]),
        pdfLine([[69, '*appointed by school board']]),
      ],
    ];

    const rows = parseBinghamDistrictPdf(
      sewerPages,
      makeCtx('ID', 'id-bingham-local-directory', 'Bingham', '2026-12-27'),
      'https://www.binghamid.gov/media/Departments/Elections/SpecialDistricts/Water_Sewer/2026/Test.pdf',
    );
    expect(rows).toHaveLength(2);
    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Eastern Idaho Regional Sewer District', 'Director', 'Seat 1', 'Craig Cutler', '2027-06-30'],
      [
        'Eastern Idaho Regional Sewer District',
        'Director',
        'Seat 2',
        'Jeffrey Theo Cox',
        '2031-06-30',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.some((r) => r.holder?.full === 'Hired Clerk')).toBe(false);
  });

  it('parses wrapped Current Office / Holders headers and filters expired November 2026 soil seats', () => {
    const soilPages: readonly (readonly PdfLine[])[] = [
      [
        pdfLine([[70, 'Central Bingham Soil Conservation District']]),
        pdfLine([
          [69, 'Current Office'],
          [379, 'Term of'],
        ]),
        pdfLine([
          [295, 'Position'],
          [454, 'Next Election'],
        ]),
        pdfLine([
          [69, 'Holders'],
          [385, 'Office'],
        ]),
        pdfLine([
          [69, 'Expired Member'],
          [304, 'Seat 1'],
          [382, '4 years'],
          [452, 'November'],
          [515, '202'],
          [536, '6'],
        ]),
        pdfLine([
          [69, 'Active Member'],
          [304, 'Seat 2'],
          [382, '4 years'],
          [452, 'November'],
          [515, '2028'],
        ]),
      ],
    ];
    const rows = parseBinghamDistrictPdf(
      soilPages,
      makeCtx('ID', 'id-bingham-local-directory', 'Bingham', '2026-12-27'),
      'https://www.binghamid.gov/media/Departments/Elections/SpecialDistricts/Soil/2026/Test.pdf',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      officeTitle: 'Supervisor',
      seat: 'Seat 2',
      holder: { full: 'Active Member' },
      termEnd: '2028-12-31',
    });
  });
});

describe('Cassia County, ID taxing-district HTML parser', () => {
  it('strips Contact Name/Phone/Email rows and filters expired 2025/2026 rows across 3-col and 2-col tables', () => {
    const html = `<html><body>
      <p>Cemetery elections are held in November of odd numbered years.</p>
      <table>
        <tr><td>Declo Cemetery</td></tr>
        <tr><td>Contact Name:</td><td>Hired</td><td>Clerk</td></tr>
        <tr><td>Contact Phone Number:</td><td>208-555-0199</td></tr>
        <tr><td>Email</td><td>clerk@example.gov</td></tr>
        <tr><td>Elected Officials</td><td>Seat</td><td>Year up for Re-Election</td></tr>
        <tr><td>Brittney Byington</td><td>1</td><td>2027</td></tr>
        <tr><td>Expired Person</td><td>2</td><td>2025</td></tr>
        <tr><td>(Vacant)</td><td>3</td><td>2029</td></tr>
        <tr><td>Updated per District 12/2024</td></tr>
      </table>
    </body></html>`;
    const rows = parseCassiaTaxingDistrictHtml(
      html,
      makeCtx('ID', 'id-cassia-local-directory', 'Cassia', '2026-12-27'),
      'https://www.cassia.gov/CemeteryTaxingDistricts',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      unit: { name: 'Declo Cemetery District', kind: 'special_district' },
      officeTitle: 'Commissioner',
      seat: 'Seat 1',
      holder: { full: 'Brittney Byington' },
      termEnd: '2027-12-31',
    });

    const swcdHtml = `<html><body>
      <p>Soil and Water Conservation elections are held in November of even numbered years.</p>
      <table>
        <tr><td>West Cassia</td></tr>
        <tr><td>Contact Name:</td><td>Hired</td><td>Contact</td></tr>
        <tr><td>Elected Officials</td><td>Year up for Re-Election</td></tr>
        <tr><td>Richard Kunau</td><td>2028</td></tr>
        <tr><td>Expired Swcd</td><td>2026</td></tr>
      </table>
    </body></html>`;
    const swcdRows = parseCassiaTaxingDistrictHtml(
      swcdHtml,
      makeCtx('ID', 'id-cassia-local-directory', 'Cassia', '2026-12-27'),
      'https://www.cassia.gov/SoilandWaterConservationTaxingDistricts',
    );
    expect(swcdRows).toHaveLength(1);
    expect(swcdRows[0]).toMatchObject({
      unit: { name: 'West Cassia Soil and Water Conservation District', kind: 'special_district' },
      officeTitle: 'Supervisor',
      holder: { full: 'Richard Kunau' },
      termEnd: '2028-12-31',
    });
  });
});

describe('Idaho County, ID Taxing Districts PDF parser', () => {
  it('drops Address/Phone/Email columns at read time, excludes hired district clerks, and filters expired 2025/2026 terms', () => {
    const pages: readonly (readonly PdfLine[])[] = [
      // Page 1: cities
      [
        pdfLine([
          [38, 'District'],
          [150, 'Clerk'],
          [237, 'EXPIRATION'],
          [327, 'Address'],
          [417, 'City, St. Zip'],
          [510, 'Phone/Fax'],
          [661, 'E-Mail Address'],
        ]),
        pdfLine([
          [15, 'Cottonwood City'],
          [97, 'Hired City Clerk'],
          [304, 'PO Box 100'],
          [391, 'Cottonwood, ID 83522'],
          [498, '208-555-0101'],
          [637, 'city@example.gov'],
        ]),
        pdfLine([
          [15, 'Mayor'],
          [97, 'Keith Holcomb'],
          [279, '2027'],
          [391, 'Cottonwood, ID 83522'],
        ]),
        pdfLine([
          [15, 'Council'],
          [97, 'Expired Councilor'],
          [279, '2025'],
          [391, 'Cottonwood, ID 83522'],
        ]),
        pdfLine([
          [15, 'Council'],
          [97, 'Judelle Snider-Appointed'],
          [279, '2027 2 year term'],
          [391, 'Cottonwood, ID 83522'],
        ]),
      ],
      // Page 4: cemetery with blank-role Winona Cem.
      [
        pdfLine([
          [35, 'District'],
          [104, 'wbc'],
          [152, 'Expires'],
          [187, 'Address'],
          [242, 'City, St. Zip'],
        ]),
        pdfLine([
          [20, 'Winona Cem.'],
          [72, 'Hired Cem Clerk'],
          [179, '100 Main Road'],
          [221, 'Kamiah, ID 83536'],
        ]),
        pdfLine([
          [72, 'Expired Cem'],
          [162, '2025'],
        ]),
        pdfLine([
          [72, 'Bryan Higgins'],
          [162, '2027'],
        ]),
      ],
      // Page 6: clerk-only district + SWCD with 2026 expired and 2028 current
      [
        pdfLine([
          [40, 'District'],
          [114, 'Clerk'],
          [166, 'Term End'],
          [216, 'Address'],
        ]),
        pdfLine([
          [20, 'Flood Dist. 6'],
          [83, 'Hired Flood Clerk'],
          [199, 'PO Box 99'],
        ]),
        pdfLine([
          [20, 'Idaho Soil & Water Conserv District'],
          [83, 'Hired Swcd Clerk'],
          [199, '100 Main St'],
        ]),
        pdfLine([
          [20, 'Commissioner'],
          [83, 'Expired Swcd'],
          [184, '2026'],
        ]),
        pdfLine([
          [20, 'Commissioner'],
          [83, 'Jinny Cash'],
          [184, '2028'],
        ]),
      ],
    ];

    const rows = parseIdahoCountyDistrictsPdf(
      pages,
      makeCtx('ID', 'id-idaho-county-local-directory', 'Idaho', '2026-12-27'),
    );
    expect(rows).toHaveLength(4);
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['City of Cottonwood', 'city', 'Mayor', 'Keith Holcomb', '2027-12-31'],
      ['City of Cottonwood', 'city', 'City Councilor', 'Judelle Snider', '2027-12-31'],
      [
        'Winona Cemetery District',
        'special_district',
        'Commissioner',
        'Bryan Higgins',
        '2027-12-31',
      ],
      [
        'Idaho Soil and Water Conservation District',
        'special_district',
        'Commissioner',
        'Jinny Cash',
        '2028-12-31',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.some((r) => r.holder?.full.includes('Hired'))).toBe(false);
  });
});

describe('Power County, ID Taxing District Officers PDF parser', () => {
  it('excludes county officers, hired clerks/chiefs/library directors, and expired 2024/2025/2026 rows', () => {
    const pages: readonly (readonly PdfLine[])[] = [
      [
        pdfLine([[147, 'DISTRICT CANDIDATE ELECTION SCHEDULE']]),
        pdfLine([
          [57, 'Power County (includes Abatement and Ambulance)'],
          [466, '(4 Year Terms)'],
        ]),
        pdfLine([
          [57, 'Commissioner District #2 - County Comm'],
          [466, 'November, 2028'],
        ]),
        pdfLine([
          [57, 'City of Rockland'],
          [466, '(4 Year Terms)'],
        ]),
        pdfLine([
          [57, 'Mayor - Gretchen Munk'],
          [466, 'November, 2027'],
        ]),
        pdfLine([
          [57, 'Council - Expired Member'],
          [466, 'November, 2025'],
        ]),
        pdfLine([[57, 'Clerk - Hired Clerk (Phone 208-555-0123)']]),
        pdfLine([
          [57, 'American Falls District Library'],
          [466, '(4 Year Terms)'],
        ]),
        pdfLine([
          [57, 'Todd Winters'],
          [499, 'May, 2029'],
        ]),
        pdfLine([[57, 'Director - Hired Librarian (Phone 208-555-0124)']]),
        pdfLine([
          [57, 'Rockland Rural Fire District'],
          [466, '(4 Year Terms)'],
        ]),
        pdfLine([
          [57, 'Sub-District 2 - Shane Broderick'],
          [466, 'November, 2027'],
        ]),
        pdfLine([[57, 'Chief/District Clerk - Hired Chief (Phone 208-555-0125)']]),
      ],
    ];

    const rows = parsePowerCountyOfficersPdf(
      pages,
      makeCtx('ID', 'id-power-county-local-directory', 'Power', '2026-12-27'),
    );
    expect(rows).toHaveLength(3);
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['City of Rockland', 'city', 'Mayor', null, 'Gretchen Munk', '2027-12-31'],
      [
        'American Falls District Library',
        'special_district',
        'Library Trustee',
        null,
        'Todd Winters',
        '2029-06-30',
      ],
      [
        'Rockland Rural Fire District',
        'special_district',
        'Commissioner',
        'Sub-District 2',
        'Shane Broderick',
        '2027-12-31',
      ],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

describe('Idaho & Oregon directory registry and dispatch', () => {
  it('registers all 6 Idaho and Oregon county district directories and dispatches Cassia HTML through readIdOrLocalDirectory', async () => {
    const idOrEntries = countyLocalDirectories().filter(
      (entry) => entry.shape === 'id_or_local_directory',
    );
    expect(idOrEntries.map((e) => e.directory)).toEqual([
      'or-clatsop-local-directory',
      'or-hood-river-local-directory',
      'id-bingham-local-directory',
      'id-cassia-local-directory',
      'id-idaho-county-local-directory',
      'id-power-county-local-directory',
    ]);
    expect(countyLocalDirectoryReaders('OR')).toHaveLength(4);
    expect(countyLocalDirectoryReaders('ID')).toHaveLength(5);

    const cassiaEntry = idOrEntries.find((e) => e.directory === 'id-cassia-local-directory');
    expect(cassiaEntry).toBeDefined();
    if (!cassiaEntry) return;

    const sampleHtml = `<html><body><table>
      <tr><td>Albion Cemetery District</td></tr>
      <tr><td>Contact Name:</td><td>Staff</td><td>Clerk</td></tr>
      <tr><td>Elected Officials</td><td>Seat</td><td>Year up for Re-Election</td></tr>
      <tr><td>Jason Hills</td><td>1</td><td>2027</td></tr>
    </table></body></html>`;

    const mockCtx = {
      today: '2026-12-27',
      fetcher: {
        async stream(
          opts: { readonly url: string },
          consumer: (body: AsyncIterable<Uint8Array>) => Promise<string>,
        ) {
          const body = opts.url.endsWith('/CemeteryTaxingDistricts') ? sampleHtml : '<html></html>';
          await consumer(Readable.from([Buffer.from(body, 'utf8')]));
          return { kind: 'streamed' as const, status: 200, aborted: false, finalUrl: opts.url };
        },
      },
    } as unknown as RunContext;

    const result = await readIdOrLocalDirectory(mockCtx, cassiaEntry);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.holder?.full).toBe('Jason Hills');
  });

  it('holds seats up in last_election_date while preserving staggered terms for Idaho County and Power County', () => {
    const idahoPages: readonly (readonly PdfLine[])[] = [
      [
        pdfLine([
          [20, 'District'],
          [80, 'Name'],
          [175, 'Expires'],
          [200, 'Address'],
        ]),
        pdfLine([
          [20, 'Sample City'],
          [80, 'Hired Clerk'],
        ]),
        pdfLine([
          [20, 'Mayor'],
          [80, 'Outgoing Idaho'],
          [175, '2025'],
          [200, '100 Main St'],
        ]),
        pdfLine([
          [20, 'Council'],
          [80, 'Staggered Idaho'],
          [175, '2027'],
          [200, '200 Main St'],
        ]),
      ],
    ];
    const idahoRows = parseIdahoCountyDistrictsPdf(idahoPages, {
      ...makeCtx('ID', 'id-idaho-county-local-directory', 'Idaho', '2025-10-15'),
      editionDate: '2025-07',
      lastElectionDate: '2025-11-04',
    });
    expect(idahoRows.map((r) => r.holder?.full)).toEqual(['Staggered Idaho']);

    const powerPages: readonly (readonly PdfLine[])[] = [
      [
        pdfLine([
          [30, 'City of Sample'],
          [440, '(4 Year Terms)'],
        ]),
        pdfLine([
          [30, 'Mayor - Outgoing Power'],
          [440, 'November, 2025'],
        ]),
        pdfLine([
          [30, 'Council - Staggered Power'],
          [440, 'November, 2027'],
        ]),
      ],
    ];
    const powerRows = parsePowerCountyOfficersPdf(powerPages, {
      ...makeCtx('ID', 'id-power-county-local-directory', 'Power', '2025-10-15'),
      editionDate: '2024-03-27',
      lastElectionDate: '2025-11-04',
    });
    expect(powerRows.map((r) => r.holder?.full)).toEqual(['Staggered Power']);
  });
});

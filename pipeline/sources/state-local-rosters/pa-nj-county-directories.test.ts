import { describe, expect, it } from 'vitest';
import { leagueFallback } from '../../stages/local/municipal-mayors.ts';
import type { RosterHolding } from '../../stages/s09-local.ts';
import {
  COUNTY_LOCAL_DIRECTORY_KEYS,
  classifyOfficeHeading,
  countyLocalDirectories,
  parseCountyLocalDirectory,
  parseCountyTermEnd,
} from './county-local-directories.ts';
import {
  extractPaCumberlandMuniLinks,
  parseNjBergenDirectoryPages,
  parseNjCumberlandDirectoryPages,
  parseNjGloucesterDirectoryPages,
  parseNjHunterdonMunicipalPages,
  parseNjHunterdonSchoolPages,
  parseNjOceanMunicipalPages,
  parseNjOceanSchoolPages,
  parseNjUnionDirectoryPages,
  parsePaAdamsConstablesHtml,
  parsePaArmstrongDirectoryPages,
  parsePaBeaverDirectoryPages,
  parsePaCentreDirectoryPages,
  parsePaCountyTownshipPageHtml,
  parsePaCumberlandMuniHtml,
  parsePaErieDirectoryPages,
  parsePaJuniataDirectoryPages,
  parsePaLebanonDirectoryPages,
  parsePaLycomingConstablesPages,
  parsePaMonroeMunicipalitiesHtml,
  parsePaPikeDirectoryPages,
  parsePaSnyderDirectoryPages,
  parsePaTownshipDirectoryPdfPages,
  parsePaVenangoTaxCollectorsHtml,
  parsePaWyomingTaxCollectorsPages,
} from './pa-nj-county-directories.ts';

function entryFor(key: string) {
  const found = countyLocalDirectories().find((e) => e.directory === key);
  if (!found) throw new Error(`Missing directory entry ${key}`);
  return found;
}

const PII_RE =
  /@|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\bP\.?\s*O\.?\s*Box\b|\b\d{1,5}\s+[A-Za-z]+\s+(?:St|Rd|Ave|Dr|Ln)\b/iu;

function assertNoPii(rows: readonly unknown[]): void {
  for (const row of rows) {
    const rest = { ...(row as Record<string, unknown>) };
    delete rest['sourceUrl'];
    expect(JSON.stringify(rest)).not.toMatch(PII_RE);
  }
}

describe('shared county-local-directories PA/NJ office, term, and status guards', () => {
  it('classifies Constable, Township Committee, and Controller while closing on Deputy Constable and appointed staff', () => {
    expect(classifyOfficeHeading('Constable', 'township')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Constable',
      bodyName: null,
    });
    expect(classifyOfficeHeading('High Constable', 'borough')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Constable',
      role: 'High Constable',
    });
    expect(classifyOfficeHeading('Deputy Constable', 'township')).toEqual({
      kind: 'closed',
      reason: 'Deputy Constable',
    });
    expect(classifyOfficeHeading('Township Committee', 'township')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Township Committee Member',
      bodyName: 'Township Committee',
    });
    expect(classifyOfficeHeading('City Controller', 'city')).toMatchObject({
      kind: 'elected',
      officeTitle: 'Controller',
    });
    expect(classifyOfficeHeading('Wage-Tax Collector', 'borough')).toEqual({
      kind: 'closed',
      reason: 'Wage-Tax Collector',
    });
  });

  it('parses MM/YY (Snyder 12/26), M/D/YY (Pike/Gloucester), and Cumberland term-length / elected-year strings', () => {
    expect(parseCountyTermEnd('12/26')).toBe('2026-12');
    expect(parseCountyTermEnd('12/31/27')).toBe('2027-12-31');
    expect(parseCountyTermEnd('12-31-28')).toBe('2028-12-31');
    expect(parseCountyTermEnd('Six year / Nov. 2021')).toBe('2027-12-31');
    expect(parseCountyTermEnd('Four year / Nov. 2025')).toBe('2029-12-31');
  });

  it('drops unsworn, deputy, and vacant constable lines in generic parseCountyLocalDirectory', () => {
    const entry = entryFor('pa-lebanon-local-directory');
    const parsed = parseCountyLocalDirectory({
      entry,
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
      lines: [
        'Bethel Township',
        'Constable:',
        'David Kneller',
        'Bryan Destefano (Elected in 2021, but never sworn in)',
        'Deputy Alex Reed',
        'Vacant',
      ],
    });
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bethel', 'Constable', 'David Kneller'],
    ]);
  });
});

describe('Pennsylvania county constables, Erie school boards, and municipal parsers', () => {
  it('parses Lycoming County Voter Services constables PDF (Elected, Appointed, skips Vacant)', () => {
    const entry = entryFor('pa-lycoming-constables');
    const pages = [
      [
        [{ str: 'Elected Offices - Constables', x: 108, y: 700, width: 10 }],
        [
          { str: 'Anthony Township', x: 46, y: 660, width: 10 },
          { str: 'Vacant', x: 184, y: 660, width: 10 },
          { str: 'Elected Term Expires', x: 246, y: 660, width: 10 },
          { str: '12/31/2027', x: 333, y: 660, width: 10 },
        ],
        [{ str: 'Bastress Township', x: 46, y: 640, width: 10 }],
        [
          { str: 'Elected', x: 184, y: 630, width: 10 },
          { str: 'Elected Term Expires', x: 246, y: 630, width: 10 },
          { str: '12/31/2027', x: 333, y: 630, width: 10 },
        ],
        [{ str: 'Eric E. Palski', x: 46, y: 620, width: 10 }],
        [
          { str: 'Clinton Township', x: 46, y: 600, width: 10 },
          { str: 'Elected Term Expires', x: 246, y: 600, width: 10 },
          { str: '12/31/2027', x: 333, y: 600, width: 10 },
        ],
        [{ str: 'Appointed', x: 178, y: 590, width: 10 }],
        [
          { str: 'Brad W. Wright', x: 46, y: 580, width: 10 },
          { str: 'Appointment Expires', x: 246, y: 580, width: 10 },
          { str: '12/31/2027', x: 333, y: 580, width: 10 },
        ],
      ],
    ];
    const rows = parsePaLycomingConstablesPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.holder?.full, r.selection, r.termEnd]),
    ).toEqual([
      ['Bastress', 'township', 'Eric E. Palski', 'elected', '2027-12-31'],
      ['Clinton', 'township', 'Brad W. Wright', 'appointed', '2027-12-31'],
    ]);
    assertNoPii(rows);
  });

  it('parses Adams County HTML constables list (Last, First, wards, skips vacant and deputy)', () => {
    const entry = entryFor('pa-adams-constables');
    const html = `<body>
      <div>Municipality: Abbottstown</div>
      <div>Watkins Sr, Daniel W</div>
      <div>Case#: MD-302-2006</div>
      <div>Term Expires: 12/31/2027</div>
      <div>Municipality: Arendtsville</div>
      <div>Case#:</div>
      <div>Term Expires: 12/31/2027</div>
      <div>Municipality: Gettysburg 2</div>
      <div>Miller, Sarah K</div>
      <div>Term Expires: 12/31/2027</div>
      <div>Municipality: Berwick</div>
      <div>Deputy John Roe</div>
      <div>Term Expires: 12/31/2027</div>
    </body>`;
    const rows = parsePaAdamsConstablesHtml(html, entry, entry.landing_url, '2026-12-27');
    expect(rows.map((r) => [r.unit.name, r.unit.kind, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Abbottstown', 'borough', null, 'Daniel W Watkins Sr', '2027-12-31'],
      ['Gettysburg', 'borough', 'Ward 2', 'Sarah K Miller', '2027-12-31'],
    ]);
    assertNoPii(rows);
  });

  it('extracts Cumberland PA municipal links and computes term ends including warded constables', () => {
    const entry = entryFor('pa-cumberland-local-directory');
    const indexHtml = `
      <a href="/2330/Camp-Hill-Borough">Camp Hill Borough</a>
      <a href="/2331/Carlisle-Borough">Carlisle Borough</a>
      <a href="#top">Back to top</a>
    `;
    const links = extractPaCumberlandMuniLinks(indexHtml, entry.landing_url);
    expect(links.map((l) => [l.name, l.kind])).toEqual([
      ['Camp Hill', 'borough'],
      ['Carlisle', 'borough'],
    ]);

    const muniHtml = `<table>
      <tr><th>Official</th><th>Term / Year Elected</th></tr>
      <tr><td colspan="2">Mayor</td></tr>
      <tr><td>Mark A. Simpson</td><td>Four year / Nov. 2025</td></tr>
      <tr><td colspan="2">Constables</td></tr>
      <tr><td>First Ward - David W. Ellis</td><td>Appointed / July 2023</td></tr>
      <tr><td>Second Ward - Vacant</td><td>Six year / Nov. 2021</td></tr>
      <tr><td>Fourth Ward - Gerald E. Johnson, Sr.</td><td>Six year / Nov. 2021</td></tr>
    </table>`;
    const rows = parsePaCumberlandMuniHtml(
      muniHtml,
      { name: 'Carlisle', kind: 'borough' },
      entry,
      'https://www.cumberlandcountypa.gov/2331/Carlisle-Borough',
      '2026-12-27',
    );
    expect(
      rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.selection, r.termEnd]),
    ).toEqual([
      ['Mayor', null, 'Mark A. Simpson', 'elected', '2029-12-31'],
      ['Constable', 'Ward 1', 'David W. Ellis', 'appointed', null],
      ['Constable', 'Ward 4', 'Gerald E. Johnson, Sr.', 'elected', '2027-12-31'],
    ]);
    assertNoPii(rows);
  });

  it('parses Erie County 2025 PDF school boards (2027+ only) and disambiguated North East constables', () => {
    const entry = entryFor('pa-erie-local-directory');
    const pages = [
      [
        [{ str: 'SCHOOL DIRECTORS', x: 227, y: 740, width: 10 }],
        [{ str: 'ERIE SCHOOL DISTRICT', x: 228, y: 720, width: 10 }],
        [{ str: 'City of Erie', x: 277, y: 700, width: 10 }],
        [
          { str: '(D) Jay Breneman', x: 18, y: 680, width: 10 },
          { str: '2025', x: 522, y: 680, width: 10 },
        ],
        [
          { str: '(D) John C. Harkins', x: 18, y: 660, width: 10 },
          { str: '2027', x: 522, y: 660, width: 10 },
        ],
        [{ str: 'CORRY AREA SCHOOL DISTRICT', x: 201, y: 630, width: 10 }],
        [
          { str: '(R) Justin Amy', x: 18, y: 610, width: 10 },
          { str: '2027', x: 522, y: 610, width: 10 },
        ],
        [{ str: 'CONSTABLES Election Year - 2027', x: 180, y: 560, width: 10 }],
        [{ str: 'BOROUGHS', x: 18, y: 540, width: 10 }],
        [
          { str: 'North East', x: 18, y: 520, width: 10 },
          { str: '(R) Gregory Horanic', x: 126, y: 520, width: 10 },
        ],
        [{ str: 'TOWNSHIPS', x: 18, y: 500, width: 10 }],
        [
          { str: 'North East', x: 18, y: 480, width: 10 },
          { str: '(R) Richard Gates', x: 126, y: 480, width: 10 },
        ],
        [
          { str: 'Amity', x: 21, y: 460, width: 10 },
          { str: 'Vacant', x: 126, y: 460, width: 10 },
        ],
      ],
    ];
    const rows = parsePaErieDirectoryPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      [
        'Erie City School District',
        'school_district',
        'School Director',
        'John C. Harkins',
        '2027-12-31',
      ],
      [
        'Corry Area School District',
        'school_district',
        'School Director',
        'Justin Amy',
        '2027-12-31',
      ],
      ['North East', 'borough', 'Constable', 'Gregory Horanic', '2027-12-31'],
      ['North East', 'township', 'Constable', 'Richard Gates', '2027-12-31'],
    ]);
    assertNoPii(rows);
  });

  it('parses Beaver, Centre, Pike, Lebanon, Juniata, Snyder, Armstrong, Wyoming, Venango, and Monroe PA lists with zero PII', () => {
    const beaver = parsePaBeaverDirectoryPages(
      [
        [
          [{ str: 'City of Aliquippa', x: 128, y: 700, width: 10 }],
          [{ str: 'School District: Aliquippa', x: 148, y: 680, width: 10 }],
          [{ str: 'Mayor/Council President:', x: 36, y: 660, width: 10 }],
          [
            { str: 'Dwan Walker', x: 36, y: 645, width: 10 },
            { str: '123 Main St', x: 144, y: 645, width: 10 },
            { str: '724-555-0100', x: 250, y: 645, width: 10 },
            { str: 'D', x: 303, y: 645, width: 10 },
            { str: '2027', x: 336, y: 645, width: 10 },
          ],
          [{ str: 'Solicitor:', x: 36, y: 625, width: 10 }],
          [
            { str: 'Myron Sainovich', x: 36, y: 610, width: 10 },
            { str: 'Appt.', x: 296, y: 610, width: 10 },
          ],
          [{ str: 'Constables:', x: 36, y: 590, width: 10 }],
          [
            { str: 'First Ward: Eric Laughlin', x: 36, y: 575, width: 10 },
            { str: '200 Oak Rd', x: 144, y: 575, width: 10 },
            { str: 'R', x: 303, y: 575, width: 10 },
            { str: '2027', x: 336, y: 575, width: 10 },
          ],
          [
            { str: 'Second Ward: Vacancy', x: 36, y: 560, width: 10 },
            { str: '2027', x: 336, y: 560, width: 10 },
          ],
        ],
      ],
      entryFor('pa-beaver-local-directory'),
      'https://www.beavercountypa.gov/beaver.pdf',
      '2026-12-27',
    );
    expect(beaver.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Aliquippa', 'Mayor', null, 'Dwan Walker'],
      ['Aliquippa', 'Constable', 'Ward 1', 'Eric Laughlin'],
    ]);
    assertNoPii(beaver);

    const centre = parsePaCentreDirectoryPages(
      [
        [
          [{ str: 'BELLEFONTE BOROUGH COUNCIL', x: 76, y: 700, width: 10 }],
          [
            { str: 'John Purnell, Jr., Constable', x: 76, y: 680, width: 10 },
            { str: '100 High St, Bellefonte, PA 16823', x: 220, y: 680, width: 10 },
          ],
        ],
      ],
      entryFor('pa-centre-local-directory'),
      'https://centrecountypa.gov/centre.pdf',
      '2026-12-27',
    );
    expect(centre.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bellefonte', 'Constable', 'John Purnell, Jr.'],
    ]);
    assertNoPii(centre);

    const pike = parsePaPikeDirectoryPages(
      [
        [
          [{ str: 'BLOOMING GROVE TOWNSHIP', x: 221, y: 700, width: 10 }],
          [{ str: 'CONSTABLE', x: 272, y: 680, width: 10 }],
          [
            { str: 'Morgan Taylor', x: 77, y: 660, width: 10 },
            { str: '123 Main St', x: 223, y: 660, width: 10 },
            { str: '2021', x: 366, y: 660, width: 10 },
            { str: '12/31/27', x: 440, y: 660, width: 10 },
          ],
          [{ str: 'HISTORIAN', x: 274, y: 640, width: 10 }],
          [
            { str: 'Jane Historian', x: 77, y: 620, width: 10 },
            { str: '12/31/27', x: 440, y: 620, width: 10 },
          ],
        ],
      ],
      entryFor('pa-pike-local-directory'),
      'https://cms7files.revize.com/pike.pdf',
      '2026-12-27',
    );
    expect(pike.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Blooming Grove', 'Constable', 'Morgan Taylor', '2027-12-31'],
    ]);
    assertNoPii(pike);

    const lebanon = parsePaLebanonDirectoryPages(
      [
        [
          [{ str: 'HEIDELBERG TOWNSHIP', x: 233, y: 700, width: 10 }],
          [{ str: 'Constable:', x: 72, y: 680, width: 10 }],
          [
            {
              str: 'David Kneller…………………….....100 Main St, Newmanstown, PA 17073',
              x: 72,
              y: 660,
              width: 10,
            },
          ],
          [
            {
              str: 'Bryan D. Destefano * *(Elected in 2021, but never sworn in by District Magistrate)',
              x: 72,
              y: 640,
              width: 10,
            },
          ],
        ],
      ],
      entryFor('pa-lebanon-local-directory'),
      'https://www.lebanoncountypa.gov/lebanon.pdf',
      '2026-12-27',
    );
    expect(lebanon.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Heidelberg', 'Constable', 'David Kneller'],
    ]);
    assertNoPii(lebanon);

    const juniata = parsePaJuniataDirectoryPages(
      [
        [
          [{ str: 'Delaware Township', x: 216, y: 700, width: 10 }],
          [
            { str: 'Constable', x: 65, y: 680, width: 10 },
            { str: 'Title', x: 173, y: 680, width: 10 },
            { str: 'Address', x: 251, y: 680, width: 10 },
          ],
          [
            { str: 'Jordan Lehman', x: 65, y: 660, width: 10 },
            { str: 'Constable', x: 170, y: 660, width: 10 },
            { str: '123 Main St, Mifflintown, PA 17059', x: 251, y: 660, width: 10 },
          ],
        ],
      ],
      entryFor('pa-juniata-local-directory'),
      'https://www.juniatacountypa.gov/juniata.pdf',
      '2026-12-27',
    );
    expect(juniata.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Delaware', 'Constable', 'Jordan Lehman'],
    ]);
    assertNoPii(juniata);

    const snyder = parsePaSnyderDirectoryPages(
      [
        [
          [{ str: 'SELINSGROVE BOROUGH', x: 72, y: 700, width: 10 }],
          [{ str: 'Constable:', x: 331, y: 680, width: 10 }],
          [{ str: 'Selinsgrove #1 - VACANT', x: 331, y: 660, width: 10 }],
          [{ str: 'Selinsgrove #2 – Jeffrey Paul Ranck', x: 331, y: 640, width: 10 }],
        ],
      ],
      entryFor('pa-snyder-local-directory'),
      'https://www.snydercounty.org/snyder.pdf',
      '2026-12-27',
    );
    expect(snyder.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Selinsgrove', 'Constable', 'Ward 2', 'Jeffrey Paul Ranck'],
    ]);
    assertNoPii(snyder);

    const armstrong = parsePaArmstrongDirectoryPages(
      [
        [
          [{ str: '%XUUHOO 7RZQVKLS', x: 262, y: 700, width: 10 }],
          [{ str: 'Board of Supervisors', x: 38, y: 680, width: 10 }],
          [
            { str: 'Barry L. Constable (Chair)', x: 40, y: 660, width: 10 },
            { str: '100 Oak Rd', x: 181, y: 660, width: 10 },
            { str: '2028', x: 469, y: 660, width: 10 },
          ],
          [{ str: 'Leechburg Borough', x: 248, y: 620, width: 10 }],
          [{ str: 'Constable', x: 41, y: 600, width: 10 }],
          [
            { str: 'John Foster', x: 40, y: 580, width: 10 },
            { str: '200 Elm St', x: 181, y: 580, width: 10 },
            { str: '2027', x: 469, y: 580, width: 10 },
          ],
        ],
      ],
      entryFor('pa-armstrong-local-directory'),
      'https://www.co.armstrong.pa.us/armstrong.pdf',
      '2026-12-27',
    );
    expect(armstrong.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full])).toEqual(
      [
        ['Burrell', 'township', 'Supervisor', 'Barry L. Constable'],
        ['Leechburg', 'borough', 'Constable', 'John Foster'],
      ],
    );
    assertNoPii(armstrong);

    const wyoming = parsePaWyomingTaxCollectorsPages(
      [
        [
          [
            { str: 'BRAINTRIM TOWNSHIP', x: 46, y: 700, width: 10 },
            { str: 'CAROLE L. DAVIS', x: 229, y: 700, width: 10 },
            { str: '570-555-0100', x: 398, y: 700, width: 10 },
          ],
        ],
      ],
      entryFor('pa-wyoming-tax-collectors'),
      'https://wyomingcountypa.gov/tax.pdf',
      '2026-12-27',
    );
    expect(wyoming.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Braintrim', 'Tax Collector', 'Carole L. Davis'],
    ]);
    assertNoPii(wyoming);

    const venango = parsePaVenangoTaxCollectorsHtml(
      `<body>\n<p>Allegheny Township</p>\n<p>Josephine R Lavery</p>\n<p>123 Main St</p>\n<p>City of Franklin</p>\n<p>N/A</p>\n</body>`,
      entryFor('pa-venango-tax-collectors'),
      'https://www.venangocountypa.gov/government/tax_collectors.php',
      '2026-12-27',
    );
    expect(venango.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Allegheny', 'Tax Collector', 'Josephine R Lavery'],
    ]);
    assertNoPii(venango);

    const monroe = parsePaMonroeMunicipalitiesHtml(
      `<body>\n<h3>Barrett Township - 01</h3>\n<p>Tax Collector: Taylor Morgan</p>\n<p>Mailing: PO Box 100</p>\n</body>`,
      entryFor('pa-monroe-local-directory'),
      'https://www.monroecountypa.gov/departments/assessment/resources/municipalities',
      '2026-12-27',
    );
    expect(monroe.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Barrett', 'Tax Collector', 'Taylor Morgan'],
    ]);
    assertNoPii(monroe);
  });

  it('keeps Beaver, Lebanon, and Juniata county officials on their exact municipality and board', () => {
    // Beaver County: stray icon letter ("Franklin Township u"), two-line heading ("New Sewickley" / "Township"),
    // page-boundary reset, and refusal to put Supervisors on a Borough.
    const beaverMultiPage = parsePaBeaverDirectoryPages(
      [
        [
          [{ str: 'Fallston Borough', x: 128, y: 700, width: 10 }],
          [{ str: 'Council:', x: 36, y: 680, width: 10 }],
          [
            { str: 'Alex Mercer', x: 36, y: 665, width: 10 },
            { str: 'R', x: 303, y: 665, width: 10 },
            { str: '2027', x: 336, y: 665, width: 10 },
          ],
          // Stray Supervisors section inside a borough must be refused.
          [{ str: 'Supervisors:', x: 36, y: 645, width: 10 }],
          [
            { str: 'Wrong Board', x: 36, y: 630, width: 10 },
            { str: 'R', x: 303, y: 630, width: 10 },
            { str: '2027', x: 336, y: 630, width: 10 },
          ],
          [{ str: 'Franklin Township u', x: 128, y: 600, width: 10 }],
          [{ str: 'Supervisors:', x: 36, y: 580, width: 10 }],
          [
            { str: 'Jordan Brooks', x: 36, y: 565, width: 10 },
            { str: 'R', x: 303, y: 565, width: 10 },
            { str: '2029', x: 336, y: 565, width: 10 },
          ],
        ],
        [
          // Page break closes Franklin Township even if an unparsed line appears before the next heading.
          [{ str: 'Supervisors:', x: 36, y: 700, width: 10 }],
          [
            { str: 'Orphaned Line', x: 36, y: 685, width: 10 },
            { str: 'R', x: 303, y: 685, width: 10 },
            { str: '2029', x: 336, y: 685, width: 10 },
          ],
          [{ str: 'New Sewickley', x: 128, y: 650, width: 10 }],
          [{ str: 'Township', x: 128, y: 635, width: 10 }],
          [{ str: 'Supervisors:', x: 36, y: 615, width: 10 }],
          [
            { str: 'Casey Parker', x: 36, y: 600, width: 10 },
            { str: 'R', x: 303, y: 600, width: 10 },
            { str: '2029', x: 336, y: 600, width: 10 },
          ],
        ],
      ],
      entryFor('pa-beaver-local-directory'),
      'https://www.beavercountypa.gov/beaver.pdf',
      '2026-12-27',
    );
    expect(
      beaverMultiPage.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Fallston', 'borough', 'Councilmember', 'Alex Mercer'],
      ['Franklin', 'township', 'Supervisor', 'Jordan Brooks'],
      ['New Sewickley', 'township', 'Supervisor', 'Casey Parker'],
    ]);

    // Lebanon County: strip committee brackets after council names, close on unknown headings,
    // and reject agency/office titles such as "Lebanon Co. Treasurer", "United States Congress",
    // "EMA Coordinator", and "Sewage Tap-On Permit".
    const lebanonFixed = parsePaLebanonDirectoryPages(
      [
        [
          [{ str: 'CLEONA BOROUGH', x: 233, y: 720, width: 10 }],
          [{ str: 'Borough Council:', x: 72, y: 700, width: 10 }],
          [{ str: 'Taylor Reed (Finance)', x: 72, y: 685, width: 10 }],
          [{ str: 'Morgan Vance (Streets)', x: 72, y: 670, width: 10 }],
          [{ str: 'Robin Ellis (V.C.)', x: 72, y: 655, width: 10 }],
          [{ str: 'Jamie Carter (President)', x: 72, y: 640, width: 10 }],
          [{ str: 'Tax Collector:', x: 72, y: 620, width: 10 }],
          [{ str: 'Lebanon Co. Treasurer', x: 72, y: 605, width: 10 }],
          [{ str: 'Constable:', x: 72, y: 585, width: 10 }],
          [{ str: 'Avery Quinn', x: 72, y: 570, width: 10 }],
          [{ str: 'EMA Coordinator:', x: 72, y: 550, width: 10 }],
          [{ str: 'Devon Cole', x: 72, y: 535, width: 10 }],
          [{ str: 'Sewage Tap-On Permit:', x: 72, y: 515, width: 10 }],
          [{ str: 'Pat Sutton', x: 72, y: 500, width: 10 }],
          [{ str: 'Auditors:', x: 72, y: 480, width: 10 }],
          [{ str: 'United States Congress', x: 72, y: 465, width: 10 }],
          [{ str: 'EMA Coordinator', x: 72, y: 450, width: 10 }],
          [{ str: 'Sewage Tap-On Permit', x: 72, y: 435, width: 10 }],
        ],
      ],
      entryFor('pa-lebanon-local-directory'),
      'https://www.lebanoncountypa.gov/lebanon.pdf',
      '2026-12-27',
    );
    expect(lebanonFixed.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cleona', 'Councilmember', 'Taylor Reed'],
      ['Cleona', 'Councilmember', 'Morgan Vance'],
      ['Cleona', 'Councilmember', 'Robin Ellis'],
      ['Cleona', 'Councilmember', 'Jamie Carter'],
      ['Cleona', 'Constable', 'Avery Quinn'],
    ]);

    // Juniata County: two-line municipality headings ("Delaware" / "Township", "Fermanagh" / "Township")
    // switch cleanly instead of spilling into Beale or Fayette.
    const juniataWrapped = parsePaJuniataDirectoryPages(
      [
        [
          [{ str: 'Beale Township', x: 216, y: 720, width: 10 }],
          [
            { str: 'Supervisors', x: 65, y: 700, width: 10 },
            { str: 'Title', x: 173, y: 700, width: 10 },
          ],
          [
            { str: 'Riley North', x: 65, y: 685, width: 10 },
            { str: 'Supervisor', x: 170, y: 685, width: 10 },
          ],
          [{ str: 'Delaware', x: 216, y: 660, width: 10 }],
          [{ str: 'Township', x: 216, y: 645, width: 10 }],
          [
            { str: 'Supervisors', x: 65, y: 625, width: 10 },
            { str: 'Title', x: 173, y: 625, width: 10 },
          ],
          [
            { str: 'Dana Hale', x: 65, y: 610, width: 10 },
            { str: 'Supervisor', x: 170, y: 610, width: 10 },
          ],
          [{ str: 'Fermanagh', x: 216, y: 585, width: 10 }],
          [{ str: 'Township', x: 216, y: 570, width: 10 }],
          [
            { str: 'Supervisors', x: 65, y: 550, width: 10 },
            { str: 'Title', x: 173, y: 550, width: 10 },
          ],
          [
            { str: 'Sam Blake', x: 65, y: 535, width: 10 },
            { str: 'Supervisor', x: 170, y: 535, width: 10 },
          ],
        ],
      ],
      entryFor('pa-juniata-local-directory'),
      'https://www.juniatacountypa.gov/juniata.pdf',
      '2026-12-27',
    );
    expect(juniataWrapped.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Beale', 'Supervisor', 'Riley North'],
      ['Delaware', 'Supervisor', 'Dana Hale'],
      ['Fermanagh', 'Supervisor', 'Sam Blake'],
    ]);
  });
});

describe('New Jersey fallback municipal and school directory parsers', () => {
  it('parses Ocean, Bergen, Gloucester, Hunterdon, Union, and Cumberland NJ lists with zero PII', () => {
    const oceanSchool = parseNjOceanSchoolPages(
      [
        [
          [
            { str: 'CENTRAL REGIONAL [BERKELEY]', x: 92, y: 700, width: 10 },
            { str: 'PRESIDENT', x: 373, y: 700, width: 10 },
            { str: '2028', x: 518, y: 700, width: 10 },
            { str: 'SCOTT SARNO', x: 683, y: 700, width: 10 },
          ],
        ],
      ],
      entryFor('nj-ocean-school-directory'),
      'https://www.co.ocean.nj.us/school.pdf',
      '2026-12-27',
    );
    expect(
      oceanSchool.map((r) => [r.unit.name, r.seat, r.role, r.holder?.full, r.termEnd]),
    ).toEqual([['Central Regional', 'Berkeley', 'President', 'Scott Sarno', '2028-12-31']]);
    assertNoPii(oceanSchool);

    const oceanMuni = parseNjOceanMunicipalPages(
      [
        [
          [{ str: 'BARNEGAT', x: 38, y: 700, width: 10 }],
          [
            { str: 'MAYOR', x: 38, y: 680, width: 10 },
            { str: '2027', x: 215, y: 680, width: 10 },
            { str: 'REPUBLICAN', x: 269, y: 680, width: 10 },
            { str: 'PASQUALE PIPI', x: 399, y: 680, width: 10 },
          ],
          [
            { str: 'TOWNSHIP COMMITTEE', x: 38, y: 660, width: 10 },
            { str: '2028', x: 215, y: 660, width: 10 },
            { str: 'REPUBLICAN', x: 269, y: 660, width: 10 },
            { str: 'FREDRIC RUBENSTEIN', x: 398, y: 660, width: 10 },
          ],
        ],
      ],
      entryFor('nj-ocean-local-directory'),
      'https://www.co.ocean.nj.us/muni.pdf',
      '2026-12-27',
    );
    expect(
      oceanMuni.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full, r.party]),
    ).toEqual([
      ['Barnegat', 'township', 'Mayor', 'Pasquale Pipi', 'Republican'],
      ['Barnegat', 'township', 'Township Committee Member', 'Fredric Rubenstein', 'Republican'],
    ]);
    assertNoPii(oceanMuni);

    const bergen = parseNjBergenDirectoryPages(
      [
        [
          [
            { str: 'Borough of', x: 25, y: 700, width: 10 },
            { str: 'Borough of', x: 202, y: 700, width: 10 },
          ],
          [
            { str: 'CARLSTADT', x: 25, y: 685, width: 10 },
            { str: 'CLIFFSIDE PARK', x: 202, y: 685, width: 10 },
          ],
          [
            { str: 'Mayor: Robert J. Zimmermann (R) 2027', x: 25, y: 660, width: 10 },
            { str: 'Mayor: Thomas Calabrese (D) 2027', x: 202, y: 660, width: 10 },
          ],
          [
            { str: 'Council: Diane DeBiase (R) 2027', x: 25, y: 645, width: 10 },
            { str: 'Administrator: Sercan Zoklu 2027', x: 202, y: 645, width: 10 },
          ],
        ],
      ],
      entryFor('nj-bergen-local-directory'),
      'https://bergencountynj.gov/bergen.pdf',
      '2026-12-27',
    );
    expect(bergen.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Carlstadt', 'Mayor', 'Robert J. Zimmermann', 'Republican'],
      ['Carlstadt', 'Council Member', 'Diane DeBiase', 'Republican'],
      ['Cliffside Park', 'Mayor', 'Thomas Calabrese', 'Democratic'],
    ]);
    assertNoPii(bergen);

    const gloucester = parseNjGloucesterDirectoryPages(
      [
        [
          [{ str: 'MUNICIPAL OFFICES', x: 213, y: 720, width: 10 }],
          [{ str: 'Borough of Clayton', x: 222, y: 700, width: 10 }],
          [{ str: 'MAYOR', x: 271, y: 680, width: 10 }],
          [{ str: 'CHARLES SIMON (D)', x: 229, y: 665, width: 10 }],
          [{ str: 'Term Expires 12-31-27', x: 240, y: 650, width: 10 }],
          [{ str: 'MEMBERS OF TOWNSHIP COUNCIL', x: 183, y: 630, width: 10 }],
          [{ str: 'FRANK ROLLO (D) Term Expires 12-31-27', x: 178, y: 615, width: 10 }],
          [{ str: 'MUNICIPAL ADMINISTRATOR: SUE MILLER', x: 78, y: 590, width: 10 }],
        ],
      ],
      entryFor('nj-gloucester-local-directory'),
      'https://gloucestercountynj.gov/gloucester.pdf',
      '2026-12-27',
    );
    expect(gloucester.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Clayton', 'Mayor', 'Charles Simon', '2027-12-31'],
      ['Clayton', 'Council Member', 'Frank Rollo', '2027-12-31'],
    ]);
    assertNoPii(gloucester);

    const hunterdonMuni = parseNjHunterdonMunicipalPages(
      [
        [
          [{ str: 'BOROUGH OF BLOOMSBURY', x: 133, y: 700, width: 10 }],
          [
            {
              str: 'MAYOR Vicky Papics ................................... 908-555-0100',
              x: 36,
              y: 680,
              width: 10,
            },
          ],
          [{ str: 'COUNCIL', x: 36, y: 660, width: 10 }],
          [
            {
              str: 'Megan Henry .......................................... 908-555-0101',
              x: 41,
              y: 645,
              width: 10,
            },
          ],
          [
            {
              str: 'CLERK/ADMINISTRATOR Lisa Burd ........................ 908-555-0102',
              x: 36,
              y: 625,
              width: 10,
            },
          ],
        ],
      ],
      entryFor('nj-hunterdon-local-directory'),
      'https://www.co.hunterdon.nj.us/hunterdon.pdf',
      '2026-12-27',
    );
    expect(hunterdonMuni.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bloomsbury', 'Mayor', 'Vicky Papics'],
      ['Bloomsbury', 'Council Member', 'Megan Henry'],
    ]);
    assertNoPii(hunterdonMuni);

    const hunterdonSchool = parseNjHunterdonSchoolPages(
      [
        [
          [
            {
              str: 'ALEXANDRIA TOWNSHIP SCHOOL DISTRICT (PreK-8) - 0020',
              x: 141,
              y: 700,
              width: 10,
            },
          ],
          [{ str: 'Members of the Board of Education', x: 141, y: 680, width: 10 }],
          [
            { str: 'April Abelman', x: 141, y: 660, width: 10 },
            { str: '2025', x: 393, y: 660, width: 10 },
          ],
          [
            { str: 'Mark Small President', x: 141, y: 645, width: 10 },
            { str: '2027', x: 393, y: 645, width: 10 },
          ],
          [{ str: 'Business Administrator/Board Secretary', x: 141, y: 625, width: 10 }],
          [
            { str: 'Michael McGarry', x: 141, y: 610, width: 10 },
            { str: '2027', x: 393, y: 610, width: 10 },
          ],
        ],
      ],
      entryFor('nj-hunterdon-school-directory'),
      'https://co.hunterdon.nj.us/school.pdf',
      '2026-12-27',
    );
    expect(hunterdonSchool.map((r) => [r.unit.name, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['Alexandria Township School District', 'President', 'Mark Small', '2027-12-31'],
    ]);
    assertNoPii(hunterdonSchool);

    const union = parseNjUnionDirectoryPages(
      [
        [
          [{ str: 'Township of Hillside', x: 72, y: 700, width: 10 }],
          [{ str: 'Mayor: Andrea Hyatt', x: 108, y: 680, width: 10 }],
          [
            {
              str: 'Council: Calvin Lofton (At-Large), Angela Garretson (Ward 2), Vacancy (Ward 1)',
              x: 108,
              y: 660,
              width: 10,
            },
          ],
        ],
      ],
      entryFor('nj-union-local-directory'),
      'https://ucnj.org/union.pdf',
      '2026-12-27',
    );
    expect(union.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Hillside', 'Mayor', null, 'Andrea Hyatt'],
      ['Hillside', 'Council Member', 'At-Large', 'Calvin Lofton'],
      ['Hillside', 'Council Member', 'Ward 2', 'Angela Garretson'],
    ]);
    assertNoPii(union);

    const cumberlandNj = parseNjCumberlandDirectoryPages(
      [
        [
          [{ str: 'MUNICIPAL OFFICIALS', x: 116, y: 720, width: 10 }],
          [{ str: 'BRIDGETON', x: 138, y: 700, width: 10 }],
          [{ str: 'Mayor:', x: 40, y: 680, width: 10 }],
          [
            {
              str: 'Albert B. Kelly .................................... Ext. 200',
              x: 40,
              y: 665,
              width: 10,
            },
          ],
          [{ str: 'Members:', x: 40, y: 645, width: 10 }],
          [
            {
              str: 'Rosemary DeQuinzio ................................. 856-555-0100',
              x: 40,
              y: 630,
              width: 10,
            },
          ],
          [{ str: 'Business Administrator:', x: 40, y: 610, width: 10 }],
          [
            {
              str: 'Kevin Rabago, Sr. .................................. Ext. 225',
              x: 40,
              y: 595,
              width: 10,
            },
          ],
        ],
      ],
      entryFor('nj-cumberland-local-directory'),
      'https://www.cumberlandcountynj.gov/cumberland.pdf',
      '2026-12-27',
    );
    expect(
      cumberlandNj.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Bridgeton', 'city', 'Mayor', 'Albert B. Kelly'],
      ['Bridgeton', 'city', 'Council Member', 'Rosemary DeQuinzio'],
    ]);
    assertNoPii(cumberlandNj);
  });

  it('keeps NJ county lists strictly as fallback behind statewide NJ sources via COUNTY_LOCAL_DIRECTORY_KEYS', () => {
    const mk = (directory: string, officeKey: string, name: string): RosterHolding => ({
      kind: 'directory',
      directory,
      officeKey,
      name,
      first: name.split(' ')[0] ?? name,
      middle: null,
      last: name.split(' ').at(-1) ?? name,
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      proof: {
        source_url: 'https://example.nj.gov/',
        quote: name,
        confidence: 'medium',
        checked_at: '2026-12-27T12:00:00.000Z',
      },
      sinceProof: null,
      termEndProof: null,
      website: null,
    });

    const filtered = leagueFallback(
      [
        mk('nj-doe-school-ethics', 'nj-barnegat-boe', 'Primary Member'),
        mk('nj-ocean-school-directory', 'nj-barnegat-boe', 'Fallback Duplicate'),
        mk('nj-ocean-school-directory', 'nj-missed-boe', 'Fallback Fill'),
      ],
      [],
      [],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );
    expect(filtered.map((h) => [h.officeKey, h.name])).toEqual([
      ['nj-barnegat-boe', 'Primary Member'],
      ['nj-missed-boe', 'Fallback Fill'],
    ]);
  });

  it('parses Warren/Wayne PDF township directories with terms and strips contact PII', () => {
    const entry = entryFor('pa-warren-local-directory');
    const pages = [
      [
        [{ x: 72, y: 740, width: 90, str: 'Columbus Township' }],
        [{ x: 72, y: 720, width: 60, str: 'Supervisors' }],
        [{ x: 72, y: 705, width: 160, str: 'Jordan Maple 2029 (555) 010-1234' }],
        [{ x: 72, y: 690, width: 160, str: 'Morgan Birch 2027 jordan@example.invalid' }],
        [
          {
            x: 72,
            y: 670,
            width: 180,
            str: 'Tax Collector: Taylor Cedar 2029 P.O. Box 100 Example',
          },
        ],
        [{ x: 72, y: 650, width: 100, str: 'Secretary: Avery Pine' }],
      ],
    ];
    const rows = parsePaTownshipDirectoryPdfPages(
      pages,
      entry,
      'https://warrencountypa.gov/DocumentCenter/View/3431/2026-Officials-Handbook',
      '2026-12-30',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Columbus township', 'Township Supervisor', 'Jordan Maple', '2029'],
      ['Columbus township', 'Township Supervisor', 'Morgan Birch', '2027'],
      ['Columbus township', 'Tax Collector', 'Taylor Cedar', '2029'],
    ]);
    for (const row of rows) {
      expect(row.holder?.full ?? '').not.toMatch(PII_RE);
      expect(row.quote).not.toMatch(PII_RE);
    }
  });

  it('parses Fulton township HTML while skipping site header county commissioners', () => {
    const entry = entryFor('pa-fulton-local-directory');
    const html = `<!doctype html><html><body>
      <header><p>County Commissioners: Casey Header, Riley Header</p></header>
      <main>
        <h1>Wells Township</h1>
        <p>County Commissioners: Casey Header</p>
        <h3>Supervisors</h3>
        <ul>
          <li>Jordan Maple</li>
          <li>Morgan Birch</li>
        </ul>
        <h3>Auditors</h3>
        <ul><li>Taylor Cedar</li></ul>
        <p>Tax Collector: Avery Pine</p>
      </main>
    </body></html>`;
    const rows = parsePaCountyTownshipPageHtml(
      html,
      entry,
      'https://www.co.fulton.pa.us/municipalities-wells-township.php',
      '2026-12-30',
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Wells township', 'Township Supervisor', 'Jordan Maple'],
      ['Wells township', 'Township Supervisor', 'Morgan Birch'],
      ['Wells township', 'Township Auditor', 'Taylor Cedar'],
      ['Wells township', 'Tax Collector', 'Avery Pine'],
    ]);
  });

  it('keeps Luzerne LWV directory disabled as second-source-only', () => {
    const entry = entryFor('pa-luzerne-lwv-directory');
    expect(entry.enabled).toBe(false);
    expect(entry.notes).toMatch(/second source only/iu);
  });

  it('merges township auditors (and Beaver explicit vacancies) into Centre, Lebanon, and Beaver readers while keeping existing offices and zero PII', () => {
    const centre = parsePaCentreDirectoryPages(
      [
        [
          [{ str: 'BELLEFONTE BOROUGH COUNCIL', x: 76, y: 720, width: 10 }],
          [{ str: 'Auditors: Maher Duessel CPA', x: 76, y: 700, width: 10 }],
          [{ str: 'BENNER TOWNSHIP SUPERVISORS', x: 76, y: 660, width: 10 }],
          [
            { str: 'Robin Sample, Tax Collector', x: 76, y: 640, width: 10 },
            { str: '100 Main St, Bellefonte, PA 16823', x: 220, y: 640, width: 10 },
          ],
          [
            {
              str: 'Auditors: Jane Example, John Fixture, Pat Placeholder',
              x: 76,
              y: 620,
              width: 10,
            },
          ],
          [{ str: 'Secretary: Ignored Clerk', x: 76, y: 600, width: 10 }],
        ],
      ],
      entryFor('pa-centre-local-directory'),
      'https://centrecountypa.gov/centre.pdf',
      '2026-12-27',
    );
    expect(centre.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Benner', 'Tax Collector', 'Robin Sample'],
      ['Benner', 'Auditor', 'Jane Example'],
      ['Benner', 'Auditor', 'John Fixture'],
      ['Benner', 'Auditor', 'Pat Placeholder'],
    ]);
    assertNoPii(centre);

    const lebanon = parsePaLebanonDirectoryPages(
      [
        [
          [{ str: 'BETHEL TOWNSHIP', x: 233, y: 720, width: 10 }],
          [{ str: 'Supervisors:', x: 72, y: 700, width: 10 }],
          [
            {
              str: 'Jordan Sample…………...100 Oak St, Fredericksburg, PA 17026',
              x: 72,
              y: 685,
              width: 10,
            },
          ],
          [{ str: 'Elected Auditors:', x: 72, y: 660, width: 10 }],
          [{ str: 'Alex Example…………...717-555-0101', x: 72, y: 645, width: 10 }],
          [{ str: 'Morgan Fixture…………...2029', x: 72, y: 630, width: 10 }],
          [{ str: 'Brown Schultz Sheridan & Fritz CPA……...', x: 72, y: 615, width: 10 }],
        ],
      ],
      entryFor('pa-lebanon-local-directory'),
      'https://www.lebanoncountypa.gov/lebanon.pdf',
      '2026-12-27',
    );
    expect(lebanon.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bethel', 'Supervisor', 'Jordan Sample'],
      ['Bethel', 'Auditor', 'Alex Example'],
      ['Bethel', 'Auditor', 'Morgan Fixture'],
    ]);
    assertNoPii(lebanon);

    const beaver = parsePaBeaverDirectoryPages(
      [
        [
          [{ str: 'Brighton Township', x: 128, y: 720, width: 10 }],
          [{ str: 'Supervisors:', x: 36, y: 700, width: 10 }],
          [
            { str: 'Drew Sample', x: 36, y: 685, width: 10 },
            { str: '123 Main St', x: 144, y: 685, width: 10 },
            { str: '724-555-0100', x: 250, y: 685, width: 10 },
            { str: 'R', x: 303, y: 685, width: 10 },
            { str: '2029', x: 336, y: 685, width: 10 },
          ],
          [{ str: 'Elected Auditors:', x: 36, y: 660, width: 10 }],
          [
            { str: 'Casey Fiction', x: 36, y: 645, width: 10 },
            { str: '456 Oak Rd', x: 144, y: 645, width: 10 },
            { str: '724-555-0199', x: 250, y: 645, width: 10 },
            { str: 'R', x: 303, y: 645, width: 10 },
            { str: '2029', x: 336, y: 645, width: 10 },
          ],
          [
            { str: 'Maher Duessel CPA', x: 36, y: 630, width: 10 },
            { str: '2027', x: 336, y: 630, width: 10 },
          ],
          [
            { str: 'Vacant', x: 36, y: 615, width: 10 },
            { str: '2027', x: 336, y: 615, width: 10 },
          ],
        ],
      ],
      entryFor('pa-beaver-local-directory'),
      'https://www.beavercountypa.gov/beaver.pdf',
      '2026-12-27',
    );
    expect(
      beaver.map((r) => [r.unit.name, r.officeTitle, r.holder?.full ?? null, r.vacant ?? false]),
    ).toEqual([
      ['Brighton', 'Supervisor', 'Drew Sample', false],
      ['Brighton', 'Auditor', 'Casey Fiction', false],
      ['Brighton', 'Auditor', null, true],
    ]);
    assertNoPii(beaver);

    // Beaver borough council subheadings (Council President:, Council Vice-President:, Council Members:, Mayor/Council Chairman:)
    // and Lebanon annotated Mayor headings ("Mayor: (Available By Appointment)").
    const beaverBorough = parsePaBeaverDirectoryPages(
      [
        [
          [{ str: 'Ambridge Borough', x: 128, y: 720, width: 10 }],
          [{ str: 'Mayor/Council Chairman:', x: 36, y: 700, width: 10 }],
          [
            { str: 'Robin Sample', x: 36, y: 685, width: 10 },
            { str: 'D', x: 303, y: 685, width: 10 },
            { str: '2029', x: 336, y: 685, width: 10 },
          ],
          [{ str: 'Council President:', x: 36, y: 665, width: 10 }],
          [
            { str: 'Taylor Example', x: 36, y: 650, width: 10 },
            { str: 'D', x: 303, y: 650, width: 10 },
            { str: '2029', x: 336, y: 650, width: 10 },
          ],
          [{ str: 'Council Vice-President:', x: 36, y: 630, width: 10 }],
          [
            { str: 'Jamie Fiction', x: 36, y: 615, width: 10 },
            { str: 'R', x: 303, y: 615, width: 10 },
            { str: '2027', x: 336, y: 615, width: 10 },
          ],
          [{ str: 'Council Members:', x: 36, y: 595, width: 10 }],
          [
            { str: 'Quinn Mock', x: 36, y: 580, width: 10 },
            { str: 'D', x: 303, y: 580, width: 10 },
            { str: '2029', x: 336, y: 580, width: 10 },
          ],
        ],
      ],
      entryFor('pa-beaver-local-directory'),
      'https://www.beavercountypa.gov/beaver.pdf',
      '2026-12-27',
    );
    expect(beaverBorough.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Ambridge', 'Mayor', 'Robin Sample'],
      ['Ambridge', 'Councilmember', 'Taylor Example'],
      ['Ambridge', 'Councilmember', 'Jamie Fiction'],
      ['Ambridge', 'Councilmember', 'Quinn Mock'],
    ]);
    assertNoPii(beaverBorough);

    const lebanonMayor = parsePaLebanonDirectoryPages(
      [
        [
          [{ str: 'PALMYRA BOROUGH', x: 233, y: 720, width: 10 }],
          [{ str: 'Mayor: (Available By Appointment)', x: 72, y: 700, width: 10 }],
          [{ str: 'Avery Sample…………...717-555-0199', x: 72, y: 685, width: 10 }],
        ],
      ],
      entryFor('pa-lebanon-local-directory'),
      'https://www.lebanoncountypa.gov/lebanon.pdf',
      '2026-12-27',
    );
    expect(lebanonMayor.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Palmyra', 'Mayor', 'Avery Sample'],
    ]);
    assertNoPii(lebanonMayor);
  });
});

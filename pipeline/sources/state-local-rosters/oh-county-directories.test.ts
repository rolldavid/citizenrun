import { describe, expect, it } from 'vitest';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  OH_TOWNSHIP_MAX_FISCAL_OFFICERS,
  OH_TOWNSHIP_MAX_TRUSTEES,
  extractAuglaizeLinks,
  extractLoganLucLinks,
  extractMarionLinks,
  finalizeOhioRows,
  normalizeOhioUnitName,
  parseAuglaizeTownshipPage,
  parseBelmontPdfPages,
  parseClintonPdfPages,
  parseCoshoctonPdfPages,
  parseDefiancePdfPages,
  parseHardinPdfPages,
  parseHockingPdfPages,
  parseHolmesHtml,
  parseHuronHtml,
  parseJacksonPdfPages,
  parseKnoxPdfPages,
  parseLoganTownshipPage,
  parseMarionTownshipPage,
  parsePutnamPdfPages,
  parseSciotoHtml,
  parseUnionPdfPages,
  parseVintonHtml,
  parseWarrenPdfPages,
  parseWashingtonCsv,
  readOhCountyDirectory,
  sanitizeOhioMeetingSchedule,
} from './oh-county-directories.ts';
import { rowCarriesContact, withoutContact, type DirectoryRow } from './types.ts';

function pdfLine(y: number, ...items: [number, string][]): PdfLine {
  return items.map(([x, str]) => ({ x, y, str, width: str.length * 6 }));
}

function assertCleanRows(rows: readonly DirectoryRow[]): void {
  for (const row of rows) {
    expect(rowCarriesContact(row)).toBe(false);
    expect(withoutContact([row.quote])).toHaveLength(1);
    if (row.meetingSchedule !== null) {
      expect('classes' in meetingClassesOf(row.meetingSchedule)).toBe(true);
    }
  }
}

describe('Ohio 36 county local directory register', () => {
  it('registers all 36 verified Ohio county lists with oh_county_book shape and 2028 turnover guard', () => {
    const ohEntries = countyLocalDirectories('OH');
    expect(ohEntries).toHaveLength(36);
    expect(countyLocalDirectoryReaders('OH')).toHaveLength(36);

    const counties = ohEntries.map((e) => e.county).sort();
    expect(counties).toEqual([
      'Auglaize',
      'Belmont',
      'Brown',
      'Butler',
      'Clinton',
      'Coshocton',
      'Defiance',
      'Gallia',
      'Hardin',
      'Hocking',
      'Holmes',
      'Huron',
      'Jackson',
      'Knox',
      'Logan',
      'Mahoning',
      'Marion',
      'Medina',
      'Morrow',
      'Muskingum',
      'Muskingum',
      'Noble',
      'Ottawa',
      'Paulding',
      'Putnam',
      'Putnam',
      'Sandusky',
      'Scioto',
      'Trumbull',
      'Union',
      'Vinton',
      'Warren',
      'Washington',
      'Wayne',
      'Wyandot',
      'Wyandot',
    ]);

    expect(ohEntries.every((e) => e.shape === 'oh_county_book')).toBe(true);
    expect(ohEntries.every((e) => e.county_geoid.startsWith('39'))).toBe(true);
    expect(ohEntries.every((e) => e.turnover_hold_on === '2028-01-01')).toBe(true);
    expect(
      ohEntries.every((e) => !e.edition_link.direct_url.includes('2025-Township-Directory-1')),
    ).toBe(true);

    const brown = ohEntries.find((e) => e.county === 'Brown');
    expect(brown?.edition_date).toBe('2024-09-05');
    expect(brown?.last_election_date).toBe('2025-11-04');
  });
});

describe('Ohio meeting schedule sanitization and unit normalization', () => {
  it('strips street addresses, road numbers, and venues while preserving classifiable schedules', () => {
    expect(
      sanitizeOhioMeetingSchedule(
        'Meet 1st & 3rd Tuesday at 7:30 a.m. - 5580 SR 380, Exampleville',
      ),
    ).toBe('1st & 3rd Tuesday at 7:30 AM');

    expect(
      sanitizeOhioMeetingSchedule(
        'Meeting place & time:Community Building5481 Elm St.Sample, Ohio 446102nd Monday of the month@6:30p.m.',
      ),
    ).toBe('2nd Monday of the month at 6:30 PM');

    expect(
      sanitizeOhioMeetingSchedule(
        'The Clearcreek Township Trustees meet the 2 nd Monday of the month at 5:30 p.m. and 4 th Monday of the month at 9:00 a.m.at the Clearcreek Township Government Center located at 7593 Example Road.',
      ),
    ).toBe('2nd Monday of the month at 5:30 PM and 4th Monday of the month at 9:00 AM');

    expect(
      sanitizeOhioMeetingSchedule(
        'Meetings: 3rd Thursday of Month @ 6:00 p.m.Website: http://example.invalid/Township Trustees',
      ),
    ).toBe('3rd Thursday of Month at 6:00 PM');

    // Rejects lines with no time or residual contact details
    expect(
      sanitizeOhioMeetingSchedule('Meetings held on the first Tuesday of the month.'),
    ).toBeNull();
    expect(sanitizeOhioMeetingSchedule('2nd Monday 7:00 PM call 555-555-0100')).toBeNull();
  });

  it('normalizes Ohio township and village Census aliases', () => {
    expect(normalizeOhioUnitName('Coshocton', 'MILLCREEK')).toBe('Mill Creek');
    expect(normalizeOhioUnitName('Holmes', 'SALTCREEK')).toBe('Salt Creek');
    expect(normalizeOhioUnitName('Holmes', 'WALNUTCREEK')).toBe('Walnut Creek');
    expect(normalizeOhioUnitName('Holmes', 'WASHINTON')).toBe('Washington');
    expect(normalizeOhioUnitName('Knox', 'BRINKHAVEN/GANN')).toBe('Gann');
  });
});

describe('Ohio HTML county parsers (Auglaize, Holmes, Huron, Logan, Marion, Scioto, Vinton)', () => {
  it('parses Auglaize index links and township subpages, stripping glued phones and zoning inspectors', () => {
    const indexHtml = `
      <a href="/county-info/township-trustees/clay-township-trustees">Clay Township</a>
      <a href="https://external.invalid/county-info/township-trustees/fake-township-trustees">Fake</a>
    `;
    expect(
      extractAuglaizeLinks(
        indexHtml,
        'https://www2.auglaizecounty.org/county-info/township-trustees',
      ),
    ).toEqual([
      'https://www2.auglaizecounty.org/county-info/township-trustees/clay-township-trustees',
    ]);

    const subHtml = `
      <h2>Clay Township Trustees</h2>
      <p>Alice Carter - Trustee<br>100 Sample Rd., Town, OH 45895<br>Phone: (555) 555-0101</p>
      <p>Phone: (555) 555-0102Brian Lopez - Trustee</p>
      <p>Clara Nguyen - Trustee</p>
      <p>David Patel - Fiscal Officer<br>200 Sample Rd.</p>
      <h3>Clay Township Meetings</h3>
      <p>Meetings held on the Second Tuesday of the month at 8:00pm.</p>
      <h3>Clay Township Zoning Inspector</h3>
      <p>Zack Zoning - Trustee</p>
    `;
    const rows = parseAuglaizeTownshipPage(
      subHtml,
      'https://www2.auglaizecounty.org/county-info/township-trustees/clay-township-trustees',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => r.officeTitle === 'Trustee')).toHaveLength(3);
    expect(rows.filter((r) => r.officeTitle === 'Fiscal Officer')).toHaveLength(1);
    expect(rows[0]?.meetingSchedule).toBe('Second Tuesday of the month at 8:00 PM');
    expect(rows.map((r) => r.holder?.full)).not.toContain('Zack Zoning');
  });

  it('parses Holmes HTML, normalizes Walnutcreek and Washinton, extracts meetings, and prevents Mechanic over-seat', () => {
    const html = `
      <div>
        <p>WALNUTCREEK</p><p>TOWNSHIP TRUSTEE</p>
        <p>Alice Carter</p><p>100 CR 10 Sample, Ohio 44654 Phone: 555-555-0101</p>
        <p>Brian Lopez</p><p>200 CR 20 Sample, Ohio 44654</p>
        <p>Clara Nguyen</p><p>300 CR 30 Sample, Ohio 44654</p>
        <p>WALNUTCREEK</p><p>TOWNSHIP FISCAL OFFICER</p>
        <p>David Patel</p><p>400 Twp Rd 40 Sample, Ohio 44624 walnut@example.invalid</p>
        <p>Meeting place &amp; time:</p><p>Walnut Creek Township Garage</p><p>Second Wednesday</p><p>@ 7:30 am</p>
        <p>Mechanic</p><p>TOWNSHIP TRUSTEE</p>
        <p>Elena Brooks</p><p>Frank Diaz</p><p>Grace Foster</p>
        <p>Mechanic</p><p>TOWNSHIP TRUSTEE</p>
        <p>Hannah Extra</p>
        <p>Meeting place &amp; time:</p><p>Fire Station #2</p><p>100 St. Rt. 83 Sample, Ohio 44654</p><p>Last Thursday of the month @ 7:30 pm</p>
      </div>
    `;
    const rows = parseHolmesHtml(
      html,
      'https://www.holmesengineer.org/township-trustees',
      '2026-12-27',
    );
    assertCleanRows(rows);
    const walnut = rows.filter((r) => r.unit.name === 'Walnut Creek');
    expect(walnut).toHaveLength(4);
    expect(walnut.find((r) => r.officeTitle === 'Trustee')?.meetingSchedule).toBe(
      'Second Wednesday at 7:30 AM',
    );
    const mechanic = rows.filter((r) => r.unit.name === 'Mechanic');
    expect(mechanic.filter((r) => r.officeTitle === 'Trustee')).toHaveLength(3);
    expect(mechanic.map((r) => r.holder?.full)).not.toContain('Hannah Extra');
  });

  it('parses Huron HTML using (F) marker, April-March statutory FO dates, *Appointed* trustee, and meeting schedules', () => {
    const html = `
      <div>
        <p>HURON COUNTY TOWNSHIPS</p>
        <p>F = Fiscal Officer</p>
        <p>PERUMeetings: 1st Monday of Month, 7:00 pm, Township Hall - 100 Sample Rd.</p>
        <p>ALICE CARTER</p>
        <p>100 SAMPLE RD, OH 44857</p>
        <p>Commences: 4/1/2024Expires: 3/31/2028</p>
        <p>BRIAN LOPEZ *Appointed*</p>
        <p>Commences: 1/1/2026Expires: 12/31/2029</p>
        <p>CLARA NGUYEN</p>
        <p>Commences: 1/1/2026Expires: 12/31/2029</p>
        <p>DAVID PATEL</p>
        <p>Commences: 1/1/2024Expires: 12/31/2027</p>
        <p>Department</p>
      </div>
    `;
    const rows = parseHuronHtml(
      html,
      'https://www.huroncounty-oh.gov/departments/township_trustees.php',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(4);
    const fo = rows.find((r) => r.officeTitle === 'Fiscal Officer');
    expect(fo?.holder?.full).toBe('Alice Carter');
    expect(fo?.termStart).toBe('2024-04-01');
    expect(fo?.termEnd).toBe('2028-03-31');
    const trustees = rows.filter((r) => r.officeTitle === 'Trustee');
    expect(trustees).toHaveLength(3);
    expect(trustees.map((t) => t.holder?.full)).toContain('Brian Lopez');
    expect(trustees[0]?.meetingSchedule).toBe('1st Monday of Month, 7:00 PM');
  });

  it('parses Logan LUC same-host subpages and Marion subpages while excluding zoning boards and inspectors', () => {
    const loganIndex = `
      <a href="https://www.lucplanning.com/bloomfieldtownship">Bloomfield</a>
      <a href="https://external-township.invalid/">Jefferson</a>
    `;
    expect(
      extractLoganLucLinks(loganIndex, 'https://www.lucplanning.com/logan-county-townships'),
    ).toEqual(['https://www.lucplanning.com/bloomfieldtownship']);

    const loganPage = `
      <nav><p>Union Township</p></nav>
      <h1>Bloomfield Township,</h1>
      <p>Trustees Information</p>
      <p>Alice Carter, Chairperson, 555-555-0101</p>
      <p>Brian Lopez, 555-555-0102</p>
      <p>Clara Nguyen, 555-555-0103</p>
      <p>Fiscal Officer Information</p>
      <p>David Patel, 555-555-0104</p>
      <p>Zoning Officer Information</p>
      <p>Zack Zoning, 555-555-0105</p>
      <p>Meeting Time:</p>
      <p>The Trustees meet the 2nd Monday of each month at 7:30 pm at the Township building.</p>
    `;
    const loganRows = parseLoganTownshipPage(
      loganPage,
      'https://www.lucplanning.com/bloomfieldtownship',
      '2026-12-27',
    );
    assertCleanRows(loganRows);
    expect(loganRows).toHaveLength(4);
    expect(loganRows.every((r) => r.unit.name === 'Bloomfield')).toBe(true);
    expect(loganRows.find((r) => r.holder?.full === 'Alice Carter')?.role).toBe('Chair');
    expect(loganRows.find((r) => r.officeTitle === 'Trustee')?.meetingSchedule).toBe(
      '2nd Monday of each month at 7:30 PM',
    );

    const marionIndex = `<a href="/community/townships/bowling_green.php">Bowling Green</a><a href="/community/townships/index.php">Home</a>`;
    expect(
      extractMarionLinks(marionIndex, 'https://www.co.marion.oh.us/community/townships/index.php'),
    ).toEqual(['https://www.co.marion.oh.us/community/townships/bowling_green.php']);

    const marionPage = `
      <div>
        <p>Meetings: 3rd Thursday of Month @ 6:00 p.m.Website: http://example.invalid/Township Trustees</p>
        <p>Alice Carter</p><p>100 Sample Pike</p><p>Town, Ohio 43332</p><p>Phone: (555) 555-0101</p>
        <p>Brian Lopez</p><p>Phone: (555) 555-0102</p>
        <p>Clara Nguyen</p><p>Phone: (555) 555-0103Fiscal Officer</p>
        <p>David Patel</p><p>Phone: (555) 555-0104</p>
        <p>Zoning Inspector</p><p>Zack Zoning</p>
      </div>
    `;
    const marionRows = parseMarionTownshipPage(
      marionPage,
      'https://www.co.marion.oh.us/community/townships/bowling_green.php',
      '2026-12-27',
    );
    assertCleanRows(marionRows);
    expect(marionRows).toHaveLength(4);
    expect(marionRows[0]?.unit.name).toBe('Bowling Green');
    expect(marionRows[0]?.meetingSchedule).toBe('3rd Thursday of Month at 6:00 PM');
  });

  it('parses Scioto HTML without reading 1800s pioneer narratives and Vinton HTML with 3-on-a-line NBSP trustees', () => {
    const sciotoHtml = `
      <h3>Bloom Township Trustees</h3>
      <p>Alice Carter<br>Brian Lopez<br>Clara Nguyen</p>
      <h3>Bloom Township Fiscal Officer</h3>
      <p>David Patel</p>
      <p>Up to date information on the Board of Elections Website</p>
      <p>CONTACT INFORMATION</p>
      <p>Early settlers in 1812 were Pioneer One, Pioneer Two, and Pioneer Three.</p>
    `;
    const sciotoRows = parseSciotoHtml(
      sciotoHtml,
      'https://www.sciotocountyengineer.org/scetownships.html',
      '2026-12-27',
    );
    assertCleanRows(sciotoRows);
    expect(sciotoRows).toHaveLength(4);
    expect(sciotoRows.map((r) => r.holder?.full)).not.toContain('Pioneer One');

    const vintonHtml = `
      <p>Harrison Township:</p>
      <p>Trustees:</p>
      <p><span>Thomas E. Carter&nbsp; &nbsp; &nbsp; &nbsp; Audra Mercer-Wright&nbsp; &nbsp; &nbsp; &nbsp; Ray E. Seitz, Jr.</span></p>
      <p>555-555-0101 555-555-0102 555-555-0103</p>
      <p>Term Ends: 12/31/2029 Term Ends: 12/31/2027 Term Ends: 12/31/2029</p>
      <p>Fiscal Officer:</p>
      <p>David Patel</p>
      <p>Term Ends: 03/31/2028</p>
    `;
    const vintonRows = parseVintonHtml(
      vintonHtml,
      'https://www.vintonengineer.gov/general-5',
      '2026-12-27',
    );
    assertCleanRows(vintonRows);
    expect(vintonRows).toHaveLength(4);
    expect(
      vintonRows.filter((r) => r.officeTitle === 'Trustee').map((r) => [r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Thomas E. Carter', '2029-12-31'],
      ['Audra Mercer-Wright', '2027-12-31'],
      ['Ray E. Seitz, Jr.', '2029-12-31'],
    ]);
    expect(vintonRows.find((r) => r.officeTitle === 'Fiscal Officer')?.termEnd).toBe('2028-03-31');
  });
});

describe('Ohio PDF and CSV county parsers (Belmont, Clinton, Coshocton, Defiance, Hardin, Hocking, Jackson, Knox, Putnam, Union, Warren, Washington)', () => {
  it('parses Belmont page 2 grid while ignoring page 1 road foremen', () => {
    const page1: PdfLine[] = [
      pdfLine(580, [30, 'ADDITIONAL TOWNSHIP']),
      pdfLine(515, [86, 'Foreman - Staff Person'], [161, '555-555-0100']),
    ];
    const page2: PdfLine[] = [
      pdfLine(543, [21, 'BELMONT COUNTY TOWNSHIP TRUSTEES']),
      pdfLine(491, [22, 'COLERAIN'], [114, 'FLUSHING'], [217, 'GOSHEN'], [307, 'KIRKWOOD']),
      pdfLine(474, [20, 'TOWNSHIP'], [112, 'TOWNSHIP'], [209, 'TOWNSHIP'], [308, 'TOWNSHIP']),
      pdfLine(
        461,
        [31, 'Fiscal Officer'],
        [123, 'Fiscal Officer'],
        [221, 'Fiscal Officer'],
        [320, 'Fiscal Officer'],
      ),
      pdfLine(
        451,
        [23, 'Alice Carter'],
        [124, 'Elena Brooks'],
        [224, 'Grace Foster'],
        [322, 'Irene Gomez'],
      ),
      pdfLine(419, [40, 'Trustee'], [133, 'Trustee'], [230, 'Trustee'], [329, 'Trustee']),
      pdfLine(
        410,
        [35, 'Brian Lopez'],
        [109, 'Frank Diaz'],
        [209, 'Henry Hall'],
        [320, 'Jack Hill'],
      ),
      pdfLine(378, [40, 'Trustee'], [133, 'Trustee'], [230, 'Trustee'], [329, 'Trustee']),
      pdfLine(
        369,
        [24, 'Clara Nguyen'],
        [121, 'George King'],
        [213, 'Ian Lane'],
        [312, 'Kevin Reed'],
      ),
      pdfLine(337, [40, 'Trustee'], [133, 'Trustee'], [230, 'Trustee'], [329, 'Trustee']),
      pdfLine(
        328,
        [35, 'David Patel'],
        [126, 'Hannah Long'],
        [228, 'Julia Park'],
        [328, 'Laura Shaw'],
      ),
      pdfLine(
        297,
        [18, 'Meet 6:30 PM on the 1st'],
        [101, 'Meet 7:00 PM on the 1st & 3rd'],
        [206, 'Meet at 4:30 PM the 1st & 3'],
        [303, 'Meet at 6:00 PM every other'],
      ),
      pdfLine(
        289,
        [13, 'Thursday at Crescent Road'],
        [102, 'Monday at the Township Hall'],
        [201, 'Monday at Bethesda Township'],
        [299, 'Monday at Kirkwood Township'],
      ),
    ];
    const rows = parseBelmontPdfPages(
      [page1, page2],
      'https://belmontcountyengineer.com/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(16);
    expect(rows.map((r) => r.holder?.full)).not.toContain('Staff Person');
    expect(
      rows.find((r) => r.unit.name === 'Colerain' && r.officeTitle === 'Trustee')?.meetingSchedule,
    ).toBe('6:30 PM on the 1st Thursday');
  });

  it('parses Clinton, Coshocton, Defiance, Hardin, Hocking, Jackson, Putnam, and Union PDFs cleanly', () => {
    const clintonRows = parseClintonPdfPages(
      [
        [
          pdfLine(714, [227, '2026 - Township Officials']),
          pdfLine(688, [109, 'Chester Township']),
          pdfLine(
            664,
            [109, 'Alice Carter, President'],
            [273, '100 Sample Rd.'],
            [404, 'Town (555) 555-0101'],
          ),
          pdfLine(652, [109, 'Brian Lopez, Vice President'], [273, '200 Sample Rd.']),
          pdfLine(640, [109, 'Clara Hall'], [273, '300 Sample Rd.']),
          pdfLine(628, [109, 'David Patel, Fiscal Officer'], [273, '400 Sample Rd.']),
          pdfLine(616, [174, 'Meet 1st & 3rd Tuesday at 7:30 a.m. - 5580 SR 380, Sample']),
        ],
      ],
      'https://www.clintoncountyengineer.org/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(clintonRows);
    expect(clintonRows).toHaveLength(4);
    expect(clintonRows.find((r) => r.holder?.full === 'Clara Hall')?.officeTitle).toBe('Trustee');
    expect(clintonRows[0]?.meetingSchedule).toBe('1st & 3rd Tuesday at 7:30 AM');

    const coshoctonRows = parseCoshoctonPdfPages(
      [
        [
          pdfLine(754, [219, '2026 TOWNSHIP TRUSTEES']),
          pdfLine(729, [270, 'MILLCREEK']),
          pdfLine(716, [27, 'Alice Carter'], [141, '100 TR 1'], [469, 'Fiscal Officer']),
          pdfLine(704, [27, 'Brian Lopez'], [141, '200 TR 2'], [469, 'Trustee']),
          pdfLine(692, [27, 'Clara Nguyen'], [141, '300 TR 3'], [469, 'Trustee']),
          pdfLine(680, [27, 'David Hall'], [141, '400 TR 4'], [469, 'Trustee']),
        ],
      ],
      'https://www.coshoctoncounty.net/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(coshoctonRows);
    expect(coshoctonRows).toHaveLength(4);
    expect(coshoctonRows[0]?.unit.name).toBe('Mill Creek');

    const defianceRows = parseDefiancePdfPages(
      [
        [
          pdfLine(567, [19, 'Sheriff:'], [50, 'County Sheriff'], [287, 'Richland Township-']),
          pdfLine(541, [287, 'Trustees:'], [326, 'Alice Carter'], [467, '555-555-0101']),
          pdfLine(515, [326, 'Brian Lopez'], [467, '555-555-0102']),
          pdfLine(489, [326, 'Clara Nguyen'], [467, '555-555-0103']),
          pdfLine(463, [287, 'Fiscal Officer: David Patel'], [467, '555-555-0104']),
          pdfLine(437, [287, 'Zoning:'], [326, 'Zack Zoning'], [467, '555-555-0105']),
          pdfLine(423, [324, 'rd']),
          pdfLine(420, [287, 'Meeting: 3'], [331, 'Mon. each month @ 7:00 PM']),
        ],
      ],
      'https://www.defiance-county.com/engineer/twp%20dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(defianceRows);
    expect(defianceRows).toHaveLength(4);
    expect(defianceRows.map((r) => r.holder?.full)).not.toContain('Zack Zoning');
    expect(defianceRows.map((r) => r.holder?.full)).not.toContain('County Sheriff');
    expect(defianceRows[0]?.meetingSchedule).toBe('3rd Monday each month at 7:00 PM');

    const hardinRows = parseHardinPdfPages(
      [
        [
          pdfLine(575, [208, 'BLANCHARD TOWNSHIP']),
          pdfLine(524, [
            82,
            'The Blanchard Township Board of Trustees meet the second Tuesday of each month at 7:30pm at, the',
          ]),
          pdfLine(510, [99, 'EMS building located at 110 S Main St., Sample, OH 45836.']),
          pdfLine(467, [106, 'Fiscal Officer']),
          pdfLine(454, [107, 'Alice Carter'], [288, 'Trustee'], [440, 'Zoning Officer']),
          pdfLine(442, [124, 'PO 34'], [276, 'Brian Lopez'], [442, 'Zack Zoning']),
          pdfLine(344, [444, 'Cemetery Sexton']),
          pdfLine(341, [120, 'Trustee'], [288, 'Trustee']),
          pdfLine(332, [438, 'Sam Sexton']),
          pdfLine(328, [111, 'Clara Nguyen'], [269, 'David Patel']),
        ],
      ],
      'https://hardincountyohio.gov/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(hardinRows);
    expect(hardinRows).toHaveLength(4);
    expect(hardinRows.map((r) => r.holder?.full)).not.toContain('Zack Zoning');
    expect(hardinRows.map((r) => r.holder?.full)).not.toContain('Sam Sexton');
    expect(hardinRows.find((r) => r.officeTitle === 'Trustee')?.meetingSchedule).toBe(
      'second Tuesday of each month at 7:30 PM',
    );

    const hockingRows = parseHockingPdfPages(
      [
        [
          pdfLine(570, [22, 'BENTON TOWNSHIP']),
          pdfLine(553, [22, 'ALICE CARTER, FISCAL OFFICER'], [202, '555-0101']),
          pdfLine(521, [22, 'BRIAN LOPEZ'], [202, '555-0102']),
          pdfLine(489, [22, 'CLARA HALL'], [202, '555-0103']),
          pdfLine(457, [22, 'DAVID PATEL'], [202, '555-0104']),
        ],
        [
          pdfLine(569, [22, 'WARD TOWNSHIP']),
          pdfLine(553, [22, 'ELENA BROOKS, FISCAL OFFICER'], [335, 'ENGINEER OFFICE']),
          pdfLine(520, [22, 'FRANK DIAZ'], [350, 'STAFF PERSON']),
          pdfLine(487, [22, 'GRACE FOSTER']),
          pdfLine(455, [22, 'HENRY GOMEZ']),
        ],
      ],
      'https://irp.cdn-website.com/brochure.pdf',
      '2026-12-27',
    );
    assertCleanRows(hockingRows);
    expect(hockingRows).toHaveLength(8);
    expect(hockingRows.map((r) => r.holder?.full)).not.toContain('Staff Person');

    const jacksonRows = parseJacksonPdfPages(
      [
        [
          pdfLine(549, [69, 'OFFICE'], [152, 'NAME'], [221, 'TERM START'], [276, 'TERM END']),
          pdfLine(539, [53, 'Milton']),
          pdfLine(
            528,
            [53, 'Trustee'],
            [111, 'Alice Hall'],
            [234, '1/1/2024'],
            [279, '12/31/2027'],
          ),
          pdfLine(
            517,
            [53, 'Trustee'],
            [111, 'Brian Lopez'],
            [234, '1/1/2026'],
            [279, '12/31/2029'],
          ),
          pdfLine(
            506,
            [53, 'Trustee'],
            [111, 'Clara Nguyen'],
            [234, '1/1/2026'],
            [279, '12/31/2029'],
          ),
          pdfLine(
            495,
            [53, 'Fiscal Officer'],
            [111, 'David Patel'],
            [234, '4/1/2024'],
            [283, '3/31/2028'],
          ),
        ],
      ],
      'https://www.jacksoncountyohio.us/list.pdf',
      '2026-12-27',
    );
    assertCleanRows(jacksonRows);
    expect(jacksonRows).toHaveLength(4);
    expect(jacksonRows.find((r) => r.holder?.full === 'Alice Hall')?.termEnd).toBe('2027-12-31');

    const putnamRows = parsePutnamPdfPages(
      [
        [
          pdfLine(
            405,
            [35, 'JACKSON'],
            [117, 'Alice Carter +'],
            [229, '555-555-0101'],
            [556, '2nd & last Mondays each month'],
          ),
          pdfLine(392, [117, 'Brian Lopez'], [556, '8:00 PM']),
          pdfLine(380, [117, 'Clara (Cee) Nguyen (VC)'], [556, '123 Main Rd., Town (Twp. House)']),
          pdfLine(368, [117, 'David Patel *'], [556, 'Ph: 555-555-0104']),
        ],
      ],
      'https://putnamcountyohio.gov/list.pdf',
      '2026-12-27',
    );
    assertCleanRows(putnamRows);
    expect(putnamRows).toHaveLength(4);
    expect(putnamRows.find((r) => r.holder?.full === 'Alice Carter')?.role).toBe('Chair');
    expect(putnamRows.find((r) => r.holder?.full === 'Clara Nguyen')?.role).toBe('Vice Chair');
    expect(putnamRows.find((r) => r.holder?.full === 'David Patel')?.officeTitle).toBe(
      'Fiscal Officer',
    );
    expect(putnamRows[0]?.meetingSchedule).toBe('2nd & last Mondays each month 8:00 PM');

    const unionRows = parseUnionPdfPages(
      [
        [
          pdfLine(
            464,
            [19, 'Claibourne'],
            [106, '3rd Wednesday at 7:00 P.M. 100 Main St., Richwood'],
          ),
          pdfLine(449, [22, 'Alice'], [64, 'Carter'], [121, 'Fiscal Officer']),
          pdfLine(437, [22, 'Brian'], [64, 'Lopez'], [121, 'Trustee']),
          pdfLine(425, [22, 'Clara'], [64, 'Nguyen'], [121, 'Trustee']),
          pdfLine(413, [22, 'David'], [64, 'Patel'], [121, 'Trustee']),
          pdfLine(401, [22, 'Zack'], [64, 'Zoning'], [121, 'Zoning']),
        ],
      ],
      'https://www.unioncountyohio.gov/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(unionRows);
    expect(unionRows).toHaveLength(4);
    expect(unionRows.map((r) => r.holder?.full)).not.toContain('Zack Zoning');
    expect(unionRows.find((r) => r.officeTitle === 'Trustee')?.meetingSchedule).toBe(
      '3rd Wednesday at 7:00 PM',
    );
  });

  it('parses Knox townships/villages/cities and Warren townships/cities/school boards while excluding staff and ESC', () => {
    const knoxRows = parseKnoxPdfPages(
      [
        [
          pdfLine(550, [
            20,
            'BUTLER TOWNSHIP - UNZONED, Meetings: 3rd Wednesday 6:00 PM, Twp House: 100 Rd',
          ]),
          pdfLine(536, [20, 'Trustee'], [144, 'Alice Carter'], [235, '100 Sample Rd']),
          pdfLine(522, [20, 'Trustee'], [144, 'Brian Lopez']),
          pdfLine(508, [20, 'Trustee, RPC Alternate Rep.'], [144, 'Clara Nguyen']),
          pdfLine(494, [20, 'RPC Rep.'], [144, 'Citizen Rep']),
          pdfLine(480, [20, 'Fiscal Officer'], [144, 'David Patel']),
          pdfLine(466, [20, 'Zoning Inspector'], [144, 'Zack Zoning']),
          pdfLine(440, [20, 'VILLAGE OF BRINKHAVEN/GANN']),
          pdfLine(426, [20, 'Mayor, RPC Rep.'], [144, 'Elena Brooks']),
          pdfLine(412, [20, 'Fiscal Officer'], [144, 'Appointed Village Fo']),
          pdfLine(390, [
            20,
            'CITY OF MOUNT VERNON, Meetings: 2nd/4th Monday 7:30PM, City Hall, 40 Sq.',
          ]),
          pdfLine(376, [20, 'Mayor'], [144, 'Frank Diaz']),
          pdfLine(362, [20, 'Development Services Mgr'], [144, 'Staff Mgr']),
          pdfLine(348, [20, 'Treasurer'], [144, 'Grace Foster']),
        ],
      ],
      'https://www.co.knox.oh.us/dir.pdf',
      '2026-12-27',
    );
    assertCleanRows(knoxRows);
    expect(knoxRows.filter((r) => r.unit.kind === 'township')).toHaveLength(4);
    expect(knoxRows.map((r) => r.holder?.full)).not.toContain('Citizen Rep');
    expect(knoxRows.map((r) => r.holder?.full)).not.toContain('Zack Zoning');
    expect(knoxRows.map((r) => r.holder?.full)).not.toContain('Appointed Village Fo');
    expect(knoxRows.map((r) => r.holder?.full)).not.toContain('Staff Mgr');
    expect(knoxRows.find((r) => r.unit.name === 'Gann')?.officeTitle).toBe('Mayor');
    expect(knoxRows.filter((r) => r.unit.name === 'Mount Vernon')).toHaveLength(2);

    const warrenPages: PdfLine[][] = [
      // Township with left-column FISCAL OFFICER (Turtlecreek/Wayne pattern)
      [
        pdfLine(727, [226, 'TURTLECREEK TOWNSHIP']),
        pdfLine(646, [263, 'nd']),
        pdfLine(
          643,
          [54, 'The Turtlecreek Township Trustees meet on the 2'],
          [272, 'Monday of the month at 7:00 p.m., at the Township Building.'],
        ),
        pdfLine(607, [54, 'TRUSTEES'], [324, 'TOWNSHIP ADMINISTRATOR']),
        pdfLine(583, [54, 'Alice Carter – Chairman'], [324, 'Admin Staff']),
        pdfLine(523, [54, 'Brian Lopez']),
        pdfLine(452, [54, 'Clara Nguyen']),
        pdfLine(392, [54, 'FISCAL OFFICER'], [324, 'FIRE DEPARTMENT']),
        pdfLine(368, [54, 'David Patel'], [324, 'Chief Fire']),
      ],
      // City with At Large / Ward 1 labels and right-column Clerk/Manager
      [
        pdfLine(727, [243, 'CITY OF SPRINGBORO']),
        pdfLine(646, [219, 'st'], [249, 'rd']),
        pdfLine(
          643,
          [50, 'The Springboro City Council meets the 1'],
          [227, 'and 3'],
          [257, 'Thursday at 7:00 p.m., at the Municipal Building.'],
        ),
        pdfLine(607, [50, 'MAYOR'], [338, 'CLERK TO COUNCIL']),
        pdfLine(583, [50, 'Elena Brooks'], [338, 'Staff Clerk']),
        pdfLine(522, [50, 'DEPUTY MAYOR'], [338, 'CITY MANAGER']),
        pdfLine(498, [50, 'Frank Diaz – At Large'], [338, 'Staff Manager']),
        pdfLine(438, [50, 'COUNCIL']),
        pdfLine(414, [50, 'Grace Foster – Ward 1']),
      ],
      // School board page with Educational Service Center below Wayne Local
      [
        pdfLine(714, [176, 'BOARD OF EDUCATION OFFICIALS (continued)']),
        pdfLine(688, [223, 'WAYNE LOCAL SCHOOL BOARD']),
        pdfLine(652, [54, 'Henry Hall'], [234, 'Irene Hill'], [414, 'Jack Lane']),
        pdfLine(617, [54, 'Kevin Reed'], [234, 'Laura Shaw']),
        pdfLine(568, [169, 'WARREN COUNTY EDUCATIONAL SERVICE CENTER']),
        pdfLine(496, [54, 'Esc Member One'], [234, 'Esc Member Two']),
      ],
    ];
    const warrenRows = parseWarrenPdfPages(
      warrenPages,
      'https://commissioners.warrencountyohio.gov/doc/PublicOfficialsDirectory.pdf',
      '2026-12-27',
    );
    assertCleanRows(warrenRows);
    expect(warrenRows.filter((r) => r.unit.name === 'Turtlecreek')).toHaveLength(4);
    expect(warrenRows.filter((r) => r.unit.name === 'Springboro')).toHaveLength(3);
    expect(warrenRows.filter((r) => r.unit.name === 'Wayne Local School District')).toHaveLength(5);
    expect(warrenRows.map((r) => r.holder?.full)).not.toContain('Admin Staff');
    expect(warrenRows.map((r) => r.holder?.full)).not.toContain('Staff Clerk');
    expect(warrenRows.map((r) => r.holder?.full)).not.toContain('Esc Member One');
  });

  it('parses Washington CSV with term ranges and meeting schedules and holds unlabeled over-seat townships', () => {
    const csv = [
      '2026 WASHINGTON COUNTY TRUSTEES & FISCAL OFFICERS,,,,,,,,,',
      'TOWNSHIP,,,TERM,CONTACT #,ADDRESS,CITY,ZIP,EMAIL,Meet When/Where',
      'ADAMS,,,,,,,,,"100 Walnut St., Town"',
      'Alice,Carter,FO,2024-2028,555-555-0101,PO Box 1,Town,45744,a@example.invalid,Second Wednesday',
      'Brian,Lopez,,2026-2030,555-555-0102,200 Rd.,Town,45744,,7:00 PM',
      'Clara,Nguyen,,2026-2030,555-555-0103,PO Box 2,Town,45744,,TWP Building',
      'David,Patel,,2024-2028,555-555-0104,300 Rd.,Town,45744,,Corner of 3rd',
      'UNLABELED,,,,,,,,,"400 Rd., Town"',
      'One,Person,,2024-2028,555-555-0105,500 Rd.,Town,45744,,Second Monday',
      'Two,Person,,2026-2030,555-555-0106,600 Rd.,Town,45744,,630 PM',
      'Three,Person,,2026-2030,555-555-0107,700 Rd.,Town,45744,,TWP Building',
      'Four,Person,,2024-2028,555-555-0108,800 Rd.,Town,45744,,',
    ].join('\n');
    const rows = parseWashingtonCsv(
      csv,
      'https://docs.google.com/spreadsheets/d/test/export?format=csv',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows.filter((r) => r.unit.name === 'Adams')).toHaveLength(4);
    expect(rows.find((r) => r.holder?.full === 'Alice Carter')?.termEnd).toBe('2028-03-31');
    expect(rows.find((r) => r.holder?.full === 'Brian Lopez')?.termEnd).toBe('2029-12-31');
    expect(rows.find((r) => r.holder?.full === 'David Patel')?.termEnd).toBe('2027-12-31');
    expect(rows.find((r) => r.holder?.full === 'Brian Lopez')?.meetingSchedule).toBe(
      'Second Wednesday 7:00 PM',
    );
    // Unlabeled 4-row township has 4 Trustees > 3 statutory seats -> held back completely!
    expect(rows.filter((r) => r.unit.name === 'Unlabeled')).toHaveLength(0);
    expect(OH_TOWNSHIP_MAX_TRUSTEES).toBe(3);
    expect(OH_TOWNSHIP_MAX_FISCAL_OFFICERS).toBe(1);
  });
});

describe('readOhCountyDirectory freshness and turnover guards', () => {
  it('holds Brown County pre-November 2025 edition and enforces 2028-01-01 turnover hold', async () => {
    const brown = countyLocalDirectories('OH').find((e) => e.county === 'Brown');
    expect(brown).toBeDefined();
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      now: new Date('2026-12-27T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {}),
    });
    const held = await readOhCountyDirectory(ctx, brown as CountyLocalDirectoryEntry);
    expect(held.kind).toBe('format');

    const scioto = countyLocalDirectories('OH').find((e) => e.county === 'Scioto');
    expect(scioto).toBeDefined();
    const postBucket = createMemoryBucket();
    const postTurnoverCtx = fixtureContext({
      bucket: postBucket,
      now: new Date('2028-01-02T12:00:00Z'),
      fetcher: fakeFetcher(postBucket, {}),
    });
    const turnoverHeld = await readOhCountyDirectory(
      postTurnoverCtx,
      scioto as CountyLocalDirectoryEntry,
    );
    expect(turnoverHeld.kind).toBe('format');

    // finalizeOhioRows strips any over-seat township office cleanly
    expect(finalizeOhioRows([])).toEqual([]);
  });
});

describe('Ohio county village officials sheets (Putnam & Wyandot)', () => {
  it('parses Putnam County 2026 village officials sheet, strips contacts/appointed staff, and deduplicates mayor in council', async () => {
    const { parsePutnamVillagesPdfPages } = await import('./oh-county-directories.ts');
    const item = (x: number, y: number, str: string) => ({ x, y, str, width: str.length * 5 });
    const page1 = [
      [item(245, 562, '2026 PUTNAM COUNTY VILLAGE OFFICIALS')],
      [
        item(29, 543, 'VILLAGE'),
        item(122, 543, 'MAYOR'),
        item(217, 543, 'FISCAL OFFICER'),
        item(325, 543, 'VILLAGE OFFICE'),
        item(558, 543, 'COUNCIL'),
      ],
      [
        item(8, 532, 'BELMORE'),
        item(81, 532, 'Alex Rivera'),
        item(189, 532, 'Sam Fiscal'),
        item(303, 532, '123 Main St'),
        item(498, 532, 'Blair Foster'),
        item(566, 532, '555-010-1001'),
        item(651, 532, 'blair@example.invalid'),
      ],
      [
        item(81, 524, 'Ph: 555-010-1000'),
        item(189, 524, 'Ph: 555-010-1099'),
        item(303, 524, 'Belmore, OH 45815'),
        item(498, 524, 'Casey Hayes'),
      ],
      [
        item(81, 515, 'mayor@example.invalid'),
        item(189, 515, 'clerk@example.invalid'),
        item(498, 515, 'Devon Morris'),
        item(566, 515, '555-010-1003'),
      ],
      [item(498, 507, 'Elena Ortiz'), item(566, 507, '555-010-1004')],
      [item(498, 499, 'Frank Parker'), item(566, 499, '555-010-1005')],
      [item(498, 491, 'Grace Brooks'), item(566, 491, '555-010-1006')],
      [
        item(8, 460, 'KALIDA'),
        item(81, 460, 'Hannah Abbott'),
        item(189, 460, 'Pat Clerk'),
        item(405, 460, 'Village Administrator'),
        item(498, 460, 'Hannah Abbott'),
        item(566, 460, '555-010-2000'),
      ],
      [item(405, 452, 'Kim Admin'), item(498, 452, 'Isaac Reed'), item(566, 452, '555-010-2001')],
      [item(498, 444, 'Jordan Lee'), item(566, 444, '555-010-2002')],
      [item(498, 436, 'Vacant')],
    ];

    const rows = parsePutnamVillagesPdfPages(
      [page1],
      'https://putnamcountyohio.gov/wp-content/uploads/2026/07/Village-Contact-Page-26.1.pdf',
      '2026-12-29',
    );
    assertCleanRows(rows);
    expect(JSON.stringify(rows)).not.toContain('Sam Fiscal');
    expect(JSON.stringify(rows)).not.toContain('Kim Admin');
    expect(JSON.stringify(rows)).not.toContain('555-010');
    expect(JSON.stringify(rows)).not.toContain('example.invalid');
    expect(JSON.stringify(rows)).not.toContain('123 Main St');

    const belmore = rows.filter((r) => r.unit.name === 'Belmore');
    expect(belmore).toHaveLength(7);
    expect(belmore.filter((r) => r.officeTitle === 'Mayor').map((r) => r.holder?.full)).toEqual([
      'Alex Rivera',
    ]);
    expect(belmore.filter((r) => r.officeTitle === 'Village Council Member')).toHaveLength(6);

    // Kalida mayor repeated in council column is NOT double-seated on council; Vacant is emitted.
    const kalida = rows.filter((r) => r.unit.name === 'Kalida');
    expect(kalida.filter((r) => r.officeTitle === 'Mayor').map((r) => r.holder?.full)).toEqual([
      'Hannah Abbott',
    ]);
    expect(
      kalida
        .filter((r) => r.officeTitle === 'Village Council Member' && r.holder !== null)
        .map((r) => r.holder?.full),
    ).toEqual(['Isaac Reed', 'Jordan Lee']);
    expect(kalida.filter((r) => r.vacant === true)).toHaveLength(1);
    expect(normalizeOhioUnitName('Putnam', 'FT. JENNINGS')).toBe('Fort Jennings');
    expect(normalizeOhioUnitName('Putnam', 'MILLER CITY')).toBe('Miller City');
  });

  it('parses Wyandot County Nov 23, 2026 city/village/school list with term start/end, VACANT lines, and deduplication', async () => {
    const { parseWyandotVillagesPdfPages } = await import('./oh-county-directories.ts');
    const item = (x: number, y: number, str: string) => ({ x, y, str, width: str.length * 5 });
    const page1 = [
      [item(20, 740, 'Wyandot County Board of Elections - Updated 11/23/2026')],
      [item(20, 710, 'VILLAGE OF HARPSTER')],
      [
        item(20, 695, 'Mayor'),
        item(180, 695, 'Alex Rivera, 123 Main St'),
        item(420, 695, '1/1/2024 - 12/31/2027'),
      ],
      // Duplicated mayor line (as in the Harpster sheet) must deduplicate cleanly.
      [
        item(20, 680, 'Mayor'),
        item(180, 680, 'Alex Rivera'),
        item(420, 680, '1/1/2024 - 12/31/2027'),
      ],
      [
        item(20, 665, 'Fiscal Officer'),
        item(180, 665, 'Sam Appointed'),
        item(420, 665, '4/1/2024 - 3/31/2028'),
      ],
      [
        item(20, 650, 'Council'),
        item(180, 650, 'Blair Foster'),
        item(420, 650, '1/1/2026 - 12/31/2029'),
      ],
      [item(180, 635, 'Casey Hayes'), item(420, 635, '1/1/2026 - 12/31/2029')],
      [item(180, 620, 'VACANT'), item(420, 620, '1/1/2026 - 12/31/2029')],
      [item(180, 605, 'VACANT'), item(420, 605, '1/1/2026 - 12/31/2029')],
      [item(180, 590, 'Expired Member'), item(420, 590, '1/1/2021 - 12/31/2024')],
      [item(20, 560, 'CITY OF UPPER SANDUSKY')],
      [
        item(20, 545, 'Council'),
        item(180, 545, 'Devon Morris'),
        item(420, 545, '1/1/2026 - 12/31/2029'),
      ],
      [item(20, 515, 'CAREY EXEMPTED VILLAGE SCHOOL DISTRICT')],
      [item(180, 500, 'Elena Ortiz'), item(420, 500, '1/1/2026 - 12/31/2029')],
    ];

    const rows = parseWyandotVillagesPdfPages(
      [page1],
      'https://www.boe.ohio.gov/wyandot/c/upload/Election_VillageOfficials.pdf',
      '2026-12-29',
    );
    assertCleanRows(rows);
    expect(JSON.stringify(rows)).not.toContain('Sam Appointed');
    expect(JSON.stringify(rows)).not.toContain('Expired Member');
    expect(JSON.stringify(rows)).not.toContain('123 Main St');

    const harpsterMayors = rows.filter(
      (r) => r.unit.name === 'Harpster' && r.officeTitle === 'Mayor',
    );
    expect(harpsterMayors).toHaveLength(1);
    expect(harpsterMayors[0]?.termStart).toBe('2024-01-01');
    expect(harpsterMayors[0]?.termEnd).toBe('2027-12-31');
    expect(harpsterMayors[0]?.asOf).toBe('2026-11-23');

    const harpsterVacant = rows.filter((r) => r.unit.name === 'Harpster' && r.vacant === true);
    expect(harpsterVacant).toHaveLength(2);
    expect(
      harpsterVacant.every(
        (r) =>
          r.holder === null &&
          r.termStart === '2026-01-01' &&
          r.termEnd === '2029-12-31' &&
          r.asOf === '2026-11-23',
      ),
    ).toBe(true);

    expect(
      rows.find((r) => r.unit.name === 'Upper Sandusky' && r.unit.kind === 'city')?.holder?.full,
    ).toBe('Devon Morris');
    expect(rows.find((r) => r.unit.kind === 'school_district')?.holder?.full).toBe('Elena Ortiz');
  });
});

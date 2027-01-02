import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';
import { createLogger } from '@citizenrun/shared';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  MO_APRIL_2027_ELECTION,
  MO_JACKSON_MEDIA_INDEX_URL,
  extractBoonslickCityLinks,
  extractDocxParagraphs,
  extractEvenPdfPagesOnly,
  extractMeramecCityLinks,
  extractSemorpcCountyLinks,
  parseBoonslickCityPage,
  parseMeramecCityPage,
  parseMoAndrewMunicipalHtml,
  parseMoAudrainMunicipalHtml,
  parseMoBartonTownshipsParagraphs,
  parseMoBatesTownshipsPdfPages,
  parseMoCarrollMunicipalPdfPages,
  parseMoCarrollTownshipsHtml,
  parseMoDaviessHtml,
  parseMoJacksonCitiesPdfPages,
  parseMoJacksonSchoolsPdfPages,
  parseMoPettisLocalPdfPages,
  parseMoPolkSpecialRoadPdfPages,
  parseMoRallsMunicipalHtml,
  parseMoTexasTownshipsPdfPages,
  parseMoVernonTownshipsPdfPages,
  parseScocogRosterPdfPages,
  parseSemorpcCountyPage,
  readMoLocalDirectory,
  selectNewestMoJacksonMediaFiles,
} from './mo-local-directories.ts';
import { readOhCountyDirectory } from './oh-county-directories.ts';
import {
  parseMahoningHtml,
  parseMorrowTrusteesPdfPages,
  parseMorrowVillagesPdfPages,
  parseOttawaBoePdfPages,
  parseSanduskyVillagesPdfPages,
  parseTrumbullSchoolBoardsPdfPages,
} from './oh-local-directories.ts';
import { rowCarriesContact, withoutContact, type DirectoryRow } from './types.ts';

function pdfLine(y: number, ...items: [number, string][]): PdfLine {
  return items.map(([x, str]) => ({ x, y, str, width: str.length * 6 }));
}

function assertCleanRows(rows: readonly DirectoryRow[]): void {
  for (const row of rows) {
    expect(rowCarriesContact(row)).toBe(false);
    expect(withoutContact([row.quote])).toHaveLength(1);
  }
}

/** Builds a minimal valid single-file `.docx` ZIP archive in memory for testing. */
function makeMinimalDocx(documentXml: string): Buffer {
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const raw = Buffer.from(documentXml, 'utf8');
  const compressed = deflateRawSync(raw);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(raw.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compressed.length, 20);
  cdHeader.writeUInt32LE(raw.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);
  nameBuf.copy(cdHeader, 46);

  const cdOffset = localHeader.length + compressed.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, compressed, cdHeader, eocd]);
}

describe('Missouri and Ohio county local directory registration & deduplication', () => {
  it('registers all 5 new OH counties and 16 new MO directories with zero duplicate keys or OH counties', () => {
    const ohEntries = countyLocalDirectories('OH');
    const moEntries = countyLocalDirectories('MO');

    expect(ohEntries).toHaveLength(36);
    expect(moEntries).toHaveLength(21);
    expect(countyLocalDirectoryReaders('OH')).toHaveLength(36);
    expect(countyLocalDirectoryReaders('MO')).toHaveLength(21);

    // Zero duplicate OH directory keys (Muskingum has distinct villages and townships pages)
    expect(new Set(ohEntries.map((e) => e.directory)).size).toBe(ohEntries.length);
    expect(new Set(ohEntries.map((e) => e.county)).size).toBe(33);

    // Zero duplicate MO directory keys (Carroll has distinct municipal PDF and townships page)
    expect(new Set(moEntries.map((e) => e.directory)).size).toBe(moEntries.length);
    expect(new Set(moEntries.map((e) => e.county)).size).toBe(19);

    // Excluded OH lookup counties never duplicated
    const ohCountyNames = new Set(ohEntries.map((e) => e.county));
    for (const excluded of ['Franklin', 'Lorain', 'Henry', 'Morgan']) {
      expect(ohCountyNames.has(excluded)).toBe(false);
    }

    // All 5 new OH directories present
    const ohIds = new Set(ohEntries.map((e) => e.directory));
    for (const id of [
      'oh-mahoning-local-directory',
      'oh-morrow-local-directory',
      'oh-ottawa-local-directory',
      'oh-sandusky-villages-directory',
      'oh-trumbull-school-boards',
    ]) {
      expect(ohIds.has(id)).toBe(true);
    }

    // All 16 new MO directories present with mo_local_book shape
    const moById = new Map(moEntries.map((e) => [e.directory, e]));
    for (const id of [
      'mo-bates-townships-directory',
      'mo-texas-townships-directory',
      'mo-vernon-townships-directory',
      'mo-daviess-local-directory',
      'mo-barton-townships-directory',
      'mo-boonslick-region-municipal-directory',
      'mo-meramec-region-municipal-directory',
      'mo-semorpc-municipal-directory',
      'mo-scocog-municipal-directory',
      'mo-jackson-school-boards',
      'mo-jackson-cities',
      'mo-polk-special-districts',
      'mo-pettis-local-directory',
      'mo-audrain-municipal-directory',
      'mo-andrew-municipal-directory',
      'mo-ralls-municipal-directory',
      'mo-carroll-municipal-directory',
    ]) {
      expect(moById.get(id)?.shape).toBe('mo_local_book');
    }
  });
});

describe('Ohio 5 additional county parsers (Mahoning, Morrow, Ottawa, Sandusky, Trumbull)', () => {
  it('parses Mahoning HTML municipalities, townships, and K-12 schools while skipping county/courts/ESC/charter review', () => {
    const html = `
      <html><body>
        <div><strong>MAHONING COUNTY ELECTED OFFICIALS</strong></div>
        <div><strong>Sheriff</strong></div><div>Alex Mercer (R)</div>
        <div><strong>YOUNGSTOWN</strong></div>
        <div><strong>Mayor</strong></div><div>Jordan Ellis</div>
        <div><strong>President of Council</strong></div><div>Casey Morgan</div>
        <div><strong>Council Members</strong></div>
        <div><strong>1st Ward</strong></div><div>Robin Carter</div>
        <div><strong>CAMPBELL CITY</strong></div>
        <div><strong>Mayor</strong></div><div>Taylor Brooks</div>
        <div><strong>Campbell Charter Review</strong></div><div>Avery Quinn</div>
        <div><strong>BELOIT VILLAGE</strong></div>
        <div><strong>Mayor</strong></div><div>Drew Hayes</div>
        <div><strong>Council Members</strong></div><div>Riley Stone</div>
        <div><strong>Board of Public Affairs</strong></div><div>Pat Cole</div>
        <div><strong>AUSTINTOWN TOWNSHIP</strong></div>
        <div><strong>Fiscal Officer</strong></div><div>Jamie Reed</div>
        <div><strong>Trustees</strong></div><div>Sam Park</div><div>Dana Mills</div><div>Chris Lane</div>
        <div><strong>Education Service Center of Eastern Ohio</strong></div><div>Morgan Bell</div>
        <div><strong>BOARDMAN LOCAL SCHOOL DISTRICT</strong></div><div>Lee Frost</div><div>Kim Shaw</div>
        <div><strong>JACKSON-MILTON TOWNSHIP DISTRICT</strong></div><div>Terry Nash</div>
      </body></html>
    `;
    const rows = parseMahoningHtml(
      html,
      'https://vote.mahoningcountyoh.gov/235/Current-Elected-Officials',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(14);
    expect(rows.some((r) => r.holder?.full === 'Alex Mercer')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Avery Quinn')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Morgan Bell')).toBe(false);
    expect(rows.find((r) => r.holder?.full === 'Robin Carter')?.seat).toBe('Ward 1');
    expect(rows.find((r) => r.holder?.full === 'Terry Nash')?.unit.name).toBe(
      'Jackson-Milton Local School District',
    );
  });

  it('parses Morrow County trustees and villages PDFs, skips hired fiscal officers, and handles typos', () => {
    const trusteesPages: PdfLine[][] = [
      [
        pdfLine(700, [167, 'MORROW COUNTY TOWNSHIP OFFICIALS-2026']),
        pdfLine(680, [231, 'BENNINGTON TOWNSHIP']),
        pdfLine(650, [36, 'JORDAN ELLIS'], [252, 'FISCAL OFFICER'], [432, '04/01/24 TO03/31/28']),
        pdfLine(640, [36, '100 TWP RD 10']),
        pdfLine(620, [36, 'CASEY MORGAN'], [252, 'TRUSTEE'], [432, '01/01/24 TO 12/31/27']),
        pdfLine(600, [36, 'ROBIN CARTER'], [252, 'TRUSTEE'], [432, '01/01/26 TO 12/31/29']),
        pdfLine(580, [36, 'TAYLOR BROOKS, SR.'], [252, 'TRUSTEE'], [432, '01/01/26 TO 12/31/29']),
      ],
    ];
    const twpRows = parseMorrowTrusteesPdfPages(
      trusteesPages,
      'https://cms8.revize.com/revize/morrowcounty/2026/Officials/REV012026%20Morrow%20County%20Trustees.pdf',
      '2026-12-27',
    );
    assertCleanRows(twpRows);
    expect(twpRows).toHaveLength(4);
    expect(twpRows[0]?.termEnd).toBe('2028-03-31');

    const villagePages: PdfLine[][] = [
      [
        pdfLine(700, [198, 'MT GILEAD VILLAGE OFICIALS-2026']),
        pdfLine(660, [36, 'AVERY QUINN'], [252, 'MAYOR'], [396, '01/01/24 TO 12/31/27']),
        pdfLine(640, [36, 'DREW HAYES'], [252, 'FISCAL OFFICER'], [396, 'HIRED POSITION']),
        pdfLine(620, [36, 'RILEY STONE'], [252, 'COUNCIL'], [396, '01/01/26 TO 12/31/2029']),
        pdfLine(610, [36, '50 MAIN ST'], [396, 'APPOINTED 01/05/2026']),
      ],
      [
        pdfLine(700, [206, 'SPARTA VILLAGE OFFICIALS-2026']),
        pdfLine(660, [36, 'PAT COLE'], [252, 'CLERK/TREASURER'], [396, '04/01/24 TO 03/31/28']),
      ],
    ];
    const vilRows = parseMorrowVillagesPdfPages(
      villagePages,
      'https://cms8.revize.com/revize/morrowcounty/2026/Officials/2026%20VILLAGE%20OFFICIALS.pdf',
      '2026-12-27',
    );
    assertCleanRows(vilRows);
    expect(vilRows).toHaveLength(3);
    expect(vilRows.some((r) => r.holder?.full === 'Drew Hayes')).toBe(false);
    expect(vilRows.find((r) => r.holder?.full === 'Avery Quinn')?.unit.name).toBe('Mount Gilead');
    expect(vilRows.find((r) => r.holder?.full === 'Riley Stone')?.selection).toBe('appointed');
    expect(vilRows.find((r) => r.holder?.full === 'Pat Cole')?.officeTitle).toBe('Clerk-Treasurer');
  });

  it('parses Ottawa BOE PDF townships, villages, city, and schools while dropping appointed fiscal officers and vacants', () => {
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [90, 'Updated'], [126, '11/23/2026']),
        pdfLine(720, [153, 'County Elected Officials']),
        pdfLine(
          680,
          [20, 'Sheriff'],
          [157, 'Republican'],
          [265, 'Skip County'],
          [430, '12/31/2028'],
        ),
      ],
      [
        pdfLine(740, [205, 'Township Elected Officials']),
        pdfLine(700, [151, 'Fiscal Officer'], [245, 'Jordan Ellis [Appt]'], [535, '3/31/2028']),
        pdfLine(680, [47, 'Allen'], [245, 'Casey Morgan'], [532, '12/31/2027']),
        pdfLine(660, [162, 'Trustees'], [245, 'Robin Carter'], [532, '12/31/2029']),
        pdfLine(640, [245, 'Taylor Brooks'], [532, '12/31/2029']),
      ],
      [
        pdfLine(740, [189, 'Village Elected Officials']),
        pdfLine(700, [48, 'ELMORE']),
        pdfLine(680, [20, 'Mayor'], [126, 'Avery Quinn'], [430, '12/31/2027']),
        pdfLine(660, [20, 'Fiscal Officer'], [126, 'Skip Staff'], [399, 'Appointed (not elected)']),
        pdfLine(640, [20, 'Council Members'], [126, 'Vacant'], [430, '12/31/2029']),
        pdfLine(620, [126, 'Drew Hayes [Appt]'], [430, '12/31/2029']),
      ],
      [
        pdfLine(740, [177, 'City of Port Clinton']),
        pdfLine(700, [58, 'Mayor'], [157, 'Republican'], [283, 'Riley Stone'], [430, '12/31/2027']),
        pdfLine(
          680,
          [34, 'Council (Ward 1)'],
          [161, 'Democrat'],
          [287, 'Pat Cole'],
          [430, '12/31/2029'],
        ),
      ],
      [
        pdfLine(740, [170, 'Boards of Education']),
        pdfLine(700, [68, 'Danbury Local School'], [273, 'Jamie Reed'], [430, '12/31/2027']),
        pdfLine(680, [274, 'Sam Park'], [430, '12/31/2029']),
        pdfLine(
          640,
          [38, 'North Point Educational Service Center'],
          [283, 'Skip Esc'],
          [430, '12/31/2029'],
        ),
      ],
    ];
    const rows = parseOttawaBoePdfPages(
      pages,
      'https://boe.ottawa.oh.gov/wp-content/uploads/2026/11/Elected-officials-for-website-11-12-2026-2.pdf',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(10);
    expect(rows.some((r) => r.holder?.full === 'Skip County')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Skip Staff')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Skip Esc')).toBe(false);
    expect(rows.find((r) => r.holder?.full === 'Jordan Ellis')?.selection).toBe('appointed');
    expect(rows.find((r) => r.holder?.full === 'Jamie Reed')?.unit.name).toBe(
      'Danbury Local School District',
    );
  });

  it('parses Sandusky Villages PDF and skips appointed fiscal officers and vacant seats', () => {
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [53, 'Village Offices - 4 year terms'], [654, 'updated 11/25/25']),
        pdfLine(700, [53, 'Village of Helena']),
        pdfLine(
          680,
          [89, 'Mayor'],
          [157, 'Jordan Ellis'],
          [391, '501 Main St'],
          [544, 'N/A'],
          [627, '2027'],
        ),
        pdfLine(
          660,
          [68, 'Clerk/Treasurer'],
          [157, 'Casey Morgan'],
          [391, 'PO Box 1'],
          [544, 'N/A'],
          [627, '2027'],
        ),
        pdfLine(
          640,
          [58, 'Members of Council'],
          [157, 'Vacant (no cand filed Nov 2025)'],
          [544, 'N/A'],
          [627, '2029'],
        ),
        pdfLine(
          620,
          [157, "Robin Carter (apt'd 12/21/2023)"],
          [391, '10 Oak St'],
          [544, 'N/A'],
          [627, '2027'],
        ),
        pdfLine(600, [53, 'Village of Woodville']),
        pdfLine(
          580,
          [75, 'Fiscal Officer'],
          [157, 'Skip Appointed'],
          [391, '100 Main St'],
          [544, 'N/A'],
        ),
      ],
    ];
    const rows = parseSanduskyVillagesPdfPages(
      pages,
      'https://sanduskycountyoh.gov/uploads/board%20of%20elections/2025/VILL%20OFFICIALS%2011.25.25.pdf',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.holder?.full === 'Skip Appointed')).toBe(false);
    expect(rows.find((r) => r.holder?.full === 'Robin Carter')?.selection).toBe('appointed');
  });

  it('parses Trumbull School Boards PDF and maps abbreviated district codes cleanly', () => {
    const pages: PdfLine[][] = [
      [
        pdfLine(740, [36, 'Run Date: 12/22/2026']),
        pdfLine(
          700,
          [36, '286-MEMBER OF GOVERNING BOARD'],
          [240, 'NO PARTY ENTERED'],
          [396, 'SKIP ESC'],
        ),
        pdfLine(688, [36, '1/1/2024 - 12/31/2027'], [396, '100 MAIN ST']),
        pdfLine(
          660,
          [36, '297-BOARD OF EDUCATION (NF EX)'],
          [240, 'NO PARTY ENTERED'],
          [396, 'JORDAN ELLIS'],
        ),
        pdfLine(648, [36, '1/1/2026 - 12/31/2029'], [396, '19 QUARRY ST']),
        pdfLine(
          620,
          [36, '326-BOARD OF EDUCATION (WEATH)'],
          [240, 'NO PARTY ENTERED'],
          [396, 'CASEY MORGAN'],
        ),
        pdfLine(608, [36, '1/1/2024 - 12/31/2027'], [396, '1461 CHESTNUT ST']),
      ],
    ];
    const rows = parseTrumbullSchoolBoardsPdfPages(
      pages,
      'https://boe.co.trumbull.oh.gov/pdfs/office%20holder%20details_tr_12-22-26.pdf',
      '2026-12-27',
    );
    assertCleanRows(rows);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.unit.name).toBe('Newton Falls Exempted Village School District');
    expect(rows[0]?.termStart).toBe('2026-01-01');
    expect(rows[0]?.termEnd).toBe('2029-12-31');
    expect(rows[1]?.unit.name).toBe('Weathersfield Local School District');
  });

  it('holds Ohio directories on 2028-01-01 turnover when edition predates turnover', async () => {
    const sandusky = countyLocalDirectories('OH').find(
      (e) => e.directory === 'oh-sandusky-villages-directory',
    );
    expect(sandusky).toBeDefined();
    if (sandusky === undefined) return;
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      now: new Date('2028-01-02T00:00:00Z'),
      fetcher: fakeFetcher(bucket, {}),
    });
    const res = await readOhCountyDirectory(ctx, sandusky);
    expect(res.kind).toBe('format');
  });
});

describe('Missouri township, regional municipal, school, and special district parsers', () => {
  it('parses Bates, Texas, Vernon, Daviess, and Barton township directories with RSMo 65.110 caps and zero PII', () => {
    const batesRows = parseMoBatesTownshipsPdfPages(
      [
        [
          pdfLine(
            700,
            [15, 'BATES COUNTY'],
            [98, 'PRES COMMISSIONER'],
            [167, 'SKIP COUNTY'],
            [259, '100 RD'],
          ),
          pdfLine(
            680,
            [15, 'MT PLEASANT'],
            [98, 'TRUSTEE'],
            [167, 'JORDAN ELLIS'],
            [259, '100 RD'],
            [539, '816-555-0100'],
          ),
          pdfLine(660, [15, 'MT PLEASANT'], [98, 'CLERK'], [167, 'CASEY MORGAN'], [259, '101 RD']),
          pdfLine(640, [15, 'MT PLEASANT'], [98, 'BOARD MEMBER(PRESIDENT)'], [167, 'ROBIN CARTER']),
          pdfLine(
            620,
            [15, 'MT PLEASANT'],
            [98, 'BOARD MEMBER'],
            [166, 'Open Position as of 06-10-2026'],
          ),
          pdfLine(600, [15, 'CLS'], [98, 'TRUSTEE'], [167, 'SKIP CONSOLIDATED']),
        ],
      ],
      'https://batescounty.net/wp-content/uploads/2026/08/TOWNSHIP-OFFICIALS-1.pdf',
      '2026-12-27',
    );
    assertCleanRows(batesRows);
    expect(batesRows).toHaveLength(3);
    expect(batesRows[0]?.unit.name).toBe('Mount Pleasant');
    expect(batesRows[0]?.officeTitle).toBe('Trustee and Treasurer');
    expect(batesRows[2]?.role).toBe('President');

    const texasRows = parseMoTexasTownshipsPdfPages(
      [
        [
          pdfLine(700, [18, 'BOONE TOWNSHIP']),
          pdfLine(
            680,
            [18, 'TREASURER'],
            [119, 'TAYLOR BROOKS'],
            [255, '15945 HWY AF'],
            [529, '417-555-0101'],
          ),
          pdfLine(660, [18, 'CLERK'], [119, 'AVERY QUINN'], [255, 'PO BOX 1']),
          pdfLine(640, [18, 'BOARD PRESIDENT'], [119, 'DREW HAYES'], [255, '100 RD']),
          pdfLine(620, [18, 'BOARD MEMBER'], [119, 'RILEY STONE'], [255, '101 RD']),
        ],
      ],
      'https://eadn-wc01-3627135.nxedge.io/wp-content/uploads/2026-T.C.-TOWNSHIP-OFFICIALS-Publish-Copy.pdf',
      '2026-12-27',
    );
    assertCleanRows(texasRows);
    expect(texasRows).toHaveLength(4);
    expect(texasRows[0]?.officeTitle).toBe('Trustee and Treasurer');
    expect(texasRows[2]?.role).toBe('President');

    const vernonRows = parseMoVernonTownshipsPdfPages(
      [
        [
          pdfLine(
            700,
            [38, 'Township'],
            [119, 'Trustee'],
            [195, 'Board Member'],
            [286, 'Board Member'],
            [403, 'Clerk'],
          ),
          pdfLine(
            680,
            [89, 'Jordan Ellis-123 Main St'],
            [183, 'Casey Morgan 100 Main St'],
            [272, 'Vacant'],
            [366, 'Robin Carter - 123 Oak St'],
          ),
          pdfLine(660, [38, 'Bacon']),
        ],
      ],
      'https://vernoncountymo.org/wp-content/uploads/Vernon-County-and-Township-Officers-Contacts-04222025.pdf',
      '2026-12-27',
    );
    assertCleanRows(vernonRows);
    expect(vernonRows).toHaveLength(3);
    expect(vernonRows.every((r) => r.unit.name === 'Bacon')).toBe(true);

    const daviessRows = parseMoDaviessHtml(
      `<html><body><main>
        <p>Presiding Commissioner</p><p>Skip County | Term Jan 2023 - Dec 2026</p>
        <h3>Township Contact Info</h3>
        <p>Marion Township</p>
        <p>Trustee – JohnBohannon, cell – 660-555-0100, email – test@example.org</p>
        <p>Director -Tanner Teel, cell – 660-555-0101</p>
        <p>Director – Pat Cole, cell – 660-555-0102</p>
        <h3>Special Road District Contact Info</h3>
        <p>Jamesport Special Road District</p>
        <p>Commissioner – Jamie Reed, home – 660-555-0103</p>
        <p>Commissioner – Vacant, cell –</p>
      </main></body></html>`,
      'https://daviesscountymo.gov/officials/',
      '2026-12-27',
    );
    assertCleanRows(daviessRows);
    expect(daviessRows).toHaveLength(4);
    expect(daviessRows.some((r) => r.holder?.full === 'Skip County')).toBe(false);
    expect(daviessRows[0]?.holder?.full).toBe('John Bohannon');
    expect(daviessRows[3]?.unit.kind).toBe('special_district');

    const docxXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
        <w:p><w:r><w:t>BARTON CITY</w:t></w:r></w:p>
        <w:p><w:r><w:t>TRUSTEE &amp; TREAS.</w:t><w:tab/><w:t>JORDAN ELLIS</w:t><w:tab/><w:t>530 NW RD</w:t></w:r></w:p>
        <w:p><w:r><w:t>MEMBER OF BOARD</w:t><w:tab/><w:t>CASEY MORGAN</w:t><w:tab/><w:t>956 NW LN</w:t></w:r></w:p>
        <w:p><w:r><w:t>CLERK</w:t><w:tab/><w:t>???</w:t></w:r></w:p>
      </w:body></w:document>`;
    const paras = extractDocxParagraphs(makeMinimalDocx(docxXml));
    const bartonRows = parseMoBartonTownshipsParagraphs(
      paras,
      'https://img1.wsimg.com/blobby/go/test/TOWNSHIP%20OFFICERS%202025.docx',
      '2026-12-27',
    );
    assertCleanRows(bartonRows);
    expect(bartonRows).toHaveLength(2);
    expect(bartonRows[0]?.unit.name).toBe('Barton City');
  });

  it('parses Boonslick and Meramec town pages strictly for printed elected offices with zero staff leaks', () => {
    const boonslickLinks = extractBoonslickCityLinks(
      `<a href="https://boonslick.org/cities/bellflower/">Bellflower</a><a href="https://boonslick.org/counties/warren-county/">Warren</a>`,
      'https://boonslick.org/cities/',
    );
    expect(boonslickLinks).toEqual(['https://boonslick.org/cities/bellflower/']);

    const boonslickRows = parseBoonslickCityPage(
      `<html><body>
        <div>Programs</div><div>Staff Directory</div>
        <h1>Bellflower</h1>
        <p>County:<br>Montgomery</p>
        <p>Classification:<br>City – 4th class</p>
        <p>Mayor:<br>Jordan Ellis</p>
        <p>Council Members:<br>Casey Morgan, President<br>Robin Carter</p>
        <p>Meeting Dates:<br>2nd Tuesday, 7:00 p.m.</p>
        <p>Staff:<br>Skip Clerk, Clerk/Collector<br>Skip Treasurer, Treasurer</p>
      </body></html>`,
      'https://boonslick.org/cities/bellflower/',
      '2026-12-27',
    );
    assertCleanRows(boonslickRows);
    expect(boonslickRows).toHaveLength(3);
    expect(boonslickRows.some((r) => r.holder?.full.startsWith('Skip'))).toBe(false);
    expect(boonslickRows[0]?.unit.county).toBe('Montgomery');

    const meramecLinks = extractMeramecCityLinks(
      `<a href="/about-the-meramec-region/counties-cities/crocker/">Crocker</a><a href="/counties/pulaski-county/">Pulaski</a>`,
      'https://www.meramecregion.org/about-the-meramec-region/counties-cities/',
    );
    expect(meramecLinks).toEqual([
      'https://www.meramecregion.org/about-the-meramec-region/counties-cities/crocker/',
    ]);

    const meramecRows = parseMeramecCityPage(
      `<html><body><main>
        <h1>Rolla</h1>
        <p>County located in</p><p>Phelps County</p>
        <p>Class of city</p><p>3rd</p>
        <p>Mayor</p><p>Taylor Brooks, IV, [email protected]</p>
        <p>Clerk</p><p>Skip Clerk</p>
        <p>Council</p><p>Avery Quinn, Drew Hayes, Jr., Riley Stone</p>
        <p>City Administrator</p><p>Skip Admin</p>
        <p>Police Chief</p><p>Skip Chief</p>
      </main></body></html>`,
      'https://www.meramecregion.org/about-the-meramec-region/counties-cities/rolla/',
      '2026-12-27',
    );
    assertCleanRows(meramecRows);
    expect(meramecRows).toHaveLength(4);
    expect(meramecRows.some((r) => r.holder?.full.startsWith('Skip'))).toBe(false);
    expect(meramecRows[0]?.holder?.full).toBe('Taylor Brooks, IV');
    expect(meramecRows[2]?.holder?.full).toBe('Drew Hayes, Jr.');
  });

  it('parses SEMORPC, SCOCOG, Jackson Schools, Polk Road, Pettis, Audrain, Andrew, Ralls, and Carroll cleanly', () => {
    expect(
      extractSemorpcCountyLinks(
        `<a href="https://semorpc.org/officials/perry-county-and-municipalities-officials/">Perry</a>`,
        'https://semorpc.org/officials/',
      ),
    ).toEqual(['https://semorpc.org/officials/perry-county-and-municipalities-officials/']);

    const semoRows = parseSemorpcCountyPage(
      `<html><body><table>
        <tr><th>Jurisdiction</th><th>Executive</th><th>Clerk</th></tr>
        <tr><td>Perry County</td><td>Skip Comm<br>Presiding Commissioner</td><td>Skip Clerk</td></tr>
        <tr><td>City of Perryville</td><td>Jordan Ellis<br>Mayor</td><td>Skip Clerk</td></tr>
      </table></body></html>`,
      'https://semorpc.org/officials/perry-county-and-municipalities-officials/',
      '2026-12-27',
    );
    assertCleanRows(semoRows);
    expect(semoRows).toHaveLength(1);
    expect(semoRows[0]?.unit.county).toBe('Perry');

    const scocogRows = parseScocogRosterPdfPages(
      [
        [
          pdfLine(
            700,
            [124, 'Skip Comm'],
            [235, 'Douglas County'],
            [366, 'Presiding Commissioner'],
          ),
          pdfLine(680, [124, 'Casey Morgan'], [235, 'City of Ava'], [366, 'Mayor']),
          pdfLine(
            660,
            [124, 'Robin Carter'],
            [235, 'Village of Plato'],
            [366, 'Chairman of the Board'],
          ),
          pdfLine(640, [72, '2. NON-GOVERNMENT REPRESENTATIVES']),
          pdfLine(620, [124, 'Skip Private'], [235, 'City of Ava'], [366, 'Mayor']),
        ],
      ],
      'https://www.scocog.org/uploads/roster.pdf',
      '2026-12-27',
    );
    assertCleanRows(scocogRows);
    expect(scocogRows).toHaveLength(2);
    expect(scocogRows[0]?.unit.county).toBe('Douglas');
    expect(scocogRows[1]?.unit.county).toBe('Texas');

    const jacksonRows = parseMoJacksonSchoolsPdfPages(
      [
        [
          pdfLine(740, [329, 'ELECTED OFFICIALS'], [363, 'SCHOOLS'], [378, '4/29/2026']),
          pdfLine(
            700,
            [70, 'REORGANIZED SCHOOL DISTRICT'],
            [381, 'DIRECTOR'],
            [448, 'TAYLOR BROOKS P'],
            [645, '24'],
            [696, '27'],
          ),
          pdfLine(
            685,
            [70, 'NUMBER 4 - BLUE SPRINGS'],
            [381, 'DIRECTOR'],
            [448, 'EXPIRED MEMBER'],
            [645, '22'],
            [696, '26'],
          ),
        ],
      ],
      'https://jcebmo.org/wp-content/uploads/2026-All-School.pdf',
      '2026-12-27',
    );
    assertCleanRows(jacksonRows);
    expect(jacksonRows).toHaveLength(1);
    expect(jacksonRows[0]?.unit.name).toBe('Blue Springs R-IV School District');
    expect(jacksonRows[0]?.role).toBe('President');
    expect(jacksonRows[0]?.termEnd).toBe('2027-04-06');

    const polkRows = parseMoPolkSpecialRoadPdfPages(
      [
        [
          pdfLine(700, [31, 'BLUE MOUND']),
          pdfLine(
            680,
            [31, 'Avery Quinn'],
            [173, '417-555-0100'],
            [256, 'April 2028'],
            [337, '2025'],
          ),
          pdfLine(
            660,
            [31, 'Expired Comm'],
            [173, '417-555-0101'],
            [256, 'April 2025'],
            [337, '2022'],
          ),
          pdfLine(640, [31, 'Undated Clerk'], [173, '417-555-0102']),
        ],
      ],
      'https://polkcountymo.gov/wp-content/uploads/2025/06/Special-Road-District-Website.pdf',
      '2026-12-27',
    );
    assertCleanRows(polkRows);
    expect(polkRows).toHaveLength(1);
    expect(polkRows[0]?.termEnd).toBe('2028-04-04');

    const pettisRows = parseMoPettisLocalPdfPages(
      [
        [
          pdfLine(700, [152, 'Pettis County Fire Protection District 1 Contact: (660) 555-0100']),
          pdfLine(680, [42, 'Board Member'], [127, 'Expired Fire'], [518, '04/02/2025']),
          pdfLine(660, [42, 'Board Member'], [127, 'Drew Hayes'], [518, '04/04/2028']),
        ],
      ],
      'https://pettisclerk.com/wp-content/uploads/2022/12/Elected-Officials-Contacts-12-01-22.pdf',
      '2026-12-27',
    );
    assertCleanRows(pettisRows);
    expect(pettisRows).toHaveLength(1);
    expect(pettisRows[0]?.holder?.full).toBe('Drew Hayes');

    const audrainRows = parseMoAudrainMunicipalHtml(
      `<html><body>
        <p>Mexico (Audrain County Seat)Founded: 1836Population: 11,290Mayor: Riley StoneCity Manager: Skip MgrCity Clerk: Skip Clerk</p>
        <p>Rush Hill Founded: 1881Population: 121Board of Trustees Chairman: Pat ColeCity Clerk: Skip Clerk</p>
      </body></html>`,
      'https://www.audraincounty.org/communities',
      '2026-12-27',
    );
    assertCleanRows(audrainRows);
    expect(audrainRows).toHaveLength(2);
    expect(audrainRows[1]?.unit.kind).toBe('village');

    const andrewRows = parseMoAndrewMunicipalHtml(
      `<html><body><table>
        <tr><th>Cities</th><th>Mayor</th><th>Clerk</th><th>Phone</th></tr>
        <tr><td>Savannah</td><td>Jamie Reed</td><td>Skip Clerk</td><td>816-555-0100</td></tr>
        <tr><td>Cosby</td><td></td><td>Skip Clerk2</td><td>816-555-0101</td></tr>
      </table></body></html>`,
      'https://andrewcounty.org/about-us/cities-and-villages/',
      '2026-12-27',
    );
    assertCleanRows(andrewRows);
    expect(andrewRows).toHaveLength(1);
    expect(andrewRows[0]?.unit.name).toBe('Savannah');

    const rallsRows = parseMoRallsMunicipalHtml(
      `<html><body><main>
        Skip to contentCENTERPopulation: 538Mayor: Sam ParkClerk: Skip ClerkP.O. Box 147RENSSELAERPopulation: 253Contact: Skip Contact573-555-0100
      </main></body></html>`,
      'https://rallscountymo.gov/communities/',
      '2026-12-27',
    );
    assertCleanRows(rallsRows);
    expect(rallsRows).toHaveLength(1);
    expect(rallsRows[0]?.unit.name).toBe('Center');

    const carrollRows = parseMoCarrollMunicipalPdfPages(
      [
        [
          pdfLine(700, [36, 'Bogard'], [227, 'DeWitt']),
          pdfLine(680, [36, 'Mayor:'], [72, 'Dana Mills'], [227, 'Mayor:'], [262, 'Chris Lane']),
          pdfLine(660, [36, 'Clerk:'], [65, 'Skip Clerk'], [227, 'Clerk:'], [258, 'Skip Clerk2']),
        ],
      ],
      'https://www.carrollcountymo.gov/wp-content/uploads/2025/06/2025-Carroll-County-City-Officials.pdf',
      '2026-12-27',
    );
    assertCleanRows(carrollRows);
    expect(carrollRows).toHaveLength(2);
  });

  it('holds pre-election Missouri directories on April 6, 2027 municipal turnover', async () => {
    const andrew = countyLocalDirectories('MO').find(
      (e) => e.directory === 'mo-andrew-municipal-directory',
    );
    expect(andrew).toBeDefined();
    if (andrew === undefined) return;
    expect(andrew.turnover_hold_on).toBe(MO_APRIL_2027_ELECTION);
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      now: new Date('2027-04-06T00:00:00Z'),
      fetcher: fakeFetcher(bucket, {}),
    });
    const res = await readMoLocalDirectory(ctx, andrew);
    expect(res.kind).toBe('format');
  });

  it('parses Carroll County 18 township boards from resources HTML, strips PII and Open Position, and holds on 2027-04-06', () => {
    const townships = [
      'CARROLLTON',
      'CHERRY VALLEY',
      'COMBS',
      'DEWITT',
      'EGYPT',
      'EUGENE',
      'FAIRFIELD',
      'HILL',
      'HURRICANE',
      'LESLIE',
      'MIAMI',
      'MOSS CREEK',
      'PRAIRIE',
      'RIDGE',
      'ROCKFORD',
      'STOKES MOUND',
      'TROTTER',
      'VAN HORN',
    ];
    const blocks = townships
      .map((twp, idx) => {
        const suffix = String.fromCharCode(65 + idx);
        const secondMember =
          twp === 'FAIRFIELD'
            ? '<p>Open Position</p><p>Board Member</p>'
            : `<p>Morgan ${suffix}ell</p><p>Board Member</p><p>123 Main St, Carrollton, MO 64633</p><p>555-01${String(10 + idx)}</p>`;
        return `
          <section>
            <h3>${twp} TOWNSHIP</h3>
            <p>Alice ${suffix}ane</p><p>Trustee</p><p>123 Main St, Carrollton, MO 64633</p><p>555-0100</p><p>trustee@example.invalid</p>
            <p>David ${suffix}ole</p><p>Board Member</p><p>123 Main St</p>
            ${secondMember}
            <p>Clara ${suffix}ark</p><p>Clerk</p><p>123 Main St</p><p>555-0199</p>
          </section>
        `;
      })
      .join('\n');

    const rows = parseMoCarrollTownshipsHtml(
      `<main>${blocks}</main>`,
      'https://www.carrollcountymo.gov/resources/',
      '2026-12-29',
    );
    // 18 townships x 4 seats minus 1 Open Position in Fairfield = 71 seats
    expect(rows).toHaveLength(71);
    expect(rows.filter((r) => r.officeTitle === 'Trustee')).toHaveLength(18);
    expect(rows.filter((r) => r.officeTitle === 'Clerk')).toHaveLength(18);
    expect(rows.filter((r) => r.officeTitle === 'Board Member')).toHaveLength(35);
    expect(rows.every((r) => r.unit.kind === 'township' && r.unit.county === 'Carroll')).toBe(true);
    for (const row of rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(withoutContact([row.quote])).toHaveLength(1);
      expect(row.quote).not.toMatch(/123 Main|555-01|example\.invalid/u);
    }

    // Holds on 2027-04-06
    expect(
      parseMoCarrollTownshipsHtml(
        `<main>${blocks}</main>`,
        'https://www.carrollcountymo.gov/resources/',
        MO_APRIL_2027_ELECTION,
      ),
    ).toHaveLength(0);

    // Also recognizes bare ALL-CAPS township headings without the trailing word "TOWNSHIP" (e.g. FAIRFIELD).
    const bareHtml = `
      <main>
        <h3>FAIRFIELD</h3>
        <p>Alice Sample</p><p>Trustee</p>
        <p>David Example</p><p>Board Member</p>
        <p>Open Position</p><p>Board Member</p>
        <p>Clara Fiction</p><p>Clerk</p>
        <h3>STOKES MOUND</h3>
        <p>Morgan North</p><p>Trustee</p>
        <p>Jordan South</p><p>Board Member</p>
        <p>Casey West</p><p>Board Member</p>
        <p>Riley East</p><p>Clerk</p>
      </main>
    `;
    const bareRows = parseMoCarrollTownshipsHtml(
      bareHtml,
      'https://www.carrollcountymo.gov/resources/',
      '2026-12-29',
    );
    expect(bareRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Fairfield', 'Trustee', 'Alice Sample'],
      ['Fairfield', 'Board Member', 'David Example'],
      ['Fairfield', 'Clerk', 'Clara Fiction'],
      ['Stokes Mound', 'Trustee', 'Morgan North'],
      ['Stokes Mound', 'Board Member', 'Jordan South'],
      ['Stokes Mound', 'Board Member', 'Casey West'],
      ['Stokes Mound', 'Clerk', 'Riley East'],
    ]);
  });

  it('discovers newest Jackson County MO media PDFs, warns when stale (>13 months), skips odd contact pages, and parses 2026 Cities (Sibley, Unity Village, Buckner, Levasy)', async () => {
    const freshMedia = selectNewestMoJacksonMediaFiles(
      [
        {
          date: '2024-04-22T10:00:00',
          source_url:
            'https://jcebmo.org/wp-content/uploads/2024-Elected-Officials-All-School-1.pdf',
        },
        {
          date: '2026-04-29T12:00:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2026-All-School.pdf',
        },
        {
          date: '2026-04-29T12:05:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2026-All-Cities2.pdf',
        },
        {
          date: '2026-04-29T12:10:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2026-All-Water.pdf',
        },
        {
          date: '2026-04-29T12:15:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2026-All-Fire.pdf',
        },
      ],
      '2026-12-30',
    );
    expect(freshMedia.staleWarning).toBe(false);
    expect(freshMedia.byCategory.cities?.url).toBe(
      'https://jcebmo.org/wp-content/uploads/2026-All-Cities2.pdf',
    );
    expect(freshMedia.byCategory.schools?.url).toBe(
      'https://jcebmo.org/wp-content/uploads/2026-All-School.pdf',
    );
    expect(freshMedia.byCategory.water?.url).toContain('2026-All-Water.pdf');
    expect(freshMedia.byCategory.fire?.url).toContain('2026-All-Fire.pdf');

    const staleMedia = selectNewestMoJacksonMediaFiles(
      [
        {
          date: '2025-04-29T12:00:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2025-All-Cities.pdf',
        },
      ],
      '2026-07-15',
    );
    expect(staleMedia.staleWarning).toBe(true);

    // Multi-page PDF fixture: odd pages (1, 3, 5) carry contacts and MUST NEVER be read.
    const oddContactPage: PdfLine[] = [
      pdfLine(740, [329, 'ELECTED OFFICIALS'], [363, 'CITIES'], [378, '4/29/2026']),
      pdfLine(
        700,
        [70, 'VILLAGE OF SIBLEY'],
        [381, 'TRUSTEE'],
        [448, 'ODD PAGE LEAK 816-555-0199'],
        [645, '26'],
        [696, '28'],
      ),
    ];
    const sibleyEvenPage: PdfLine[] = [
      pdfLine(740, [329, 'ELECTED OFFICIALS'], [363, 'CITIES'], [378, '4/29/2026']),
      pdfLine(
        700,
        [70, 'VILLAGE OF SIBLEY'],
        [381, 'TRUSTEE'],
        [448, 'AVERY MERCER P'],
        [645, '25'],
        [696, '27'],
      ),
      pdfLine(685, [381, 'TRUSTEE'], [448, 'JORDAN ELLIS'], [645, '25'], [696, '27']),
      pdfLine(670, [381, 'TRUSTEE'], [448, 'MORGAN VANCE'], [645, '26'], [696, '28']),
      pdfLine(655, [381, 'TRUSTEE'], [448, 'CASEY BROOKS (UNEXPIRED)'], [645, '26'], [696, '27']),
      pdfLine(640, [381, 'TRUSTEE'], [448, 'DEVON PARK'], [645, '26'], [696, '28']),
    ];
    const unityEvenPage: PdfLine[] = [
      pdfLine(740, [329, 'ELECTED OFFICIALS'], [363, 'CITIES'], [378, '4/29/2026']),
      pdfLine(
        700,
        [70, 'UNITY VILLAGE'],
        [381, 'TRUSTEE'],
        [448, 'ROBIN CHEN P'],
        [645, '25'],
        [696, '27'],
      ),
      pdfLine(685, [448, 'TAYLOR FINCH'], [645, '25'], [696, '27']),
      pdfLine(670, [448, 'QUINN HARROW'], [645, '26'], [696, '28']),
      pdfLine(655, [448, 'ROWAN PELL'], [645, '26'], [696, '28']),
      pdfLine(640, [448, 'HARPER THORNE'], [645, '26'], [696, '28']),
    ];
    const bucknerLevasyEvenPage: PdfLine[] = [
      pdfLine(740, [329, 'ELECTED OFFICIALS'], [363, 'CITIES'], [378, '5/13/2025']),
      pdfLine(
        700,
        [70, 'CITY OF BUCKNER'],
        [381, 'MAYOR'],
        [448, 'SAMIRA PATEL'],
        [645, '23'],
        [696, '27'],
      ),
      pdfLine(685, [381, 'ALDERMAN WARD 1'], [448, 'OLD EXPIRED'], [645, '24'], [696, '26']),
      pdfLine(670, [70, 'CITY OF LEVASY'], [381, 'MAYOR'], [448, 'N/A'], [645, '25'], [696, '27']),
      pdfLine(
        655,
        [381, 'ALDERMAN WARD 2'],
        [448, 'ELENA BROOKS'],
        [645, '25 UNEXPIRED'],
        [696, '27'],
      ),
    ];

    const cityRows = parseMoJacksonCitiesPdfPages(
      [
        oddContactPage,
        sibleyEvenPage,
        oddContactPage,
        unityEvenPage,
        oddContactPage,
        bucknerLevasyEvenPage,
      ],
      'https://jcebmo.org/wp-content/uploads/2026-All-Cities2.pdf',
      '2026-12-30',
    );
    assertCleanRows(cityRows);
    expect(cityRows.some((r) => r.holder?.full.includes('Odd Page'))).toBe(false);
    expect(cityRows.some((r) => r.holder?.full.includes('Old Expired'))).toBe(false);
    expect(cityRows.filter((r) => r.unit.name === 'Sibley')).toHaveLength(5);
    expect(cityRows.filter((r) => r.unit.name === 'Unity Village')).toHaveLength(5);
    expect(cityRows.find((r) => r.holder?.full === 'Avery Mercer')?.role).toBe('President');
    expect(cityRows.find((r) => r.holder?.full === 'Casey Brooks')?.termEnd).toBe('2027-04-06');
    expect(cityRows.find((r) => r.unit.name === 'Buckner')?.asOf).toBe('2025-05-13');
    expect(cityRows.filter((r) => r.unit.name === 'Levasy').map((r) => r.holder?.full)).toEqual([
      'Elena Brooks',
    ]);

    // Verify extractEvenPdfPagesOnly never reads odd pages from a real 2-page PDF buffer,
    // and readMoLocalDirectory logs mo_jackson_media_stale when the media feed is older than 13 months.
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([792, 612]);
    p1.drawText('CONTACT PAGE 816-555-0199 secret@example.test', { x: 70, y: 550, size: 10, font });
    const p2 = doc.addPage([792, 612]);
    p2.drawText('ELECTED OFFICIALS CITIES 4/29/2026', { x: 329, y: 550, size: 10, font });
    p2.drawText('VILLAGE OF SIBLEY', { x: 70, y: 500, size: 10, font });
    p2.drawText('TRUSTEE', { x: 381, y: 500, size: 10, font });
    p2.drawText('AVERY MERCER P', { x: 448, y: 500, size: 10, font });
    p2.drawText('25', { x: 645, y: 500, size: 10, font });
    p2.drawText('27', { x: 696, y: 500, size: 10, font });
    const pdfBytes = Buffer.from(await doc.save());

    const extractedEven = await extractEvenPdfPagesOnly(pdfBytes);
    expect(extractedEven).toHaveLength(2);
    expect(extractedEven[0]).toEqual([]);
    expect(extractedEven[1]?.length).toBeGreaterThan(0);

    const bucket = createMemoryBucket();
    const base = fakeFetcher(bucket, {});
    const warnings: string[] = [];
    const staleFeedJson = Buffer.from(
      JSON.stringify([
        {
          date: '2025-04-29T12:00:00',
          source_url: 'https://jcebmo.org/wp-content/uploads/2025-All-Cities.pdf',
        },
      ]),
      'utf8',
    );
    const fetcher: Fetcher = {
      ...base,
      async stream(req, consume) {
        const body = req.url === MO_JACKSON_MEDIA_INDEX_URL ? staleFeedJson : pdfBytes;
        await consume(Readable.from([body]), {
          status: 200,
          contentType:
            req.url === MO_JACKSON_MEDIA_INDEX_URL ? 'application/json' : 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          contentType:
            req.url === MO_JACKSON_MEDIA_INDEX_URL ? 'application/json' : 'application/pdf',
          bytes: body.byteLength,
          aborted: false,
        };
      },
    };
    const baseCtx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-07-15T12:00:00Z'),
    });
    const ctx = {
      ...baseCtx,
      log: createLogger({
        service: 'pipeline',
        level: 'warn',
        sink: (line) => warnings.push(line),
      }),
    };
    const entry = countyLocalDirectories('MO').find((e) => e.directory === 'mo-jackson-cities');
    expect(entry).toBeDefined();
    if (entry !== undefined) {
      const read = await readMoLocalDirectory(ctx, entry);
      expect(read.kind).toBe('ok');
      if (read.kind === 'ok') {
        expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
          ['Sibley', 'Avery Mercer', 'President'],
        ]);
      }
      expect(warnings.some((w) => w.includes('mo_jackson_media_stale'))).toBe(true);
    }
  });
});

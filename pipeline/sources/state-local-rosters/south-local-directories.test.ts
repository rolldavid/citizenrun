// Unit tests for South county, regional, school-board, fire-district, constable, and municipal
// elected-officials directory readers (`south-local-directories.ts`).
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { countyLocalDirectories, readCountyLocalDirectory } from './county-local-directories.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  GA_CANCELLED_ELECTION_NOTICES,
  GA_SWGA_MUNICIPALITIES,
  GA_SWGA_SHORT_URL,
  extractDocxTables,
  isSouthTermCurrent,
  isSouthYearCurrent,
  parseAlCahabaValleyFireBoard,
  parseAlJeffersonConstablesPdf,
  parseAlWarcRegionalDirectoryPdf,
  parseArAshleyMunicipalities,
  parseArCrawfordLocalDirectory,
  parseGaCancelledElectionNoticeText,
  parseGaCarrollQualifiedCandidatesPdf,
  parseGaCoastalRegionalDirectoryPdf,
  parseGaDeKalbLocalDirectoryPdf,
  parseGaFayetteLocalDirectory,
  parseGaSwgaRegionalDirectoryPdf,
  parseGaWalkerLocalDirectoryDocx,
  parseGaWashingtonMunicipalities,
  parseKyBigSandyCountyDirectory,
  parseKyBooneLocalDirectoryPdf,
  parseKyHopkinsCityMayors,
  parseKyPennyrileRegionalDirectoryPdf,
  parseLaJacksonMunicipalities,
  parseMsRankinLocalDirectory,
  parseSouthPerson,
  parseTnCrockettCities,
  parseTnCrockettSchoolBoards,
  parseTnDyerLocalDirectory,
  parseTnScottOneidaSchoolBoard,
  parseTnScottSchoolBoard,
  parseTnScottTownDirectory,
  parseTnSullivanLocalDirectory,
  parseTnTiptonLocalDirectoryPdf,
  parseTnUnicoiLocalDirectoryPdf,
  parseTnVanBurenLocalDirectory,
  parseTnWpCardDirectory,
  resolveEditionPdfLink,
  type SouthParseContext,
} from './south-local-directories.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string, width = str.length * 6): PdfItem {
  return { str, x, y, width };
}

function makeCtx(
  directory: string,
  state: SouthParseContext['state'],
  county: string,
  readOn = '2026-12-27',
): SouthParseContext {
  return {
    directory,
    state,
    county,
    sourceUrl: `https://example.gov/${directory}`,
    readOn,
  };
}

/** Builds a minimal valid `.docx` ZIP archive containing `word/document.xml`. */
function makeMinimalDocx(documentXml: string): Uint8Array {
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const rawBuf = Buffer.from(documentXml, 'utf8');
  const compBuf = deflateRawSync(rawBuf);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(rawBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const cdOffset = localHeader.length + nameBuf.length + compBuf.length;
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(rawBuf.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, compBuf, cdHeader, nameBuf, eocd]);
}

describe('South shared freshness, zero-PII, and link helpers', () => {
  it('enforces post-election lame-duck cutoffs and rejects PII/vacancies/staff', () => {
    expect(isSouthTermCurrent('2026-12-31', '2026-12-27')).toBe(false);
    expect(isSouthTermCurrent('2027-01-01', '2026-12-27')).toBe(false);
    expect(isSouthTermCurrent('2028-12-31', '2026-12-27')).toBe(true);
    expect(isSouthYearCurrent(2026, '2026-12-27')).toBe(false);
    expect(isSouthYearCurrent(2027, '2026-12-27')).toBe(true);
    expect(isSouthYearCurrent(2028, '2026-12-27')).toBe(true);

    expect(parseSouthPerson('Stephen A.Moseley')?.full).toBe('Stephen A. Moseley');
    expect(parseSouthPerson('CHARLES K GREENWAY JR..')?.full).toBe('Charles K Greenway Jr.');
    expect(parseSouthPerson('Sharon Evans (interim)')).toBeNull();
    expect(parseSouthPerson('Nicole M. Golden (Appointed 12/31/2025)')).toBeNull();
    expect(parseSouthPerson('VACAN')).toBeNull();
    expect(parseSouthPerson('VACANCT')).toBeNull();
    expect(parseSouthPerson('123 Main St, Birmingham, AL 35242')).toBeNull();
    expect(parseSouthPerson('mayor@example.gov')).toBeNull();

    const resolved = resolveEditionPdfLink(
      '<a href="/s/1-REGIONAL-DIRECTORY-R-12926.pdf">Download</a>',
      'https://www.warc.info/regional-directory',
      'REGIONAL-DIRECTORY.*\\.pdf',
    );
    expect(resolved).toBe('https://www.warc.info/s/1-REGIONAL-DIRECTORY-R-12926.pdf');
  });

  it('defers undated turnover-gated directories before effective_from', async () => {
    const walton = countyLocalDirectories('GA').find(
      (e) => e.directory === 'ga-walton-local-directory',
    );
    const pennyrile = countyLocalDirectories('KY').find(
      (e) => e.directory === 'ky-pennyrile-regional-directory',
    );
    if (!walton || !pennyrile) throw new Error('missing expected South entries');
    expect(walton.effective_from).toBe('2027-01-01');
    expect(pennyrile.effective_from).toBe('2027-01-04');

    const fakeCtx = {
      now: new Date('2026-12-27T12:00:00Z'),
      today: '2026-12-27',
    } as Parameters<typeof readCountyLocalDirectory>[0];

    expect(await readCountyLocalDirectory(fakeCtx, walton)).toEqual({
      kind: 'deferred',
      directory: 'ga-walton-local-directory',
    });
    expect(await readCountyLocalDirectory(fakeCtx, pennyrile)).toEqual({
      kind: 'deferred',
      directory: 'ky-pennyrile-regional-directory',
    });
  });
});

describe('Alabama South directory parsers', () => {
  it('parses Cahaba Valley Fire District trustees with zero contact tokens', () => {
    const html = `
      <h2>Members</h2>
      <ul>
        <li>Board President Place 2 Grant Wilkinson</li>
        <li>Vice President Place 1 Tara Hill</li>
        <li>Board Member Place 5 Bill Stainback</li>
      </ul>
    `;
    const rows = parseAlCahabaValleyFireBoard(
      html,
      makeCtx('al-cahaba-valley-fire-district', 'AL', 'Shelby'),
    );
    expect(rows.map((r) => [r.unit.name, r.seat, r.role, r.holder?.full])).toEqual([
      ['Cahaba Valley Fire District', 'Place 2', 'Board President', 'Grant Wilkinson'],
      ['Cahaba Valley Fire District', 'Place 1', 'Vice President', 'Tara Hill'],
      ['Cahaba Valley Fire District', 'Place 5', null, 'Bill Stainback'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads ONLY Jefferson County Constables Page 5 vector table and ignores Page 6 OCR scan', () => {
    const page5: PdfLine[] = [
      [item(505, 500, 'DISTRICT'), item(645, 500, 'NAME')],
      [item(515, 480, '15'), item(645, 480, 'Sam Hollow')],
      [item(515, 460, '56'), item(645, 460, 'Stephen A.Moseley')],
    ];
    const page6Ocr: PdfLine[] = [
      [item(79, 446, 'DISTRICT'), item(434, 446, 'NAIME:'), item(559, 446, 'TELEPHONE')],
      [item(99, 429, '15'), item(409, 429, 'Sam M ollow'), item(556, 429, '555-555-0115')],
    ];
    const rows = parseAlJeffersonConstablesPdf(
      [page5, page6Ocr],
      makeCtx('al-jefferson-constables', 'AL', 'Jefferson'),
    );
    expect(rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 15', 'Sam Hollow'],
      ['District 56', 'Stephen A. Moseley'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('555-555-0115');
  });

  it('parses WARC counties and towns while skipping staff, PII, and no-update municipalities', () => {
    const bibbPage: PdfLine[] = [
      [item(239, 700, 'BIBB COUNTY')],
      [item(72, 680, 'County Commission'), item(360, 680, 'Pop. 22,293')],
      [item(94, 640, '1'), item(153, 640, 'Jordan Parker')],
      [item(153, 625, '123 Main Drive, Centreville, AL 35042')],
      [item(153, 610, '(O) 555/555-0114 (R) 555/555-0144 comm1@example.invalid')],
      [item(72, 580, 'County Administrator')],
      [item(153, 565, 'Taylor Cole, Interim Administrator')],
      [item(72, 530, 'Sheriff')],
      [item(153, 515, 'Morgan Reed')],
    ];
    const westBloctonPage: PdfLine[] = [
      [item(196, 700, 'TOWN OF WEST BLOCTON')],
      [item(72, 620, 'Mayor')],
      [item(153, 605, 'Casey Ellis, Mayor')],
      [item(153, 590, '100 Main Street, West Blocton, AL 35184')],
      [item(72, 540, 'Town Council')],
      [item(94, 525, '1'), item(153, 525, 'Robin Carter')],
      [item(72, 480, 'Town Clerk')],
      [item(153, 465, 'Ignored Clerk')],
    ];
    const memphisNoUpdatePage: PdfLine[] = [
      [item(220, 700, 'TOWN OF MEMPHIS')],
      [item(153, 650, 'Note: No update available Nov 2025.')],
      [item(72, 600, 'Mayor')],
      [item(153, 585, 'Stale Mayor')],
    ];

    const rows = parseAlWarcRegionalDirectoryPdf(
      [bibbPage, westBloctonPage, memphisNoUpdatePage],
      makeCtx('al-warc-regional-directory', 'AL', 'Tuscaloosa'),
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Bibb County', 'County Commission', 'District 1', 'Jordan Parker'],
      ['Bibb County', 'Sheriff', null, 'Morgan Reed'],
      ['West Blocton', 'Mayor', null, 'Casey Ellis'],
      ['West Blocton', 'Town Council', 'Place 1', 'Robin Carter'],
    ]);
    expect(JSON.stringify(rows)).not.toContain('Main Drive');
    expect(JSON.stringify(rows)).not.toContain('Stale Mayor');
    expect(JSON.stringify(rows)).not.toContain('Ignored Clerk');
  });
});

describe('Georgia, Arkansas, Mississippi, and Louisiana South directory parsers', () => {
  it('filters expired 2026 cohorts and appointed placeholders in DeKalb PDF, Fayette HTML, and Walker DOCX', () => {
    const dekalbPage: PdfLine[] = [
      [item(151, 700, 'CEO & BOARD OF COMMISSIONERS - Four Year Terms')],
      [item(69, 670, 'CHIEF EXECUTIVE OFFICER'), item(293, 670, 'DISTRICT 2')],
      [item(69, 655, 'Lorraine Cochran-Johnson'), item(293, 655, 'Michelle Long Spears')],
      [
        item(69, 640, '(Term Ends- December 31, 2028)'),
        item(293, 640, '(Term Ends - December 31, 2026)'),
      ],
      [item(179, 590, 'COUNTYWIDE OFFICIALS - Four Year Terms')],
      [item(69, 570, 'TAX COMMISSIONER'), item(302, 570, 'SHERIFF')],
      [item(69, 555, 'Nicole M. Golden (Appointed 12/31/2025)'), item(302, 555, 'Melody Maddox')],
      [
        item(69, 540, '(Term Ends December 31, 2028)'),
        item(302, 540, '(Term Ends December 31, 2028)'),
      ],
    ];
    const dekalbRows = parseGaDeKalbLocalDirectoryPdf(
      [dekalbPage],
      makeCtx('ga-dekalb-local-directory', 'GA', 'DeKalb'),
    );
    expect(dekalbRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Chief Executive Officer', 'Lorraine Cochran-Johnson'],
      ['Sheriff', 'Melody Maddox'],
    ]);

    const fayetteHtml = `
      <div>
        <h2>County Commissioner (District 1)</h2>
        <span class="rz-business-desc">Eric Maxwell, Commissioner<br /><strong>Term expires:</strong> 12/31/2028</span>
      </div>
      <div>
        <h2>County Commissioner (District 3)</h2>
        <span class="rz-business-desc">Edward G. Gibbons, Vice Chairman<br /><strong>Term expires:</strong> 12/31/2026</span>
      </div>
    `;
    const fayetteRows = parseGaFayetteLocalDirectory(
      fayetteHtml,
      makeCtx('ga-fayette-local-directory', 'GA', 'Fayette'),
    );
    expect(fayetteRows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Eric Maxwell'],
    ]);

    const docxXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:tbl>
            <w:tr><w:tc><w:p><w:r><w:t>Judge Probate</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>X</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2028</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>Christy Anderson</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>Tax Commissioner</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>X</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2028</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>Sharon Evans (interim)</w:t></w:r></w:p></w:tc></w:tr>
            <w:tr><w:tc><w:p><w:r><w:t>Sheriff</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>X</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2026</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>4</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc><w:tc><w:p><w:r><w:t>Outgoing Sheriff</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
        </w:body>
      </w:document>`;
    const docxBytes = makeMinimalDocx(docxXml);
    expect(extractDocxTables(docxBytes)).toHaveLength(1);
    const walkerRows = parseGaWalkerLocalDirectoryDocx(
      docxBytes,
      makeCtx('ga-walker-local-directory', 'GA', 'Walker'),
    );
    expect(walkerRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Probate Judge', 'Christy Anderson'],
    ]);
  });

  it('enforces Coastal GA per-page NEXT ELECTION guard and stops at staff headings', () => {
    const bloomingdale2027: PdfLine[] = [
      [item(250, 740, 'Bloomingdale')],
      [item(240, 725, '(Chatham County)')],
      [item(48, 680, 'NEXT ELECTION: November 2027')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Jordan Ellis'), item(239, 635, '100 Main St, Bloomingdale, 31302')],
      [item(36, 620, 'Taylor Brooks, Mayor Pro Tem'), item(306, 620, '”')],
      [item(36, 595, 'City Administrator')],
      [item(36, 580, 'Charles Akridge')],
    ];
    const kingsland2026: PdfLine[] = [
      [item(250, 740, 'Kingsland')],
      [item(240, 725, '(Camden County)')],
      [item(48, 680, 'NEXT ELECTION: November 2026')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Outgoing Person'), item(239, 635, '200 Main St')],
    ];
    const rows = parseGaCoastalRegionalDirectoryPdf(
      [bloomingdale2027, kingsland2026],
      makeCtx('ga-coastal-rc-regional-directory', 'GA', 'Chatham'),
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Bloomingdale', 'Mayor', null, 'Jordan Ellis'],
      ['Bloomingdale', 'City Council', 'Mayor Pro Tem', 'Taylor Brooks'],
    ]);
  });

  it('parses GA Washington, AR Crawford/Ashley, MS Rankin, and LA Jackson cleanly', () => {
    const washRows = parseGaWashingtonMunicipalities(
      `<div class="listItemsRow"><div><span>City of Davisboro</span><br>Morgan E. Brooks, Mayor<br>100 Main St</div></div>`,
      makeCtx('ga-washington-municipalities', 'GA', 'Washington', '2027-01-05'),
    );
    expect(washRows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Davisboro', 'Morgan E. Brooks'],
    ]);

    const crawfordHtml = `
      <h2>Municipalities</h2>
      <p>Mayors Serve 4-Year Terms and Their Next Election Year Is 2026</p>
      <p>City Clerks, Recorders, and Treasurers Serve 4-Year Terms and Their Next Election Year Is 2028</p>
      <h6>Alma</h6>
      <p>Mayor: Jimmy Fincher</p>
      <p>City Clerk: Amy Nelson</p>
      <h2>School Districts</h2>
      <h6>Van Buren School District</h6>
      <p>Zone 1: Christy Mayo (2026)</p>
      <p>Zone 3: Jacob Howell (2028)</p>
    `;
    const crawfordRows = parseArCrawfordLocalDirectory(
      crawfordHtml,
      makeCtx('ar-crawford-local-directory', 'AR', 'Crawford'),
    );
    expect(crawfordRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Alma', 'City Clerk', 'Amy Nelson'],
      ['Van Buren School District', 'School Board', 'Jacob Howell'],
    ]);

    const ashleyRows = parseArAshleyMunicipalities(
      `<main>Crossett Mayor Casey Parker Crossett City Hall 100 Main St City Aldermen Ward 1 Position 1 – A.B. Morgan Clerk/Treasurer – Jordan Ellis City Attorney – Robin Carter Crossett History:</main>`,
      makeCtx('ar-ashley-municipalities', 'AR', 'Ashley', '2027-01-05'),
    );
    expect(ashleyRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Mayor', 'Casey Parker'],
      ['City Council', 'A.B. Morgan'],
      ['Clerk/Treasurer', 'Jordan Ellis'],
    ]);

    const rankinRows = parseMsRankinLocalDirectory(
      `<table><tr><td><p><strong>Supervisors</strong><br />1 &ndash; Sid Scarbrough</p><p><strong>Justice Court Judges</strong><br />3 &ndash; Special Election Nov 2025<br />4 &ndash; Whitney M. Adams</p></td></tr></table>`,
      makeCtx('ms-rankin-local-directory', 'MS', 'Rankin'),
    );
    expect(rankinRows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Board of Supervisors', 'District 1', 'Sid Scarbrough'],
      ['Justice Court Judge', 'District 4', 'Whitney M. Adams'],
    ]);

    const jacksonRows = parseLaJacksonMunicipalities(
      `<p>Chatham, Town of Mayor: Honorable Gregory Harris</p><p>East Hodge, Village of Mayor: Honorable Harry Mims</p>`,
      makeCtx('la-jackson-municipalities', 'LA', 'Jackson', '2027-01-05'),
    );
    expect(jacksonRows.map((r) => [r.unit.kind, r.unit.name, r.holder?.full])).toEqual([
      ['town', 'Chatham', 'Gregory Harris'],
      ['village', 'East Hodge', 'Harry Mims'],
    ]);
  });
});

describe('Kentucky and Tennessee South directory parsers', () => {
  it('parses KY Boone (term filter), Pennyrile, Hopkins, and Big Sandy (excluding appointed Treasurer)', () => {
    const boonePage: PdfLine[] = [
      [
        item(20, 550, 'BOONE COUNTY SCHOOL BOARD DIVISION 1'),
        item(196, 550, 'Carolyn Hankins Wolfe'),
        item(734, 550, '2028'),
      ],
      [
        item(20, 535, 'FLORENCE MAYOR'),
        item(196, 535, 'Julie Metzger Aubuchon'),
        item(734, 535, '2026'),
      ],
      [
        item(20, 520, 'UNION CITY COMMISSIONER'),
        item(196, 520, 'John Mefford (appointed to fill vacancy)'),
        item(734, 520, '2028'),
      ],
    ];
    expect(
      parseKyBooneLocalDirectoryPdf(
        [boonePage],
        makeCtx('ky-boone-local-directory', 'KY', 'Boone'),
      ).map((r) => [r.seat, r.holder?.full]),
    ).toEqual([['Division 1', 'Carolyn Hankins Wolfe']]);

    const penSchoolPage2026: PdfLine[] = [
      [item(120, 760, '2026 Local Officials Directory')],
      [item(120, 740, 'SCHOOL DISTRICTS')],
      [item(23, 710, 'Caldwell County School District'), item(205, 710, 'Board Members')],
      [item(23, 695, 'Jeremy Roach'), item(207, 695, 'Jamie Bates (1)')],
    ];
    // Fault 5: 2026 book must NOT open on 2027-01-05 until the file itself carries 2027.
    expect(
      parseKyPennyrileRegionalDirectoryPdf(
        [penSchoolPage2026],
        makeCtx('ky-pennyrile-regional-directory', 'KY', 'Christian', '2027-01-05'),
      ),
    ).toEqual([]);

    const penSchoolPage: PdfLine[] = [
      [item(120, 760, '2027 Local Officials Directory')],
      [item(120, 740, 'SCHOOL DISTRICTS')],
      [item(23, 710, 'Caldwell County School District'), item(205, 710, 'Board Members')],
      [item(23, 695, 'Jeremy Roach'), item(207, 695, 'Jamie Bates (1)')],
    ];
    const penTriggCountyPage: PdfLine[] = [
      [item(120, 760, 'Trigg County')],
      [item(23, 730, 'County Officials')],
      [item(23, 710, 'County Judge/Executive'), item(160, 710, 'Morgan Carter')],
      [item(23, 680, 'Kentucky General Assembly')],
      [item(23, 665, 'State Representative'), item(160, 665, 'Governor Sample Person')],
    ];
    const penCadizPage: PdfLine[] = [
      [item(120, 760, 'City of Cadiz')],
      [item(23, 710, 'City Council')],
      [item(23, 695, 'Jordan Ellis')],
      [item(23, 660, 'Kentucky General Assembly')],
      [item(23, 645, 'Governor Sample Person')],
    ];
    const penRows = parseKyPennyrileRegionalDirectoryPdf(
      [penSchoolPage, penTriggCountyPage, penCadizPage],
      makeCtx('ky-pennyrile-regional-directory', 'KY', 'Christian', '2027-01-05'),
    );
    expect(penRows.map((r) => [r.unit.county, r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Caldwell', 'Caldwell County School District', 'District 1', 'Jamie Bates'],
      ['Trigg', 'Trigg County', null, 'Morgan Carter'],
      ['Trigg', 'Cadiz', null, 'Jordan Ellis'],
    ]);
    // Fault 1: every row emitted via pushCleanRow carries directory and quote.
    expect(
      penRows.every((r) => r.directory === 'ky-pennyrile-regional-directory' && r.quote.length > 0),
    ).toBe(true);

    expect(
      parseKyHopkinsCityMayors(
        `<h2>Mortons Gap</h2><p><strong>The Honorable Jordan Ellis</strong><br>100 Main St</p>`,
        makeCtx('ky-hopkins-city-mayors', 'KY', 'Hopkins', '2027-01-05'),
      ).map((r) => [r.unit.name, r.holder?.full]),
    ).toEqual([['Mortons Gap', 'Jordan Ellis']]);

    const pikeRows = parseKyBigSandyCountyDirectory(
      `<table aria-label="Pike County Directory">
        <tr><th>Title</th><th>Name</th><th>Phone</th></tr>
        <tr><td>County Judge/Executive</td><td>Morgan Carter</td><td>(555) 555-0147</td></tr>
        <tr><td>County Treasurer</td><td>Taylor Brooks</td><td>(555) 555-0147</td></tr>
      </table>`,
      makeCtx('ky-pike-local-directory', 'KY', 'Pike', '2027-01-05'),
    );
    expect(pikeRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Judge/Executive', 'Morgan Carter'],
    ]);
  });

  it('handles TN Sullivan concatenations, Dyer footer stop, Crockett stale Bells skip, Van Buren mayor dedup, and Unicoi 2026 filter', () => {
    const sulRows = parseTnSullivanLocalDirectory(
      `<body>
        SULLIVAN COUNTY (TERM FOR ALL OFFICES EXCEPT ASSESSOR EXPIRE 2030)<br>
        ZANE VANOVER (Rep) - MAYOR<br>
        KINGSPORT<br>
        ERIC C. JOHNSON - ALDERMAN (TERM EXPIRES 2030)CAROL ANN KEITH - ALDERMAN (TERM EXPIRES 2028)<br>
      </body>`,
      makeCtx('tn-sullivan-local-directory', 'TN', 'Sullivan'),
    );
    expect(sulRows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Sullivan County', 'Zane Vanover'],
      ['Kingsport', 'Eric C. Johnson'],
      ['Kingsport', 'Carol Ann Keith'],
    ]);

    const dyerRows = parseTnDyerLocalDirectory(
      `<div>
        <div class="flex-element"><p>Dyer County Elected Officials</p></div>
        <div class="flex-element"><table><tr><th>Office</th><th>Name</th><th>Term Ends</th></tr>
          <tr><td>Mayor</td><td>Eric Maupin</td><td>8/20/30</td></tr>
          <tr><td>Clerk and Master</td><td>Appointed Person</td><td>Appointed</td></tr>
        </table></div>
        <div class="flex-element"><p>Welcome! Pastor Wright</p></div>
        <div class="flex-element"><table><tr><td>Pastor</td><td>Pastor Wright</td><td>8/2030</td></tr></table></div>
      </div>`,
      makeCtx('tn-dyer-local-directory', 'TN', 'Dyer'),
    );
    expect(dyerRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Mayor', 'Eric Maupin'],
    ]);

    const crockettCityRows = parseTnCrockettCities(
      `<h2>Friendship</h2><table><tr><th>Position</th><th>Name</th></tr><tr><td>Mayor</td><td>CASEY BURNETT</td></tr></table>
       <p>Bells</p><table><tr><th>Position</th><th>Name</th></tr><tr><td>Mayor</td><td>Joe E Williams</td></tr></table>
       <h2>Bells</h2><table><tr><th>Position</th><th>Name</th></tr><tr><td>Mayor</td><td>ERIC JORDAN</td></tr></table>`,
      makeCtx('tn-crockett-cities-directory', 'TN', 'Crockett'),
    );
    expect(crockettCityRows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Friendship', 'Casey Burnett'],
      ['Bells', 'Eric Jordan'],
    ]);

    const crockettBoeRows = parseTnCrockettSchoolBoards(
      `<table><tr><td>Board Members Name</td><td>District #</td></tr><tr><td>Jasper Taylor</td><td>At-Large</td></tr></table>`,
      makeCtx('tn-crockett-school-boards', 'TN', 'Crockett'),
    );
    expect(crockettBoeRows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['At-Large', 'Jasper Taylor'],
    ]);

    const vanBurenRows = parseTnVanBurenLocalDirectory(
      `<body>
        <p>County Mayor</p><p>Barry Austin, County Mayor</p>
        <table><tr><td><p><strong>District 1</strong></p><p>Benjamin Grissom</p></td><td><p><strong>District 3</strong></p><p>Barry Austin</p></td></tr></table>
      </body>`,
      makeCtx('tn-van-buren-local-directory', 'TN', 'Van Buren'),
    );
    expect(vanBurenRows.map((r) => [r.unit.kind, r.officeTitle, r.holder?.full])).toEqual([
      ['county', 'County Mayor', 'Barry Austin'],
      ['school_district', 'Board of Education', 'Benjamin Grissom'],
    ]);

    const unicoiPage: PdfLine[] = [
      [
        item(39, 700, 'GARLAND "BUBBA"'),
        item(169, 700, 'EVELY'),
        item(264, 700, 'COUNTY MAYOR'),
        item(504, 700, '2022-2026'),
      ],
      [
        item(39, 680, 'MITCH'),
        item(169, 680, 'MANUEL'),
        item(264, 680, 'GENERAL SESSIONS JUDGE'),
        item(504, 680, '2022-2030'),
      ],
    ];
    expect(
      parseTnUnicoiLocalDirectoryPdf(
        [unicoiPage],
        makeCtx('tn-unicoi-local-directory', 'TN', 'Unicoi'),
      ).map((r) => [r.officeTitle, r.holder?.full]),
    ).toEqual([['General Sessions Judge', 'Mitch Manuel']]);

    const wpRows = parseTnWpCardDirectory(
      `<h3>Wilson County Officials</h3>
       <h3>Jim Goodall - County Clerk</h3><div>Term: 2022-2026</div>
       <h3>Robert Bryan - Sheriff</h3><div>Term: 2026-2030</div>`,
      makeCtx('tn-wilson-local-directory', 'TN', 'Wilson'),
    );
    expect(wpRows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'Robert Bryan'],
    ]);

    const tiptonPage: PdfLine[] = [
      [
        item(8, 700, 'COUNTY EXECUTIVE'),
        item(214, 700, 'BILLY DAUGHERTY'),
        item(420, 700, '4 YEAR TERM'),
      ],
      [item(214, 685, '58 WINDWARD PL'), item(420, 685, 'RUNS AGAIN 2030')],
      [item(8, 660, 'CLERK AND MASTER'), item(214, 660, 'GINA SMITH'), item(420, 660, 'APPOINTED')],
    ];
    expect(
      parseTnTiptonLocalDirectoryPdf(
        [tiptonPage],
        makeCtx('tn-tipton-local-directory', 'TN', 'Tipton'),
      ).map((r) => [r.officeTitle, r.holder?.full]),
    ).toEqual([['County Mayor', 'Billy Daugherty']]);

    const scottBoeRows = parseTnScottSchoolBoard(
      `<p>Board of Education</p><p>(4 year terms; next election: August 2030)</p><p>Rhonda Marlow Davis, 1st District (Fairview Elementary)</p>`,
      makeCtx('tn-scott-school-board', 'TN', 'Scott'),
    );
    expect(scottBoeRows.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['District 1', 'Rhonda Marlow Davis', '2030-08-31'],
    ]);

    // Scott County TN sister town pages (Huntsville, Oneida, Winfield — undated) and Oneida SSD
    // (excludes Superintendent standing above the school board).
    const townHtml = `
      <h2>Town of Huntsville</h2>
      <h3>Mayor</h3>
      <p>Alex Sample</p>
      <p>123 Main St, Huntsville, TN 37756 (423) 555-0101</p>
      <h3>Board of Aldermen</h3>
      <p>Morgan Example - Vice Mayor</p>
      <p>Casey Fiction</p>
      <p>Jordan Mock</p>
      <p>Taylor Test</p>
      <h3>Town Recorder</h3>
      <p>Pat Clerk</p>
    `;
    const huntsvilleRows = parseTnScottTownDirectory(
      townHtml,
      makeCtx('tn-scott-town-of-huntsville', 'TN', 'Scott'),
      'Huntsville',
    );
    expect(
      huntsvilleRows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.role,
        r.termEnd,
      ]),
    ).toEqual([
      ['Huntsville', 'town', 'Mayor', 'Alex Sample', 'Mayor', null],
      ['Huntsville', 'town', 'Board of Aldermen', 'Morgan Example', 'Vice Mayor', null],
      ['Huntsville', 'town', 'Board of Aldermen', 'Casey Fiction', null, null],
      ['Huntsville', 'town', 'Board of Aldermen', 'Jordan Mock', null, null],
      ['Huntsville', 'town', 'Board of Aldermen', 'Taylor Test', null, null],
    ]);
    expect(JSON.stringify(huntsvilleRows)).not.toMatch(/Pat Clerk|123 Main|555-0101/i);

    const oneidaSsdHtml = `
      <h2>Oneida Special School District</h2>
      <h3>Superintendent</h3>
      <p>Dr. Robin Superintendent</p>
      <h3>Board of Education</h3>
      <p>(4 year terms; next election: August 2028)</p>
      <p>Drew Example, Chairman</p>
      <p>Quinn Fiction, Vice Chairman</p>
      <p>Avery Sample</p>
      <p>Riley Mock</p>
      <p>Jamie Test</p>
      <p>Sam Member</p>
    `;
    const oneidaSsdRows = parseTnScottOneidaSchoolBoard(
      oneidaSsdHtml,
      makeCtx('tn-scott-oneida-special-school-district', 'TN', 'Scott'),
    );
    expect(
      oneidaSsdRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.termEnd]),
    ).toEqual([
      [
        'Oneida Special School District',
        'Board of Education',
        'Drew Example',
        'Chairman',
        '2028-08-31',
      ],
      [
        'Oneida Special School District',
        'Board of Education',
        'Quinn Fiction',
        'Vice Chairman',
        '2028-08-31',
      ],
      ['Oneida Special School District', 'Board of Education', 'Avery Sample', null, '2028-08-31'],
      ['Oneida Special School District', 'Board of Education', 'Riley Mock', null, '2028-08-31'],
      ['Oneida Special School District', 'Board of Education', 'Jamie Test', null, '2028-08-31'],
      ['Oneida Special School District', 'Board of Education', 'Sam Member', null, '2028-08-31'],
    ]);
    expect(JSON.stringify(oneidaSsdRows)).not.toContain('Superintendent');
  });

  it('keeps Coastal GA Rocky Ford, Midway, and Port Wentworth while still holding Kingsland 2026', () => {
    const rockyFordNa: PdfLine[] = [
      [item(250, 740, 'Rocky Ford')],
      [item(240, 725, '(Screven County)')],
      [item(48, 680, 'NEXT ELECTION: N/A')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Alice Mercer'), item(239, 635, '123 Main St, Rocky Ford, 30455')],
      [item(36, 620, 'Bob Carter'), item(239, 620, '123 Main St')],
    ];
    const midway2025: PdfLine[] = [
      [item(250, 740, 'Midway')],
      [item(240, 725, '(Liberty County)')],
      [item(48, 680, 'NEXT ELECTION: November 2025')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Clara Vance'), item(239, 635, '123 Main St')],
      [item(36, 620, 'David Ortiz'), item(239, 620, '123 Main St')],
    ];
    const portWentworth2025: PdfLine[] = [
      [item(250, 740, 'Port Wentworth')],
      [item(240, 725, '(Chatham County)')],
      [item(48, 680, 'NEXT ELECTION: November 2025')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Evelyn Harper'), item(239, 635, '123 Main St')],
      [item(36, 620, 'Frank Miller'), item(239, 620, '123 Main St')],
    ];
    const kingsland2026: PdfLine[] = [
      [item(250, 740, 'Kingsland')],
      [item(240, 725, '(Camden County)')],
      [item(48, 680, 'NEXT ELECTION: November 2026')],
      [item(36, 650, 'Council'), item(243, 650, 'Business Mailing Address')],
      [item(36, 635, 'Mayor Outgoing Person'), item(239, 635, '123 Main St')],
    ];

    const rows = parseGaCoastalRegionalDirectoryPdf(
      [rockyFordNa, midway2025, portWentworth2025, kingsland2026],
      makeCtx('ga-coastal-rc-regional-directory', 'GA', 'Chatham', '2026-12-29'),
    );
    expect(rows.map((r) => [r.unit.name, r.unit.county, r.officeTitle, r.holder?.full])).toEqual([
      ['Rocky Ford', 'Screven', 'Mayor', 'Alice Mercer'],
      ['Rocky Ford', 'Screven', 'City Council', 'Bob Carter'],
      ['Midway', 'Liberty', 'Mayor', 'Clara Vance'],
      ['Midway', 'Liberty', 'City Council', 'David Ortiz'],
      ['Port Wentworth', 'Chatham', 'Mayor', 'Evelyn Harper'],
      ['Port Wentworth', 'Chatham', 'City Council', 'Frank Miller'],
    ]);
  });

  it('parses Southwest Georgia Regional Commission 43-city directory, disambiguates cities vs counties, handles pages 48-49 and Climax without mayor, and excludes staff/PII', () => {
    expect(GA_SWGA_MUNICIPALITIES).toHaveLength(43);
    expect(GA_SWGA_MUNICIPALITIES.filter((m) => m.hasMayor)).toHaveLength(42);
    expect(GA_SWGA_MUNICIPALITIES.find((m) => m.city === 'Climax')?.hasMayor).toBe(false);
    expect(GA_SWGA_MUNICIPALITIES.find((m) => m.city === 'Colquitt')?.county).toBe('Miller');

    // Colquitt County commission page MUST NOT be misread as Colquitt city (Miller County)!
    const colquittCountyPage: PdfLine[] = [
      [item(40, 740, 'Colquitt County')],
      [item(40, 720, 'Board of Commissioners')],
      [item(40, 700, 'Commissioner: County Person')],
    ];
    // City of Colquitt (Miller County)
    const colquittCityPage: PdfLine[] = [
      [item(40, 740, 'City of Colquitt')],
      [item(40, 725, 'Miller County')],
      [item(40, 700, 'Mayor: Alice Mercer')],
      [item(40, 685, 'Council Member: Bob Carter')],
      [item(40, 670, 'City Clerk: Staff Person')],
      [item(40, 655, 'City Manager: Manager Person')],
      [item(40, 640, 'Phone: 555-0100')],
      [item(40, 625, 'Email: clerk@example.invalid')],
    ];
    // Page 48 reversed order: Seminole County above City of Donalsonville
    const donalsonvillePage: PdfLine[] = [
      [item(40, 740, 'Seminole County')],
      [item(40, 725, 'City of Donalsonville')],
      [item(40, 700, 'Mayor: Clara Vance')],
      [item(40, 685, 'Mayor Pro Tem: David Ortiz')],
      [item(40, 670, 'Council Member: Evelyn Harper')],
    ];
    // Climax (Decatur County): has NO mayor
    const climaxPage: PdfLine[] = [
      [item(40, 740, 'City of Climax')],
      [item(40, 725, 'Decatur County')],
      [item(40, 700, 'Mayor: Should Not Emit')],
      [item(40, 685, 'Council Member: Frank Miller')],
      [item(40, 670, 'Council Member: Vacant')],
    ];

    const rows = parseGaSwgaRegionalDirectoryPdf(
      [colquittCountyPage, colquittCityPage, donalsonvillePage, climaxPage],
      makeCtx('ga-swga-rc-regional-directory', 'GA', 'Mitchell', '2026-12-29'),
    );
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.every((r) => r.sourceUrl === GA_SWGA_SHORT_URL)).toBe(true);
    expect(
      rows.map((r) => [r.unit.name, r.unit.county, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['Colquitt', 'Miller', 'Mayor', null, 'Alice Mercer'],
      ['Donalsonville', 'Seminole', 'Mayor', null, 'Clara Vance'],
    ]);
  });

  it('parses Carroll County 2025 qualified candidates list emitting strictly single-candidate unopposed seats', () => {
    const carrollPage: PdfLine[] = [
      [item(40, 750, 'Carroll County Qualified Candidates - November 4, 2025')],
      [item(40, 730, 'City of Bowdon')],
      [item(40, 715, 'City Council Ward 4')],
      [item(40, 700, 'Alice Mercer (Incumbent)')],
      [item(40, 685, 'City Council Ward 2')],
      [item(40, 670, 'Contested Candidate One')],
      [item(40, 655, 'Contested Candidate Two')],
      [item(40, 635, 'City of Carrollton')],
      [item(40, 620, 'City Council Ward 2')],
      [item(40, 605, 'Bob Carter')],
      [item(40, 590, 'Carrollton City School Board Ward 1')],
      [item(40, 575, 'Clara Vance')],
      [item(40, 555, 'City of Temple')],
      [item(40, 540, 'Mayor: David Ortiz')],
      [item(40, 525, 'City Council Ward 1: Evelyn Harper')],
      [item(40, 510, 'City Council Ward 2: Frank Miller')],
    ];
    const rows = parseGaCarrollQualifiedCandidatesPdf(
      [carrollPage],
      makeCtx('ga-carroll-unopposed-2025', 'GA', 'Carroll', '2026-12-29'),
    );
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['city', 'Bowdon', 'City Council', 'Ward 4', 'Alice Mercer'],
      ['city', 'Carrollton', 'City Council', 'Ward 2', 'Bob Carter'],
      [
        'school_district',
        'Carrollton City School District',
        'Board of Education',
        'Ward 1',
        'Clara Vance',
      ],
      ['city', 'Temple', 'Mayor', null, 'David Ortiz'],
      ['city', 'Temple', 'City Council', 'Ward 1', 'Evelyn Harper'],
      ['city', 'Temple', 'City Council', 'Ward 2', 'Frank Miller'],
    ]);
    expect(rows.some((r) => r.holder?.full.includes('Contested'))).toBe(false);
  });

  it('parses all 6 Georgia cancelled-election notices and excludes signing clerks and superintendents', () => {
    expect(GA_CANCELLED_ELECTION_NOTICES).toHaveLength(6);

    const centervilleText = `
      NOTICE OF ELECTION CANCELLATION
      City of Centerville - November 4, 2025
      Mayor: Alice Mercer
      Council Post 1: Bob Carter
      Council Post 2: Clara Vance
      Witness my hand this 26th day of August, 2025.
      David Signer, Election Superintendent
      Evelyn Clerk, City Clerk
    `;
    const centervilleSpec = GA_CANCELLED_ELECTION_NOTICES[1];
    expect(centervilleSpec).toBeDefined();
    if (!centervilleSpec) return;
    const centervilleRows = parseGaCancelledElectionNoticeText(
      centervilleText,
      centervilleSpec,
      '2026-12-29',
    );
    expect(
      centervilleRows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['Centerville', 'Mayor', null, 'Alice Mercer'],
      ['Centerville', 'City Council', 'Post 1', 'Bob Carter'],
      ['Centerville', 'City Council', 'Post 2', 'Clara Vance'],
    ]);

    const perryText = `
      NOTICE OF ELECTION CANCELLATION
      Frank Miller is hereby deemed elected to the office of City Council, District 2, Post 2.
      Submitted by:
      Grace Officer, Municipal Election Superintendent
    `;
    const perrySpec = GA_CANCELLED_ELECTION_NOTICES[5];
    expect(perrySpec).toBeDefined();
    if (!perrySpec) return;
    const perryRows = parseGaCancelledElectionNoticeText(perryText, perrySpec, '2026-12-29');
    expect(perryRows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Perry', 'City Council', 'District 2 Post 2', 'Frank Miller'],
    ]);
    expect(perryRows.some((r) => r.holder?.full.includes('Officer'))).toBe(false);
  });

  it('enables the three Scott County TN town pages in YAML, strips Google Sites chrome and inline phones, preserves Jr suffixes, and attaches Seat #1-#4', async () => {
    const { loadCountyLocalDirectories } = await import('../../lib/data-files.ts');
    const entries = await loadCountyLocalDirectories();
    for (const id of [
      'tn-scott-town-of-huntsville',
      'tn-scott-town-of-oneida',
      'tn-scott-town-of-winfield',
    ]) {
      const entry = entries.find((e) => e.directory === id);
      expect(entry, id).toBeDefined();
      expect(entry?.enabled, id).not.toBe(false);
    }

    const noisyHtml = `
      <nav><ul><li>Mayor Nav Ignored</li><li>Board of Aldermen</li></ul></nav>
      <h2>Town of Oneida</h2>
      <h3>Board of Aldermen</h3>
      <p>Mayor Jordan Example</p>
      <p>Oneida Municipal Building</p>
      <p>Scott Office Building</p>
      <p>Casey Sample 423-555-0102</p>
      <p>Riley Fiction (423) 555-0103</p>
      <footer>
        <p>Google Sites</p>
        <p>Report abuse</p>
        <p>Page details</p>
      </footer>
    `;
    const rows = parseTnScottTownDirectory(
      noisyHtml,
      makeCtx('tn-scott-town-of-oneida', 'TN', 'Scott'),
      'Oneida',
    );
    expect(rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Mayor', 'Jordan Example', 'Mayor'],
      ['Board of Aldermen', 'Casey Sample', null],
      ['Board of Aldermen', 'Riley Fiction', null],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(
      /Google Sites|Report abuse|Building|Nav Ignored|555-0102|555-0103/iu,
    );

    const winfieldHtml = `
      <p>TOWN OF WINFIELD</p>
      <p>Mayor Avery Sample, Jr</p>
      <p>Alderman</p>
      <p>Seat #1</p>
      <p>Alex Example</p>
      <p>Seat #2</p>
      <p>Morgan Fiction</p>
      <p>Seat #3</p>
      <p>Taylor Mock</p>
      <p>Seat #4</p>
      <p>Robin Test</p>
      <p>100 Pine Street</p>
      <p>Winfield, TN 37892</p>
      <p>(423) 555-0199</p>
    `;
    const winfieldRows = parseTnScottTownDirectory(
      winfieldHtml,
      makeCtx('tn-scott-town-of-winfield', 'TN', 'Scott'),
      'Winfield',
    );
    expect(winfieldRows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role])).toEqual([
      ['Mayor', null, 'Avery Sample, Jr', 'Mayor'],
      ['Board of Aldermen', 'Seat 1', 'Alex Example', null],
      ['Board of Aldermen', 'Seat 2', 'Morgan Fiction', null],
      ['Board of Aldermen', 'Seat 3', 'Taylor Mock', null],
      ['Board of Aldermen', 'Seat 4', 'Robin Test', null],
    ]);
    expect(JSON.stringify(winfieldRows)).not.toMatch(/100 Pine|37892|555-0199/iu);
  });
});

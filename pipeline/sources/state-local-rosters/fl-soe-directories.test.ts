import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  extractDocxParagraphs,
  isFlTermExpired,
  normalizeFlSeatLabel,
  parseBradfordCitiesHtml,
  parseBrevardSpecialDistrictsHtml,
  parseBrowardLeaguePdf,
  parseCitrusPdf,
  parseDixieOfficialsHtml,
  parseEscambiaOfficialsHtml,
  parseFlPerson,
  parseFlPhotoCardPageHtml,
  parseFlSchoolBoardHtml,
  parseFlTermEnd,
  parseFranklinCitiesHtml,
  parseGadsdenAllHtml,
  parseGadsdenCityPdf,
  parseGilchristCitiesHtml,
  parseGilchristLocalHtml,
  parseHendryCityDocx,
  parseHendryCountyDocx,
  parseHendrySpecialDistrictsDocx,
  parseHighlandsCitiesHtml,
  parseHighlandsSchoolHtml,
  parseIndianRiverPdf,
  parseLakeButlerOfficialsHtml,
  parseMadisonCityHtml,
  parseManateeOfficialsHtml,
  parseOrangeOfficialsHtml,
  parsePalmBeachLeagueHtml,
  parsePutnamHtml,
  parseSeminoleOfficialsHtml,
  parseVolusiaCountyHtml,
  parseVolusiaMunicipalHtml,
  readFlSoeDirectory,
  type FlParseContext,
} from './fl-soe-directories.ts';
import { rowCarriesContact } from './types.ts';

function mkCtx(
  directory: string,
  county: string,
  sourceUrl = 'https://example.fl.gov/officials',
  readOn = '2026-12-27',
): FlParseContext {
  return { directory, county, sourceUrl, readOn };
}

function pdfLine(...items: readonly (readonly [number, string])[]): PdfLine {
  return items.map(([x, str]) => ({ x, y: 100, str, width: str.length * 5 }));
}

function s(val: string | null | undefined): string {
  return val ?? 'null';
}

/** Builds a minimal valid `.docx` ZIP buffer holding `word/document.xml` for unit tests. */
function makeMinimalDocx(paragraphs: readonly string[]): Uint8Array {
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') +
    '</w:body></w:document>';
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const rawBuf = Buffer.from(xml, 'utf8');
  const compBuf = deflateRawSync(rawBuf);

  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(compBuf.length, 18);
  localHeader.writeUInt32LE(rawBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + compBuf.length;
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(compBuf.length, 20);
  cdHeader.writeUInt32LE(rawBuf.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);
  nameBuf.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return new Uint8Array(Buffer.concat([localHeader, compBuf, cdHeader, eocd]));
}

describe('FL SOE helpers and guards', () => {
  it('normalizes Roman numerals and ordinal words to canonical seat labels', () => {
    expect(normalizeFlSeatLabel('District I')).toBe('District 1');
    expect(normalizeFlSeatLabel('District IV')).toBe('District 4');
    expect(normalizeFlSeatLabel('First District')).toBe('District 1');
    expect(normalizeFlSeatLabel('Fifth District')).toBe('District 5');
    expect(normalizeFlSeatLabel('Board Members District #2 – Precincts 2 & 8')).toBe('District 2');
    expect(normalizeFlSeatLabel('Dist. 3')).toBe('District 3');
  });

  it('rejects menu words, staff titles, addresses, and placeholders as person names', () => {
    expect(parseFlPerson('Skip to Content')).toBeNull();
    expect(parseFlPerson('Administrative Officials')).toBeNull();
    expect(parseFlPerson('Clerk Commissioner')).toBeNull();
    expect(parseFlPerson('Location')).toBeNull();
    expect(parseFlPerson('Vacant')).toBeNull();
    expect(parseFlPerson('123 Main Street')).toBeNull();
    expect(parseFlPerson('alice@example.invalid')).toBeNull();
    expect(parseFlPerson('JANE DOE')?.full).toBe('Jane Doe');
    expect(parseFlPerson('Dr. Robert L. Reese')?.full).toBe('Robert L. Reese');
  });

  it('enforces term-end expiration accurately across full dates, month-years, and bare years', () => {
    expect(parseFlTermEnd('Four-Year Term Expires: November 2025')).toBe('2025-11');
    expect(parseFlTermEnd('Term expires 11/2028')).toBe('2028-11');
    expect(parseFlTermEnd('Current Term Ends: January 2, 2027')).toBe('2027-01-02');
    expect(parseFlTermEnd('Term 2024-2028')).toBe('2028');
    expect(parseFlTermEnd('Retention Election: 2026')).toBe('2026');

    expect(isFlTermExpired('2025-11', '2026-12-27')).toBe(true);
    expect(isFlTermExpired('2024', '2026-12-27')).toBe(true);
    expect(isFlTermExpired('2026-11', '2026-12-27')).toBe(false);
    expect(isFlTermExpired('2026', '2026-12-27')).toBe(false);
    expect(isFlTermExpired('2027-01-02', '2026-12-27')).toBe(false);
    expect(isFlTermExpired('2027-01-02', '2028-01-03')).toBe(true);
    expect(isFlTermExpired('2027-01', '2026-12-27')).toBe(false);
    expect(isFlTermExpired('2028', '2026-12-27')).toBe(false);
  });
});

describe('FL county and league directory parsers', () => {
  it('Palm Beach League: stops at Administrative Officials & Staff and rejects menu words', () => {
    const html = `
      <div>Jump To: A B C</div>
      <h3>City of Atlantis</h3>
      <table>
        <tr><td>Elected &amp; Appointed Officials</td></tr>
        <tr><td>Mayor</td><td>Keller Lanahan</td></tr>
        <tr><td>Vice Mayor</td><td>Guy Motzer</td></tr>
        <tr><td>Councilor</td><td>Michael LaCoursiere</td></tr>
        <tr><td>Administrative Officials &amp; Staff</td></tr>
        <tr><td>City Manager</td><td>Brian Moree, M.P.A.</td></tr>
        <tr><td>City Clerk</td><td>Kristen Puhalainen, CMC</td></tr>
      </table>
      <h3>Town of Juno Beach</h3>
      <table>
        <tr><td>Elected &amp; Appointed Officials</td></tr>
        <tr><td>Mayor</td><td>Peggy Wheeler</td></tr>
        <tr><td>Administrative Officials &amp; Staff</td></tr>
        <tr><td>Town Manager</td><td>David Dyess</td></tr>
      </table>
    `;
    const rows = parsePalmBeachLeagueHtml(html, mkCtx('fl-palm-beach-league-cities', 'Palm Beach'));
    expect(rows.map((r) => `${r.unit.name}|${s(r.officeTitle)}|${r.holder?.full ?? ''}`)).toEqual([
      'City of Atlantis|Mayor|Keller Lanahan',
      'City of Atlantis|Vice Mayor|Guy Motzer',
      'City of Atlantis|Councilor|Michael LaCoursiere',
      'Town of Juno Beach|Mayor|Peggy Wheeler',
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Broward League PDF: parses only left column of Municipal Members and skips Past Presidents/Staff', () => {
    const pages: PdfLine[][] = [
      [pdfLine([36, 'PAST PRESIDENTS']), pdfLine([36, 'Alice Former'])],
      [pdfLine([170, 'BROWARD LEAGUE OF CITIES']), pdfLine([170, 'MUNICIPAL MEMBERS'])],
      [
        pdfLine([173, 'COCONUT CREEK']),
        pdfLine([34, 'MAYOR'], [249, 'City Manager Jordan Lee .......... 555.555.0120']),
        pdfLine([34, 'Alex Carter - District A'], [249, 'City Clerk Pat Morgan']),
        pdfLine([34, 'Click here to email Alex Carter']),
        pdfLine([34, 'COMMISSIONERS']),
        pdfLine([34, 'Dana Brooks - District C']),
        pdfLine([34, 'CLERK COMMISSIONER']),
        pdfLine([34, 'Taylor Reed']),
      ],
      [pdfLine([170, 'BROWARD COUNTY']), pdfLine([34, 'MAYOR']), pdfLine([34, 'County Mayor'])],
    ];
    const rows = parseBrowardLeaguePdf(pages, mkCtx('fl-broward-league-cities', 'Broward'));
    expect(
      rows.map((r) => `${r.unit.name}|${s(r.officeTitle)}|${s(r.seat)}|${r.holder?.full ?? ''}`),
    ).toEqual([
      'City of Coconut Creek|Mayor|District A|Alex Carter',
      'City of Coconut Creek|Commissioner|District C|Dana Brooks',
      'City of Coconut Creek|Commissioner|null|Taylor Reed',
    ]);
  });

  it('Orange County: skips Bay Lake and Lake Buena Vista landowner boards', () => {
    const html = `
      <details><summary>Bay Lake</summary><ul class="oc-officials__list"><li class="oc-officials__record"><strong class="oc-officials__name">Land Owner</strong><span class="oc-officials__seat">Mayor</span></li></ul></details>
      <details><summary>Lake Buena Vista</summary><ul class="oc-officials__list"><li class="oc-officials__record"><strong class="oc-officials__name">Resort Rep</strong><span class="oc-officials__seat">Mayor</span></li></ul></details>
      <details><summary>Apopka</summary><ul class="oc-officials__list"><li class="oc-officials__record"><strong class="oc-officials__name">Nick Nesta</strong><span class="oc-officials__seat">Mayor</span><dl class="oc-officials__facts"><div><dt>Next election:</dt><dd>2030</dd></div></dl></li></ul></details>
      <details><summary>Soil &amp; Water</summary><div class="oc-officials__section"><ul class="oc-officials__list"><li class="oc-officials__record"><strong class="oc-officials__name">Quinnie Perez</strong><span class="oc-officials__seat">Supervisor · District 1</span><dl class="oc-officials__facts"><div><dt>Next election:</dt><dd>2030</dd></div></dl></li></ul></div></details>
    `;
    const rows = parseOrangeOfficialsHtml(html, mkCtx('fl-orange-local-directory', 'Orange'));
    expect(rows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'City of Apopka|Nick Nesta',
      'Orange Soil and Water Conservation District|Quinnie Perez',
    ]);
  });

  it('Volusia County: filters expired 2026 rows, separates CDDs from Soil, and stops at Appointed by', () => {
    const munHtml = `
      <h3><strong>The City of DeLand</strong></h3>
      <ul>
        <li><strong>Mayor - Chris Cloudman</strong><ul><li>Next Election: 2026</li></ul></li>
        <li><strong>Commissioner Seat 1 / Vice Mayor - Jessica Davis</strong><ul><li>Next Election: 2028</li></ul></li>
      </ul>
    `;
    const ctyHtml = `
      <h3><strong>West Volusia Hospital Authority</strong></h3>
      <ul><li><strong>Group A Seat 1</strong><br />Roger Accardi<br />Next Election: 2028</li></ul>
      <h3><strong>Indigo Community Development District</strong></h3>
      <ul><li><strong>Seat 2</strong><br />John McCarthy<br />Next Election: 2028</li></ul>
      <p><strong>Appointed by County Council</strong></p>
      <ul><li><strong>Seat 3</strong><br />Appointed Person<br />Next Election: 2028</li></ul>
    `;
    const munRows = parseVolusiaMunicipalHtml(
      munHtml,
      mkCtx('fl-volusia-local-directory', 'Volusia'),
    );
    const ctyRows = parseVolusiaCountyHtml(ctyHtml, mkCtx('fl-volusia-local-directory', 'Volusia'));
    expect(munRows).toHaveLength(2);
    expect(munRows[0]?.unit.name).toBe('City of DeLand');
    expect(munRows[0]?.officeTitle).toBe('Mayor');
    expect(munRows[0]?.termEnd).toBe('2026');
    expect(munRows[1]?.unit.name).toBe('City of DeLand');
    expect(munRows[1]?.officeTitle).toBe('Commissioner');
    expect(munRows[1]?.role).toBe('Vice Mayor');
    expect(ctyRows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'West Volusia Hospital Authority|Roger Accardi',
      'Indigo Community Development District|John McCarthy',
    ]);
  });

  it('Manatee County: filters expired Nov 2025/2026 city terms, strips inline Palmetto emails, and drops menu or no-term lines', () => {
    const html = `<main>
      <p>East Manatee Fire Rescue District</p>
      <p>Seat 1</p><p>Garry Lawson</p><p>Four-Year Term Expires: November 2028</p>
      <p>Unrelated Staffer</p>
      <p>City of Anna Maria</p>
      <p>City Clerk</p><p>LeAnne Addy</p>
      <p>Commissioners</p>
      <p>Charlie Salem</p><p>Two-Year Term Expires: November 2025</p>
      <p>City of Bradenton</p>
      <p>Mayor</p><p>Gene Brown</p><p>Four-Year Term Expires: November 2028</p>
      <p>City of Palmetto</p>
      <p>Ward 1</p><p>Alice Sample asample@palmetto.example.invalid</p><p>Four-Year Term Expires: November 2028</p>
      <p>Ward 2</p><p>Bob Synthetic - Email: bsynthetic@palmetto.example.invalid</p><p>Four-Year Term Expires: November 2028</p>
      <p>Sample Ballots</p>
      <p>Popular Links</p>
      <p>Other Office Person</p>
    </main>`;
    const rows = parseManateeOfficialsHtml(html, mkCtx('fl-manatee-local-directory', 'Manatee'));
    expect(
      rows.map((r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}|${s(r.termEnd)}`),
    ).toEqual([
      'East Manatee Fire Rescue District|Seat 1|Garry Lawson|2028-11',
      'City of Bradenton|null|Gene Brown|2028-11',
      'City of Palmetto|Ward 1|Alice Sample|2028-11',
      'City of Palmetto|Ward 2|Bob Synthetic|2028-11',
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Seminole, Escambia, and Putnam: skip vacant seats, appointed boards, and expired 2026 rows', () => {
    const semHtml = `<main>
      <h3>Seminole Soil and Water Conservation District</h3>
      <p>1 | Peggy Green</p><p>2 | Vacant</p>
      <h3>City of Sanford</h3>
      <p>Mayor | Christina Hollerbach</p><p>District 1 | Sheena Britton</p>
    </main>`;
    expect(
      parseSeminoleOfficialsHtml(semHtml, mkCtx('fl-seminole-local-directory', 'Seminole')).map(
        (r) => `${r.unit.name}|${r.holder?.full ?? ''}`,
      ),
    ).toEqual([
      'Seminole Soil and Water Conservation District|Peggy Green',
      'City of Sanford|Christina Hollerbach',
      'City of Sanford|Sheena Britton',
    ]);

    const escHtml = `<main>
      <h3>Emerald Coast Utilities Authority</h3>
      <p>District 1</p><p>Vicki Campbell (Republican)</p><p>Term expires 11/2028</p>
      <h3>Santa Rosa Island Authority</h3>
      <p>District 1</p><p>Appointed Member</p><p>Term expires 11/2028</p>
      <h3>Century Mayor and Town Council</h3>
      <p>Mayor</p><p>Clara Synthetic</p><p>Term expires 11/2028</p>
      <p>Seat 1</p><p>Derek Sample</p><p>Term expires 11/2028</p>
      <p>Sample Ballots</p>
      <p>Voter Turnout</p>
      <p>Trailing Person Without Term</p>
    </main>`;
    expect(
      parseEscambiaOfficialsHtml(escHtml, mkCtx('fl-escambia-local-directory', 'Escambia')).map(
        (r) => `${r.unit.name}|${s(r.officeTitle)}|${r.holder?.full ?? ''}|${s(r.party)}`,
      ),
    ).toEqual([
      'Emerald Coast Utilities Authority|Board Member|Vicki Campbell|Republican',
      'Town of Century|Mayor|Clara Synthetic|null',
      'Town of Century|Town Council Member|Derek Sample|null',
    ]);

    const putHtml = `
      <h2>City of Palatka Mayor/Commissioner</h2>
      <span class="rz-business-desc">Name: Robbi Correa Party: NP Term Length: 4 Next Election: 2026</span>
      <h2>City of Palatka Commissioner Group 1</h2>
      <span class="rz-business-desc">Name: Annie Henderson Davis Party: NP Term Length: 4 Next Election: 2028</span>
    `;
    expect(
      parsePutnamHtml(putHtml, mkCtx('fl-putnam-local-directory', 'Putnam')).map(
        (r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}`,
      ),
    ).toEqual([
      'City of Palatka|null|Robbi Correa',
      'City of Palatka|Group 1|Annie Henderson Davis',
    ]);
  });

  it('Gadsden PDF + HTML: strips home street addresses and skips appointed seats', () => {
    const pages: PdfLine[][] = [
      [
        pdfLine([22, 'TOWN OF HAVANA---2 Year Term']),
        pdfLine(
          [22, 'Group 1 Jamie Park (Appointed)--NPA'],
          [238, '2027---- 100 Main St, Havana, FL 32333'],
        ),
        pdfLine([22, 'Group 2 Morgan Ellis—R'], [238, '2027---- 123 Main St, Havana, FL 32333']),
      ],
    ];
    const pdfRows = parseGadsdenCityPdf(pages, mkCtx('fl-gadsden-local-directory', 'Gadsden'));
    expect(pdfRows).toHaveLength(1);
    const first = pdfRows[0];
    expect(first?.holder?.full).toBe('Morgan Ellis');
    expect(first !== undefined && !rowCarriesContact(first)).toBe(true);
    expect(first?.quote).not.toContain('Main St');

    const schRows = parseGadsdenAllHtml(
      '<main><p>SCHOOL BOARD MEMBER DISTRICT 1</p><p>Cathy Johnson (NON)</p></main>',
      mkCtx('fl-gadsden-local-directory', 'Gadsden'),
    );
    expect(schRows.map((r) => `${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Cathy Johnson',
    ]);
  });

  it('Indian River PDF: splits 4-column page 2, drops expired 2026 rows, and skips Sebastian Inlet', () => {
    const pages: PdfLine[][] = [
      [],
      [
        pdfLine([270, 'Indian River County Hospital District'], [522, 'FELLSMERE CITY COUNCIL']),
        pdfLine([270, 'Seat 1 – Allen Jones 2024-2028'], [522, 'Ben Baker 2025-2027']),
        pdfLine([270, 'Seat 2 – Michael Kint 2022-2026'], [522, 'Shayla Macias 2024-2026']),
        pdfLine([270, 'Seat 7 – Vacant 2024-2028']),
        pdfLine([270, 'Sebastian Inlet District']),
        pdfLine([270, 'District 1 – TJ Marshall 2024-2028']),
      ],
    ];
    const rows = parseIndianRiverPdf(
      pages,
      mkCtx('fl-indian-river-local-directory', 'Indian River'),
    );
    expect(rows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}|${s(r.termEnd)}`)).toEqual([
      'Indian River County Hospital District|Allen Jones|2028',
      'Indian River County Hospital District|Michael Kint|2026',
      'City of Fellsmere|Ben Baker|2027',
      'City of Fellsmere|Shayla Macias|2026',
    ]);

    // Pre-election edition guard (2026-08-31 < 2026-11-03): holds 2026 seats even before mid-Nov
    // expiry while keeping staggered 2027/2028 seats intact.
    const staleRows = parseIndianRiverPdf(pages, {
      ...mkCtx('fl-indian-river-local-directory', 'Indian River'),
      readOn: '2026-10-15',
      editionDate: '2026-08-31',
      lastElectionDate: '2026-11-03',
    });
    expect(staleRows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}|${s(r.termEnd)}`)).toEqual([
      'Indian River County Hospital District|Allen Jones|2028',
      'City of Fellsmere|Ben Baker|2027',
    ]);
  });

  it('Hendry DOCX: extracts XML paragraphs, skips landowner/appointed/vacant seats, and strips emails', () => {
    const docxBytes = makeMinimalDocx([
      'HENDRY HOSPITAL BOARD',
      'District #1 – Cathy Rodriguez, Term 2024-2028',
      'PORT LABELLE COMMUNITY DEVELOPMENT DISTRICT',
      'Seat #1 – Vacant 2026 (Hendry Co)',
      'Seat #2 – Nancy Imhoff, Appt. Term 2024-2028 (Hendry Co)',
      'Seat #3 – Tina De La Rosa Term 2026-2030 (Hendry Co)',
      'CENTRAL COUNTY WATER CONTROL DISTRICT',
      'Seat #1 – Casey Rivera seat1@example.invalid',
      'Elected by landowners 2026-2030',
      'Seat #2 - Jordan Morales Jr.',
      'seat2@example.invalid',
      'Elected by qualified voters 2024-2028',
    ]);
    const paras = extractDocxParagraphs(docxBytes);
    const spdRows = parseHendrySpecialDistrictsDocx(
      paras,
      mkCtx('fl-hendry-local-directory', 'Hendry'),
    );
    expect(spdRows.map((r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'Hendry County Hospital Authority|District 1|Cathy Rodriguez',
      'Port LaBelle Community Development District|Seat 3|Tina De La Rosa',
      'Central County Water Control District|Seat 2|Jordan Morales Jr',
    ]);
    expect(spdRows.every((r) => !rowCarriesContact(r))).toBe(true);

    const cityRows = parseHendryCityDocx(
      [
        'City of LaBelle',
        'Mayor Commissioner – Vince Ross Term 2026-2030',
        'Clerk Commissioner – Dessie Thomas, Appt 11/12/2026',
        'City of Clewiston',
        'Jimmy Pittman Term 2024-2028',
      ],
      mkCtx('fl-hendry-local-directory', 'Hendry'),
    );
    expect(cityRows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'City of LaBelle|Vince Ross',
      'City of Clewiston|Jimmy Pittman',
    ]);

    const ctyRows = parseHendryCountyDocx(
      ['SCHOOL BOARD, MEMBERS', 'District #1 - Dwayne E. Brown Term 2024-2028'],
      mkCtx('fl-hendry-local-directory', 'Hendry'),
    );
    expect(ctyRows.map((r) => `${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Dwayne E. Brown',
    ]);
  });

  it('Bradford, Dixie, Highlands, Gilchrist, Citrus, Brevard, Franklin, Madison, Photo-Cards, Lake Butler, and School Boards', () => {
    const bradRows = parseBradfordCitiesHtml(
      `<h3>CITY OF STARKE</h3><table>
        <tr><td>Alex Sample</td><td>PO Box 1</td><td>555-555-0101</td><td>clerk@example.invalid</td><td>City Clerk</td></tr>
        <tr><td>Sam Parker</td><td>123 Main St</td><td>555-555-0102</td><td>comm1@example.invalid</td><td>City Commissioner - District 1</td></tr>
      </table>`,
      mkCtx('fl-bradford-local-directory', 'Bradford'),
    );
    expect(bradRows.map((r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'City of Starke|District 1|Sam Parker',
    ]);

    const dixRows = parseDixieOfficialsHtml(
      `<main><h2>Suwannee Water &amp; Sewer Board</h2><p>Seat 1 – VacantSeat 2 – Hoyt J, Lamb, JR</p></main>`,
      mkCtx('fl-dixie-local-directory', 'Dixie'),
    );
    expect(dixRows.map((r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'Suwannee Water and Sewer District|Seat 2|Hoyt J, Lamb, Jr.',
    ]);

    const hiCity = parseHighlandsCitiesHtml(
      `<main><p>CITY OF AVON PARK</p><p>MAYOR GARRETT ANDERSON</p><p>COUNCIL MEMBERS&nbsp;</p><p>JIM BARNARD (Deputy Mayor)</p></main>`,
      mkCtx('fl-highlands-local-directory', 'Highlands'),
    );
    expect(hiCity.map((r) => `${s(r.officeTitle)}|${r.holder?.full ?? ''}`)).toEqual([
      'Mayor|Garrett Anderson',
      'Council Member|Jim Barnard',
    ]);
    const hiSch = parseHighlandsSchoolHtml(
      `<main><p>SCHOOL BOARD MEMBERS</p><p>DISTRICT 1:</p><p>ISAAC DURRANCE</p></main>`,
      mkCtx('fl-highlands-local-directory', 'Highlands'),
    );
    expect(hiSch.map((r) => `${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Isaac Durrance',
    ]);

    const gilCity = parseGilchristCitiesHtml(
      `<main><p>B</p><p>City of Trenton</p><p>Brittany Mills (City Manager)</p><p>Council (City of Fanning Springs)</p><p>Barry Cannon</p></main>`,
      mkCtx('fl-gilchrist-local-directory', 'Gilchrist'),
    );
    expect(gilCity.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'City of Fanning Springs|Barry Cannon',
    ]);
    const gilLoc = parseGilchristLocalHtml(
      `<main><p>D</p><p>SCHOOL BOARD</p><p>District 1, David Biddle</p><p>SOIL &amp; WATER Conservation District</p><p>District 1, Jeff Reed</p></main>`,
      mkCtx('fl-gilchrist-local-directory', 'Gilchrist'),
    );
    expect(gilLoc.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'Gilchrist County School District|David Biddle',
      'Gilchrist Soil and Water Conservation District|Jeff Reed',
    ]);

    const citRows = parseCitrusPdf(
      [
        [
          pdfLine(
            [14, '555-555-0111 - www.citrusschools.org'],
            [511, '555-555-0112 - www.homosassawater.com'],
          ),
          pdfLine(
            [14, 'District 1 - Robin Carter Next Election 2030'],
            [511, 'Casey Brooks Seat 1 Next Election 2028'],
          ),
          pdfLine([14, '555-555-0113 - ccccf.us'], [511, "300's"]),
          pdfLine(
            [14, 'Devon Cruz Seat 1 Next Election 2028'],
            [511, '300 College of Central Florida'],
          ),
        ],
      ],
      mkCtx('fl-citrus-local-directory', 'Citrus'),
    );
    expect(citRows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'Citrus County School District|Robin Carter',
      'Homosassa Special Water District|Casey Brooks',
    ]);

    const brevRows = parseBrevardSpecialDistrictsHtml(
      `<main>
        <h2>Canaveral Port Authority</h2>
        <h2>Commissioner, District 1</h2><p>Stan Retz</p><p>Next Election: November 5, 2030</p>
        <h2>Commissioner, District 2</h2><p>Vacant</p><p>Next Election: November 7, 2028</p>
        <h2>Sebastian Inlet District</h2>
        <h2>Commissioner, Seat 4</h2><p>David Barney</p><p>Current Term Ends: November 5, 2030</p>
      </main>`,
      mkCtx('fl-brevard-special-districts', 'Brevard'),
    );
    expect(brevRows.map((r) => `${r.unit.name}|${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'Canaveral Port Authority|District 1|Stan Retz',
      'Sebastian Inlet District|Seat 4|David Barney',
    ]);

    const frankRows = parseFranklinCitiesHtml(
      `<main><p>City Elected Officials</p><p>Mayor- Kai Fornes</p><p>City Commissioners:</p><p>Adriane Elliot</p><p>City Clerk: Deborah Guillotte</p></main>`,
      mkCtx('fl-franklin-local-directory', 'Franklin'),
    );
    expect(
      frankRows.map((r) => `${r.unit.name}|${s(r.officeTitle)}|${r.holder?.full ?? ''}`),
    ).toEqual([
      'City of Apalachicola|Mayor|Kai Fornes',
      'City of Apalachicola|City Commissioner|Adriane Elliot',
    ]);

    const madRows = parseMadisonCityHtml(
      `<main><p>Mayor</p><p>James Ruzicka</p><p>District 1</p><p>Joyce Bethea</p></main>`,
      mkCtx('fl-madison-local-directory', 'Madison'),
      'Town of Lee',
      'town',
    );
    expect(madRows.map((r) => `${s(r.officeTitle)}|${r.holder?.full ?? ''}`)).toEqual([
      'Mayor|James Ruzicka',
      'Council Member|Joyce Bethea',
    ]);

    const gulfRows = parseFlPhotoCardPageHtml(
      `<main>
        <p>City of Port St. Joe</p>
        <p>Photo of Rex Buzzett</p><p>Rex Buzzett</p><p>Mayor &amp; Commissioner</p><p>Retention Election: 2027</p>
        <p>Photo of Brett Lowry</p><p>Brett Lowry</p><p>Commissioner Group 3</p><p>Retention Election: 2026</p>
      </main>`,
      mkCtx('fl-gulf-local-directory', 'Gulf'),
      { allowedSections: 'cities' },
    );
    expect(gulfRows.map((r) => `${r.unit.name}|${r.holder?.full ?? ''}`)).toEqual([
      'City of Port St. Joe|Rex Buzzett',
      'City of Port St. Joe|Brett Lowry',
    ]);

    const lbRows = parseLakeButlerOfficialsHtml(
      `<main><p>Mayor Melissa Hendrix, Seat 4</p><p>Commissioner Joe Stephenson, Seat 1</p></main>`,
      mkCtx('fl-union-local-directory', 'Union'),
    );
    expect(lbRows.map((r) => `${s(r.seat)}|${s(r.role)}|${r.holder?.full ?? ''}`)).toEqual([
      'Seat 4|Mayor|Melissa Hendrix',
      'Seat 1|null|Joe Stephenson',
    ]);

    const leonRows = parseFlSchoolBoardHtml(
      `<main><p>District 1 - Alva Swafford Smith (Vice-Chair)</p><p>Rylee Gautney - Leon High School 26-27</p></main>`,
      mkCtx('fl-leon-school-board', 'Leon'),
      'Leon County Schools',
    );
    expect(leonRows.map((r) => `${s(r.seat)}|${s(r.role)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Vice Chair|Alva Swafford Smith',
    ]);

    const libRows = parseFlSchoolBoardHtml(
      `<main><p>Mason Kever, Chair</p><p>District I</p></main>`,
      mkCtx('fl-liberty-school-board', 'Liberty'),
      'Liberty County School District',
    );
    expect(libRows.map((r) => `${s(r.seat)}|${s(r.role)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Chair|Mason Kever',
    ]);

    const lafRows = parseFlSchoolBoardHtml(
      `<main><p>Darren Driver</p><p>First District</p></main>`,
      mkCtx('fl-lafayette-school-board', 'Lafayette'),
      'Lafayette County School District',
    );
    expect(lafRows.map((r) => `${s(r.seat)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 1|Darren Driver',
    ]);

    const holmesRows = parseFlSchoolBoardHtml(
      `<div class="header"><h3>Avery Brooks</h3></div><div class="content"><strong>Chair</strong><br />District 3<br />Email: member@example.invalid</div>`,
      mkCtx('fl-holmes-school-board', 'Holmes'),
      'Holmes District School Board',
    );
    expect(holmesRows.map((r) => `${s(r.seat)}|${s(r.role)}|${r.holder?.full ?? ''}`)).toEqual([
      'District 3|Chair|Avery Brooks',
    ]);
  });

  it('dispatches all 31 registered Florida entries via countyLocalDirectoryReaders and readFlSoeDirectory', async () => {
    const flEntries = countyLocalDirectories('FL');
    expect(flEntries).toHaveLength(31);
    expect(countyLocalDirectoryReaders('FL')).toHaveLength(31);

    const pbEntry = flEntries.find((e) => e.directory === 'fl-palm-beach-league-cities');
    expect(pbEntry).toBeDefined();
    if (pbEntry === undefined) return;

    const mockHtml = `
      <h3>City of Boca Raton</h3>
      <table>
        <tr><td>Elected &amp; Appointed Officials</td></tr>
        <tr><td>Mayor</td><td>Andy Thomson</td></tr>
        <tr><td>Administrative Officials &amp; Staff</td></tr>
        <tr><td>City Clerk</td><td>Mary Siddons</td></tr>
      </table>
    `;
    const mockCtx = {
      now: new Date('2026-12-27T12:00:00Z'),
      fetcher: {
        stream: async (
          req: { readonly url: string },
          consume: (s: Readable) => Promise<'done' | 'abort'>,
        ) => {
          await consume(Readable.from([Buffer.from(mockHtml, 'utf8')]));
          return { kind: 'streamed', status: 200, aborted: false, finalUrl: req.url };
        },
      },
    } as unknown as RunContext;

    const read = await readFlSoeDirectory(mockCtx, pbEntry);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.holder?.full).toBe('Andy Thomson');
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});

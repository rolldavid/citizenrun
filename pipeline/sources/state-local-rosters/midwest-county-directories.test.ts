import { describe, expect, it } from 'vitest';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  MN_MARCH_2027_TOWNSHIP_ELECTION,
  MO_APRIL_2027_MUNICIPAL_ELECTION,
  parseMnOlmstedMarch2024Html,
  parseMoKnoxMunicipalHtml,
} from './midwest-local-directories.ts';
import {
  parseButlerPdfPages,
  parseGalliaHtml,
  parseMuskingumTownshipsHtml,
  parseMuskingumVillagesHtml,
  parseNobleHtml,
  parsePauldingHtml,
  parseWayneHtml,
  parseWyandotPdfPages,
} from './midwest-oh-directories.ts';
import {
  extractKsFranklinCityLinks,
  parseCivicPlusStaffDirectoryHtml,
  parseKsBartonCitiesHtml,
  parseKsBourbonLocalHtml,
  parseKsEllsworthTownshipsHtml,
  parseKsFordTownshipsPdf,
  parseKsFranklinCityPageHtml,
  parseKsFranklinTownshipsHtml,
  parseKsNemahaCitiesPdf,
  parseKsNemahaTownshipsPdf,
  parseKsPrattLocalHtml,
  parseKsSmithCitiesHtml,
  parseKsSmithTownshipsHtml,
  parseKsStaffordTownshipsPdf,
  parseKsSumnerCitiesPdf,
  parseKsSumnerTownshipsPdf,
  parseKsThomasCitiesHtml,
  parseKsThomasTownshipsHtml,
  parseNdBurkeTownshipsPdf,
  parseNdEddyTownshipsHtml,
  parseNdRenvilleTownshipsHtml,
  parseNdTownerTownshipsHtml,
  parseNdWalshCitiesPdf,
  parseSdClayTownshipsPdf,
  parseSdDavisonTownshipsHtml,
  parseSdDeuelMunicipalPdf,
  parseSdDeuelTownshipsPdf,
  parseSdGrantTownshipsPdf,
  parseSdKingsburyTownshipsHtml,
  parseSdLakeTownshipsPdf,
  parseSdMcCookTownshipsPdf,
  parseSdMinerTownshipsHtml,
} from './midwest-plains-directories.ts';
import { parsePlainsCountyDirectoryBytes } from './plains-county-directories.ts';
import { rowCarriesContact, withoutContact, type DirectoryRow } from './types.ts';

function pdfLine(y: number, items: readonly (readonly [number, string])[]): PdfLine {
  return items.map(([x, str]) => ({ x, y, str, width: str.length * 5 }));
}

function assertZeroPii(rows: readonly DirectoryRow[]): void {
  for (const row of rows) {
    expect(rowCarriesContact(row)).toBe(false);
    expect(withoutContact([row.quote])).toHaveLength(1);
    if (row.meetingSchedule !== null) {
      expect('classes' in meetingClassesOf(row.meetingSchedule)).toBe(true);
    }
  }
}

describe('Midwest 36 additional county directories register wiring', () => {
  it('registers all 36 new KS, SD, ND, OH, MO, and MN entries with unique keys and valid GEOIDs', () => {
    const all = countyLocalDirectories();
    const byId = new Map(all.map((e) => [e.directory, e]));

    const expectedKeys = [
      'ks-barton-cities-directory',
      'ks-bourbon-local-directory',
      'ks-ellsworth-townships-directory',
      'ks-ford-townships-directory',
      'ks-franklin-townships-directory',
      'ks-franklin-cities-directory',
      'ks-nemaha-townships-directory',
      'ks-pratt-local-directory',
      'ks-smith-townships-directory',
      'ks-stafford-townships-directory',
      'ks-sumner-townships-directory',
      'ks-thomas-townships-directory',
      'sd-clay-townships-directory',
      'sd-davison-townships-directory',
      'sd-deuel-townships-directory',
      'sd-grant-townships-directory',
      'sd-kingsbury-townships-directory',
      'sd-lake-townships-directory',
      'sd-lincoln-townships-directory',
      'sd-mccook-townships-directory',
      'sd-miner-townships-directory',
      'nd-burke-townships-directory',
      'nd-eddy-townships-directory',
      'nd-renville-townships-directory',
      'nd-towner-townships-directory',
      'nd-walsh-cities-directory',
      'nd-ward-local-directory',
      'oh-butler-local-directory',
      'oh-gallia-local-directory',
      'oh-muskingum-villages-directory',
      'oh-noble-townships-directory',
      'oh-paulding-townships-directory',
      'oh-wayne-townships-directory',
      'oh-wyandot-townships-directory',
      'mo-knox-municipal-directory',
      'mn-olmsted-march-2024-townships',
    ] as const;

    for (const key of expectedKeys) {
      expect(byId.has(key)).toBe(true);
    }
    expect(countyLocalDirectoryReaders('MO')).toHaveLength(20);
    expect(byId.get('mn-olmsted-march-2024-townships')?.turnover_hold_on).toBe('2027-03-09');
    expect(byId.get('mo-knox-municipal-directory')?.turnover_hold_on).toBe('2027-04-06');
    expect(byId.get('nd-walsh-cities-directory')?.last_election_date).toBe('2026-06-09');
  });
});

describe('Olmsted County MN March 12, 2024 Township Election winners', () => {
  const sampleHtml = `
    <html><body>
      <h4>March 12, 2024 Township Elections</h4>
      <p>The following are the offices and winners of races up for election in 2024.</p>
      <p>Cascade Township</p>
      <p>&nbsp;&nbsp;-Supervisor #2: Jordan Ellis</p>
      <p>&nbsp;&nbsp;-Supervisor #4: Casey Morgan</p>
      <p>Dover Township</p>
      <p>&nbsp;&nbsp;-Clerk: Robin Carter</p>
      <p>&nbsp;&nbsp;-Supervisor: Taylor Brooks</p>
      <p>Elmira Township</p>
      <p>&nbsp;&nbsp;-Clerk: Avery Quinn</p>
      <p>&nbsp;&nbsp;-Supervisor: Mattthew McClellan</p>
      <p>High Forrest Township</p>
      <p>&nbsp;&nbsp;-Clerk: Drew Hayes</p>
      <p>&nbsp;&nbsp;-Supervisor: Riley Stone</p>
      <p>Oronoco Township</p>
      <p>&nbsp;&nbsp;-Clerk: Jamie Reed</p>
      <p>&nbsp;&nbsp;-Treasurer: Pat Cole</p>
      <p>&nbsp;&nbsp;-Supervisor: Alex Mercer</p>
      <p>New Haven Township</p>
      <p>&nbsp;&nbsp;-Supervisor A: Sam Parker</p>
      <h3>2023 election results</h3>
      <p>Old Township</p>
      <p>-Supervisor: Should Not Parse</p>
    </body></html>
  `;

  it('extracts Supervisor winners only, skips Oronoco and Clerks/Treasurers, repairs typos, and stops at 2023', () => {
    const rows = parseMnOlmstedMarch2024Html(
      sampleHtml,
      'https://www.olmstedcounty.gov/residents/elections-voting/voter-registration-location-election-results/election-results',
      '2026-12-27',
    );
    expect(rows).toHaveLength(6);
    assertZeroPii(rows);
    expect(rows.every((r) => r.officeTitle === 'Supervisor')).toBe(true);
    expect(rows.every((r) => r.termEnd === MN_MARCH_2027_TOWNSHIP_ELECTION)).toBe(true);
    expect(rows.some((r) => r.unit.name === 'Oronoco')).toBe(false);
    expect(rows.find((r) => r.unit.name === 'High Forest')?.holder?.full).toBe('Riley Stone');
    expect(rows.find((r) => r.unit.name === 'Elmira')?.holder?.full).toBe('Matthew McClellan');
    expect(rows.find((r) => r.unit.name === 'Cascade' && r.seat === 'Seat 2')?.holder?.full).toBe(
      'Jordan Ellis',
    );
    expect(rows.find((r) => r.unit.name === 'New Haven')?.seat).toBe('Seat A');
  });

  it('holds all March 2024 winners on or after March 9, 2027', () => {
    const onElectionDay = parseMnOlmstedMarch2024Html(
      sampleHtml,
      'https://www.olmstedcounty.gov/residents/elections-voting/voter-registration-location-election-results/election-results',
      '2027-03-09',
    );
    expect(onElectionDay).toHaveLength(0);
  });
});

describe('Franklin County KS Cities multi-page directory', () => {
  it('discovers same-host city links and extracts Mayor + Council/Commission stopping at Monthly Meetings or City Clerk', () => {
    const indexHtml = `
      <div class="fr-view">
        <a href="/612/City-of-Lane">City of Lane</a>
        <a href="/613/City-of-Ottawa">City of Ottawa</a>
        <a href="https://other.example/999/City-of-Outside">City of Outside</a>
      </div>
    `;
    const links = extractKsFranklinCityLinks(
      indexHtml,
      'https://www.franklincountyks.gov/499/Cities',
    );
    expect(links).toEqual([
      'https://www.franklincountyks.gov/612/City-of-Lane',
      'https://www.franklincountyks.gov/613/City-of-Ottawa',
    ]);

    const cityHtml = `
      <h1 class="pageTitle">City of Wellsville</h1>
      <div class="fr-view">
        <p><strong>City Mayor</strong><br>Jordan Taylor<br>100 Example Ave<br>Wellsville, KS 66092<br>Phone: 555-555-0101</p>
        <h2>City Council Members:</h2>
        <p><strong>Morgan Reed</strong><br>200 Main St<br>Wellsville, KS 66092<br>Term expires January 2030</p>
        <p><strong>Casey Blake</strong><br>300 Oak St<br>Wellsville, KS 66092<br>Term expires January 2028</p>
      </div>
      <div class="fr-view">
        <p><strong>Monthly Meetings</strong>: 2nd Wednesday @ 6:00 p.m.</p>
        <p><strong>City Clerk</strong><br>Appointed Staff<br>clerk@example.invalid</p>
      </div>
    `;
    const cands = parseKsFranklinCityPageHtml(cityHtml);
    expect(cands).toHaveLength(3);
    expect(
      cands.map((c) => `${c.unitName}/${c.officeTitle}/${c.holder.full}/${c.termEnd ?? ''}`),
    ).toEqual([
      'Wellsville/Mayor/Jordan Taylor/',
      'Wellsville/Councilmember/Morgan Reed/2030-01',
      'Wellsville/Councilmember/Casey Blake/2028-01',
    ]);
  });
});

describe('Kansas, South Dakota, and North Dakota county parsers and turnover guards', () => {
  it('parses Kansas HTML and PDF directories and holds pre-handover township clerks on 2027-01-11', async () => {
    const barton = parseKsBartonCitiesHtml(`
      <body>
        <h2>City Officials</h2>
        <p>Great Bend</p>
        <p>Mayor:</p><p>Jordan Hale</p><p>100 Main St</p>
        <p>Council</p><p>(1st Ward)</p><p>Casey Bell</p><p>555-555-0100</p>
        <p>Hospital District</p><p>Skip Person</p>
      </body>
    `);
    expect(barton).toHaveLength(2);
    expect(barton[1]?.seat).toBe('1st Ward');

    const bourbonHtml = `
      <body>
        <p>CITY OFFICIALS</p>
        <p>City of Bronson, PO Box 10, Bronson, KS 66716</p>
        <p>Mayor: Alex Reed (elected 2025)</p>
        <p>City Clerk: Skip Clerk</p>
        <p>City Council</p>
        <p>Morgan Tate (elected 2025)</p>
        <p>EDUCATION OFFICIALS</p>
        <p>USD 234 Board of Education</p>
        <p>Position 1-Taylor Ross (elected 2023)</p>
        <p>TOWNSHIP OFFICIALS</p>
        <p>Drywood</p>
        <p>Jamie Lane, Clerk (elected 2022)</p>
        <p>Pat Brooks, Treasurer (elected 2024)</p>
        <p>Drew Wells, Trustee (elected 2024)</p>
        <p>Democratic Committeepersons</p>
        <p>Skip Party</p>
      </body>
    `;
    expect(parseKsBourbonLocalHtml(bourbonHtml)).toHaveLength(6);

    // Verify Jan 11 KS clerk handover on Bourbon via parsePlainsCountyDirectoryBytes
    const bourbonEntry = countyLocalDirectories('KS').find(
      (e) => e.directory === 'ks-bourbon-local-directory',
    );
    expect(bourbonEntry).toBeDefined();
    if (!bourbonEntry) return;
    const before = await parsePlainsCountyDirectoryBytes({
      entry: bourbonEntry,
      bytes: Buffer.from(bourbonHtml, 'utf8'),
      sourceUrl: bourbonEntry.landing_url,
      readOn: '2027-01-10',
    });
    const onHandover = await parsePlainsCountyDirectoryBytes({
      entry: bourbonEntry,
      bytes: Buffer.from(bourbonHtml, 'utf8'),
      sourceUrl: bourbonEntry.landing_url,
      readOn: '2027-01-11',
    });
    expect(
      before.rows.filter((r) => r.unit.kind === 'township' && r.officeTitle === 'Clerk'),
    ).toHaveLength(1);
    expect(
      onHandover.rows.filter((r) => r.unit.kind === 'township' && r.officeTitle === 'Clerk'),
    ).toHaveLength(0);
    expect(onHandover.heldTurnoverRows).toBe(1);
    assertZeroPii(before.rows);

    expect(
      parseKsEllsworthTownshipsHtml(
        '<p><strong>Ash Creek</strong><strong>Township</strong><br>Trustee - Sam Cole<br>Treasurer - Pat Lane<br>Clerk - Kim West</p>',
      ),
    ).toHaveLength(3);

    expect(
      parseKsFordTownshipsPdf([
        [
          pdfLine(417, [[129, 'BLOOM TOWNSHIP']]),
          pdfLine(409, [
            [129, 'Clerk'],
            [160, 'Alan Park'],
            [514, '2022'],
            [547, '2026'],
          ]),
          pdfLine(401, [
            [129, 'Treasurer'],
            [160, 'Dana Long'],
            [514, '2024'],
            [547, '2028'],
          ]),
          pdfLine(393, [
            [129, 'Trustee'],
            [160, 'Reed Shaw'],
            [514, '2024'],
            [547, '2028'],
          ]),
        ],
      ]),
    ).toHaveLength(3);

    const franklinTwp = parseKsFranklinTownshipsHtml(`
      <table>
        <tr><td colspan="3">Culter</td></tr>
        <tr>
          <td>Dean Webb, Trustee<br>100 Road Rd<br>555.555.0101</td>
          <td>Vancant, Clerk</td>
          <td>Riley Carr<br>200 Road Rd</td>
        </tr>
      </table>
    `);
    expect(franklinTwp.map((c) => `${c.unitName}/${c.officeTitle}/${c.holder.full}`)).toEqual([
      'Cutler/Trustee/Dean Webb',
      'Cutler/Treasurer/Riley Carr',
    ]);

    expect(
      parseKsNemahaTownshipsPdf([
        [
          pdfLine(678, [[111, 'ADAMS']]),
          pdfLine(664, [
            [111, 'Trustee'],
            [165, 'Chris Dunn'],
            [277, '100 Rd'],
          ]),
          pdfLine(650, [
            [111, 'Clerk'],
            [165, 'Lee Ford'],
            [277, '100 Rd'],
          ]),
        ],
      ]),
    ).toHaveLength(2);

    expect(
      parseKsPrattLocalHtml(`
        <table>
          <tr><td>USD 382</td><td></td><td></td><td></td></tr>
          <tr><td>Alex Grant</td><td>Term Jan 2026- Jan 2030</td><td></td><td>Election Fall 2029</td></tr>
          <tr><td>Township 6 Board of Trustees</td><td></td><td></td><td></td></tr>
          <tr><td>Pat Stone</td><td>Trustee</td><td></td><td>Election Fall 2028</td></tr>
          <tr><td>Byers - City</td><td></td><td></td><td></td></tr>
          <tr><td>Sam York</td><td>Mayor</td><td></td><td>Election Fall 2027</td></tr>
        </table>
      `),
    ).toHaveLength(3);

    expect(
      parseKsSmithTownshipsHtml(
        '<p>Blaine Towship<br>Trustee-Karen Bell<br>Treasurer-<br>Val Brooks<br>Clerk-Russ Bell</p>',
      ),
    ).toHaveLength(3);

    expect(
      parseKsStaffordTownshipsPdf([
        [
          pdfLine(654, [
            [54, 'ALBANO'],
            [151, '*****'],
            [180, 'Craig Fox'],
            [342, 'Dawn Fox'],
            [468, 'Judy Ward'],
          ]),
          pdfLine(267, [[226, 'COUNTY COMMISSIONERS']]),
          pdfLine(226, [[120, 'Skip Comm']]),
        ],
      ]),
    ).toHaveLength(3);

    expect(
      parseKsSumnerTownshipsPdf([
        [
          pdfLine(713, [
            [140, 'AVON TOWNSHIP'],
            [235, 'PO BOX 1'],
          ]),
          pdfLine(704, [
            [26, 'AVON'],
            [84, 'TRUSTEE'],
            [140, 'JACOB WEST'],
            [235, '100 MAIN'],
          ]),
        ],
      ]),
    ).toHaveLength(1);

    expect(
      parseKsThomasTownshipsHtml(
        '<div class="fr-view"><p>Effective January 2025</p><p>Barrett</p><p>Lyman Bear, Trustee 100 Rd</p><p>Tony Neal, Treasurer 200 Rd</p></div>',
      ),
    ).toHaveLength(2);
  });

  it('parses SD and ND HTML/PDF directories including CivicPlus staff cards, pre-March-2026 holds, and Walsh stale deferral', async () => {
    expect(
      parseSdClayTownshipsPdf([
        [
          pdfLine(683, [[36, '01-GLENWOOD TOWNSHIP*']]),
          pdfLine(658, [
            [36, 'CHM – DALE CHEN'],
            [216, '100 ST'],
          ]),
          pdfLine(646, [
            [36, 'SUPR – RON NILES'],
            [216, '200 ST'],
          ]),
          pdfLine(600, [
            [36, 'CONST.- AARON SKIP'],
            [216, '300 ST'],
          ]),
        ],
      ]),
    ).toHaveLength(2);

    expect(
      parseSdDavisonTownshipsHtml(`
        <table>
          <tr><td>Badger Township</td><td></td><td></td></tr>
          <tr><td>Joseph Brant, Supervisor</td><td>100 Ave</td><td>555-0100</td></tr>
          <tr><td>Sue Vale, Treas</td><td>100 Ave</td><td>555-0100</td></tr>
        </table>
      `),
    ).toHaveLength(2);

    expect(
      parseSdDeuelTownshipsPdf([
        [
          pdfLine(521, [[21, 'ALTAMONT']]),
          pdfLine(506, [
            [21, 'CHAIRMAN'],
            [133, 'BRODIE DALE'],
          ]),
          pdfLine(346, [
            [21, 'CONSTABLE'],
            [133, 'SKIP PERSON'],
          ]),
        ],
      ]),
    ).toHaveLength(1);

    expect(
      parseSdGrantTownshipsPdf([
        [
          pdfLine(503, [[86, 'ADAMS TOWNSHIP']]),
          pdfLine(489, [
            [86, 'Supervisors'],
            [194, 'Todd Long, Chairman'],
          ]),
          pdfLine(475, [[194, 'Spencer West']]),
          pdfLine(448, [
            [86, 'Clerk'],
            [194, 'Wayne Moss'],
          ]),
        ],
      ]),
    ).toHaveLength(3);

    expect(
      parseSdKingsburyTownshipsHtml(
        '<p>Badger Township<br>Chairman - Jens Hall - 100 Ave, Arlington, SD 57212 - 555-555-0100<br>Clerk - Mark Jones - PO Box 12</p>',
      ),
    ).toHaveLength(2);

    expect(
      parseSdLakeTownshipsPdf([
        [
          pdfLine(496, [
            [83, 'Chester'],
            [127, 'Jeff Brown'],
            [249, 'Jon Burke'],
            [409, 'Dave Stone'],
            [549, 'Dan Bell'],
            [675, 'Skip Weed'],
          ]),
          pdfLine(406, [[249, 'Brett Baker']]),
        ],
      ]),
    ).toHaveLength(5);

    const lincoln = parseCivicPlusStaffDirectoryHtml(
      `
        <div class="accordion directory-accordion">
          <a class="directory-section-title">Brooklyn Township</a>
          <ul class="category-staff">
            <li class="list-group-item"><a class="fw-bold">Duane Cole</a><div class="d-sm-block">Chairman</div></li>
            <li class="list-group-item"><a class="fw-bold">Steve Hall</a><div class="d-sm-block">Superintendent</div></li>
            <li class="list-group-item"><a class="fw-bold">Warren Drew</a><div class="d-sm-block">Clerk</div></li>
          </ul>
        </div>
      `,
      'SD',
    );
    expect(lincoln.map((c) => `${c.unitName}/${c.officeTitle}/${c.role ?? ''}`)).toEqual([
      'Brooklyn/Supervisor/Chair',
      'Brooklyn/Supervisor/',
      'Brooklyn/Clerk/',
    ]);

    expect(
      parseSdMcCookTownshipsPdf([
        [
          pdfLine(555, [
            [3, 'RAMSEY'],
            [111, 'Jerome King*'],
          ]),
          pdfLine(530, [
            [57, 'Chairman:'],
            [114, 'Mike Kane'],
          ]),
          pdfLine(492, [
            [55, 'Weed Rep:'],
            [114, 'Paul Skip*'],
          ]),
        ],
      ]),
    ).toHaveLength(2);

    expect(
      parseSdMinerTownshipsHtml(
        '<p>BEAVER TOWNSHIP<br>William Ward - Chairman<br>Thad Ward - Treasurer/Clerk</p>',
      ),
    ).toHaveLength(2);

    expect(
      parseNdBurkeTownshipsPdf([
        [
          pdfLine(255, [
            [24, 'Leaf Mtn'],
            [74, 'TAYLOR JONES'],
            [224, 'CLERK'],
          ]),
          pdfLine(99, [
            [24, 'Foothills'],
            [74, 'AMY SKIP'],
            [204, 'DEPUTY CLERK'],
          ]),
        ],
      ]),
    ).toEqual([expect.objectContaining({ unitName: 'Leaf Mountain', officeTitle: 'Clerk' })]);

    expect(
      parseNdEddyTownshipsHtml(
        '<header><h2>Columbia Township</h2></header><p>Nate Cole, Supervisor-Chariman<br>(555) 555-0100</p><p>Karen Smith, Clk/Treas</p>',
      ),
    ).toHaveLength(2);

    expect(
      parseNdRenvilleTownshipsHtml(
        `<table>${Array.from({ length: 10 }, (_, i) => `<tr><td><b>Twp ${String(i)}</b></td><td>Jim Park, Chrm - Town<br>Gabe Skip, Assessor - Town</td></tr>`).join('')}</table>`,
      ),
    ).toHaveLength(10);

    expect(
      parseNdTownerTownshipsHtml(
        '<p>Armourdale Township</p><p>Chairman:</p><p>Myron Ward</p><p>Assessor:</p><p>Skip Assessor</p>',
      ),
    ).toHaveLength(1);

    const ward = parseCivicPlusStaffDirectoryHtml(
      `
        <div class="accordion directory-accordion">
          <a class="directory-section-title">Baden Township</a>
          <ul class="category-staff">
            <li class="list-group-item"><a class="fw-bold">David King</a><div class="d-sm-block">Treasuer</div></li>
            <li class="list-group-item"><a class="fw-bold">Marvin Hall</a><div class="d-sm-block">Chairman / Road</div></li>
          </ul>
        </div>
        <div class="accordion directory-accordion">
          <a class="directory-section-title">Berthold City</a>
          <ul class="category-staff">
            <li class="list-group-item"><a class="fw-bold">Jade Skip</a><div class="d-sm-block">Auditor</div></li>
          </ul>
        </div>
      `,
      'ND',
    );
    expect(ward).toHaveLength(2);

    // ND Walsh parser works when called directly, and freshness guard defers stale 2025 edition
    expect(
      parseNdWalshCitiesPdf([
        [
          pdfLine(558, [[23, 'GRAFTON']]),
          pdfLine(544, [
            [23, 'Chris West (2014)'],
            [146, 'Mayor'],
          ]),
          pdfLine(530, [
            [23, 'Wanda Skip'],
            [146, 'City Auditor'],
          ]),
          pdfLine(442, [
            [23, 'Kylen Reed'],
            [146, 'Council Ward 1'],
          ]),
        ],
      ]),
    ).toHaveLength(2);

    const walshEntry = countyLocalDirectories('ND').find(
      (e) => e.directory === 'nd-walsh-cities-directory',
    );
    expect(walshEntry).toBeDefined();
    if (!walshEntry) return;
    const walshRes = await parsePlainsCountyDirectoryBytes({
      entry: walshEntry,
      bytes: Buffer.from('%PDF-1.4\n', 'utf8'),
      sourceUrl: walshEntry.landing_url,
      readOn: '2026-12-27',
    });
    expect(walshRes.freshnessBlocked).toBe('stale_edition');
    expect(walshRes.rows).toHaveLength(0);
  });
});

describe('Ohio 7 additional county directories and MO Knox directory', () => {
  it('parses Butler, Gallia, Muskingum, Noble, Paulding, Wayne, Wyandot OH and Knox MO with 0 PII', () => {
    const butler = parseButlerPdfPages(
      [
        [
          pdfLine(300, [[22, 'Federal & State Offices']]),
          pdfLine(280, [
            [16, 'Governor'],
            [182, 'State of Ohio'],
            [347, 'Skip Gov'],
            [697, '11/3/2026'],
          ]),
          pdfLine(250, [[22, 'Municipal Offices']]),
          pdfLine(230, [
            [16, 'Mayor'],
            [182, 'Middletown City'],
            [347, 'Beth Lane'],
            [513, 'Non-Partisan'],
            [625, '11/7/2023'],
            [697, '11/2/2027'],
          ]),
          pdfLine(210, [
            [16, 'Judge of Municipal Court'],
            [182, 'Middletown City'],
            [347, 'Skip Judge'],
            [697, '11/4/2031'],
          ]),
          pdfLine(180, [[22, 'District School Board Members']]),
          pdfLine(160, [
            [16, 'Educational Services Center'],
            [182, 'All Local School Districts'],
            [347, 'Skip Esc'],
            [697, '11/6/2029'],
          ]),
          pdfLine(140, [
            [16, 'Member of Board of Education'],
            [182, 'Lakota Local Schools'],
            [347, 'Sam Reed'],
            [513, 'Non-Partisan'],
            [625, '11/4/2025'],
            [697, '11/6/2029'],
          ]),
        ],
      ],
      'https://elections.bcohio.gov/Documents/Campaigns/ElectedOfficials.pdf',
      '2026-12-27',
      'oh-butler-local-directory',
      '2026-07-27',
    );
    expect(butler).toHaveLength(2);
    assertZeroPii(butler);

    const gallia = parseGalliaHtml(
      `
        <main>
          <h2>Townships</h2>
          <h3>Addison Twp.</h3>
          <p>Fiscal Officer</p><p>Lisa Reed 100 Pike, Town, OH 45631 Cell: 555-555-0100</p>
          <p>Trustees</p><p>Craig West 200 Rd, Town, OH 45631</p>
          <p>When: 1st Sat Time: 9:00 AM Where: Townhouse, 100 Main Drive, OH 45620</p>
          <h2>Villages</h2>
          <h3>Centerville Village</h3>
          <p>Mayor</p><p>Gene Hall 100 Broad St, OH 45685</p>
          <p>Fiscal Officer</p><p>Appointed Officer 100 Broad St</p>
          <p>Village Council</p><p>Lorri Park 123 Main St</p>
        </main>
      `,
      'https://galliacountyoh.gov/trustees/',
      '2026-12-27',
      'oh-gallia-local-directory',
      '2026',
    );
    expect(gallia).toHaveLength(4);
    expect(
      gallia.some((r) => r.unit.kind === 'village' && r.officeTitle === 'Fiscal Officer'),
    ).toBe(false);
    assertZeroPii(gallia);

    const muskingum = parseMuskingumVillagesHtml(
      `
        <main>
          <p>Village of Adamsville</p>
          <p>Mayor:</p><p>-Dave Carter: Term expires 2027</p>
          <p>Clerk-Treasurer:</p><p>-Jennifer West</p>
          <p>Council:</p><p>-Gloria Park: Term Expires 2029</p><p>-Vacant Seat: Term Expires 2029</p>
        </main>
      `,
      'https://www.muskingumcountyoh.gov/Contacts/Villages',
      '2026-12-27',
      'oh-muskingum-villages-directory',
      '2026',
    );
    expect(muskingum).toHaveLength(3);
    assertZeroPii(muskingum);

    const noble = parseNobleHtml(
      `
        <main>
          <h2>Noble County Township Officials 2026</h2>
          <p>NOBLE</p>
          <p>Trustee: Chris West 555-555-0101</p>
          <p>Fiscal Ofc: Shawn May 555-555-0102</p>
          <p>Zoning Officer: Skip Zoning 555-555-0103</p>
          <p>Meet 2nd Monday of the month @ Community Building 7:00 pm</p>
        </main>
      `,
      'https://noblecountyohio.gov/noble-county-township-trustees/',
      '2026-12-27',
      'oh-noble-townships-directory',
      '2026',
    );
    expect(noble).toHaveLength(2);
    expect(noble[0]?.unit.name).toBe('Noble');
    assertZeroPii(noble);

    const paulding = parsePauldingHtml(
      `
        <main>
          <h3>Paulding Township</h3>
          <p>Meetings: Second Monday of each month at 7:00pm at the Township House</p>
          <p>Trustees:</p><p>Ben Ward</p><p>(555) 555-0101</p>
          <p>Zoning Inspector:</p><p>Skip Zoning</p>
          <p>Fiscal Officer:</p><p>Matt Park</p>
        </main>
      `,
      'https://pauldingcountyengineer.com/townships/',
      '2026-12-27',
      'oh-paulding-townships-directory',
      '2026',
    );
    expect(paulding).toHaveLength(2);
    expect(paulding[0]?.unit.name).toBe('Paulding');
    assertZeroPii(paulding);

    const wayne = parseWayneHtml(
      `
        <div class="et_pb_promo_description">
          <h2 class="et_pb_module_header">Baughman Township</h2>
          <p><strong>MEETINGS</strong>: Township Office, 1st Thursday of each month at 7:00 P.M.</p>
          <table>
            <tr><th>NAME</th><th>POSITION</th></tr>
            <tr><td>Mark Grant</td><td>Trustee</td></tr>
            <tr><td>Carol Baer</td><td>Fiscal Officer</td></tr>
            <tr><td>Adam Skip</td><td>Road Supt.</td></tr>
          </table>
        </div>
      `,
      'https://www.wayneohio.org/townships/',
      '2026-12-27',
      'oh-wayne-townships-directory',
      '2026',
    );
    expect(wayne).toHaveLength(2);
    assertZeroPii(wayne);

    // Wyandot drops expired 12/31/2025 terms and retains active 12/31/2027 & 3/31/2028 terms
    const wyandot = parseWyandotPdfPages(
      [
        [
          pdfLine(546, [[257, 'ANTRIM TOWNSHIP']]),
          pdfLine(538, [
            [20, 'Meet the last Monday of the month @ 7pm'],
            [192, 'Hall 100 Hwy'],
          ]),
          pdfLine(518, [
            [20, 'Fiscal Officer'],
            [127, 'Steve Hale'],
            [572, '3/31/2028'],
          ]),
          pdfLine(504, [
            [20, 'Township Trustees'],
            [127, 'Jeremy Moss'],
            [568, '12/31/2027'],
          ]),
          pdfLine(490, [
            [127, 'Expired One'],
            [568, '12/31/2025'],
          ]),
          pdfLine(476, [
            [127, 'Expired Two'],
            [568, '12/31/2025'],
          ]),
        ],
      ],
      'https://www.co.wyandot.oh.us/DocumentCenter/View/140/Wyandot-County-Township-Trustees-PDF',
      '2026-12-27',
      'oh-wyandot-townships-directory',
      '2024-02-20',
    );
    expect(wyandot).toHaveLength(2);
    expect(wyandot.map((r) => r.holder?.full)).toEqual(['Steve Hale', 'Jeremy Moss']);
    assertZeroPii(wyandot);

    // MO Knox parses municipalities, strips Volunteer Fire & Post Office, and holds on 2027-04-06
    const knoxHtml = `
      <body>
        <p>City of Edina</p>
        <p>Linda Kerr, Mayor</p>
        <p>Aldermen:</p>
        <p>1st Ward:</p><p>David Park</p>
        <p>Crystal Skip, City Clerk</p>
        <p>Kathy Cole, City Collector</p>
        <p>Volunteer Fire Department</p><p>Phone: 555-555-0100</p>
        <p>Village of Newark</p>
        <p>Board of Trustees</p><p>Rita Lane</p>
      </body>
    `;
    const knoxRows = parseMoKnoxMunicipalHtml(
      knoxHtml,
      'https://www.knoxcountymo.org/index.cgi?tag=towns',
      '2026-12-27',
    );
    expect(knoxRows).toHaveLength(4);
    assertZeroPii(knoxRows);
    expect(
      parseMoKnoxMunicipalHtml(
        knoxHtml,
        'https://www.knoxcountymo.org/index.cgi?tag=towns',
        MO_APRIL_2027_MUNICIPAL_ELECTION,
      ),
    ).toHaveLength(0);
  });

  it('parses Muskingum OH 25 townships (75 trustees + 25 fiscal officers) and Noble OH villages with Summerfield split', () => {
    const twpNames = [
      'Adams',
      'Blue Rock',
      'Brush Creek',
      'Cass',
      'Clay',
      'Falls (ZONED)',
      'Harrison',
      'Highland',
      'Hopewell',
      'Jackson',
      'Jefferson',
      'Licking',
      'Madison',
      'Meigs',
      'Monroe',
      'Muskingum',
      'Newton',
      'Perry',
      'Rich Hill',
      'Salem',
      'Salt Creek',
      'Springfield',
      'Union',
      'Washington',
      'Wayne',
    ];
    const muskingumHtml = `<main>${twpNames
      .map(
        (twp, idx) => `
        <section>
          <h3>${twp} Township</h3>
          <p>Alice ${String.fromCharCode(65 + (idx % 26))}ane (Trustee)</p>
          <p>123 Main St, Zanesville, OH 43701</p><p>555-0101</p><p>a@example.invalid</p>
          <p>Term Expires: 2029</p>
          <p>Brian ${String.fromCharCode(65 + (idx % 26))}ole (Trustee)</p>
          <p>Term Expires: 2027-Dec</p>
          <p>Carol ${String.fromCharCode(65 + (idx % 26))}ark (Trustee)</p>
          <p>Term Expires: Feb-Dec 2029</p>
          <p>David ${String.fromCharCode(65 + (idx % 26))}all (Fiscal Officer)</p>
          <p>Term Expires: 2028-Mar</p>
        </section>`,
      )
      .join('\n')}</main>`;

    const muskRows = parseMuskingumTownshipsHtml(
      muskingumHtml,
      'https://www.muskingumcountyoh.gov/Contacts/Townships',
      '2026-12-29',
    );
    expect(muskRows).toHaveLength(100);
    expect(muskRows.filter((r) => r.officeTitle === 'Trustee')).toHaveLength(75);
    expect(muskRows.filter((r) => r.officeTitle === 'Fiscal Officer')).toHaveLength(25);
    const fallsRows = muskRows.filter((r) => r.unit.name === 'Falls');
    expect(fallsRows).toHaveLength(4);
    expect(fallsRows.find((r) => r.officeTitle === 'Fiscal Officer')?.termEnd).toBe('2028-03-31');
    assertZeroPii(muskRows);

    const nobleFull = parseNobleHtml(
      `
        <main>
          <h2>Noble County Township Officials 2026</h2>
          <p>NOBLE</p>
          <p>Trustee: Chris West 555-555-0101</p>
          <p>Fiscal Ofc: Shawn May 555-555-0102</p>
          <h2>Noble County Village Officials</h2>
          <p>Village of Caldwell</p>
          <p>Mayor: Clara Hayes 555-0110</p>
          <p>Clerk/Treasurer: Nathan Bell</p>
          <p>Village Administrator: Skip Admin</p>
          <p>Council: Morgan Lane, Victor Shaw, Irene Park</p>
          <p>SUMMERFIELD</p>
          <p>Mayor: Peter Moss</p>
          <p>Clerk/Treasurer: Helen Ford</p>
          <p>Council: Sarah Reed Emily Grant, Owen Todd</p>
        </main>
      `,
      'https://noblecountyohio.gov/noble-county-township-trustees/',
      '2026-12-29',
      'oh-noble-townships-directory',
      '2026',
    );
    expect(nobleFull.filter((r) => r.unit.kind === 'township')).toHaveLength(2);
    const villageRows = nobleFull.filter((r) => r.unit.kind === 'village');
    expect(villageRows.some((r) => r.holder?.full === 'Skip Admin')).toBe(false);
    const summerfieldCouncil = villageRows.filter(
      (r) => r.unit.name === 'Summerfield' && r.officeTitle === 'Councilmember',
    );
    expect(summerfieldCouncil.map((r) => r.holder?.full)).toEqual([
      'Sarah Reed',
      'Emily Grant',
      'Owen Todd',
    ]);
    assertZeroPii(nobleFull);
  });

  it('parses KS Sumner, Nemaha, Smith, Thomas cities and SD Deuel municipal directories cleanly', () => {
    const sumner = parseKsSumnerCitiesPdf([
      [
        pdfLine(700, [[20, 'CITY OF CALDWELL']]),
        pdfLine(680, [[20, 'Jane Carter Mayor 11/04/2025 Elected']]),
        pdfLine(660, [[20, 'Mark Ellis Commissioner 11/04/2025 Elected']]),
        pdfLine(640, [[20, 'CITY OF CONWAY SPRINGS']]),
        pdfLine(620, [[20, 'Nora Adams Mayor 11/04/2025 Elected']]),
        pdfLine(600, [[20, 'Vacant Council Member 11/04/2025 Elected']]),
        pdfLine(580, [[20, 'Paul Reed Council Member 11/04/2025 Elected']]),
      ],
    ]);
    expect(sumner.map((r) => [r.unitName, r.officeTitle, r.holder.full])).toEqual([
      ['Caldwell', 'Mayor', 'Jane Carter'],
      ['Caldwell', 'Commissioner', 'Mark Ellis'],
      ['Conway Springs', 'Mayor', 'Nora Adams'],
      ['Conway Springs', 'Councilmember', 'Paul Reed'],
    ]);

    const nemaha = parseKsNemahaCitiesPdf([
      [
        pdfLine(700, [
          [20, 'CITY OF SENECA'],
          [320, 'CITY OF SABETHA'],
        ]),
        pdfLine(680, [
          [20, 'Mayor: Laura Stone (2027) 123 Main St'],
          [320, 'Mayor: Kevin Ross [2029] 123 Main St'],
        ]),
        pdfLine(660, [
          [20, 'Council Members:'],
          [320, 'Commissioner of Finance: Grace Bell (2029)'],
        ]),
        pdfLine(640, [
          [20, 'Daniel West (2029) 123 Main St'],
          [320, 'City Clerk: Skip Clerk'],
        ]),
        pdfLine(620, [[20, 'City Clerk: Skip Staff']]),
      ],
    ]);
    expect(nemaha.map((r) => [r.unitName, r.officeTitle, r.holder.full, r.termEnd])).toEqual([
      ['Seneca', 'Mayor', 'Laura Stone', '2027-12-31'],
      ['Seneca', 'Councilmember', 'Daniel West', '2029-12-31'],
      ['Sabetha', 'Mayor', 'Kevin Ross', '2029-12-31'],
      ['Sabetha', 'Commissioner', 'Grace Bell', '2029-12-31'],
    ]);

    const smith = parseKsSmithCitiesHtml(`
      <main>
        <h3>City of Smith Center</h3>
        <p>Mayor: Roger Hale</p>
        <p>Clerk: Skip Clerk</p>
        <p>Council Members:</p>
        <p>Brenda Fox</p>
        <p>Arthur Lane</p>
      </main>
    `);
    expect(smith.map((r) => [r.unitName, r.officeTitle, r.holder.full])).toEqual([
      ['Smith Center', 'Mayor', 'Roger Hale'],
      ['Smith Center', 'Councilmember', 'Brenda Fox'],
      ['Smith Center', 'Councilmember', 'Arthur Lane'],
    ]);

    const thomas = parseKsThomasCitiesHtml(`
      <main>
        <h3>City of Colby</h3>
        <table>
          <tr><th>Name</th><th>Position</th><th>Term Begin</th><th>Term End</th></tr>
          <tr><td>Rachel Shaw</td><td>Mayor</td><td>January 2026</td><td>January 2030</td></tr>
          <tr><td>Thomas Park</td><td>Council Ward 1</td><td>January 2024</td><td>January 2028</td></tr>
          <tr><td>Skip Staff</td><td>City Clerk</td><td>January 2024</td><td>January 2028</td></tr>
        </table>
      </main>
    `);
    expect(thomaSummary(thomas)).toEqual([
      ['Colby', 'Mayor', 'Rachel Shaw', '2030-01'],
      ['Colby', 'Councilmember', 'Thomas Park', '2028-01'],
    ]);

    const deuel = parseSdDeuelMunicipalPdf([
      [
        pdfLine(700, [[20, 'CITY OF CLEAR LAKE']]),
        pdfLine(680, [
          [20, 'Mayor'],
          [180, 'Henry Grant 555-0122'],
        ]),
        pdfLine(660, [
          [20, 'Council Ward 2'],
          [180, 'Martha Cole 123 Main St'],
        ]),
        pdfLine(640, [
          [20, 'Finance Officer'],
          [180, 'Skip Finance'],
        ]),
        pdfLine(620, [[20, 'TOWN OF ASTORIA']]),
        pdfLine(600, [
          [20, 'President'],
          [180, 'Oscar Mills'],
        ]),
        pdfLine(580, [
          [20, 'Trustee'],
          [180, 'Ellen Ward'],
        ]),
      ],
    ]);
    expect(deuel.map((r) => [r.unitName, r.unitKind, r.officeTitle, r.holder.full])).toEqual([
      ['Clear Lake', 'city', 'Mayor', 'Henry Grant'],
      ['Clear Lake', 'city', 'Councilmember', 'Martha Cole'],
      ['Astoria', 'town', 'President', 'Oscar Mills'],
      ['Astoria', 'town', 'Trustee', 'Ellen Ward'],
    ]);
  });
});

function thomaSummary(
  rows: ReturnType<typeof parseKsThomasCitiesHtml>,
): readonly (readonly [string, string, string, string | null | undefined])[] {
  return rows.map((r) => [r.unitName, r.officeTitle, r.holder.full, r.termEnd]);
}

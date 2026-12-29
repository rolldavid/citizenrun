import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, readCountyLocalDirectory } from './county-local-directories.ts';
import {
  crossCheckWvSosBoe,
  isMidAtlanticTermCurrent,
  joinPdfItems,
  parseDeUdelMunicipalDirectory,
  parseMdCarrollLocalDirectory,
  parseMdFrederickLocalDirectory,
  parseMidAtlanticPerson,
  parseScAndersonLocalDirectory,
  parseScBcdcogRegionalDirectory,
  parseVaGreensvilleJarrattDirectory,
  parseVaNorthamptonLocalDirectory,
  parseWvClarityBoeContests,
  parseWvElkinsCityDirectory,
  parseWvFayetteMunicipalities,
  parseWvFlatwoodsTownDirectory,
  parseWvLocalGovElectedPage,
  parseWvMiddlebourneTownDirectory,
  parseWvRegion3RegionalDirectory,
  parseWvRegion4RegionalDirectory,
  parseWvRegion6RegionalDirectory,
  parseWvRegion9RegionalDirectory,
  parseWvSosBoeRegister,
  type MidAtlanticParseContext,
} from './midatlantic-local-directories.ts';
import { rowCarriesContact } from './types.ts';

function lineOf(y: number, ...cells: ReadonlyArray<readonly [number, string, number?]>): PdfLine {
  return cells.map(([x, str, width]) => ({ x, y, str, width: width ?? str.length * 6 }));
}

function makeCtx(
  directory: string,
  state: MidAtlanticParseContext['state'],
  county: string,
  readOn = '2026-12-27',
): MidAtlanticParseContext {
  return {
    directory,
    state,
    county,
    sourceUrl: `https://example.gov/${directory}`,
    readOn,
  };
}

function mockStreamFetcher(routes: Readonly<Record<string, string | Buffer>>): Fetcher {
  return {
    fetch() {
      return Promise.reject(new Error('fetch() should not be called; expected transient stream'));
    },
    download() {
      return Promise.reject(new Error('download() should not be called'));
    },
    async stream(req, onBody) {
      const payload = routes[req.url];
      if (payload === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
      const contentType = req.url.endsWith('.pdf')
        ? 'application/pdf'
        : req.url.endsWith('.json')
          ? 'application/json'
          : 'text/html; charset=utf-8';
      const decision = await onBody(Readable.from([bytes]), {
        status: 200,
        contentType,
        contentLength: bytes.byteLength,
        contentRange: null,
        etag: null,
        lastModified: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        aborted: decision === 'abort',
        bytes: bytes.byteLength,
      };
    },
  };
}

describe('midatlantic-local-directories shared guards', () => {
  it('enforces term-end expiry and lame-duck November/December filtering', () => {
    expect(isMidAtlanticTermCurrent('2026-05-31', '2026-12-27')).toBe(false);
    expect(isMidAtlanticTermCurrent('2026-11-30', '2026-12-27')).toBe(false);
    expect(isMidAtlanticTermCurrent('2026-12-31', '2026-12-27')).toBe(false);
    expect(isMidAtlanticTermCurrent('2027-06-30', '2026-12-27')).toBe(true);
    expect(isMidAtlanticTermCurrent('2028-12-31', '2026-12-27')).toBe(true);
  });

  it('parses names cleanly while normalizing OCR zero glitches and rejecting staff/vacancies/PII', () => {
    expect(parseMidAtlanticPerson('JARROD BR0OKS')?.full).toBe('Jarrod Brooks');
    expect(parseMidAtlanticPerson('Dr. Ann\u200be Carter')?.full).toBe('Anne Carter');
    expect(parseMidAtlanticPerson('Vacant')).toBeNull();
    expect(parseMidAtlanticPerson('City Manager Jane Doe')).toBeNull();
    expect(parseMidAtlanticPerson('123 Main Street')).toBeNull();
    expect(parseMidAtlanticPerson('mayor@example.invalid')).toBeNull();
  });

  it('joins kerning-split PDF fragments tightly while preserving column word spacing', () => {
    expect(
      joinPdfItems([
        { x: 72, y: 587, str: 'Win', width: 20 },
        { x: 92, y: 587, str: 'slow F. Burhans III', width: 100 },
      ]),
    ).toBe('Winslow F. Burhans III');
  });
});

describe('DE — University of Delaware municipal officials directory', () => {
  it('parses elected municipal officers, keeps City of New Castle distinct from County, skips festivals & appointed boards', () => {
    const html = `
      <div class="panel">
        <div class="panel-heading"><h4>New Castle County</h4></div>
        <div class="panel-body"><h2>Officials</h2><p>Monique Williams-Johns, President</p></div>
      </div>
      <div class="panel">
        <div class="panel-heading"><h4>Municipal Services Commission of the City of New Castle</h4></div>
        <div class="panel-body">
          <p>County: New Castle<br>Designation: Other<br>Date of Election: Appointed (three-year term)</p>
          <h2>Officials</h2>
          <p>Roy Sippel, President/Commissioner</p>
        </div>
      </div>
      <div class="panel">
        <div class="panel-heading"><h4>New Castle</h4></div>
        <div class="panel-body">
          <p>County: New Castle<br>Designation: City<br>Date of Election: Second Saturday in April</p>
          <h2>Officials</h2>
          <p>Morgan Bennett, Mayor<br>123 Main Street, New Castle, DE, 19720<br>Phone: 555-555-0101<br>Email: mayor@example.invalid</p>
          <p>Robert Smith, Sr., Council, District 1<br>Phone: 555-555-0101</p>
          <p>Jane Staff, Chief of Police<br>Phone: 555-555-0101</p>
          <p>Alan Lawyer, Esq., Solicitor</p>
          <h3>Special Events</h3>
          <p>Separation Day Festival, Mayor</p>
        </div>
      </div>
    `;
    const rows = parseDeUdelMunicipalDirectory(
      html,
      makeCtx('de-udel-municipal-directory', 'DE', 'New Castle'),
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows[0]).toMatchObject({
      unit: { state: 'DE', kind: 'city', name: 'New Castle', county: 'New Castle' },
      officeTitle: 'Mayor',
      holder: { full: 'Morgan Bennett' },
    });
    expect(rows[1]).toMatchObject({
      unit: { state: 'DE', kind: 'city', name: 'New Castle', county: 'New Castle' },
      officeTitle: 'City Council',
      seat: 'District 1',
      holder: { full: 'Robert Smith, Sr.' },
    });
  });
});

describe('MD — Frederick County PDF and Carroll County HTML directories', () => {
  it('parses Frederick County Executive/Council and municipalities while excluding planning commissions and liaisons', () => {
    const pages: PdfLine[][] = [
      [
        lineOf(707, [72, 'THURMONT']),
        lineOf(672, [72, 'MAYOR']),
        lineOf(657, [72, 'Jordan Parker']),
        lineOf(643, [72, 'E-mail: mayor@example.invalid']),
        lineOf(613, [72, 'PLANNING & ZONING COMMISSION']),
        lineOf(599, [72, 'Randy Waesche, Chair']),
        lineOf(496, [72, 'COMMISSIONERS']),
        lineOf(482, [72, 'Wayne A. Hooper']),
        lineOf(467, [72, 'Marty Burns']),
        lineOf(408, [72, 'BOARD OF APPEALS']),
        lineOf(394, [72, 'Kenneth Oland, Chair']),
        lineOf(218, [72, 'TOWN STAFF']),
        lineOf(203, [72, 'James Humerick, Chief Administrative Officer']),
        lineOf(135, [72, 'COUNTY PLANNING LIAISON']),
        lineOf(120, [72, 'Denis Superczynski']),
      ],
      [
        lineOf(707, [72, 'FREDERICK COUNTY']),
        lineOf(672, [72, 'COUNTY EXECUTIVE']),
        lineOf(655, [72, 'Jessica Fitzwater']),
        lineOf(553, [72, 'COUNTY COUNCIL']),
        lineOf(468, [72, 'Avery Mercer (District 1)']),
        lineOf(451, [72, 'E-mail: council1@example.invalid']),
        lineOf(129, [72, 'Tiffany Grant (At-Large)']),
      ],
    ];
    const rows = parseMdFrederickLocalDirectory(
      pages,
      makeCtx('md-frederick-local-directory', 'MD', 'Frederick'),
    );
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => `${r.unit.name}/${r.officeTitle ?? ''}:${r.holder?.full ?? ''}`),
    ).toEqual([
      'Thurmont/Mayor:Jordan Parker',
      'Thurmont/Board of Commissioners:Wayne A. Hooper',
      'Thurmont/Board of Commissioners:Marty Burns',
      'Frederick County/County Executive:Jessica Fitzwater',
      'Frederick County/County Council:Avery Mercer',
      'Frederick County/County Council:Tiffany Grant',
    ]);
    expect(rows[4]?.seat).toBe('District 1');
    expect(rows[5]?.seat).toBe('At-Large');
  });

  it('parses Carroll County mayors & councils and skips Mount Airy (stale vs Frederick County PDF)', () => {
    const html = `
      <div id="Panel1">
        <h3>Hampstead</h3>
        <div class="indent">
          Phone: 555-555-0102<br />
          <span>Mayor: Devon M. Brooks</span><br />
          123 Main Street<br />
          <span>Town Council:</span><br />
          Wayne Thomas<br />
          Diane Barrett<br /><br />
          E-Mail: <a href="mailto:town@example.invalid">town@example.invalid</a>
        </div>
        <h3>Mount Airy</h3>
        <div class="indent">
          <span>Mayor: Larry Hushour</span><br />
          <span>Town Council:</span><br />
          Karl Munder<br />
        </div>
        <h3>Westminster</h3>
        <div class="indent">
          <span>Mayor: Mona Becker</span><br />
          <span>Town Council:</span><br />
          Tony Chiavacci<br />
        </div>
      </div>
    `;
    const rows = parseMdCarrollLocalDirectory(
      html,
      makeCtx('md-carroll-local-directory', 'MD', 'Carroll'),
    );
    expect(rows).toHaveLength(5);
    expect(rows.some((r) => r.unit.name === 'Mount Airy')).toBe(false);
    expect(
      rows.find((r) => r.unit.name === 'Westminster' && r.officeTitle === 'City Council')?.holder
        ?.full,
    ).toBe('Tony Chiavacci');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

describe('VA — Northampton County and Greensville Town of Jarratt directories', () => {
  it('filters expired 2026 town terms and appointed Treasurer while stripping street addresses', () => {
    const html = `
      <body>
        <p>BOARD OF SUPERVISORS</p>
        <p>Terms below begin: January 1, 2026</p>
        <p>Next Election: November 2029</p>
        <p>District 1</p>
        <p>A. Jordan Ellis</p>
        <p>123 Main St</p>
        <p>Cape Charles, VA 23310</p>
        <p>555-555-0103</p>
        <p>CONSTITUTIONAL OFFICERS</p>
        <p>TREASURER (1 Year Appointment)</p>
        <p>Next Election: November 2026</p>
        <p>Taylor N. Quinn</p>
        <p>SHERIFF (4 Year Term)</p>
        <p>Next Election: November 2027</p>
        <p>Casey L. Morgan, Jr.</p>
        <p>PO Box 1</p>
        <p>ELECTED OFFICIALS: TOWN</p>
        <p>TOWN OF CAPE CHARLES</p>
        <p>MAYOR (4 Year Term)</p>
        <p>(Beginning January 1, 2023)</p>
        <p>Riley M. Foster</p>
        <p>100 Main Ave</p>
        <p>MEMBER OF TOWN COUNCIL (4 Year Term) (Beginning January 1, 2025)</p>
        <p>Jamie Brooks</p>
        <p>200 Oak Lane</p>
      </body>
    `;
    const rows = parseVaNorthamptonLocalDirectory(
      html,
      makeCtx('va-northampton-local-directory', 'VA', 'Northampton'),
    );
    expect(rows).toHaveLength(3);
    expect(
      rows.map(
        (r) => `${r.unit.name}/${r.officeTitle ?? ''}:${r.holder?.full ?? ''}@${r.termEnd ?? ''}`,
      ),
    ).toEqual([
      'Northampton County/Board of Supervisors:A. Jordan Ellis@2029-12-31',
      'Northampton County/Sheriff:Casey L. Morgan, Jr.@2027-12-31',
      'Cape Charles/Town Council:Jamie Brooks@2028-12-31',
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Town of Jarratt Mayor and Town Council while excluding staff and planning commission', () => {
    const html = `
      <div>
        <strong>Leadership</strong>
        <ul>
          <li>Brandon M. Rawlings, Mayor</li>
          <li>Patricia F. Warf, Town Manager</li>
          <li>Judy W. Houchins, Town Clerk/Treasurer</li>
        </ul>
        <strong>Town Council</strong>
        <ul>
          <li>Anne W. Brown, President of Council</li>
          <li>G. Adam Byers, Member</li>
        </ul>
        <strong>Town Officials</strong>
        <ul>
          <li>Kyle Wells, Fire Chief</li>
        </ul>
      </div>
    `;
    const rows = parseVaGreensvilleJarrattDirectory(
      html,
      makeCtx('va-greensville-jarratt-directory', 'VA', 'Greensville'),
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => `${r.officeTitle ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'Mayor:Brandon M. Rawlings',
      'Town Council:Anne W. Brown',
      'Town Council:G. Adam Byers',
    ]);
  });
});

describe('SC — BCDCOG 2026 Regional Directory and Anderson County PDFs', () => {
  it('splits BCDCOG spreads by x-coordinate, drops 2026 expired terms/appointed/ex-officio, keeps Charleston City vs County apart', () => {
    const pages: PdfLine[][] = [
      // Page 1: City of Charleston (left half + Districts 9-10 overflow on right half)
      [
        lineOf(579, [114, 'CITY OF CHARLESTON'], [523, 'CITY OF CHARLESTON']),
        lineOf(523, [147, 'WILLIAM S. COGSWELL, JR.'], [503, 'DISTRICT 9'], [666, 'DISTRICT 10']),
        lineOf(513, [181, 'MAYOR'], [484, 'WILLIAM P. TINKLER'], [652, 'STEPHEN BOWDEN']),
        lineOf(
          460,
          [158, 'Term Expires 1/2028'],
          [485, 'Term Expires 1/2028'],
          [649, 'Term Expires 1/2030'],
        ),
        lineOf(437, [94, 'DISTRICT 1'], [258, 'DISTRICT 2']),
        lineOf(425, [88, 'BOYD GREGG'], [249, 'KEVIN SHEALY']),
        lineOf(372, [75, 'Term Expires 1/2028'], [240, 'Term Expires 1/2030']),
        lineOf(354, [490, 'CLERK TO COUNCIL']),
        lineOf(342, [497, 'Jennifer Cook']),
      ],
      // Page 2: North Charleston Sewer District (appointed -> skipped completely)
      [
        lineOf(
          579,
          [54, 'NORTH CHARLESTON SEWER DISTRICT'],
          [464, 'NORTH CHARLESTON SEWER DISTRICT'],
        ),
        lineOf(523, [152, 'MELINDA A. CHAMBERS']),
        lineOf(459, [157, 'Term Expires 7/2028']),
        lineOf(128, [540, 'NEXT APPOINTMENT DATE:'], [632, 'July 2026']),
      ],
      // Page 3: Charleston Water System (drops EX-OFFICIO and expired 2026, keeps unexpired elected)
      [
        lineOf(579, [88, 'CHARLESTON WATER SYSTEM'], [497, 'CHARLESTON WATER SYSTEM']),
        lineOf(523, [152, 'THOMAS B. PRITCHARD']),
        lineOf(513, [175, 'CHAIRMAN']),
        lineOf(458, [156, 'Term Expires 12/2029']),
        lineOf(435, [73, 'KATHLEEN G. WILSON'], [243, 'PERRY K. WARING']),
        lineOf(425, [92, 'VICE-CHAIR'], [257, 'EX-OFFICIO']),
        lineOf(370, [74, 'Term Expires 12/2026'], [240, 'Term Expires 1/2028']),
      ],
    ];
    const rows = parseScBcdcogRegionalDirectory(
      pages,
      makeCtx('sc-bcdcog-regional-directory', 'SC', 'Charleston'),
    );
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map(
        (r) => `${r.unit.name}/${r.officeTitle ?? ''}[${r.seat ?? ''}]:${r.holder?.full ?? ''}`,
      ),
    ).toEqual([
      'Charleston/Mayor[]:William S. Cogswell, Jr.',
      'Charleston/City Council[District 1]:Boyd Gregg',
      'Charleston/City Council[District 2]:Kevin Shealy',
      'Charleston/City Council[District 9]:William P. Tinkler',
      'Charleston/City Council[District 10]:Stephen Bowden',
      'Charleston Water System/Commissioners of Public Works[]:Thomas B. Pritchard',
    ]);

    // Pre-election edition guard (2026-03 < 2026-11-03): holds Dec 2026 seats even on an October
    // read date while preserving staggered 2027/2028/2029 seats.
    const staleRows = parseScBcdcogRegionalDirectory(pages, {
      ...makeCtx('sc-bcdcog-regional-directory', 'SC', 'Charleston'),
      readOn: '2026-10-15',
      editionDate: '2026-03',
      lastElectionDate: '2026-11-03',
    });
    expect(staleRows.some((r) => r.holder?.full === 'Kathleen G. Wilson')).toBe(false);
    expect(staleRows.some((r) => r.holder?.full === 'Thomas B. Pritchard')).toBe(true);
  });

  it('scopes Anderson County 2024 PDF strictly to water/sewer and watershed districts', () => {
    const pages: PdfLine[][] = [
      [
        lineOf(700, [35, 'County Council']),
        lineOf(680, [36, 'District 1'], [108, 'Chris Sullivan [R]']),
        lineOf(395, [35, 'Homeland Park Water and Sewer Commissioners']),
        lineOf(379, [35, 'Homeland Park Water and Sewer – 100 Main St Anderson 29624 (555-0104)']),
        lineOf(352, [35, 'Dennis Chastain'], [212, 'Dakota Wicker']),
        lineOf(225, [35, 'Piedmont Public Service District']),
        lineOf(182, [35, 'C. E. Poore, Jr.'], [180, 'Al McAbee']),
      ],
      [
        lineOf(728, [36, 'WATERSHEDS']),
        lineOf(688, [35, 'Big Creek Watershed']),
        lineOf(653, [35, 'Al Rentz']),
      ],
    ];
    const rows = parseScAndersonLocalDirectory(
      pages,
      makeCtx('sc-anderson-local-directory', 'SC', 'Anderson'),
    );
    expect(rows).toHaveLength(5);
    expect(rows.some((r) => r.holder?.full.includes('Sullivan'))).toBe(false);
    expect(rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}`)).toEqual([
      'Homeland Park Water and Sewer District:Dennis Chastain',
      'Homeland Park Water and Sewer District:Dakota Wicker',
      'Piedmont Public Service District:C. E. Poore, Jr.',
      'Piedmont Public Service District:Al McAbee',
      'Big Creek Watershed Conservation District:Al Rentz',
    ]);
  });
});

describe('WV — Region 3 PDF, SOS Board of Education cross-check, Regional Councils, and Town pages', () => {
  it('holds Region 3 municipalities whose printed Next Municipal Election already passed and keeps current towns', () => {
    const pages: PdfLine[][] = [
      [
        lineOf(742, [255, 'BOONE COUNTY']),
        lineOf(594, [72, 'County Commissioners:'], [346, 'Brett Kuhn, Commissioner']),
        lineOf(580, [346, 'Jacob Messer, Commissioner']),
        lineOf(536, [72, 'County Clerk:'], [346, 'Roger Toney']),
      ],
      [
        lineOf(742, [239, 'TOWN OF BANCROFT']),
        lineOf(565, [72, 'Mayor:'], [346, 'Jami Beth Echols']),
        lineOf(477, [72, 'Town Council Members:']),
        lineOf(448, [72, 'Bethany Adkins']),
        lineOf(272, [72, 'Date of Next Municipal Election:'], [346, 'November 2026']),
      ],
      [
        lineOf(742, [253, 'CITY OF DUNBAR']),
        lineOf(580, [72, 'Mayor:'], [346, 'Scott E. Elliott']),
        lineOf(316, [72, 'City Council Members:']),
        lineOf(287, [72, 'First Ward:'], [346, 'Howard “Beech” Reynolds']),
        lineOf(272, [346, 'Sierra Sovine']),
        lineOf(111, [72, 'Dates of Regular Council Meetings:'], [346, '1st & 3rd Monday']),
        lineOf(82, [72, 'Police Chief:'], [346, 'John Garten']),
        lineOf(50, [72, 'Date of next Municipal Election:'], [346, 'November 2028']),
      ],
    ];
    const rows = parseWvRegion3RegionalDirectory(
      pages,
      makeCtx('wv-region3-regional-directory', 'WV', 'Kanawha'),
    );
    expect(rows.some((r) => r.unit.name === 'Bancroft')).toBe(false);
    expect(rows.some((r) => r.holder?.full.includes('Garten'))).toBe(false);
    expect(
      rows.map(
        (r) => `${r.unit.name}/${r.officeTitle ?? ''}[${r.seat ?? ''}]:${r.holder?.full ?? ''}`,
      ),
    ).toEqual([
      'Boone County/County Commission[]:Brett Kuhn',
      'Boone County/County Commission[]:Jacob Messer',
      'Dunbar/Mayor[]:Scott E. Elliott',
      'Dunbar/City Council[Ward 1]:Howard "Beech" Reynolds',
      'Dunbar/City Council[Ward 1]:Sierra Sovine',
    ]);
  });

  it('cross-checks WV SOS 2025 Board of Education against May 2024 Clarity ENR full-term contests', () => {
    const sosHtml = `
      <table>
        <tr><td>Martin Durst</td><td>Barbour</td><td>Board of Education</td></tr>
        <tr><td>Adam Starks</td><td>Barbour</td><td>Board of Education</td></tr>
        <tr><td>Joanne Mcconnell</td><td>Barbour</td><td>Board of Education</td></tr>
        <tr><td>Chuck Gibson</td><td>Boone</td><td>Board of Education</td></tr>
        <tr><td>Vacant</td><td>Boone</td><td>Board of Education</td></tr>
      </table>
    `;
    const register = parseWvSosBoeRegister(sosHtml);
    const barbour = parseWvClarityBoeContests('Barbour', {
      Contests: [
        {
          C: 'NONPARTISAN BOARD OF EDUCATION',
          VF: 2,
          CH: ['MARTIN G DURST', 'MAUREEN LASKY-SETCHELL', 'ADAM STARKS'],
          V: [1550, 1195, 1787],
        },
        {
          C: 'Board of Education Levy',
          VF: 1,
          CH: ['FOR THE LEVIES', 'AGAINST THE LEVIES'],
          V: [2809, 1495],
        },
      ],
    });
    const boone = parseWvClarityBoeContests('Boone', {
      Contests: [
        {
          C: 'NONPARTISAN BOARD OF EDUCATION',
          VF: 2,
          CH: ["CHARLES 'CHUCK' GIBSON", 'STEVEN MORRIS'],
          V: [1888, 1207],
        },
      ],
    });
    const map = new Map([
      ['barbour', barbour],
      ['boone', boone],
    ]);
    const rows = crossCheckWvSosBoe(
      register,
      map,
      makeCtx('wv-sos-school-boards', 'WV', 'Kanawha'),
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => `${r.unit.name}:${r.holder?.full ?? ''}@${r.termEnd ?? ''}`)).toEqual([
      'Barbour County Schools:Martin Durst@2028-06-30',
      'Barbour County Schools:Adam Starks@2028-06-30',
      'Boone County Schools:Chuck Gibson@2028-06-30',
    ]);
  });

  it('parses Fayette County, Region 4, Region 6, Region 9, Middlebourne, Cairo, Clearview, Flatwoods, and Elkins cleanly', () => {
    const fayette = parseWvFayetteMunicipalities(
      `<table class="ms-rteTable-default"><tr><td><p>Smithers</p><p>Mayor - Dr. Ann\u200be Carter</p><p>(555) 555-0105</p></td></tr></table>`,
      makeCtx('wv-fayette-municipalities', 'WV', 'Fayette'),
    );
    expect(fayette).toHaveLength(1);
    expect(fayette[0]?.holder?.full).toBe('Anne Carter');

    const reg4 = parseWvRegion4RegionalDirectory(
      `<div class="et_pb_text_inner"><h4>Mayors of Fayette County</h4>
         <p>Robin Parker, Town of Ansted<br><a href="mailto:mayor@example.invalid">mayor@example.invalid</a></p>
         <p>Damita Johnson Mayor's Designee, City of Oak Hill</p></div>
       <div class="et_pb_text_inner"><h4>Private Sector</h4><p>Charles Smallwood, Private Sector</p></div>`,
      makeCtx('wv-region4-regional-directory', 'WV', 'Greenbrier'),
    );
    expect(reg4).toHaveLength(1);
    expect(reg4[0]?.holder?.full).toBe('Robin Parker');

    const astroProps = JSON.stringify({
      membersByCounty: [
        1,
        [
          [
            0,
            {
              county: [0, 'Doddridge'],
              members: [
                1,
                [
                  [
                    0,
                    {
                      fullName: [0, 'Kortni Sandridge, Mayor'],
                      role: [0, 'Elected Official'],
                      townCompany: [0, 'Town of West Union'],
                    },
                  ],
                  [
                    0,
                    {
                      fullName: [0, 'Jennifer Wilt'],
                      role: [0, 'Executive Director'],
                      townCompany: [0, 'Dodd Economic Authority'],
                    },
                  ],
                ],
              ],
            },
          ],
        ],
      ],
    });
    const reg6 = parseWvRegion6RegionalDirectory(
      `<astro-island component-url="/_astro/CouncilMembersTabs.js" props='${astroProps}'></astro-island>`,
      makeCtx('wv-region6-regional-directory', 'WV', 'Marion'),
    );
    expect(reg6).toHaveLength(1);
    expect(reg6[0]?.holder?.full).toBe('Kortni Sandridge');

    const reg9 = parseWvRegion9RegionalDirectory(
      `<strong>Carey Gano - Mayor of Hedgesville</strong>
       <strong>Devin Abe - Town of Paw Paw Councilman</strong>
       <strong>William Clark - Morgan County Commissioner</strong>
       <strong>Andy Blake - City of Martinsburg Appointee</strong>`,
      makeCtx('wv-region9-regional-directory', 'WV', 'Berkeley'),
    );
    expect(reg9).toHaveLength(3);

    const mid = parseWvMiddlebourneTownDirectory(
      `<p>Mayor - David Myers</p><p>Recorder - Madellyn Archer</p><p>Council Members - Ben Thomas, William Jenkins</p>`,
      makeCtx('wv-middlebourne-town-directory', 'WV', 'Tyler'),
    );
    expect(mid).toHaveLength(4);

    const cairo = parseWvLocalGovElectedPage(
      `<h2>Mayor</h2><div>Denise Nikki Collins</div><h2>Council Members</h2>Desperado Hiley<div>Sarah Rose</div>`,
      { kind: 'town', name: 'Cairo', county: 'Ritchie' },
      makeCtx('wv-cairo-town-directory', 'WV', 'Ritchie'),
    );
    expect(cairo).toHaveLength(3);

    const clearview = parseWvLocalGovElectedPage(
      `<h2>Mayor</h2><div>Leslie Campbell</div><h2>Council Members</h2><div>Patricia Cooley</div><div>Kathy Fry (Recorder)</div><div>Jody Wagner (Treasurer)</div>`,
      { kind: 'village', name: 'Clearview', county: 'Ohio' },
      makeCtx('wv-clearview-village-directory', 'WV', 'Ohio'),
    );
    expect(clearview).toHaveLength(4);

    const flatwoods = parseWvFlatwoodsTownDirectory(
      `<main>
        <p>The current term ends June 30, 2029.</p>
        <p>Mayor Dale A. Ball</p>
        <p>Recorder/Treasurer Lisa Hamrick</p>
        <h2>Council Members:</h2>
        <p>Brenda Ball</p>
        <p>Coming soon: Bios for new council members Zack Harrison and Nathan Lancaster.</p>
      </main>
      <footer><p>Official Town Use</p></footer>`,
      makeCtx('wv-flatwoods-town-directory', 'WV', 'Braxton'),
    );
    expect(flatwoods).toHaveLength(5);
    expect(flatwoods.some((r) => r.holder?.full.includes('Official'))).toBe(false);

    const elkins = parseWvElkinsCityDirectory(
      `<div class="card-title"><h3>First Ward</h3></div>
       <div class="card-content">
         <div class="cell"><h4>Robert Chenoweth</h4><h6 class="meta-team-title">City Council Member</h6><p class="term"><em>Term ends: June 30, 2029</em></p></div>
         <div class="cell"><h4>Expired Member</h4><h6 class="meta-team-title">City Council Member</h6><p class="term"><em>Term ends: June 30, 2025</em></p></div>
       </div>`,
      makeCtx('wv-elkins-city-directory', 'WV', 'Randolph'),
    );
    expect(elkins).toHaveLength(1);
    expect(elkins[0]).toMatchObject({
      unit: { state: 'WV', kind: 'city', name: 'Elkins', county: 'Randolph' },
      officeTitle: 'City Council',
      seat: 'Ward 1',
      holder: { full: 'Robert Chenoweth' },
      termEnd: '2029-06-30',
    });
  });

  it('dispatches midatlantic_local_directory entries via readCountyLocalDirectory with zero PII', async () => {
    const entry = countyLocalDirectories('WV').find(
      (e) => e.directory === 'wv-middlebourne-town-directory',
    );
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    const ctx = fixtureContext({
      now: new Date('2026-12-27T12:00:00Z'),
      bucket: createMemoryBucket(),
      fetcher: mockStreamFetcher({
        'https://middlebourne.wv.gov/elected-officials':
          '<p>Mayor - David Myers</p><p>Recorder - Madellyn Archer</p><p>Council Members - Ben Thomas, William Jenkins</p>',
      }),
    });
    const res = await readCountyLocalDirectory(ctx, entry);
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(4);
      expect(res.counts.droppedContact).toBe(0);
    }
  });
});

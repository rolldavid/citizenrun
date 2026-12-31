import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import { evaluateDirectoryTermHold } from '../../stages/local/roster-retention.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import {
  KS_CLERK_HANDOVER_DATE,
  KS_CLERK_NEW_TERM_END,
  KS_CLERK_PRIOR_TERM_END,
  KS_TRUSTEE_TREASURER_TERM_END,
  ND_FIVE_SUPERVISOR_TOWNSHIPS,
  ND_MARCH_2027_MEETING,
  ND_MARCH_2028_MEETING,
  classifyPlainsOffice,
  finalizePlainsCandidates,
  isHeldByDakotaMeetingTurnover,
  isHeldByKsClerkTurnover,
  isNdBiennialTownshipOffice,
  isNdSupervisorLastKnown,
  parseKsChaseXlsRows,
  parseKsDickinsonPdf,
  parseKsLeavenworthPdf,
  parseKsMcPhersonPdf,
  parseKsRooksHtml,
  parseKsThomasSchoolsHtml,
  parseNdBottineauDocText,
  parseNdDivideTabsHtml,
  parseNdPembinaHtml,
  parseNdSheridanXlsxRows,
  parseNdTraillPdf,
  parseNdWilliamsHtml,
  parsePlainsCountyDirectoryBytes,
  parsePlainsMatrixPdf,
  parsePlainsTabularGrid,
  parseSdBruleXlsxRows,
  resolvePlainsFreshness,
} from './plains-county-directories.ts';
import { rowCarriesContact } from './types.ts';

function makeEntry(
  overrides: Partial<CountyLocalDirectoryEntry> & {
    readonly directory: string;
    readonly state: string;
    readonly county: string;
  },
): CountyLocalDirectoryEntry {
  return {
    directory: overrides.directory,
    state: overrides.state,
    county: overrides.county,
    county_geoid: overrides.county_geoid ?? '38105',
    publisher: overrides.publisher ?? `${overrides.county} County`,
    landing_url: overrides.landing_url ?? 'https://example.gov/townships',
    edition_link: overrides.edition_link ?? {
      href_pattern: null,
      text_pattern: null,
      direct_url: 'https://example.gov/townships',
      pick: 'direct',
    },
    format: overrides.format ?? 'html',
    shape: 'plains_county_book',
    voter_report_kind: null,
    term_date_order: 'none',
    term_end_day: null,
    skip_words: [],
    expected_refresh_by: '2027-06-30',
    turnover_hold_on: overrides.turnover_hold_on ?? null,
    edition_date: overrides.edition_date !== undefined ? overrides.edition_date : '2026-08-17',
    last_election_date:
      overrides.last_election_date !== undefined ? overrides.last_election_date : null,
    effective_from: null,
    expected_kinds: overrides.expected_kinds ?? ['township'],
    county_board: null,
    column_split: false,
    title_after_name: false,
    name_order: 'first_last',
    max_bytes: null,
    notes: null,
  };
}

function pdfRow(cells: readonly (readonly [number, string])[]): PdfLine {
  return cells.map(([x, str]) => ({ x, y: 100, str, width: str.length * 5 }));
}

describe('plains county directories register wiring', () => {
  it('registers all 84 verified North Dakota, South Dakota, and Kansas county directories', () => {
    const nd = countyLocalDirectories('ND');
    const sd = countyLocalDirectories('SD');
    const ks = countyLocalDirectories('KS');
    expect(nd).toHaveLength(25);
    expect(sd).toHaveLength(18);
    expect(ks).toHaveLength(41);
    expect(countyLocalDirectoryReaders('ND')).toHaveLength(25);
    expect(countyLocalDirectoryReaders('SD')).toHaveLength(18);
    expect(countyLocalDirectoryReaders('KS')).toHaveLength(41);
    expect([...nd, ...sd, ...ks].every((e) => e.shape === 'plains_county_book')).toBe(true);
    expect(ND_FIVE_SUPERVISOR_TOWNSHIPS.size).toBe(8);
  });
});

describe('proven freshness guard and stale CMS date trap', () => {
  it('emits undated pages with asOf null and undated note before turnover, and holds them once turnover passes', async () => {
    const entry = makeEntry({
      directory: 'ks-marshall-townships-directory',
      state: 'KS',
      county: 'Marshall',
      county_geoid: '20117',
      edition_date: null,
      last_election_date: '2024-11-05',
      turnover_hold_on: '2027-01-11',
    });
    const html = `
      <table>
        <tr><th>Township</th><th>Trustee</th><th>Treasurer</th><th>Clerk</th></tr>
        <tr><td>Balderson</td><td>Alice Mercer</td><td>Brian Foster</td><td>Clara Hayes</td></tr>
      </table>`;
    const beforeTurnover = await parsePlainsCountyDirectoryBytes({
      entry,
      bytes: Buffer.from(html, 'utf8'),
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
    });
    expect(beforeTurnover.freshnessBlocked).toBeNull();
    expect(beforeTurnover.rows).toHaveLength(3);
    expect(beforeTurnover.rows.every((r) => r.asOf === null)).toBe(true);
    expect(
      beforeTurnover.rows.every((r) => r.quote.includes('[undated page; read 2026-12-27]')),
    ).toBe(true);

    const afterTurnover = await parsePlainsCountyDirectoryBytes({
      entry,
      bytes: Buffer.from(html, 'utf8'),
      sourceUrl: entry.landing_url,
      readOn: '2027-01-15',
    });
    expect(afterTurnover.freshnessBlocked).toBe('unproven_freshness');
    expect(afterTurnover.rows).toHaveLength(0);
  });

  it('refuses stale editions predating the last election', () => {
    const stale = resolvePlainsFreshness({
      entry: { edition_date: '2022', last_election_date: '2024-11-05' },
    });
    expect(stale).toEqual({ ok: false, reason: 'stale_edition' });
  });

  it('trusts verified edition_date over a lying 2020 CMS modified_time header (Williams County ND)', async () => {
    const entry = makeEntry({
      directory: 'nd-williams-townships-directory',
      state: 'ND',
      county: 'Williams',
      county_geoid: '38105',
      edition_date: '2026-06-30',
      last_election_date: null,
    });
    const html = `
      <html>
        <head><meta property="article:modified_time" content="2020-11-24T18:49:13+00:00" /></head>
        <body>
          <div class="panel panel-default accordion">
            <div class="panel-heading"><h3 class="panel-title">Missouri Ridge Township</h3></div>
            <div class="panel-body"><table>
              <tr><th>Position</th><th>Name</th><th>Phone</th></tr>
              <tr><td>Supervisor Chairman</td><td>Ben Marquis</td><td>701-555-0101</td></tr>
              <tr><td>Supervisor</td><td>Bryce Christofferson</td><td>701-555-0102</td></tr>
              <tr><td>Supervisor</td><td>Kaylie Turner</td><td>701-555-0103</td></tr>
              <tr><td>Supervisor</td><td>Todd Hinricksen</td><td>701-555-0104</td></tr>
              <tr><td>Supervisor</td><td>Kyle Hanson</td><td>701-555-0105</td></tr>
              <tr><td>Clerk-Treasurer</td><td>Hannah Olson</td><td>701-555-0106</td></tr>
            </table></div>
          </div>
          <div class="panel panel-default accordion">
            <div class="panel-heading"><h3 class="panel-title">Athens Township</h3></div>
            <div class="panel-body"><table>
              <tr><th>Position</th><th>Name</th><th>Phone</th></tr>
              <tr><td>Supervisor Chairman</td><td>Larry Njos</td><td>701-555-0111</td></tr>
              <tr><td>Supervisor</td><td>Larry Berg</td><td>701-555-0112</td></tr>
              <tr><td>Supervisor</td><td>Terry Njos</td><td>701-555-0113</td></tr>
              <tr><td>Supervisor</td><td>Stan Grev</td><td>701-555-0114</td></tr>
              <tr><td>Clerk-Treasurer</td><td>Joanne Njos</td><td>701-555-0115</td></tr>
            </table></div>
          </div>
        </body>
      </html>`;
    const result = await parsePlainsCountyDirectoryBytes({
      entry,
      bytes: Buffer.from(html, 'utf8'),
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
    });
    expect(result.freshnessBlocked).toBeNull();
    // Missouri Ridge (verified 5-supervisor board) yields 5 supervisors + Clerk + Treasurer = 7 rows.
    const mrRows = result.rows.filter((r) => r.unit.name === 'Missouri Ridge');
    expect(mrRows).toHaveLength(7);
    expect(mrRows.filter((r) => r.officeTitle === 'Supervisor')).toHaveLength(5);
    expect(mrRows.filter((r) => r.officeTitle === 'Clerk')[0]?.holder?.full).toBe('Hannah Olson');
    expect(mrRows.filter((r) => r.officeTitle === 'Treasurer')[0]?.holder?.full).toBe(
      'Hannah Olson',
    );
    expect(mrRows.filter((r) => r.officeTitle === 'Clerk')[0]?.quote).toContain('Clerk-Treasurer');
    // Athens prints 4 supervisors and is held back fail-closed without guessing 3 of 4.
    expect(result.heldBackUnits).toEqual(['Athens']);
    expect(result.rows.filter((r) => r.unit.name === 'Athens')).toHaveLength(0);
    expect(result.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

describe('combined Clerk-Treasurer expansion and board-size guards', () => {
  it('expands combined Clerk-Treasurer into Clerk and Treasurer only when separate offices are absent', () => {
    const entry = makeEntry({
      directory: 'nd-ransom-townships-directory',
      state: 'ND',
      county: 'Ransom',
      county_geoid: '38073',
      edition_date: '2026-08-17',
    });
    const grid = [
      ['Township', 'First', 'Last', 'Address', 'Town', 'State', 'Zip', 'Office', 'Phone', 'E-mail'],
      [
        'Aliceton',
        'Eric',
        'Mairs',
        '7351 134th Ave SE',
        'Lisbon',
        'ND',
        '58054',
        'Sup. Chair (RO)',
        '701-555-0100',
        'a@example.com',
      ],
      [
        'Aliceton',
        'Tim',
        'Larson',
        '7652 136th Ave SE',
        'Lisbon',
        'ND',
        '58054',
        'Sup (RO)',
        '701-555-0101',
        '',
      ],
      [
        'Aliceton',
        'Tyler',
        'Qual',
        '13361 73rd St SE',
        'Lisbon',
        'ND',
        '58054',
        'Sup (ZA)',
        '701-555-0102',
        '',
      ],
      [
        'Aliceton',
        'Thatcher',
        'Peterson',
        '13603 78th St SE',
        'Milnor',
        'ND',
        '58060',
        'Tr & Cl',
        '701-555-0103',
        't@example.com',
      ],
      [
        'Aliceton',
        'Teresa',
        'Haecherl',
        'Courthouse',
        'Lisbon',
        'ND',
        '58054',
        'AS',
        '701-555-0104',
        '',
      ],
    ];
    const candidates = parsePlainsTabularGrid(grid, {
      state: 'ND',
      unitKind: 'township',
      unitCol: 0,
      nameCols: [1, 2],
      titleCol: 7,
      fillDownUnit: true,
    });
    const result = finalizePlainsCandidates({
      entry,
      candidates,
      unreadLines: [],
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
      editionDate: '2026-08-17',
    });
    expect(result.rows).toHaveLength(5);
    expect(result.rows.filter((r) => r.officeTitle === 'Supervisor')).toHaveLength(3);
    expect(result.rows.filter((r) => r.officeTitle === 'Clerk')[0]?.holder?.full).toBe(
      'Thatcher Peterson',
    );
    expect(result.rows.filter((r) => r.officeTitle === 'Treasurer')[0]?.holder?.full).toBe(
      'Thatcher Peterson',
    );
    expect(result.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('excludes deputy Clerk/Treas (DPT) and drops expired 03-2026 Pembina rows', () => {
    expect(classifyPlainsOffice('Clerk/Treas (DPT)', 'township', 'ND')).toBeNull();
    const html = `
      <table>
        <tr><td>Cavalier</td></tr>
        <tr><td>Curtis Morrison</td><td>Supervisor</td><td>03-2028</td></tr>
        <tr><td>Dale Anderson</td><td>Supervisor, Chm</td><td>03-2026</td></tr>
        <tr><td>John Jenson</td><td>Supervisor</td><td>03-2027</td></tr>
        <tr><td>Karen Morrison</td><td>Clerk/Treas</td><td>03-2027</td></tr>
        <tr><td>Vicki Tongen</td><td>Clerk/Treas (DPT)</td><td>03-2026</td></tr>
      </table>`;
    const candidates = parseNdPembinaHtml(html);
    const entry = makeEntry({
      directory: 'nd-pembina-townships-directory',
      state: 'ND',
      county: 'Pembina',
      county_geoid: '38067',
      edition_date: '2025-03',
    });
    const result = finalizePlainsCandidates({
      entry,
      candidates,
      unreadLines: [],
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
      editionDate: '2025-03',
    });
    expect(result.heldBackUnits).toEqual([]);
    expect(result.expiredTermRows).toBe(1);
    expect(result.rows.map((r) => `${r.officeTitle ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'Supervisor:Curtis Morrison',
      'Supervisor:John Jenson',
      'Clerk:Karen Morrison',
      'Treasurer:Karen Morrison',
    ]);
  });
});

describe('Kansas clerk handover and Dakota meeting handover guards', () => {
  it('holds pre-handover KS clerks on 2027-01-11 while keeping trustees and treasurers active', () => {
    expect(
      isHeldByKsClerkTurnover({
        state: 'KS',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: '2026-12-27',
        editionDate: '2026-08-18',
        termEnd: KS_CLERK_PRIOR_TERM_END,
      }),
    ).toBe(false);
    expect(
      isHeldByKsClerkTurnover({
        state: 'KS',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: KS_CLERK_HANDOVER_DATE,
        editionDate: '2026-08-18',
        termEnd: KS_CLERK_PRIOR_TERM_END,
      }),
    ).toBe(true);
    expect(
      isHeldByKsClerkTurnover({
        state: 'KS',
        unitKind: 'township',
        officeTitle: 'Trustee',
        readOn: KS_CLERK_HANDOVER_DATE,
        editionDate: '2026-08-18',
        termEnd: KS_TRUSTEE_TREASURER_TERM_END,
      }),
    ).toBe(false);
  });

  it('holds Chase County incoming 2026-2030 clerks before 2027-01-11 and seats them on 2027-01-11', () => {
    const entry = makeEntry({
      directory: 'ks-chase-townships-directory',
      state: 'KS',
      county: 'Chase',
      county_geoid: '20017',
      format: 'xls',
      edition_date: '2026-12-01',
      last_election_date: '2024-11-05',
    });
    const rows = [
      ['TOWNSHIP OFFICERS'],
      ['Township', '', 'Trustee (2024-2028)', 'Treasurer (2024-2028)', 'Clerk (2026-2030)'],
      ['Bazaar', '', 'Tom Heathman', 'Gerre Heathman', 'Shelly Reyer'],
    ];
    const candidates = parseKsChaseXlsRows(rows);
    const before = finalizePlainsCandidates({
      entry,
      candidates,
      unreadLines: [],
      sourceUrl: entry.landing_url,
      readOn: '2026-12-27',
      editionDate: '2026-12-01',
    });
    expect(before.rows.map((r) => r.officeTitle)).toEqual(['Trustee', 'Treasurer']);
    expect(before.heldTurnoverRows).toBe(1);

    const onHandover = finalizePlainsCandidates({
      entry,
      candidates,
      unreadLines: [],
      sourceUrl: entry.landing_url,
      readOn: KS_CLERK_HANDOVER_DATE,
      editionDate: '2026-12-01',
    });
    expect(onHandover.rows.map((r) => r.officeTitle)).toEqual(['Trustee', 'Treasurer', 'Clerk']);
    expect(onHandover.rows.find((r) => r.officeTitle === 'Clerk')?.termEnd).toBe(
      KS_CLERK_NEW_TERM_END,
    );
  });

  it('holds pre-March-2026 Dakota clerks, treasurers, and supervisors without per-row terms while retaining explicit future terms', () => {
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: '2026-12-27',
        editionDate: '2025-11-13',
      }),
    ).toBe(true);
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-27',
        editionDate: '2025-11-13',
      }),
    ).toBe(true);
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-27',
        editionDate: '2025-11-13',
        termEnd: '2027-03',
      }),
    ).toBe(false);
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'SD',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2027-03-02',
        editionDate: '2026-11-24',
      }),
    ).toBe(true);
  });
});

describe('reusable plains layout parsers', () => {
  it('parses Divide JSON tabs while skipping the Township Officers Association tab', () => {
    const tabsJson = JSON.stringify([
      {
        paneId: 'p0',
        title: 'Township Officers Association',
        content: '<table><tr><td>PRESIDENT</td><td>MIKE ELSBERND</td></tr></table>',
      },
      {
        paneId: 'p1',
        title: 'Alexandria',
        content:
          '<table><tr><td>Chairman</td><td>John Smith</td></tr><tr><td>Supervisor</td><td>Mary Jones</td></tr><tr><td>Supervisor</td><td>Paul Brown</td></tr><tr><td>Clerk/Treasurer</td><td>Jane Miller</td></tr></table>',
      },
    ]);
    const cands = parseNdDivideTabsHtml(`<script>var tabs = ${tabsJson};</script>`);
    expect(cands).toHaveLength(4);
    expect(cands.every((c) => c.unitName === 'Alexandria')).toBe(true);
  });

  it('parses PDF matrix layouts (Cowley KS / Codington SD) without leaking contact rows', () => {
    const pages: PdfLine[][] = [
      [
        pdfRow([
          [101, 'TRUSTEE'],
          [306, 'TREASURER'],
          [475, 'CLERK'],
        ]),
        pdfRow([
          [9, 'Beaver'],
          [100, 'Deborah Collingsworth'],
          [305, 'Rebecca Holman Parker'],
          [474, 'Carrol Underwood'],
        ]),
        pdfRow([
          [100, '21305 11th Road'],
          [305, '21497 11th Road'],
          [474, '6260 222nd Road'],
        ]),
      ],
    ];
    const cands = parsePlainsMatrixPdf(pages, {
      unitBand: [0, 95],
      columns: [
        {
          minX: 95,
          maxX: 295,
          printedTitle: 'Trustee',
          officeTitle: 'Trustee',
          bodyName: null,
          role: null,
        },
        {
          minX: 295,
          maxX: 465,
          printedTitle: 'Treasurer',
          officeTitle: 'Treasurer',
          bodyName: null,
          role: null,
        },
        {
          minX: 465,
          maxX: 650,
          printedTitle: 'Clerk',
          officeTitle: 'Clerk',
          bodyName: null,
          role: null,
        },
      ],
      skipLineRe: /^TRUSTEE\s+TREASURER\s+CLERK$/iu,
    });
    expect(cands.map((c) => `${c.unitName}|${c.officeTitle}|${c.holder.full}`)).toEqual([
      'Beaver|Trustee|Deborah Collingsworth',
      'Beaver|Treasurer|Rebecca Holman Parker',
      'Beaver|Clerk|Carrol Underwood',
    ]);
  });

  it('parses Sheridan 5-column blocks, Brule name-above-title rows, and Bottineau legacy .doc', () => {
    const sheridanRows = [
      ['2026 City & Township Officers'],
      ['Goodrich City', null, null, null, null, 'Berlin Township Supervisors:'],
      ['Diane Bellecourt, Mayor', null, null, null, null, 'Kelly Feickert, Chairman'],
      ['120 Frank St W', null, null, null, null, '1960 21st St NE'],
      ['Council Members:', null, null, null, null, 'Westen Feickert'],
      ['Steven Hochhalter', null, null, null, null, 'Jeff Schimke'],
    ];
    const shCands = parseNdSheridanXlsxRows(sheridanRows);
    expect(
      shCands.map((c) => `${c.unitKind}:${c.unitName}:${c.officeTitle}:${c.holder.full}`),
    ).toEqual([
      'city:Goodrich:Mayor:Diane Bellecourt',
      'city:Goodrich:Council Member:Steven Hochhalter',
      'township:Berlin:Supervisor:Kelly Feickert',
      'township:Berlin:Supervisor:Westen Feickert',
      'township:Berlin:Supervisor:Jeff Schimke',
    ]);

    const bruleRows = [
      ['America #22', null, 'Township'],
      ['Kenneth Knutson', null, 'H', '26205 349th Ave'],
      ['Chairman', null, null, 'Chamberlain, SD 57355'],
      ['Warren Kiehn', null, 'H', '26391 348th Ave'],
      ['Supervisor'],
    ];
    expect(parseSdBruleXlsxRows(bruleRows).map((c) => `${c.unitName}:${c.holder.full}`)).toEqual([
      'America:Kenneth Knutson',
      'America:Warren Kiehn',
    ]);

    const botText = [
      'ROLAND #2',
      'Chairman:\tMike Hall\t332 Lake Metigoshe Park\tBottineau\t58318',
      'Vice Chair:\tMichael Sivertson\t10727 Lake Loop Rd E',
      'Supervisors:\tLuke Artz\t12 Squaw Point Rd',
      'David Thompson\t1649 103rd St NE',
      'Vern Jacobson\t273 Northlake Park',
      'Clk-Treas:\tGlenore Gross\t10274 Lake Road',
    ].join('\n');
    expect(parseNdBottineauDocText(botText, 'township')).toHaveLength(6);
  });

  it('parses Traill without park boards, McPherson 3-column, Dickinson middle-line, Leavenworth below-line, Rooks numbered, and Thomas schools', () => {
    const traillPages: PdfLine[][] = [
      [
        pdfRow([[20, 'TOWNSHIPS']]),
        pdfRow([[62, 'BELMONT TOWNSHIP 148-49 (BEL001)']]),
        pdfRow([
          [62, 'Supervisors:'],
          [222, 'Trevor Larson, CHM'],
        ]),
        pdfRow([[20, 'TRAILL COUNTY CITIES:']]),
        pdfRow([[62, '#32 GALESBURG CITY (GAL001)']]),
        pdfRow([[62, 'Mayor: Casey Eggermont PO Box 141 Galesburg ND 58035']]),
        pdfRow([[20, 'TRAILL COUNTY CITY PARK BOARDS:']]),
        pdfRow([[62, '#1 HILLSBORO CITY PARK BOARD (HIL006)']]),
        pdfRow([
          [62, 'Member:'],
          [222, 'Should Be Skipped'],
        ]),
      ],
    ];
    expect(
      parseNdTraillPdf(traillPages).map((c) => `${c.unitKind}:${c.unitName}:${c.holder.full}`),
    ).toEqual(['township:Belmont:Trevor Larson', 'city:Galesburg:Casey Eggermont']);

    const mcpPages: PdfLine[][] = [
      [
        pdfRow([[234, 'Township Treasurers']]),
        pdfRow([
          [67, 'Battle Hill Township'],
          [259, 'Hayes Township'],
          [419, 'New Gottland Township'],
        ]),
        pdfRow([
          [89, 'Lana Wilson'],
          [272, 'Chris Zeller'],
          [435, 'Don Pennington Jr'],
        ]),
      ],
    ];
    expect(parseKsMcPhersonPdf(mcpPages)).toHaveLength(3);

    const dickPages: PdfLine[][] = [
      [
        pdfRow([
          [95, 'TRUSTEE (2028)'],
          [187, 'James Harbaugh'],
        ]),
        pdfRow([
          [42, 'BANNER'],
          [95, 'TREASURER (2028)'],
          [187, 'Karen Lorson'],
        ]),
        pdfRow([
          [95, 'CLERK (2026)'],
          [187, 'William Lorson'],
        ]),
      ],
    ];
    expect(
      parseKsDickinsonPdf(dickPages).map(
        (c) => `${c.unitName}:${c.officeTitle}:${c.termEnd ?? ''}`,
      ),
    ).toEqual(['Banner:Trustee:2029-01', 'Banner:Treasurer:2029-01', 'Banner:Clerk:2027-01-10']);

    const leavPages: PdfLine[][] = [
      [
        pdfRow([
          [158, 'Ginny Fuhrer'],
          [292, 'Matt Fuhrer'],
          [435, 'William Price'],
        ]),
        pdfRow([[46, 'Alexandria']]),
      ],
    ];
    expect(parseKsLeavenworthPdf(leavPages)).toHaveLength(3);

    const rooksHtml = `
      <body>
        <h2>Township Boards</h2>
        <p>Township Number 1: Trustee - Larry Poore Treasurer - Steven Melton Clerk - Downer Hull</p>
        <h2>Cemetery Boards</h2>
        <p>Township Number 1: Trustee - Ignored Person</p>
      </body>`;
    expect(
      parseKsRooksHtml(rooksHtml).map((c) => `${c.unitName}:${c.officeTitle}:${c.holder.full}`),
    ).toEqual([
      'Township No. 1:Trustee:Larry Poore',
      'Township No. 1:Treasurer:Steven Melton',
      'Township No. 1:Clerk:Downer Hull',
    ]);

    const thomasHtml = `
      <div>
        <header><h2>USD 314 - Brewster Schools</h2></header>
        <div><table>
          <tr><th>Member</th><th>Term Start</th><th>Term End</th></tr>
          <tr><td>Sarah Starns</td><td>January 2024</td><td>January 2028</td></tr>
        </table></div>
      </div>`;
    expect(parseKsThomasSchoolsHtml(thomasHtml)).toHaveLength(1);
    expect(parseKsThomasSchoolsHtml(thomasHtml)[0]?.termEnd).toBe('2028-01');
  });

  it('parses Williams ND cities without leaking addresses or phones', () => {
    const html = `
      <div class="panel panel-default accordion">
        <div class="panel-heading"><h3 class="panel-title">Alamo</h3></div>
        <div class="panel-body"><table>
          <tr><th>Position</th><th>Name</th></tr>
          <tr><td>Mayor</td><td>Chris Soiseth</td></tr>
          <tr><td>Council Member</td><td>Scott Boyer</td></tr>
          <tr><td>Auditor</td><td>April Metz</td></tr>
        </table></div>
      </div>`;
    const cands = parseNdWilliamsHtml(html, 'city');
    expect(cands.map((c) => `${c.officeTitle}:${c.holder.full}`)).toEqual([
      'Mayor:Chris Soiseth',
      'Council Member:Scott Boyer',
    ]);
  });

  it('holds Dakota township supervisors too when the list predates the last March meeting and prints no future term end', () => {
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'SD',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-28',
        editionDate: '2024-04-30',
        termEnd: null,
      }),
    ).toBe(true);
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-28',
        editionDate: '2024-03',
        termEnd: null,
      }),
    ).toBe(true);
    // An explicit term end after the March 2026 meeting stays current.
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'SD',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-28',
        editionDate: '2024-04-30',
        termEnd: '2027-03',
      }),
    ).toBe(false);
    // A post-March-2026 edition stays current before the March 2027 meeting.
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'SD',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2026-12-28',
        editionDate: '2026-04',
        termEnd: null,
      }),
    ).toBe(false);
  });

  it('keeps ND township clerks and treasurers from an April 2026 list on 17 March 2027 and marks undated supervisors as last known', () => {
    expect(isNdBiennialTownshipOffice('Clerk')).toBe(true);
    expect(isNdBiennialTownshipOffice('Treasurer')).toBe(true);
    expect(isNdBiennialTownshipOffice('Clerk-Treasurer')).toBe(true);
    expect(isNdBiennialTownshipOffice('Assessor')).toBe(true);
    expect(isNdBiennialTownshipOffice('Supervisor')).toBe(false);

    // On 17 March 2027, ND clerk/treasurer from April 2026 serve through March 2028 (N.D.C.C. 58-05-02/04).
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: '2027-03-17',
        editionDate: '2026-04-15',
      }),
    ).toBe(false);
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Treasurer',
        readOn: '2027-03-17',
        editionDate: '2026-04-15',
      }),
    ).toBe(false);
    // Held starting at the March 2028 annual meeting (2028-03-21).
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: ND_MARCH_2028_MEETING,
        editionDate: '2026-04-15',
      }),
    ).toBe(true);

    // South Dakota keeps its yearly March 2027 hold for clerks and supervisors.
    expect(
      isHeldByDakotaMeetingTurnover({
        state: 'SD',
        unitKind: 'township',
        officeTitle: 'Clerk',
        readOn: '2027-03-17',
        editionDate: '2026-04-15',
      }),
    ).toBe(true);

    // Undated ND supervisor from April 2026 is marked last known on 17 March 2027, not dropped.
    expect(
      isNdSupervisorLastKnown({
        state: 'ND',
        unitKind: 'township',
        officeTitle: 'Supervisor',
        readOn: '2027-03-17',
        editionDate: '2026-04-15',
      }),
    ).toBe(true);

    const entry = makeEntry({
      directory: 'nd-ransom-townships-directory',
      state: 'ND',
      county: 'Ransom',
      county_geoid: '38073',
      edition_date: '2026-04-15',
      turnover_hold_on: ND_MARCH_2028_MEETING,
    });
    const out = finalizePlainsCandidates({
      entry,
      candidates: [
        {
          unitName: 'Alder',
          unitKind: 'township',
          officeTitle: 'Clerk',
          bodyName: null,
          seat: null,
          role: null,
          holder: {
            full: 'Morgan Sample',
            first: 'Morgan',
            middle: null,
            last: 'Sample',
            suffix: null,
            nickname: null,
          },
          printedTitle: 'Clerk',
        },
        {
          unitName: 'Alder',
          unitKind: 'township',
          officeTitle: 'Supervisor',
          bodyName: 'Board of Supervisors',
          seat: null,
          role: 'Chair',
          holder: {
            full: 'Avery Example',
            first: 'Avery',
            middle: null,
            last: 'Example',
            suffix: null,
            nickname: null,
          },
          printedTitle: 'Supervisor Chairman',
        },
      ],
      unreadLines: [],
      sourceUrl: entry.landing_url,
      readOn: '2027-03-17',
      editionDate: '2026-04-15',
    });

    const clerk = out.rows.find((r) => r.officeTitle === 'Clerk');
    const sup = out.rows.find((r) => r.officeTitle === 'Supervisor');
    expect(clerk?.holder?.full).toBe('Morgan Sample');
    expect(clerk?.termEnd).toBeNull();
    expect(sup?.holder?.full).toBe('Avery Example');
    expect(sup?.termEnd).toBe(ND_MARCH_2027_MEETING);
    expect(sup?.quote).toContain('last known as of 2026-04-15');
    expect(
      evaluateDirectoryTermHold({
        termEnd: sup?.termEnd ?? null,
        today: '2027-03-17',
        readOn: '2027-03-17',
      }),
    ).toEqual({ status: 'held', termEndedOn: ND_MARCH_2027_MEETING });

    // All North Dakota township directory entries carry the March 2028 turnover hold date.
    const ndTownshipDirs = countyLocalDirectories('ND').filter((e) =>
      e.expected_kinds.includes('township'),
    );
    expect(ndTownshipDirs.length).toBeGreaterThanOrEqual(20);
    expect(ndTownshipDirs.every((e) => e.turnover_hold_on === ND_MARCH_2028_MEETING)).toBe(true);
  });
});

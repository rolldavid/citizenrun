import { describe, expect, it } from 'vitest';
import {
  countyLocalDirectories,
  evaluateCountyDirectoryRefreshSchedule,
} from './county-local-directories.ts';
import {
  discoverIlEditionUrl,
  enforceIlTownshipSeatCaps,
  IL_TOWNSHIP_MAX_HOLDERS,
  isHeldByIlMunicipalTurnover,
  parseIlAdamsVillageHtml,
  parseIlBondHtml,
  parseIlCarrollBookPages,
  parseIlCassBookPages,
  parseIlCountyBookSpecialDistrictsPages,
  parseIlCumberlandItems,
  parseIlHancockHtml,
  parseIlHenryBookPages,
  parseIlHighwayCommissionersHtml,
  parseIlHighwayCommissionersPdf,
  parseIlIroquoisHighwayItems,
  parseIlLaSalleBookPages,
  parseIlLivingstonBookPages,
  parseIlMaconBookPages,
  parseIlMarionHtml,
  parseIlMarshallTownshipsPages,
  parseIlMercerTownshipsHtml,
  parseIlMontgomeryPages,
  parseIlQuadCitiesPages,
  parseIlScottHtml,
  parseIlTermEnd,
  parseIlWhitesideMunicipalPages,
} from './il-county-books.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';
import type { PdfLine } from './batch23-shared.ts';
import type { PdfItem } from './va.ts';

function getIlEntry(directory: string) {
  const entry = countyLocalDirectories('IL').find((e) => e.directory === directory);
  if (!entry) throw new Error(`missing IL directory entry: ${directory}`);
  return entry;
}

function pdfRow(y: number, cols: readonly (readonly [number, string])[]): PdfLine {
  return cols.map(([x, str]) => ({ str, x, y, width: str.length * 5 }));
}

function rotatedItem(x: number, y: number, str: string): PdfItem {
  return { str, x, y, width: str.length * 5 };
}

describe('Illinois county books, township pages, highway commissioners, and Quad Cities register', () => {
  it('registers all 49 verified Illinois county book profiles with May 2027 turnover guards on municipal lists', () => {
    const ilBooks = countyLocalDirectories('IL').filter((e) => e.shape === 'il_county_book');
    expect(ilBooks).toHaveLength(49);

    const municipalKinds = new Set([
      'city',
      'village',
      'town',
      'municipality',
      'school_district',
      'special_district',
    ]);
    for (const entry of ilBooks) {
      const hasMunicipal = entry.expected_kinds.some((k) => municipalKinds.has(k));
      if (hasMunicipal) {
        expect(entry.turnover_hold_on, entry.directory).toBe('2027-05-01');
        expect(entry.expected_refresh_by, entry.directory).toBe('2027-05-31');
      } else {
        expect(entry.turnover_hold_on, entry.directory).toBeNull();
      }
    }
  });

  it('parses Illinois term ends including M/YY Bi-State dates and resolves bare years by unit kind', () => {
    expect(parseIlTermEnd('5/27', 'village')).toBe('2027-05');
    expect(parseIlTermEnd('5/29', 'city')).toBe('2029-05');
    expect(parseIlTermEnd('5/25', 'village')).toBe('2025-05');
    expect(parseIlTermEnd('April 2027', 'village')).toBe('2027-04');
    expect(parseIlTermEnd('April 2029', 'city')).toBe('2029-04');
    expect(parseIlTermEnd('2023-2027', 'special_district')).toBe('2027-05-03');
    expect(parseIlTermEnd('2027', 'village')).toBe('2027-05-03');
    expect(parseIlTermEnd('2029', 'township')).toBe('2029-05-21');
  });

  it('holds Illinois village/city rows after April 6, 2027 handover while preserving 2029 seats and townships', () => {
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: '2027-05',
        readOn: '2026-12-27',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-04',
      }),
    ).toBe(false);
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: '2027-05',
        readOn: '2027-05-01',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-04',
      }),
    ).toBe(true);
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: '2027-05-03',
        readOn: '2027-05-02',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-12-02',
      }),
    ).toBe(true);
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: null,
        readOn: '2027-05-02',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-08',
      }),
    ).toBe(true);
    // 2029 village terms survive the 2027 consolidated election handover
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: '2029-05',
        readOn: '2027-05-02',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-04',
      }),
    ).toBe(false);
    // Illinois townships serve May 2025 - May 2029 and are never held by the 2027 municipal turnover
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'township',
        termEnd: null,
        readOn: '2027-05-02',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2026-08',
      }),
    ).toBe(false);
    // A refreshed May 2027 edition clears the hold
    expect(
      isHeldByIlMunicipalTurnover({
        unitKind: 'village',
        termEnd: null,
        readOn: '2027-05-10',
        turnoverHoldOn: '2027-05-01',
        editionDate: '2027-05-05',
      }),
    ).toBe(false);

    // Refresh scheduler triggers a May 2027 re-read round for directories with turnover_hold_on
    expect(
      evaluateCountyDirectoryRefreshSchedule({
        today: '2027-05-05',
        lastReadOn: '2027-04-20',
        turnoverHoldOn: '2027-05-01',
      }),
    ).toEqual({
      shouldRead: true,
      reason: 'post_handover_round',
      nextScheduledReadOn: '2027-05-05',
    });
  });

  it('enforces the Illinois <= 4 trustees and <= 8 elected holders cap per township', () => {
    const mk = (officeTitle: string, full: string) =>
      directoryRow({
        directory: 'il-marion-local-directory',
        unit: { state: 'IL', name: 'Salem', kind: 'township', county: 'Marion' },
        officeTitle,
        bodyName: officeTitle === 'Trustee' ? 'Township Board' : null,
        holder: holderName(full),
        selection: 'elected',
        sourceUrl: 'https://marioncountyil.gov/township-officials/',
        quote: `Salem | ${officeTitle} | ${full}`,
        readOn: '2026-12-27',
      });

    const mixed = [
      mk('Supervisor', 'Alice Carter'),
      mk('Clerk', 'Brian Lopez'),
      mk('Highway Commissioner', 'Clara Nguyen'),
      mk('Assessor', 'David Patel'),
      mk('Trustee', 'Elena Rivera'),
      mk('Trustee', 'Frank Miller'),
      mk('Trustee', 'Grace Brooks'),
      mk('Trustee', 'Henry Walsh'),
      mk('Trustee', 'Irene Stone'),
    ];
    const capped = enforceIlTownshipSeatCaps(mixed);
    // The 5-trustee mixed board is refused while the 4 clean single-seat offices stay
    expect(capped.rows).toHaveLength(4);
    expect(capped.rows.length).toBeLessThanOrEqual(IL_TOWNSHIP_MAX_HOLDERS);
    expect(capped.rows.some((r) => r.officeTitle === 'Trustee')).toBe(false);
    expect(capped.refusedTownshipOffices).toHaveLength(1);
  });
});

describe('Illinois county book PDF parsers on verified document shapes', () => {
  it('parses Henry County Handbook sections and holds 2027 village rows on 2027-05-01 while keeping 2029 seats', () => {
    const entry = getIlEntry('il-henry-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(760, [[216, 'MAYOR OR VILLAGE PRESIDENT']]),
        pdfRow(740, [[83, 'ALPHA ----------Alice Carter (2029) (309)555-0100']]),
        pdfRow(720, [[83, 'GALVA ----------Brian Lopez (2027) (309)555-0101']]),
        pdfRow(700, [[290, 'CLERKS']]),
        pdfRow(680, [[83, '(V) ALPHA----Clara Nguyen (2029) (309)555-0102']]),
        pdfRow(660, [[83, '(V) ANNAWAN---David Patel (A) (309)555-0103']]),
        pdfRow(640, [[241, 'CITIES AND VILLAGES']]),
        pdfRow(620, [[230, 'City of Geneseo Aldermen']]),
        pdfRow(600, [[83, 'Ward 1']]),
        pdfRow(580, [[83, 'Elena Rivera (2027) 100 Oak St Geneseo 61254']]),
        pdfRow(560, [[83, 'Frank Miller (2028) 200 Oak St Geneseo 61254']]),
        pdfRow(540, [[83, '(Vacancy) (2028)']]),
        pdfRow(520, [[83, 'City Administrator – Grace Brooks']]),
        pdfRow(500, [[238, 'TOWNSHIP SUPERVISORS']]),
        pdfRow(480, [[83, 'ALBA-----------Henry Walsh (309)555-0104']]),
        pdfRow(460, [[256, 'TOWNSHIP CLERKS']]),
        pdfRow(440, [[83, 'ALBA-----------Irene Stone (309)555-0105']]),
        pdfRow(420, [[202, 'TOWNSHIP HIGHWAY COMMISSIONERS']]),
        pdfRow(400, [[83, 'ALBA-----------Jack Foster (309)555-0106']]),
        pdfRow(380, [[202, 'TOWNSHIP TRUSTEES']]),
        pdfRow(360, [[241, 'Alba Trustees']]),
        pdfRow(340, [[83, 'Karen Reed N/A']]),
        pdfRow(320, [[83, 'Liam Hayes (309)555-0107']]),
        pdfRow(300, [[83, 'Maya Grant (309)555-0108']]),
        pdfRow(280, [[83, 'Noah Brooks N/A']]),
        pdfRow(260, [[194, 'Kewanee Public Library District']]),
        pdfRow(240, [[227, 'Owen Perry – Director']]),
        pdfRow(220, [[83, 'Paula Ross - President (2029) (309)555-0109']]),
        pdfRow(200, [[245, 'PARK COMMISSIONERS']]),
        pdfRow(180, [[240, 'GENESEO PARK DISTRICT']]),
        pdfRow(160, [[83, 'Quinn Adams – President (2023-2027) (309)555-0110']]),
        pdfRow(140, [[198, 'DISTRICT 228 - GENESEO C.U.S.D.']]),
        pdfRow(120, [[184, 'Rita Cole - Unit Superintendent']]),
        pdfRow(100, [[83, 'Sam Price 2029']]),
      ],
    ];

    const dec = parseIlHenryBookPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(dec.rows).toHaveLength(15);
    expect(dec.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(dec.rows.some((r) => r.holder?.full === 'David Patel')).toBe(false);
    expect(dec.rows.some((r) => r.holder?.full === 'Grace Brooks')).toBe(false);
    expect(dec.rows.some((r) => r.holder?.full === 'Owen Perry')).toBe(false);
    expect(dec.rows.some((r) => r.holder?.full === 'Rita Cole')).toBe(false);

    const may = parseIlHenryBookPages(pages, entry, entry.landing_url, '2027-05-02');
    // Galva Mayor (2027), Geneseo Ward 1 (2027), and Geneseo Park (2023-2027) are held; 12 rows stay
    expect(may.rows).toHaveLength(12);
    expect(may.rows.some((r) => r.holder?.full === 'Brian Lopez')).toBe(false);
    expect(may.rows.some((r) => r.holder?.full === 'Elena Rivera')).toBe(false);
    expect(may.rows.some((r) => r.holder?.full === 'Quinn Adams')).toBe(false);
    // 2028/2029 municipal + 2029 Alba township rows survive
    expect(may.rows.some((r) => r.holder?.full === 'Frank Miller')).toBe(true);
    expect(may.rows.some((r) => r.holder?.full === 'Henry Walsh')).toBe(true);
  });

  it('parses Livingston County Yearbook townships and municipalities and stops at MABAS', () => {
    const entry = getIlEntry('il-livingston-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(760, [[244, 'TOWNSHIP OFFICIALS']]),
        pdfRow(740, [[255, 'AMITY TOWNSHIP']]),
        pdfRow(720, [[140, 'Supervisor ........................................ Alice Carter']]),
        pdfRow(700, [[140, 'Clerk ............................................. Brian Lopez']]),
        pdfRow(680, [[140, 'Highway Commissioner .............................. Clara Nguyen']]),
        pdfRow(660, [[140, 'Assessor .......................................... David Patel']]),
        pdfRow(640, [[286, 'Trustees']]),
        pdfRow(620, [[188, 'Elena Rivera, Frank Miller, Grace Brooks, Henry Walsh']]),
        pdfRow(600, [[221, 'CITY AND VILLAGE OFFICIALS']]),
        pdfRow(580, [[253, 'CITY OF FAIRBURY']]),
        pdfRow(560, [[140, 'Mayor ............................................. Irene Stone']]),
        pdfRow(540, [[140, 'Superintendent .................................... Jack Foster']]),
        pdfRow(520, [[275, 'Alderpersons']]),
        pdfRow(500, [
          [140, 'Ward 1 ............................................ Karen Reed & Liam Hayes'],
        ]),
        pdfRow(480, [[243, 'VILLAGE OF CORNELL']]),
        pdfRow(460, [[140, 'President ......................................... Maya Grant']]),
        pdfRow(440, [[264, 'Board of Trustees']]),
        pdfRow(420, [[111, 'Noah Brooks, Owen Perry']]),
        pdfRow(400, [[252, 'MABAS DIVISION 23']]),
        pdfRow(380, [[72, 'Chief: Paula Ross']]),
      ],
    ];

    const dec = parseIlLivingstonBookPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(dec.rows).toHaveLength(14);
    expect(dec.rows.filter((r) => r.unit.kind === 'township')).toHaveLength(8);
    expect(dec.rows.some((r) => r.holder?.full === 'Jack Foster')).toBe(false);
    expect(dec.rows.some((r) => r.holder?.full === 'Paula Ross')).toBe(false);

    const may = parseIlLivingstonBookPages(pages, entry, entry.landing_url, '2027-05-02');
    // All 8 Amity Township rows stay; all 6 undated municipal rows are held
    expect(may.rows).toHaveLength(8);
    expect(may.rows.every((r) => r.unit.kind === 'township')).toBe(true);
  });

  it('parses Macon County Handbook while excluding contracted assessors', () => {
    const entry = getIlEntry('il-macon-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(760, [[221, 'CITY OF DECATUR OFFICIALS']]),
        pdfRow(740, [[90, 'Mayor: Alice Carter']]),
        pdfRow(720, [[90, 'City Council Members: Brian Lopez']]),
        pdfRow(700, [[234, 'Clara Nguyen']]),
        pdfRow(680, [[90, 'CITY OFFICERS:']]),
        pdfRow(660, [[90, 'City Manager David Patel']]),
        pdfRow(640, [[196, 'VILLAGE BOARD PRESIDENTS/MAYOR']]),
        pdfRow(620, [[90, 'ARGENTA']]),
        pdfRow(600, [
          [90, 'Elena Rivera, Mayor - 100 Main St Argenta, IL 62501 – phone: 217-555-0100'],
        ]),
        pdfRow(580, [[196, 'TOWNSHIP ASSESSORS']]),
        pdfRow(560, [[90, 'MT. ZION']]),
        pdfRow(540, [[90, 'Frank Miller – Contracted - phone: 217-555-0101']]),
        pdfRow(520, [[90, 'OAKLEY']]),
        pdfRow(500, [[90, 'Grace Brooks, 200 Elm Rd Oakley, IL 62501']]),
        pdfRow(480, [[99, 'oakley@example.org - Elected']]),
        pdfRow(460, [[193, 'TOWNSHIP HIGHWAY COMMISSIONERS']]),
        pdfRow(440, [[90, 'OAKLEY']]),
        pdfRow(420, [[90, 'Henry Walsh, 300 Pine St, Oakley, IL 62501']]),
      ],
    ];

    const parsed = parseIlMaconBookPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.some((r) => r.holder?.full === 'David Patel')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Frank Miller')).toBe(false);
    expect(
      parsed.rows.some((r) => r.officeTitle === 'Assessor' && r.holder?.full === 'Grace Brooks'),
    ).toBe(true);
  });

  it('parses LaSalle County x-band PDF table, drops contact bands, and flips Last, First names', () => {
    const entry = getIlEntry('il-lasalle-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(760, [
          [66, 'MUNICIPALITY'],
          [159, 'TITLE'],
          [243, 'NAME'],
          [352, 'ADDRESS'],
        ]),
        pdfRow(740, [
          [51, 'Village of Dana'],
          [139, 'Village President'],
          [221, 'Carter, Alice M.'],
          [323, '100 Main St'],
        ]),
        pdfRow(720, [
          [51, 'Dana, IL 61321'],
          [156, 'Trustee'],
          [227, 'Brian Lopez'],
          [316, '200 Elm St'],
        ]),
        pdfRow(700, [
          [51, 'City of Earlville'],
          [147, 'Deputy Clerk'],
          [236, 'Clara Nguyen'],
          [340, '300 Oak St'],
        ]),
        pdfRow(680, [
          [51, 'PO Box 98'],
          [138, 'Alderperson Ward 2'],
          [222, 'David Patel'],
          [331, '400 Pine St'],
        ]),
      ],
    ];

    const parsed = parseIlLaSalleBookPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]?.holder?.full).toBe('Alice M. Carter');
    expect(parsed.rows[2]?.seat).toBe('Ward 2');
    expect(parsed.rows.some((r) => r.holder?.full === 'Clara Nguyen')).toBe(false);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Carroll, Whiteside municipal, Cass, Montgomery, and rotated Cumberland PDF books', () => {
    const carroll = parseIlCarrollBookPages(
      [
        [
          pdfRow(760, [[279, 'City of Savanna']]),
          pdfRow(740, [[198, 'Mayor ........................................ Alice Carter']]),
          pdfRow(720, [[273, 'Village of Shannon']]),
          pdfRow(700, [[198, 'President .................................... Brian Lopez']]),
          pdfRow(680, [[201, 'Carroll County Township Officials']]),
          pdfRow(660, [[72, 'FREEDOM TOWNSHIP']]),
          pdfRow(640, [[72, 'S: Clara Nguyen 100 Oak Rd, Lanark IL 61046']]),
          pdfRow(620, [[72, 'HC: David Patel PO Box 42, Lanark IL 61046']]),
        ],
      ],
      getIlEntry('il-carroll-local-directory'),
      'https://example.gov/carroll.pdf',
      '2026-12-27',
    );
    expect(carroll.rows).toHaveLength(4);
    expect(carroll.rows.find((r) => r.unit.name === 'Savanna')?.holder?.full).toBe('Alice Carter');
    expect(carroll.rows.find((r) => r.officeTitle === 'Highway Commissioner')?.holder?.full).toBe(
      'David Patel',
    );

    const whiteside = parseIlWhitesideMunicipalPages(
      [
        [
          pdfRow(760, [[54, 'MAYORS OF WHITESIDE COUNTY']]),
          pdfRow(740, [[54, 'Fulton']]),
          pdfRow(720, [[90, 'Alice Carter, 100 4th St, Fulton, IL 61252']]),
          pdfRow(700, [[234, 'CITY MANAGERS/ADMINISTRATORS']]),
          pdfRow(680, [[234, 'Fulton']]),
          pdfRow(660, [[270, 'Brian Lopez, 100 4th St, Fulton, IL 61252']]),
          pdfRow(640, [[54, 'CITY CLERKS']]),
          pdfRow(620, [[54, 'Albany']]),
          pdfRow(600, [[90, 'Clara Nguyen, 200 Main St, Albany, IL 61230']]),
        ],
      ],
      getIlEntry('il-whiteside-municipal-directory'),
      'https://example.gov/whiteside.pdf',
      '2026-12-27',
    );
    expect(whiteside.rows).toHaveLength(2);
    expect(whiteside.rows.some((r) => r.holder?.full === 'Brian Lopez')).toBe(false);

    const cass = parseIlCassBookPages(
      [
        [
          pdfRow(760, [[90, 'HIGHWAY COMMISSIONERS']]),
          pdfRow(740, [
            [90, 'Arenzville'],
            [234, 'Alice Carter'],
            [378, '100 Main Rd'],
          ]),
          pdfRow(720, [
            [90, 'Ashland'],
            [234, 'Brian Lopez(Appt)'],
            [378, '200 Oak Rd'],
          ]),
          pdfRow(700, [[243, 'CITY & VILLAGE OFFICIALS']]),
          pdfRow(680, [[90, 'VILLAGE OF ARENZVILLE – 201 E. MAIN']]),
          pdfRow(660, [
            [90, 'Village Clerk'],
            [198, 'Clara Nguyen'],
            [450, 'April 2029'],
          ]),
          pdfRow(640, [
            [90, 'Village Treasurer'],
            [198, 'David Patel'],
            [450, 'April 2029'],
          ]),
          pdfRow(620, [[90, '(Appointed)']]),
          pdfRow(600, [[252, 'ALDERMEN/TRUSTEES']]),
          pdfRow(580, [[90, 'BEARDSTOWN']]),
          pdfRow(560, [
            [90, 'Elena Rivera (W-1)'],
            [486, 'April 2027'],
          ]),
        ],
      ],
      getIlEntry('il-cass-local-directory'),
      'https://example.gov/cass.pdf',
      '2026-12-27',
    );
    expect(cass.rows).toHaveLength(3);
    expect(cass.rows.some((r) => r.holder?.full === 'Brian Lopez')).toBe(false);
    expect(cass.rows.some((r) => r.holder?.full === 'David Patel')).toBe(false);
    expect(cass.rows.find((r) => r.seat === 'Ward 1')?.termEnd).toBe('2027-04');

    const montgomery = parseIlMontgomeryPages(
      [
        [
          pdfRow(760, [[76, 'Audubon Township']]),
          pdfRow(740, [
            [73, 'Highway Commissioner'],
            [163, 'Carter, Alice N'],
            [277, '100 Main Rd'],
          ]),
        ],
      ],
      getIlEntry('il-montgomery-local-directory'),
      'https://example.gov/montgomery.pdf',
      '2026-12-27',
    );
    expect(montgomery.rows).toHaveLength(1);
    expect(montgomery.rows[0]?.holder?.full).toBe('Alice N Carter');

    // Cumberland rotated 90-degree booklet: x is line number, y<396 left half, y>=396 right half
    const cumberland = parseIlCumberlandItems(
      [
        [
          rotatedItem(31, 410, 'TOWNSHIP ROAD COMMISSIONERS'),
          rotatedItem(42, 410, 'Cr Creek Alice Carter, 100 CR 200N, Greenup 555 - 0100'),
          rotatedItem(52, 410, 'Springpoint Brian Lopez, 200 CR 300N, Sigel 555 - 0101'),
          rotatedItem(39, 40, 'VILLAGE OF TOLEDO'),
          rotatedItem(77, 40, 'Mayor 2029 Clara Nguyen 555 - 0102'),
          rotatedItem(109, 40, 'Village Attorney David Patel 555 - 0103'),
          rotatedItem(142, 40, 'Village Trustees'),
          rotatedItem(153, 40, '2027 Elena Rivera 555 - 0104'),
        ],
      ],
      getIlEntry('il-cumberland-local-directory'),
      'https://example.gov/cumberland.pdf',
      '2026-12-27',
    );
    expect(cumberland.rows).toHaveLength(4);
    expect(cumberland.rows.some((r) => r.unit.name === 'Crooked Creek')).toBe(true);
    expect(cumberland.rows.some((r) => r.unit.name === 'Spring Point')).toBe(true);
    expect(cumberland.rows.some((r) => r.holder?.full === 'David Patel')).toBe(false);
  });
});

describe('Illinois HTML county/village/township & highway commissioner parsers', () => {
  it('parses Adams County village tables, skips NOT ELECTED, normalizes LAPRAIRIE, and holds 2027 rows in May', () => {
    const entry = getIlEntry('il-adams-villages-directory');
    const html = `
      <h1>Clerks</h1>
      <table>
        <tr><th>VILLAGE</th><th>Name</th><th>Address</th><th>Phone</th><th>Term Ends</th></tr>
        <tr><td>CAMP POINT</td><td>ALICE CARTER</td><td>100 Main St</td><td>217-555-0100</td><td>NOT ELECTED</td></tr>
        <tr><td>LAPRAIRIE</td><td>BRIAN LOPEZ</td><td>200 Oak St</td><td>217-555-0101</td><td>2029</td></tr>
        <tr><td>GOLDEN</td><td>CLARA NGUYEN</td><td>300 Elm St</td><td>217-555-0102</td><td>2027</td></tr>
      </table>`;
    const dec = parseIlAdamsVillageHtml(
      html,
      { officeTitle: 'Clerk', bodyName: null },
      entry,
      entry.landing_url,
      '2026-12-27',
    );
    expect(dec).toHaveLength(2);
    expect(dec[0]?.unit.name).toBe('La Prairie');
    expect(dec.every((r) => !rowCarriesContact(r))).toBe(true);

    const may = parseIlAdamsVillageHtml(
      html,
      { officeTitle: 'Clerk', bodyName: null },
      entry,
      entry.landing_url,
      '2027-05-02',
    );
    expect(may).toHaveLength(1);
    expect(may[0]?.holder?.full).toBe('Brian Lopez');
  });

  it('parses Marion County HTML while refusing multi-township, cemetery, and 5-trustee mixed boards', () => {
    const entry = getIlEntry('il-marion-local-directory');
    const html = `
      <table>
        <tr><th>POSITION</th><th>NAME</th><th>TOWN</th><th>PHONE#</th></tr>
        <tr><td>ALMA TOWNSHIP</td><td></td><td></td><td></td></tr>
        <tr><td>SUPERVISOR</td><td>CARTER, ALICE</td><td>ALMA</td><td>555-0100</td></tr>
        <tr><td>HWY COMMISIONER</td><td>LOPEZ, BRIAN</td><td>ALMA</td><td>555-0101</td></tr>
        <tr><td>CEMETERY TRUSTEE</td><td>NGUYEN, CLARA</td><td>ALMA</td><td>555-0102</td></tr>
        <tr><td>FOSTER/TONTI MULTI TOWNSHIP</td><td></td><td></td><td></td></tr>
        <tr><td>SUPERVISOR</td><td>PATEL, DAVID</td><td>FOSTER</td><td>555-0103</td></tr>
        <tr><td>RACCOON TOWNSHIP</td><td></td><td></td><td></td></tr>
        <tr><td>SUPERVISOR</td><td>RIVERA, ELENA</td><td>CENTRALIA</td><td>555-0104</td></tr>
        <tr><td>TRUSTEE</td><td>MILLER, FRANK</td><td>CENTRALIA</td><td>555-0105</td></tr>
        <tr><td>TRUSTEE</td><td>BROOKS, GRACE</td><td>CENTRALIA</td><td>555-0106</td></tr>
        <tr><td>TRUSTEE</td><td>WALSH, HENRY</td><td>CENTRALIA</td><td>555-0107</td></tr>
        <tr><td>TRUSTEE</td><td>STONE, IRENE</td><td>CENTRALIA</td><td>555-0108</td></tr>
        <tr><td>TRUSTEE</td><td>FOSTER, JACK</td><td>CENTRALIA</td><td>555-0109</td></tr>
      </table>`;
    const rows = parseIlMarionHtml(html, entry, entry.landing_url, '2026-12-27');
    expect(rows).toHaveLength(3);
    expect(
      rows.some(
        (r) => r.officeTitle === 'Highway Commissioner' && r.holder?.full === 'Brian Lopez',
      ),
    ).toBe(true);
    expect(rows.some((r) => r.holder?.full === 'Clara Nguyen')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'David Patel')).toBe(false);
    expect(rows.filter((r) => r.unit.name === 'Raccoon')).toHaveLength(1);
  });

  it('parses Bond, Hancock, Scott, and Mercer HTML pages cleanly', () => {
    const bond = parseIlBondHtml(
      `<h3>Township Supervisor</h3><table><tr><td>Tamalco</td><td>Alice Carter</td><td>618-555-0100</td></tr></table>`,
      getIlEntry('il-bond-local-directory'),
      'https://bondcountyil.gov/county-clerk/elected-officials/',
      '2026-12-27',
    );
    expect(bond).toHaveLength(1);

    const hancock = parseIlHancockHtml(
      `<h1>Township Officials</h1><p>APPANOOSE</p><p>Clerk</p><p>Alice Carter 217-555-0100</p><p>Road Commissioner</p><p>Brian Lopez</p>`,
      getIlEntry('il-hancock-local-directory'),
      'https://hancockcounty-il.gov/township-officials/',
      '2026-12-27',
    );
    expect(hancock).toHaveLength(2);
    expect(hancock[1]?.officeTitle).toBe('Highway Commissioner');

    const scott = parseIlScottHtml(
      `<h2>Village of Exeter</h2><div>Mayor : Alice Carter<br>Clerk : Position is currently VACANT (this is an Appointed Position)<br>Board Members :<br>Brian Lopez, Clara Nguyen, there are 2 seats VACANT</div>
       <h2>City of Winchester</h2><div>Mayor : David Patel<br>Board Members :<br>Ward #1 - Elena Rivera &amp; Frank Miller</div>`,
      getIlEntry('il-scott-local-directory'),
      'https://www.scottcoil.gov/villagesandtownships',
      '2026-12-27',
    );
    expect(scott).toHaveLength(6);
    expect(scott.filter((r) => r.seat === 'Ward 1')).toHaveLength(2);

    const mercer = parseIlMercerTownshipsHtml(
      `<table><tr><th>Township</th><th>Name</th><th>Address</th><th>Phone</th></tr>
       <tr><td>Abington</td></tr>
       <tr><td>Supervisor</td><td>Alice Carter</td><td>PO Box 1</td><td>309-555-0100</td></tr>
       <tr><td>Road Commissioner</td><td>Brian Lopez</td><td>100 Main</td><td>309-555-0101</td></tr></table>`,
      getIlEntry('il-mercer-townships-directory'),
      'https://www.mercercountyil.org/deparments/highway.php',
      '2026-12-27',
    );
    expect(mercer).toHaveLength(2);
    expect(mercer[1]?.officeTitle).toBe('Highway Commissioner');
  });

  it('parses highway commissioner PDFs and HTML layouts including Schuyler spam immunity and Lee page 2 numbering', () => {
    const fulton = parseIlHighwayCommissionersPdf(
      [
        [
          pdfRow(760, [
            [62, 'ROAD DISTRICT'],
            [151, 'HIGHWAY COMM.'],
          ]),
          pdfRow(740, [
            [53, 'ASTORIA'],
            [146, 'Alice Carter'],
            [245, '100 Main Rd, Astoria, IL 61501'],
          ]),
        ],
      ],
      getIlEntry('il-fulton-highway-commissioners'),
      'https://example.gov/fulton.pdf',
      '2026-12-27',
    );
    expect(fulton).toHaveLength(1);
    expect(fulton[0]?.officeTitle).toBe('Highway Commissioner');

    const lee = parseIlHighwayCommissionersPdf(
      [
        [
          pdfRow(760, [[90, '01) Road District: Alto Twp']]),
          pdfRow(740, [
            [90, 'Alice Carter'],
            [342, 'Home Phone: 815-555-0100'],
          ]),
        ],
        [
          pdfRow(760, [[90, 'Road District: East Grove Twp']]),
          pdfRow(740, [
            [90, '08) Brian Lopez'],
            [342, 'Home Phone: 815-555-0101'],
          ]),
        ],
      ],
      getIlEntry('il-lee-highway-commissioners'),
      'https://example.gov/lee.pdf',
      '2026-12-27',
    );
    expect(lee).toHaveLength(2);
    expect(lee[1]?.unit.name).toBe('East Grove');
    expect(lee[1]?.holder?.full).toBe('Brian Lopez');

    const schuyler = parseIlHighwayCommissionersHtml(
      `<h1>Highway Department Unrelated Spam Link Text</h1>
       <table><tr><th>Entity</th><th>Permit</th></tr><tr><td>Solar LLC</td><td>Approved</td></tr></table>
       <h4>Camden Township</h4><p>Alice Carter 100 Main Rd | Camden, IL 62319 217-555-0100</p>`,
      getIlEntry('il-schuyler-highway-commissioners'),
      'https://www.schuylercounty.org/departments/highway-department/',
      '2026-12-27',
    );
    expect(schuyler).toHaveLength(1);
    expect(schuyler[0]?.unit.name).toBe('Camden');
    expect(schuyler[0]?.holder?.full).toBe('Alice Carter');

    const clay = parseIlHighwayCommissionersHtml(
      `<p>Bible Grove – Alice Carter</p><p>Clay City – Brian Lopez</p>`,
      getIlEntry('il-clay-highway-commissioners'),
      'https://claycounty.illinois.gov/engineering-highway/',
      '2026-12-27',
    );
    expect(clay).toHaveLength(2);

    const piatt = parseIlHighwayCommissionersHtml(
      `<table><tr><td><strong>BEMENT</strong><br>Alice Carter<br>100 Main St<br>Bement, IL 61813</td></tr></table>`,
      getIlEntry('il-piatt-highway-commissioners'),
      'https://highway.piatt.gov/road_commissioners/index.php',
      '2026-12-27',
    );
    expect(piatt).toHaveLength(1);
    expect(piatt[0]?.unit.name).toBe('Bement');

    const dewitt = parseIlHighwayCommissionersHtml(
      `<table><tr><th>Road District</th><th>Name</th><th>Address</th></tr><tr><td>BARNETT (2)</td><td>Alice Carter</td><td>100 Main</td></tr></table>`,
      getIlEntry('il-dewitt-highway-commissioners'),
      'https://dewittcountyil.gov/township_highway_commissioners/index.php',
      '2026-12-27',
    );
    expect(dewitt).toHaveLength(1);
    expect(dewitt[0]?.unit.name).toBe('Barnett');
  });
});

describe('Quad Cities / Bi-State Regional Commission parser (Rock Island and Mercer IL only)', () => {
  it('reads Rock Island and Mercer municipalities, excludes Henry and Iowa, expires 5/25, and holds 5/27 in May 2027', () => {
    const entry = getIlEntry('il-quad-cities-regional-directory');
    const pages: PdfLine[][] = [
      // Page 1: Rock Island (ward city, Rock Island County IL -> INCLUDE)
      [
        pdfRow(780, [[520, 'Municipalities']]),
        pdfRow(760, [[36, 'Rock Island']]),
        pdfRow(740, [[36, 'Rock Island County, Illinois']]),
        pdfRow(720, [[36, 'Rock Island City Hall']]),
        pdfRow(700, [[36, 'Mayor, 4-Year Term']]),
        pdfRow(680, [[36, 'Alice Carter ............. 5/29 mayor@example.gov']]),
        pdfRow(660, [[36, 'City Manager']]),
        pdfRow(640, [[36, 'Brian Lopez ............. 309-555-0100']]),
        pdfRow(620, [[36, 'City Council, 4-Year Staggered Terms']]),
        pdfRow(600, [[36, 'Ward Name Term Ending Contact']]),
        pdfRow(580, [
          [
            45,
            '1 .................... Clara Nguyen ......................5/29 ................. council@example.gov',
          ],
        ]),
        pdfRow(560, [
          [
            45,
            '2 .................... David Patel.......................5/27 ................. council2@example.gov',
          ],
        ]),
        pdfRow(540, [[36, 'City Departments']]),
        pdfRow(520, [
          [
            36,
            'City Clerk ...............................................Elena Rivera .......... 309-555-0101',
          ],
        ]),
      ],
      // Page 2: Viola (Mercer County IL -> INCLUDE, skip appointed clerk)
      [
        pdfRow(780, [[27, 'Municipalities']]),
        pdfRow(760, [[36, 'Viola']]),
        pdfRow(740, [[36, 'Mercer County, Illinois']]),
        pdfRow(720, [[36, 'Viola Village Hall']]),
        pdfRow(700, [[36, 'President, Village Board of Trustees, 4-Year Term']]),
        pdfRow(680, [[36, 'Frank Miller  ........ 5/29 ........ 309-555-0102']]),
        pdfRow(660, [[36, 'Village Clerk, Appointed']]),
        pdfRow(640, [[36, 'Grace Brooks .......... 309-555-0103']]),
        pdfRow(620, [[36, 'Village Board, 4-Year Staggered Terms']]),
        pdfRow(600, [[36, 'Name Term Ending']]),
        pdfRow(580, [[36, 'Henry Walsh ................. 5/25']]),
        pdfRow(560, [[36, 'Irene Stone ................. 5/27']]),
      ],
      // Page 3: Kewanee (Henry County IL -> MUST EXCLUDE)
      [
        pdfRow(780, [[27, 'Municipalities']]),
        pdfRow(760, [[36, 'Kewanee']]),
        pdfRow(740, [[36, 'Henry County, Illinois']]),
        pdfRow(720, [[36, 'Kewanee City Hall']]),
        pdfRow(700, [[36, 'Mayor, 4-Year Term']]),
        pdfRow(680, [[36, 'Jack Foster ............. 5/29']]),
      ],
      // Page 4: Coal Valley (Henry & Rock Island Counties -> MUST EXCLUDE so Henry stays on Henry Handbook)
      [
        pdfRow(780, [[27, 'Municipalities']]),
        pdfRow(760, [[36, 'Coal Valley']]),
        pdfRow(740, [[36, 'Henry & Rock Island Counties, Illinois']]),
        pdfRow(720, [[36, 'Coal Valley Village Hall']]),
        pdfRow(700, [[36, 'President, Village Board of Trustees, 4-Year Term']]),
        pdfRow(680, [[36, 'Karen Reed ............. 5/29']]),
      ],
      // Page 5: Stockton (Iowa -> MUST EXCLUDE)
      [
        pdfRow(780, [[520, 'Municipalities']]),
        pdfRow(760, [[36, 'Stockton']]),
        pdfRow(740, [[36, 'Muscatine County, Iowa']]),
        pdfRow(720, [[36, 'Stockton City Hall']]),
        pdfRow(700, [[36, 'Mayor, 4-Year Term']]),
        pdfRow(680, [[36, 'Liam Hayes ............. 1/28']]),
      ],
    ];

    const dec = parseIlQuadCitiesPages(pages, entry, entry.landing_url, '2026-12-27');
    expect(dec.rows).toHaveLength(5);
    expect(new Set(dec.rows.map((r) => r.unit.county))).toEqual(new Set(['Rock Island', 'Mercer']));
    expect(dec.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Excluded: City Manager, City Departments clerk, Appointed clerk, expired 5/25, Henry County, Coal Valley, Iowa
    for (const excluded of [
      'Brian Lopez',
      'Elena Rivera',
      'Grace Brooks',
      'Henry Walsh',
      'Jack Foster',
      'Karen Reed',
      'Liam Hayes',
    ]) {
      expect(
        dec.rows.some((r) => r.holder?.full === excluded),
        excluded,
      ).toBe(false);
    }

    const may = parseIlQuadCitiesPages(pages, entry, entry.landing_url, '2027-05-02');
    // 5/27 seats (David Patel, Irene Stone) are held; 5/29 seats (Alice Carter, Clara Nguyen, Frank Miller) survive
    expect(may.rows).toHaveLength(3);
    expect(may.rows.map((r) => r.holder?.full)).toEqual([
      'Alice Carter',
      'Clara Nguyen',
      'Frank Miller',
    ]);
  });

  it('extracts library and park boards across all 8 Illinois county yearbooks with county-specific traps', () => {
    const byDir = new Map(countyLocalDirectories().map((e) => [e.directory, e]));
    const requireEntry = (id: string) => {
      const found = byDir.get(id);
      if (found === undefined) throw new Error(`missing directory ${id}`);
      return found;
    };

    // 1. Logan: 2-column layout, strips home addresses, caps library boards at 7 seats
    const logan = requireEntry('il-logan-local-directory');
    const loganRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [
            [40, 'Lincoln Public Library District'],
            [340, 'Lincoln Park District'],
          ]),
          pdfRow(720, [
            [40, 'Alice Grant'],
            [340, 'Victor Hale'],
          ]),
          pdfRow(705, [
            [40, '123 Main St, Lincoln, IL 62656'],
            [340, '123 Main St'],
          ]),
          pdfRow(690, [
            [40, 'Brian Cole'],
            [340, 'Clara Reed'],
          ]),
          pdfRow(675, [[40, 'David Park']]),
          pdfRow(660, [[40, 'Elena Shaw']]),
          pdfRow(645, [[40, 'Frank Bell']]),
          pdfRow(630, [[40, 'Grace West']]),
          pdfRow(615, [[40, 'Henry Ford']]),
          pdfRow(600, [[40, 'Irene Eighth']]),
        ],
      ],
      logan,
      logan.landing_url,
      '2026-12-29',
    );
    expect(
      loganRes.rows.filter((r) => r.unit.name === 'Lincoln Public Library District'),
    ).toHaveLength(7);
    expect(loganRes.rows.filter((r) => r.unit.name === 'Lincoln Park District')).toHaveLength(2);
    expect(loganRes.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // 2. Jo Daviess: left/right dashes, skips Director & Vacant, assigns Stephenson neighbour county
    const jd = requireEntry('il-jo-daviess-local-directory');
    const jdRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Lena Community District Library']]),
          pdfRow(720, [[40, 'Martha Lane, President ----- Owen Ross, Trustee']]),
          pdfRow(700, [[40, 'Vacant ----- Pat Staff, Library Director']]),
          pdfRow(680, [[40, 'Galena Park District']]),
          pdfRow(660, [[40, 'Ruth Mills, Commissioner ----- Paul Davis, Commissioner']]),
        ],
      ],
      jd,
      jd.landing_url,
      '2026-12-29',
    );
    expect(jdRes.rows).toHaveLength(4);
    expect(
      jdRes.rows
        .filter((r) => r.unit.name === 'Lena Community District Library')
        .every((r) => r.unit.county === 'Stephenson'),
    ).toBe(true);
    expect(jdRes.rows.some((r) => r.holder?.full === 'Pat Staff')).toBe(false);

    // 3. Effingham: keeps end years, skips non-commissioner Secretary
    const eff = requireEntry('il-effingham-local-directory');
    const effRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Mason Park District']]),
          pdfRow(720, [[40, 'Arthur Lane - President 2029']]),
          pdfRow(700, [[40, 'Susan Staff - Secretary']]),
          pdfRow(680, [[40, 'Laura Moss - Commissioner 2027']]),
        ],
      ],
      eff,
      eff.landing_url,
      '2026-12-29',
    );
    expect(effRes.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Arthur Lane', '2029-05-07'],
      ['Laura Moss', '2027-05-03'],
    ]);

    // 4. Grundy: ALL-CAPS names + end year, skips Will County, assigns Livingston & LaSalle
    const grundy = requireEntry('il-grundy-local-directory');
    const grundyRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Fossil Ridge Public Library District']]),
          pdfRow(720, [[40, 'SKIP WILL 2029']]),
          pdfRow(700, [[40, 'Prairie Creek Public Library District']]),
          pdfRow(680, [[40, 'CAROL WEST 2029']]),
          pdfRow(660, [[40, 'Seneca Public Library District']]),
          pdfRow(640, [[40, 'MARK TODD 2027']]),
        ],
      ],
      grundy,
      grundy.landing_url,
      '2026-12-29',
    );
    expect(grundyRes.rows.map((r) => [r.unit.county, r.holder?.full, r.termEnd])).toEqual([
      ['Livingston', 'Carol West', '2029-05-07'],
      ['LaSalle', 'Mark Todd', '2027-05-03'],
    ]);

    // 5. Boone: keeps end year, skips Director staff
    const boone = requireEntry('il-boone-local-directory');
    const booneRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Belvidere Park District']]),
          pdfRow(720, [[40, 'Sarah Reed 2029']]),
          pdfRow(700, [[40, 'Executive Director: Skip Director']]),
        ],
      ],
      boone,
      boone.landing_url,
      '2026-12-29',
    );
    expect(booneRes.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Sarah Reed', '2029-05-07'],
    ]);

    // 6. Stark: parses "2027-6yr" term format
    const stark = requireEntry('il-stark-local-directory');
    const starkRes = parseIlCountyBookSpecialDistrictsPages(
      [[pdfRow(740, [[40, 'Toulon Park District']]), pdfRow(720, [[40, 'Linda Hale 2027-6yr']])]],
      stark,
      stark.landing_url,
      '2026-12-29',
    );
    expect(starkRes.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Linda Hale', '2027-05-03'],
    ]);

    // 7. Washington: holds park board when >5 names printed for 5 seats
    const wash = requireEntry('il-washington-local-directory');
    const washRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Nashville Park District']]),
          pdfRow(720, [[40, 'Member One']]),
          pdfRow(705, [[40, 'Member Two']]),
          pdfRow(690, [[40, 'Member Three']]),
          pdfRow(675, [[40, 'Member Four']]),
          pdfRow(660, [[40, 'Member Five']]),
          pdfRow(645, [[40, 'Member Six']]),
          pdfRow(630, [[40, 'Member Seven']]),
        ],
      ],
      wash,
      wash.landing_url,
      '2026-12-29',
    );
    expect(washRes.rows).toHaveLength(0);
    expect(washRes.unreadLines.some((l) => l.includes('held over-seat board'))).toBe(true);

    // 8. Woodford: emits park presidents only, strips phones, skips director-only library blocks
    const wood = requireEntry('il-woodford-local-directory');
    const woodRes = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfRow(740, [[40, 'Metamora Park District - President: Donna Gray 555-0144']]),
          pdfRow(720, [[40, 'Metamora Public Library']]),
          pdfRow(700, [[40, 'Library Director: Skip Librarian 555-0145']]),
        ],
      ],
      wood,
      wood.landing_url,
      '2026-12-29',
    );
    expect(woodRes.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Metamora Park District', 'President', 'Donna Gray'],
    ]);
    expect(woodRes.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});

describe('Marshall County township list and Iroquois County highway commissioners', () => {
  it('discovers the latest Marshall County Township Elected Officials PDF from the county elections page', () => {
    const entry = getIlEntry('il-marshall-townships-directory');
    const html = `
      <ul>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2025/06/Township-Elected-Officials-2025-2029-2.pdf">Older</a></li>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Township-Elected-Officials-2025-2029-4.pdf">Current</a></li>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Other-Document.pdf">Ignore</a></li>
      </ul>`;
    expect(discoverIlEditionUrl(html, entry.landing_url, entry)).toBe(
      'https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Township-Elected-Officials-2025-2029-4.pdf',
    );
  });

  it('parses Marshall County townships, strips home addresses and phones, handles Appt markers and multi-township assessors', () => {
    const entry = getIlEntry('il-marshall-townships-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(681, [[243, 'MARSHALL COUNTY']]),
        pdfRow(667, [[193, 'TOWNSHIP ELECTED OFFICERS – 2025']]),
        pdfRow(654, [[220, '4 YEAR TERM - EXPIRES 2029']]),
        pdfRow(614, [[72, 'TOWNSHIP SUPERVISORS']]),
        pdfRow(591, [
          [72, 'Bell Plain'],
          [144, 'Alice Carter (Rep)'],
          [288, '123 Main St, Example, IL 61369'],
          [468, '309-555-0101'],
        ]),
        pdfRow(579, [
          [72, 'La Prairi'],
          [107, 'e'],
          [146, 'Brian Lopez App (Rep)'],
          [289, '456 Oak Rd, Example, IL 61565'],
          [468, '309-555-0102'],
        ]),
        pdfRow(441, [[72, 'TOWNSHIP CLERKS']]),
        pdfRow(361, [
          [72, 'Lacon'],
          [99, 'Appt 6/17/2025'],
          [165, 'Clara Nguyen (Rep)'],
          [290, '789 Pine Ln, Example, IL 61540'],
          [468, '309-555-0103'],
        ]),
        pdfRow(257, [[72, 'HIGHWAY COMMISSIONERS']]),
        pdfRow(234, [
          [72, 'Bell Plain'],
          [144, 'David Patel (Ind)'],
          [288, '321 Elm Ave, Example, IL 61369'],
        ]),
      ],
      [
        pdfRow(664, [[251, 'TOWNSHIP TRUSTEES']]),
        pdfRow(630, [[72, 'HOPEWELL']]),
        pdfRow(618, [
          [144, 'Elena Rivera (Rep)      100 Cedar St, Example, IL 61540'],
          [468, '309-555-0104'],
        ]),
        pdfRow(607, [
          [72, '5/12/2025 Appt'],
          [144, 'Frank Miller (Rep)'],
          [288, '200 Birch Dr, Example, IL 61540'],
        ]),
        pdfRow(400, [
          [72, 'TOWNS'],
          [109, 'HIP ASSESSORS'],
        ]),
        pdfRow(377, [
          [72, 'Bell Plain'],
          [111, '- Appt'],
          [144, 'Grace Brooks (Rep)'],
          [288, '300 Maple St, Example, IL 61354'],
          [468, 'Unlisted'],
        ]),
        pdfRow(365, [
          [72, 'LaPrairie'],
          [144, 'Grace Brooks (Rep)'],
          [288, '300 Maple St, Example, IL 61354'],
          [468, 'Unlisted'],
        ]),
      ],
    ];

    const parsed = parseIlMarshallTownshipsPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.termEnd === '2029-05-21')).toBe(true);
    // Multi-township assessor appears once per township with normalized township name.
    const assessors = parsed.rows.filter((r) => r.officeTitle === 'Assessor');
    expect(assessors.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Bell Plain', 'Grace Brooks'],
      ['La Prairie', 'Grace Brooks'],
    ]);
    // Appt markers stripped from names cleanly.
    expect(parsed.rows.find((r) => r.officeTitle === 'Clerk')?.holder?.full).toBe('Clara Nguyen');
    expect(
      parsed.rows.filter((r) => r.officeTitle === 'Trustee').map((r) => r.holder?.full),
    ).toEqual(['Elena Rivera', 'Frank Miller']);
    // Zero street addresses or phone numbers in quotes.
    for (const row of parsed.rows) {
      expect(row.quote).not.toMatch(/555-01|Main St|Oak Rd|Pine Ln|Cedar St|Maple St/);
    }
  });

  it('parses Iroquois County three-column highway commissioner PDF by column and ignores county staff', () => {
    const entry = getIlEntry('il-iroquois-highway-commissioners');
    const items: PdfItem[] = [
      { str: 'Effective: May 2025', x: 432, y: 759, width: 0 },
      { str: 'Artesia      Danforth     Milks Grove', x: 36, y: 731, width: 0 },
      { str: 'Alice Carter     Brian Lopez    Clara Nguyen', x: 36, y: 722, width: 0 },
      { str: '123 Main St     456 Oak Rd    789 Pine Ave', x: 36, y: 713, width: 0 },
      {
        str: 'Twp. 815-555-0101    Cell 815-555-0102   Cell 815-555-0103',
        x: 36,
        y: 694,
        width: 0,
      },
      { str: 'Chebanse     Martinton    Sheldon', x: 35, y: 226, width: 0 },
      { str: 'David Patel     Elena Rivera    Frank Miller', x: 35, y: 217, width: 0 },
      { str: 'Concord      Middleport    Stockland', x: 35, y: 215, width: 0 },
      { str: 'Grace Brooks     Henry Walsh     Irene Stone', x: 35, y: 207, width: 0 },
      { str: 'Crescent      Milford     Iroquois County - Co. Cells', x: 35, y: 142, width: 0 },
      { str: 'Jack Foster      Karen Reed', x: 35, y: 133, width: 0 },
      { str: '100 River Rd, IL 60928    Liam Hayes    815-555-0199', x: 35, y: 115, width: 0 },
    ];

    const rows = parseIlIroquoisHighwayItems(
      [items],
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(rows).toHaveLength(11);
    expect(rows.every((r) => r.officeTitle === 'Highway Commissioner')).toBe(true);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Verify column-aligned pairing (not mixed across rows) and county staff excluded.
    const byTownship = new Map(rows.map((r) => [r.unit.name, r.holder?.full]));
    expect(byTownship.get('Artesia')).toBe('Alice Carter');
    expect(byTownship.get('Danforth')).toBe('Brian Lopez');
    expect(byTownship.get('Milks Grove')).toBe('Clara Nguyen');
    expect(byTownship.get('Chebanse')).toBe('David Patel');
    expect(byTownship.get('Concord')).toBe('Grace Brooks');
    expect(byTownship.get('Crescent')).toBe('Jack Foster');
    expect(byTownship.get('Milford')).toBe('Karen Reed');
    expect(rows.some((r) => r.holder?.full === 'Liam Hayes')).toBe(false);
  });

  it('reads Rock Island, Mercer, and Henry Illinois townships tagged by each township county and skips contracted/vacant rows', () => {
    const entry = getIlEntry('il-quad-cities-regional-directory');
    expect(entry.expected_kinds).toContain('township');

    const pages: PdfLine[][] = [
      // Page 1: Henry County Townships
      [
        pdfRow(780, [[200, 'Township Officials (Illinois Only)']]),
        pdfRow(760, [[36, 'Henry County Townships']]),
        pdfRow(740, [[36, 'Andover']]),
        pdfRow(720, [
          [36, 'Supervisor ................... Nora Bennett ............ Andover ... 309-555-0111'],
        ]),
        pdfRow(700, [
          [36, 'Clerk ........................ Paul Rivera ............. Andover ... 309-555-0112'],
        ]),
        pdfRow(680, [
          [
            36,
            'Assessor (multiple township) .. Quinn Patel ............ Cambridge . clerk@example.test',
          ],
        ]),
        pdfRow(660, [
          [36, 'Road Commissioner ............ Sam Walsh ............... Andover ... 309-555-0114'],
        ]),
      ],
      // Page 2: Mercer County Townships
      [
        pdfRow(780, [[200, 'Township Officials (Illinois Only)']]),
        pdfRow(760, [[36, 'Mercer County Townships']]),
        pdfRow(740, [[36, 'Abington']]),
        pdfRow(720, [[36, 'Supervisor ................... Tina Foster ............. Seaton']]),
        pdfRow(700, [[36, 'Clerk ........................ Victor Stone ............ Seaton']]),
        pdfRow(680, [
          [36, 'Assessor (multiple township-contracted) .. Hired Contractor .. Seaton'],
        ]),
        pdfRow(660, [[36, 'Road Commissioner ............ Wendy Brooks ............ Seaton']]),
      ],
      // Page 3: Rock Island County Townships
      [
        pdfRow(780, [[200, 'Township Officials (Illinois Only)']]),
        pdfRow(760, [[36, 'Rock Island County Townships']]),
        pdfRow(740, [[36, 'Bowling']]),
        pdfRow(720, [[36, 'Supervisor (appointed) ....... Skipped Appointee ....... Milan']]),
        pdfRow(700, [[36, 'Clerk ........................ Xavier Diaz ............. Milan']]),
        pdfRow(680, [[36, 'Assessor (elected) ........... Yara Chen ............... Milan']]),
        pdfRow(660, [[36, 'Assessor ..................... Vacant']]),
        pdfRow(640, [[36, 'Road Commissioner ............ Owen Park ............... Milan']]),
      ],
    ];

    const parsed = parseIlQuadCitiesPages(pages, entry, entry.landing_url, '2026-12-29');
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['Henry', 'Andover', 'township', 'Supervisor', 'Nora Bennett', '2029-05'],
      ['Henry', 'Andover', 'township', 'Clerk', 'Paul Rivera', '2029-05'],
      ['Henry', 'Andover', 'township', 'Assessor', 'Quinn Patel', '2029-12-31'],
      ['Henry', 'Andover', 'township', 'Highway Commissioner', 'Sam Walsh', '2029-05'],
      ['Mercer', 'Abington', 'township', 'Supervisor', 'Tina Foster', '2029-05'],
      ['Mercer', 'Abington', 'township', 'Clerk', 'Victor Stone', '2029-05'],
      ['Mercer', 'Abington', 'township', 'Highway Commissioner', 'Wendy Brooks', '2029-05'],
      ['Rock Island', 'Bowling', 'township', 'Clerk', 'Xavier Diaz', '2029-05'],
      ['Rock Island', 'Bowling', 'township', 'Assessor', 'Yara Chen', '2029-12-31'],
      ['Rock Island', 'Bowling', 'township', 'Highway Commissioner', 'Owen Park', '2029-05'],
    ]);
  });
});

describe('Marshall County township list and Iroquois County highway commissioners', () => {
  it('discovers the latest Marshall County Township Elected Officials PDF from the county elections page', () => {
    const entry = getIlEntry('il-marshall-townships-directory');
    const html = `
      <ul>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2025/06/Township-Elected-Officials-2025-2029-2.pdf">Older</a></li>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Township-Elected-Officials-2025-2029-4.pdf">Current</a></li>
        <li><a href="https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Other-Document.pdf">Ignore</a></li>
      </ul>`;
    expect(discoverIlEditionUrl(html, entry.landing_url, entry)).toBe(
      'https://marshallcountyillinois.gov/wp-content/uploads/2026/12/Township-Elected-Officials-2025-2029-4.pdf',
    );
  });

  it('parses Marshall County townships, strips home addresses and phones, handles Appt markers and multi-township assessors', () => {
    const entry = getIlEntry('il-marshall-townships-directory');
    const pages: PdfLine[][] = [
      [
        pdfRow(681, [[243, 'MARSHALL COUNTY']]),
        pdfRow(667, [[193, 'TOWNSHIP ELECTED OFFICERS – 2025']]),
        pdfRow(654, [[220, '4 YEAR TERM - EXPIRES 2029']]),
        pdfRow(614, [[72, 'TOWNSHIP SUPERVISORS']]),
        pdfRow(591, [
          [72, 'Bell Plain'],
          [144, 'Alice Carter (Rep)'],
          [288, '123 Main St, Example, IL 61369'],
          [468, '309-555-0101'],
        ]),
        pdfRow(579, [
          [72, 'La Prairi'],
          [107, 'e'],
          [146, 'Brian Lopez App (Rep)'],
          [289, '456 Oak Rd, Example, IL 61565'],
          [468, '309-555-0102'],
        ]),
        pdfRow(441, [[72, 'TOWNSHIP CLERKS']]),
        pdfRow(361, [
          [72, 'Lacon'],
          [99, 'Appt 6/17/2025'],
          [165, 'Clara Nguyen (Rep)'],
          [290, '789 Pine Ln, Example, IL 61540'],
          [468, '309-555-0103'],
        ]),
        pdfRow(257, [[72, 'HIGHWAY COMMISSIONERS']]),
        pdfRow(234, [
          [72, 'Bell Plain'],
          [144, 'David Patel (Ind)'],
          [288, '321 Elm Ave, Example, IL 61369'],
        ]),
      ],
      [
        pdfRow(664, [[251, 'TOWNSHIP TRUSTEES']]),
        pdfRow(630, [[72, 'HOPEWELL']]),
        pdfRow(618, [
          [144, 'Elena Rivera (Rep)      100 Cedar St, Example, IL 61540'],
          [468, '309-555-0104'],
        ]),
        pdfRow(607, [
          [72, '5/12/2025 Appt'],
          [144, 'Frank Miller (Rep)'],
          [288, '200 Birch Dr, Example, IL 61540'],
        ]),
        pdfRow(400, [
          [72, 'TOWNS'],
          [109, 'HIP ASSESSORS'],
        ]),
        pdfRow(377, [
          [72, 'Bell Plain'],
          [111, '- Appt'],
          [144, 'Grace Brooks (Rep)'],
          [288, '300 Maple St, Example, IL 61354'],
          [468, 'Unlisted'],
        ]),
        pdfRow(365, [
          [72, 'LaPrairie'],
          [144, 'Grace Brooks (Rep)'],
          [288, '300 Maple St, Example, IL 61354'],
          [468, 'Unlisted'],
        ]),
      ],
    ];

    const parsed = parseIlMarshallTownshipsPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(parsed.rows.every((r) => r.termEnd === '2029-05-21')).toBe(true);
    // Multi-township assessor appears once per township with normalized township name and preserved party.
    const assessors = parsed.rows.filter((r) => r.officeTitle === 'Assessor');
    expect(assessors.map((r) => [r.unit.name, r.holder?.full, r.party])).toEqual([
      ['Bell Plain', 'Grace Brooks', 'Republican'],
      ['La Prairie', 'Grace Brooks', 'Republican'],
    ]);
    // Appt markers stripped from names cleanly while party tags remain preserved on the row.
    expect(parsed.rows.find((r) => r.officeTitle === 'Clerk')?.holder?.full).toBe('Clara Nguyen');
    expect(
      parsed.rows.filter((r) => r.officeTitle === 'Trustee').map((r) => [r.holder?.full, r.party]),
    ).toEqual([
      ['Elena Rivera', 'Republican'],
      ['Frank Miller', 'Republican'],
    ]);
    expect(parsed.rows.find((r) => r.officeTitle === 'Highway Commissioner')).toMatchObject({
      holder: { full: 'David Patel' },
      party: 'Independent',
    });
    // Zero street addresses or phone numbers in quotes.
    for (const row of parsed.rows) {
      expect(row.quote).not.toMatch(/555-01|Main St|Oak Rd|Pine Ln|Cedar St|Maple St/);
    }
  });

  it('parses Iroquois County three-column highway commissioner PDF by column and ignores county staff', () => {
    const entry = getIlEntry('il-iroquois-highway-commissioners');
    const items: PdfItem[] = [
      { str: 'Effective: May 2025', x: 432, y: 759, width: 0 },
      { str: 'Artesia      Danforth     Milks Grove', x: 36, y: 731, width: 0 },
      { str: 'Alice Carter     Brian Lopez    Clara Nguyen', x: 36, y: 722, width: 0 },
      { str: '123 Main St     456 Oak Rd    789 Pine Ave', x: 36, y: 713, width: 0 },
      {
        str: 'Twp. 815-555-0101    Cell 815-555-0102   Cell 815-555-0103',
        x: 36,
        y: 694,
        width: 0,
      },
      { str: 'Chebanse     Martinton    Sheldon', x: 35, y: 226, width: 0 },
      { str: 'David Patel     Elena Rivera    Frank Miller', x: 35, y: 217, width: 0 },
      { str: 'Concord      Middleport    Stockland', x: 35, y: 215, width: 0 },
      { str: 'Grace Brooks     Henry Walsh     Irene Stone', x: 35, y: 207, width: 0 },
      { str: 'Crescent      Milford     Iroquois County - Co. Cells', x: 35, y: 142, width: 0 },
      { str: 'Jack Foster      Karen Reed', x: 35, y: 133, width: 0 },
      { str: '100 River Rd, IL 60928    Liam Hayes    815-555-0199', x: 35, y: 115, width: 0 },
    ];

    const rows = parseIlIroquoisHighwayItems(
      [items],
      entry,
      entry.edition_link.direct_url,
      '2026-12-29',
    );
    expect(rows).toHaveLength(11);
    expect(rows.every((r) => r.officeTitle === 'Highway Commissioner')).toBe(true);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Verify column-aligned pairing (not mixed across rows) and county staff excluded.
    const byTownship = new Map(rows.map((r) => [r.unit.name, r.holder?.full]));
    expect(byTownship.get('Artesia')).toBe('Alice Carter');
    expect(byTownship.get('Danforth')).toBe('Brian Lopez');
    expect(byTownship.get('Milks Grove')).toBe('Clara Nguyen');
    expect(byTownship.get('Chebanse')).toBe('David Patel');
    expect(byTownship.get('Concord')).toBe('Grace Brooks');
    expect(byTownship.get('Crescent')).toBe('Jack Foster');
    expect(byTownship.get('Milford')).toBe('Karen Reed');
    expect(rows.some((r) => r.holder?.full === 'Liam Hayes')).toBe(false);
  });
});

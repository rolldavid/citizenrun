import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfLine } from './batch23-shared.ts';
import { countyLocalDirectories, countyLocalDirectoryReaders } from './county-local-directories.ts';
import { rowCarriesContact } from './types.ts';
import {
  WY_COUNTY_DIRECTORY_IDS,
  cleanWyCountyHolder,
  discoverConverseBoardPdfUrls,
  extractWyEditionDateFromText,
  isExcludedWyCountyBoard,
  isWyCountyTermCurrent,
  isWyEditionDate2025OrLater,
  parsePdfMetaDate,
  parseWyAlbanyDistrictPage,
  parseWyCarbonDirectoryPages,
  parseWyConverseDistrictPages,
  parseWyCountyTermEnd,
  parseWyCrookDistrictPages,
  parseWyJohnsonDistrictPage,
  parseWyNiobraraDistrictPage,
  parseWyParkDirectoryPages,
  parseWyPlatteDistrictPage,
  parseWySheridanDirectoryPages,
  parseWyTetonDirectoryPages,
  readWyCountyDirectory,
} from './wy-county-directories.ts';

function line(y: number, items: readonly (readonly [number, string, number?])[]): PdfLine {
  return items.map(([x, str, width]) => ({
    x,
    y,
    str,
    width: width ?? str.length * 5,
    height: 10,
  }));
}

function makeFakeCtx(
  responses: Readonly<Record<string, string | Uint8Array>>,
  today = '2026-12-27',
): RunContext {
  return {
    today,
    fetcher: {
      stream: async (
        req: { readonly url: string },
        consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
      ) => {
        const body = responses[req.url];
        if (body === undefined) {
          return { kind: 'http_error', status: 404, url: req.url };
        }
        const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
        const verdict = await consume(Readable.from([bytes]));
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          aborted: verdict === 'abort',
        };
      },
    },
  } as unknown as RunContext;
}

describe('Wyoming county special-district directory guards', () => {
  it('enforces strict 2025+ edition date guard and refuses pre-2025 or undated lists', () => {
    expect(isWyEditionDate2025OrLater('2026-06-12')).toBe(true);
    expect(isWyEditionDate2025OrLater('2026-01')).toBe(true);
    expect(isWyEditionDate2025OrLater('2025')).toBe(true);
    expect(isWyEditionDate2025OrLater('2024-12-31')).toBe(false);
    expect(isWyEditionDate2025OrLater('2024')).toBe(false);
    expect(isWyEditionDate2025OrLater(null)).toBe(false);
    expect(isWyEditionDate2025OrLater('')).toBe(false);
  });

  it('prioritizes explicit As-Of / Revised / Updated dates over generic future term dates', () => {
    expect(
      extractWyEditionDateFromText('List of Directors\nAs of 5/7/2024\nTerm Expires 2028'),
    ).toBe('2024-05-07');
    expect(extractWyEditionDateFromText('2026 County Directory\nRevised January 2026')).toBe(
      '2026-01',
    );
    expect(extractWyEditionDateFromText('Updated 03/30/2026')).toBe('2026-03-30');
    expect(extractWyEditionDateFromText('List of Directors current as of April 30, 2026.')).toBe(
      '2026-04-30',
    );
    expect(extractWyEditionDateFromText('2026-2027 Final Budget\nTerm ends November 2028')).toBe(
      '2026',
    );
    expect(extractWyEditionDateFromText('2026 2027\nMedical Services District')).toBe('2026');
    expect(parsePdfMetaDate('D:20260309142700')).toBe('2026-03-09');
  });

  it('rejects post-Nov-2026 expired terms (Nov 30, Dec 31, early Jan handover) and keeps 2027+ terms', () => {
    const readOn = '2026-12-27';
    expect(isWyCountyTermCurrent('2026-11-30', readOn)).toBe(false);
    expect(isWyCountyTermCurrent('2026-12-31', readOn)).toBe(false);
    expect(isWyCountyTermCurrent('2027-01-04', readOn)).toBe(false);
    expect(isWyCountyTermCurrent('2025-12-31', readOn)).toBe(false);
    expect(isWyCountyTermCurrent('2024-12-31', readOn)).toBe(false);
    expect(isWyCountyTermCurrent(null, readOn)).toBe(false);

    expect(isWyCountyTermCurrent('2027-03-31', readOn)).toBe(true);
    expect(isWyCountyTermCurrent('2027-05-31', readOn)).toBe(true);
    expect(isWyCountyTermCurrent('2027-12-31', readOn)).toBe(true);
    expect(isWyCountyTermCurrent('2028-11-30', readOn)).toBe(true);
    expect(isWyCountyTermCurrent('2028-12-31', readOn)).toBe(true);
    expect(isWyCountyTermCurrent('2030-11-30', readOn)).toBe(true);
  });

  it('parses appointee election caps, ballot notes, short MM/YY typos, and ranges', () => {
    expect(parseWyCountyTermEnd('11/2028, must run for election in 2026')).toEqual({
      written: '2026-11',
      iso: '2026-11-30',
    });
    expect(
      parseWyCountyTermEnd(
        'Will Appear on the 2027 ballot as an Un-Expired 2-yr term and then again in 2029',
      ),
    ).toEqual({
      written: '2027',
      iso: '2027-12-31',
    });
    expect(parseWyCountyTermEnd('12/262')).toEqual({
      written: '2026-12',
      iso: '2026-12-31',
    });
    expect(parseWyCountyTermEnd('August 2026 - August 2028')).toEqual({
      written: '2028-08',
      iso: '2028-08-31',
    });
    expect(parseWyCountyTermEnd('11/2012 - 11/2028')).toEqual({
      written: '2028-11',
      iso: '2028-11-30',
    });
  });

  it('excludes appointed and non-general-electorate Wyoming boards', () => {
    expect(isExcludedWyCountyBoard('High Country Joint Powers Board')).toBe(true);
    expect(isExcludedWyCountyBoard('Predator Management District Board')).toBe(true);
    expect(isExcludedWyCountyBoard('Converse County Weed & Pest Board')).toBe(true);
    expect(isExcludedWyCountyBoard('Baggs Solid Waste Disposal District')).toBe(true);
    expect(isExcludedWyCountyBoard('Carbon County Visitors Council')).toBe(true);
    expect(isExcludedWyCountyBoard('Public Library Board of Carbon County')).toBe(true);
    expect(isExcludedWyCountyBoard('LaPrele Irrigation District')).toBe(true);
    expect(isExcludedWyCountyBoard('Glenrock Recreation District')).toBe(true);
    expect(isExcludedWyCountyBoard('Savery-Little Snake River Water Conservancy')).toBe(true);
    expect(isExcludedWyCountyBoard('Museum Board')).toBe(true);

    expect(isExcludedWyCountyBoard('Baggs Cemetery District')).toBe(false);
    expect(isExcludedWyCountyBoard('Crook County Museum District')).toBe(false);
    expect(isExcludedWyCountyBoard('Converse County Senior Citizen Service District')).toBe(false);
    expect(isExcludedWyCountyBoard('Laramie Rivers Conservation District')).toBe(false);
  });

  it('strips nicknames and rejects contact/staff strings in holder names', () => {
    expect(cleanWyCountyHolder('Alice "Ali" Mercer')?.full).toBe('Alice Mercer');
    expect(cleanWyCountyHolder('Robert (Bob) Carter')?.full).toBe('Robert Carter');
    expect(cleanWyCountyHolder('VACANT')).toBeNull();
    expect(cleanWyCountyHolder('alice@example.invalid')).toBeNull();
    expect(cleanWyCountyHolder('123 Pine Road')).toBeNull();
  });

  it('keeps wy-audit-special-district-budgets FIRST in WY before all county lists', () => {
    const wyKeys = countyLocalDirectoryReaders('WY').map(([key]) => key);
    expect(wyKeys[0]).toBe('wy-audit-special-district-budgets');
    const carbonIdx = wyKeys.indexOf('wy-carbon-local-directory');
    const parkIdx = wyKeys.indexOf('wy-park-local-directory');
    expect(carbonIdx).toBeGreaterThan(0);
    expect(parkIdx).toBe(carbonIdx + 1);
    for (const id of WY_COUNTY_DIRECTORY_IDS) {
      expect(wyKeys).toContain(id);
    }
  });
});

describe('Wyoming per-county parsers (10 counties)', () => {
  it('Carbon County: reads Elected boards & cities, excludes appointed/staff/expired, drops PII', () => {
    const pages: PdfLine[][] = [
      [line(629, [[174, '2026 County Directory']]), line(142, [[244, 'Revised January 2026']])],
      [
        line(604, [[194, 'BAGGS CEMETERY DISTRICT']]),
        line(566, [[198, '6 Member Board / 4-Year Terms / Elected']]),
        line(540, [
          [147, 'Alice Mercer'],
          [231, '............'],
          [438, '12/28'],
        ]),
        line(527, [
          [147, 'Bob Harper'],
          [231, '............'],
          [438, '12/26'],
        ]),
        line(412, [[153, 'BAGGS SOLID WASTE DISPOSAL DISTRICT']]),
        line(373, [[148, '6 Member Board / 3 Year Terms / Appointments made by the']]),
        line(335, [
          [147, 'Carol Finch'],
          [231, '............'],
          [438, '08/28'],
        ]),
      ],
      [
        line(640, [[194, 'CARBON COUNTY FIRE PROTECTION DISTRICT']]),
        line(588, [[205, '5 Member Board / 4 Year Terms / Elected']]),
        line(514, [
          [150, 'Dana Quinn'],
          [294, 'Member.......12/28'],
        ]),
        line(501, [
          [150, 'Evan Ross'],
          [294, 'Fire Chief.... (307) 555-0100'],
        ]),
      ],
      [
        line(651, [[211, 'SCHOOL DISTRICTS']]),
        line(630, [[211, 'SCHOOL DISTRICT NO. 1']]),
        line(575, [[247, '4-Year Terms / Elected']]),
        line(549, [
          [147, 'Frank Bell'],
          [392, 'Superintendent'],
        ]),
        line(511, [[275, 'Trustees']]),
        line(460, [
          [147, 'Grace Nolan'],
          [210, '...........'],
          [438, '12/28'],
        ]),
        line(447, [
          [147, '123 Example Rd. Rawlins, WY 82301'],
          [390, '(307) 555-0101'],
        ]),
      ],
      [
        line(653, [[251, 'CITIES & TOWNS']]),
        line(613, [[239, 'CITY OF RAWLINS']]),
        line(570, [
          [147, 'City Manager .... Henry Pace (Interim)'],
          [390, '(307) 555-0102'],
        ]),
        line(540, [
          [147, 'City Council .... Iris West (12/28)'],
          [390, '(307) 555-0103'],
        ]),
        line(510, [
          [147, 'Town Clerk .... Jack Cole'],
          [390, '(307) 555-0104'],
        ]),
      ],
    ];

    const rows = parseWyCarbonDirectoryPages(pages, {
      directory: 'wy-carbon-local-directory',
      county: 'Carbon',
      sourceUrl:
        'https://www.carboncountywy.gov/DocumentCenter/View/8405/2026-DIRECTORY-Single-page',
      readOn: '2026-12-27',
    });

    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Baggs Cemetery District', 'Trustee', 'Alice Mercer', '2028-12'],
      ['Carbon County Fire Protection District', 'Director', 'Dana Quinn', '2028-12'],
      ['Carbon County School District #1', 'Trustee', 'Grace Nolan', '2028-12'],
      ['City of Rawlins', 'Council Member', 'Iris West', '2028-12'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Pre-2025 edition is refused
    const oldPages: PdfLine[][] = [
      [line(629, [[174, '2024 County Directory']]), line(142, [[244, 'Revised January 2024']])],
      ...pages.slice(1),
    ];
    expect(
      parseWyCarbonDirectoryPages(oldPages, {
        directory: 'wy-carbon-local-directory',
        county: 'Carbon',
        sourceUrl: 'https://www.carboncountywy.gov/old.pdf',
        readOn: '2026-12-27',
      }),
    ).toEqual([]);
  });

  it('Park County: reads Office/Official/Party/Expires left of Phone/Email and stops at Party pages', () => {
    const pages: PdfLine[][] = [
      [
        line(953, [[205, 'Park County Elected Officials']]),
        line(928, [[192, 'Updated 03/30/2026']]),
        line(919, [
          [90, 'Office'],
          [222, 'Official'],
          [286, 'Party'],
          [333, 'Term'],
          [372, 'Expires'],
          [411, 'Phone'],
          [443, 'Email'],
        ]),
        line(900, [
          [8, 'Park County Commissioner'],
          [192, 'Skip County'],
          [278, 'Republican'],
          [330, '4 Years'],
          [377, '2028'],
          [402, '307-555-0100'],
          [443, 'skip@example.invalid'],
        ]),
        line(880, [
          [8, 'Cody Fire District #2 Director 2'],
          [192, 'Alice Mercer'],
          [276, 'Non-partisan'],
          [330, '4 Years'],
          [377, '2028'],
          [402, '307-555-0101'],
          [443, 'alice@example.invalid'],
        ]),
        line(870, [
          [8, 'Cody Fire District #2 Director 3'],
          [192, 'Expired Person'],
          [276, 'Non-partisan'],
          [330, '4 Years'],
          [377, '2026'],
          [402, '307-555-0102'],
        ]),
        line(860, [
          [8, 'Northwest College Trustee Subdistrict A (Powell)'],
          [192, 'Mark Wilder'],
          [276, 'Non-partisan'],
          [330, '4 Years'],
          [377, '2028'],
          [402, '307-555-0103'],
        ]),
      ],
      [
        line(990, [[158, 'PARK COUNTY REPUBLICAN PARTY OFFICERS']]),
        line(957, [
          [59, 'Chairman'],
          [112, 'Party Chair'],
          [221, '123 Party Ave'],
          [451, 'p@example.invalid'],
        ]),
      ],
    ];

    const rows = parseWyParkDirectoryPages(pages, {
      directory: 'wy-park-local-directory',
      county: 'Park',
      sourceUrl: 'https://parkcounty-wy.gov/wp-content/uploads/2026/06/Elected-Officials.pdf',
      readOn: '2026-12-27',
    });

    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Cody Fire District #2', 'Director', 'Director 2', 'Alice Mercer', '2028'],
      ['Northwest College', 'Trustee', 'Subdistrict A', 'Mark Wilder', '2028'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Crook County: enforces printed 2025+ date (refuses 2024 Sundance Canyon Ranch) and drops staff/PII', () => {
    const stale2024: PdfLine[][] = [
      [
        line(709, [[180, 'List of Directors for Sundance Canyon Ranch']]),
        line(679, [[251, 'As of 5/7/2024']]),
        line(606, [
          [72, 'Old Member, President'],
          [360, 'Term Expires: May 2028'],
        ]),
      ],
    ];
    expect(
      parseWyCrookDistrictPages(
        stale2024,
        'Sundance Canyon Ranch Improvement and Service District',
        {
          directory: 'wy-crook-local-directory',
          county: 'Crook',
          sourceUrl: 'https://www.crookcounty.wy.gov/special_districts/SCR/2025/SCR-2025.pdf',
          readOn: '2026-12-27',
        },
      ),
    ).toEqual([]);

    const currentAladdin: PdfLine[][] = [
      [
        line(705, [
          [210, 'Aladdin Water District 202'],
          [394, '6'],
        ]),
        line(563, [
          [72, 'Expired Person, President'],
          [360, 'Hired Staff, Accountant'],
        ]),
        line(547, [[72, 'Term of Office – November 2026']]),
        line(466, [[72, 'Daryl Vance, Vice-President']]),
        line(450, [[72, 'Term of Office – November 2028']]),
        line(434, [[72, '4006 HWY 24']]),
        line(418, [[72, 'Phone: 307-555-0111']]),
      ],
    ];
    const rows = parseWyCrookDistrictPages(currentAladdin, 'Aladdin Water District', {
      directory: 'wy-crook-local-directory',
      county: 'Crook',
      sourceUrl: 'https://www.crookcounty.wy.gov/special_districts/Aladdin/2026/AWD-2026.pdf',
      readOn: '2026-12-27',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.holder?.full).toBe('Daryl Vance');
    expect(rows[0]?.officeTitle).toBe('Vice President');
    expect(rows[0]?.termEnd).toBe('2028-11');
    expect(rows[0]?.asOf).toBe('2026');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Platte County: parses school & special districts, keeps school board Clerk, excludes Superintendent', () => {
    const html = `
      <main>
        <h1>School District No. 1</h1>
        <p>School District Board Members:<br>
        Glenda Expired, Chair - Term Expires 12/31/2026<br>
        Douglas Current, Clerk - Term Expires 12/31/2028<br>
        Clay Trustee, Trustee - Term Expires 12/31/2028</p>
        <p>School District Superintendent:<br>John Hired</p>
      </main>`;
    const rows = parseWyPlatteDistrictPage(
      html,
      'Platte County School District #1',
      'school_district',
      {
        directory: 'wy-platte-local-directory',
        county: 'Platte',
        sourceUrl: 'https://www.plattecountywyoming.com/school-district-1',
        readOn: '2026-12-27',
        editionDate: '2026',
      },
    );
    expect(rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Clerk', 'Douglas Current', '2028-12-31'],
      ['Trustee', 'Clay Trustee', '2028-12-31'],
    ]);
  });

  it('Teton County: enforces 2025+ edition date, skips JPBs/Weed&Pest/old years/TBD, drops contact lines', () => {
    const pages: PdfLine[][] = [
      [
        line(746, [[232, 'Teton County Special Districts']]),
        line(688, [
          [78, 'Five County Joint Powers Board'],
          [422, 'Skip Jpb (2028)'],
        ]),
        line(600, [
          [78, 'Flat Creek Watershed Improvement District'],
          [418, 'Charles Current (2028)'],
        ]),
        line(588, [
          [78, 'Contact: Staff – staff@example.invalid'],
          [418, 'Old Member (2024)'],
        ]),
        line(576, [
          [78, '307-555-0199'],
          [418, 'Expiring Member (2026)'],
        ]),
        line(564, [
          [78, '100 Main St'],
          [418, 'Unknown Member (TBD)'],
        ]),
        line(552, [
          [78, 'Jackson, WY 83001'],
          [418, 'Jesse Future (2027)'],
        ]),
      ],
    ];
    const rows = parseWyTetonDirectoryPages(pages, {
      directory: 'wy-teton-local-directory',
      county: 'Teton',
      sourceUrl: 'https://tetoncountywy.gov/DocumentCenter/View/40943',
      readOn: '2026-12-27',
      editionDate: '2026-03-09',
    });
    expect(rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Flat Creek Watershed Improvement District', 'Charles Current', '2028'],
      ['Flat Creek Watershed Improvement District', 'Jesse Future', '2027'],
    ]);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Refuses undated edition
    expect(
      parseWyTetonDirectoryPages(pages, {
        directory: 'wy-teton-local-directory',
        county: 'Teton',
        sourceUrl: 'https://tetoncountywy.gov/DocumentCenter/View/40943',
        readOn: '2026-12-27',
        editionDate: null,
      }),
    ).toEqual([]);
  });

  it('Albany County: drops Address & Phone columns and handles headerless Nine Mile ballot notes', () => {
    const html = `
      <div id="moduleContent">
        <table>
          <tr>
            <td>Mitchell Current</td>
            <td>53 Example Rd. Laramie, WY 82070</td>
            <td>307-555-0123</td>
            <td>Vice-President</td>
            <td>2026</td>
            <td>Will Appear on the 2027 ballot as an Un-Expired 2-yr term and then again in 2029</td>
          </tr>
          <tr>
            <td>Expired Member</td>
            <td>99 Example Rd. Laramie, WY 82070</td>
            <td>307-555-0124</td>
            <td>Secretary</td>
            <td>2022</td>
            <td>2026</td>
          </tr>
        </table>
      </div>`;
    const rows = parseWyAlbanyDistrictPage(html, 'Nine Mile Water and Sewer District', {
      directory: 'wy-albany-local-directory',
      county: 'Albany',
      sourceUrl: 'https://www.albanycountywy.gov/392/Nine-Mile-Water-Sewer-District',
      readOn: '2026-12-27',
      editionDate: '2026',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.holder?.full).toBe('Mitchell Current');
    expect(rows[0]?.officeTitle).toBe('Vice President');
    expect(rows[0]?.termEnd).toBe('2027');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Sheridan County: reads 2028 column across cities, schools, college, and conservation district', () => {
    const pages: PdfLine[][] = [
      [
        line(763, [
          [33, 'SHERIDAN COUNTY, WYOMING'],
          [287, 'ELECTED OFFICIALS'],
          [568, '6/12/2026'],
        ]),
        line(730, [
          [34, 'Office'],
          [156, 'Position'],
          [300, 'Term'],
          [372, '2026'],
          [446, '2028'],
        ]),
        line(431, [
          [34, 'City of Sheridan Officials'],
          [156, 'Mayor'],
          [290, '4 year term'],
          [415, 'Rich Bridger'],
        ]),
        line(102, [
          [34, 'Sheridan County Conservation'],
          [156, 'At-Large'],
          [290, '4 year term'],
          [345, 'Expired Sup'],
        ]),
        line(92, [
          [34, 'District'],
          [156, 'Urban Candidate'],
          [290, '4 year term'],
          [345, 'Expired Urban'],
        ]),
        line(82, [
          [156, 'Rural Candidates'],
          [290, '4 year term'],
          [345, 'Expired Rural'],
          [415, 'Stephanie Masters'],
        ]),
        line(72, [
          [156, 'Rural Candidates'],
          [290, '4 year term'],
          [415, 'TBD'],
        ]),
      ],
    ];
    const rows = parseWySheridanDirectoryPages(pages, {
      directory: 'wy-sheridan-local-directory',
      county: 'Sheridan',
      sourceUrl: 'https://cms2.revize.com/revize/sheridan/test.pdf',
      readOn: '2026-12-27',
    });
    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['City of Sheridan', 'Mayor', null, 'Rich Bridger', '2028'],
      ['Sheridan County Conservation District', 'Supervisor', 'Rural', 'Stephanie Masters', '2028'],
    ]);
  });

  it('Converse County: discovers elected PDFs, handles multi-line headers, drops Address & appointee caps', () => {
    const indexHtml = `
      <a href="/DocumentCenter/View/6130/Glenrock-Hospital-District-Board-of-Directors-2026">Glenrock Hospital Board</a>
      <a href="/DocumentCenter/View/6133/Weed--Pest-Board-of-Directors-2026">Weed &amp; Pest Board</a>
      <a href="/DocumentCenter/View/6176/LaPrele-Irrigation-District-Board-Members-2026">LaPrele Irrigation Board</a>
      <a href="/DocumentCenter/View/6430/FY2027-Glenrock-Hospital-District-Final-Budget">FY2027 Budget</a>
    `;
    expect(
      discoverConverseBoardPdfUrls(indexHtml, 'https://conversecountywy.gov/263/Special-Districts'),
    ).toEqual([
      'https://conversecountywy.gov/DocumentCenter/View/6130/Glenrock-Hospital-District-Board-of-Directors-2026',
    ]);

    const pages: PdfLine[][] = [
      [
        line(525, [[294, 'GLENROCK HOSPITAL DISTRICT']]),
        line(437, [[298, 'List of Directors current as of April 30, 2026.']]),
        line(410, [
          [76, 'NAME'],
          [142, 'ELECTED or APPT'],
          [267, 'TERM'],
          [388, 'TERM EXPIRATION'],
          [618, 'ADDRESS'],
        ]),
        line(379, [
          [57, 'Appointee Cap'],
          [156, '10/23/2025'],
          [240, '2 Year unexpired'],
          [340, '11/2028, must run for election in 2026'],
          [558, 'PO Box 999, Glenrock, WY 82637'],
        ]),
        line(349, [
          [62, 'Jeffrey Current'],
          [156, '11/18/2024'],
          [264, '4 Years'],
          [414, '11/2028'],
          [558, 'PO Box 888, Glenrock, WY 82637'],
        ]),
      ],
    ];
    const rows = parseWyConverseDistrictPages(pages, {
      directory: 'wy-converse-local-directory',
      county: 'Converse',
      sourceUrl:
        'https://conversecountywy.gov/DocumentCenter/View/6130/Glenrock-Hospital-District-Board-of-Directors-2026',
      readOn: '2026-12-27',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.holder?.full).toBe('Jeffrey Current');
    expect(rows[0]?.termEnd).toBe('2028-11');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('Johnson and Niobrara Counties: strip phones/emails, exclude liaisons/wardens/expired terms', () => {
    const johnsonHtml = `
      <main>
        <h2>Board Members</h2>
        <p>Ryan Field, 555-0101 (Term Ends: 2030)<br>
        Old Member, 555-0102 (Term Ends: 2026)<br>
        Colby Hired- Fire and Operations Chief<br>
        Commissioner Bill Liaison, Liaison</p>
        <p>2026 Minutes</p>
      </main>`;
    const jRows = parseWyJohnsonDistrictPage(johnsonHtml, 'Clear Creek Conservation District', {
      directory: 'wy-johnson-local-directory',
      county: 'Johnson',
      sourceUrl: 'https://www.johnsoncowy.gov/districts/clear-creek-conservation-district',
      readOn: '2026-12-27',
      editionDate: '2026',
    });
    expect(jRows).toHaveLength(1);
    expect(jRows[0]?.holder?.full).toBe('Ryan Field');
    expect(jRows.every((r) => !rowCarriesContact(r))).toBe(true);

    const niobraraHtml = `
      <body>
        <p>Board Members</p>
        <p>Tom Current (Term 4 years, ends November 2028)<br>
        Louis Expired, Treasurer (Term: 4 years, ends November 2026)<br>
        Justin Warden - County Fire Warden</p>
        <p>2026-2027 Final Budget</p>
      </body>`;
    const nRows = parseWyNiobraraDistrictPage(
      niobraraHtml,
      'Niobrara Senior Citizens Service District',
      {
        directory: 'wy-niobrara-local-directory',
        county: 'Niobrara',
        sourceUrl:
          'https://www.niobraracounty.org/_departments/_special_districts/seniorcitizens.asp',
        readOn: '2026-12-27',
        editionDate: '2026',
      },
    );
    expect(nRows).toHaveLength(1);
    expect(nRows[0]?.holder?.full).toBe('Tom Current');
    expect(nRows[0]?.asOf).toBe('2026');
    expect(nRows[0]?.termEnd).toBe('2028-11');
  });

  it('readWyCountyDirectory integrates end-to-end with fake fetcher', async () => {
    const entry = countyLocalDirectories('WY').find(
      (e) => e.directory === 'wy-niobrara-local-directory',
    ) as CountyLocalDirectoryEntry;
    expect(entry).toBeDefined();

    const ctx = makeFakeCtx({
      'https://www.niobraracounty.org/_departments/_special_districts/ruralfire.asp':
        '<p>Board Members:</p><p>Colby Chair- Chairman<br>Justin Staff- County Fire Warden</p><p>2026-2027 Final Budget</p>',
      'https://www.niobraracounty.org/_departments/_special_districts/seniorcitizens.asp':
        '<p>Board Members</p><p>Tom Current (Term 4 years, ends November 2028)<br>Old Outgoing (Term: 4 years, ends November 2026)</p><p>2026-2027 Final Budget</p>',
    });

    const result = await readWyCountyDirectory(ctx, entry);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.documents).toBe(2);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Niobrara County Rural Fire District', 'Colby Chair', null],
      ['Niobrara Senior Citizens Service District', 'Tom Current', '2028-11'],
    ]);
  });

  it('holds seats up in last_election_date while preserving staggered 2028 seats across Carbon, Park, Teton, Sheridan, and Converse', () => {
    const carbonPages: PdfLine[][] = [
      [line(760, [[100, 'CARBON COUNTY DIRECTORY']]), line(740, [[100, 'Updated January 2026']])],
      [
        line(653, [[251, 'CITIES & TOWNS']]),
        line(613, [[239, 'CITY OF SAMPLE']]),
        line(570, [[147, 'Mayor .... Outgoing Sample (01/27)']]),
        line(540, [[147, 'City Council .... Staggered Sample (12/28)']]),
      ],
    ];
    expect(
      parseWyCarbonDirectoryPages(carbonPages, {
        directory: 'wy-carbon-local-directory',
        county: 'Carbon',
        sourceUrl: 'https://www.carboncountywy.gov/sample.pdf',
        readOn: '2026-10-15',
        editionDate: '2026-01',
        lastElectionDate: '2026-11-03',
      }).map((r) => r.holder?.full),
    ).toEqual(['Staggered Sample']);

    const parkPages: PdfLine[][] = [
      [
        line(953, [[205, 'Park County Elected Officials']]),
        line(928, [[192, 'Updated 03/30/2026']]),
        line(919, [
          [90, 'Office'],
          [222, 'Official'],
          [286, 'Party'],
          [333, 'Term'],
          [372, 'Expires'],
          [411, 'Phone'],
          [443, 'Email'],
        ]),
        line(880, [
          [8, 'Sample Fire District #2 Director 1'],
          [192, 'Outgoing Park'],
          [276, 'Non-partisan'],
          [330, '4 Years'],
          [377, '2026'],
          [402, '307-555-0100'],
        ]),
        line(860, [
          [8, 'Sample Fire District #2 Director 2'],
          [192, 'Staggered Park'],
          [276, 'Non-partisan'],
          [330, '4 Years'],
          [377, '2028'],
          [402, '307-555-0101'],
        ]),
      ],
    ];
    expect(
      parseWyParkDirectoryPages(parkPages, {
        directory: 'wy-park-local-directory',
        county: 'Park',
        sourceUrl: 'https://parkcounty-wy.gov/sample.pdf',
        readOn: '2026-10-15',
        editionDate: '2026-03-30',
        lastElectionDate: '2026-11-03',
      }).map((r) => r.holder?.full),
    ).toEqual(['Staggered Park']);

    const tetonPages: PdfLine[][] = [
      [
        line(600, [
          [78, 'Sample Water Improvement District'],
          [418, 'Outgoing Teton (2026)'],
        ]),
        line(580, [
          [78, '100 Main St'],
          [418, 'Staggered Teton (2028)'],
        ]),
      ],
    ];
    expect(
      parseWyTetonDirectoryPages(tetonPages, {
        directory: 'wy-teton-local-directory',
        county: 'Teton',
        sourceUrl: 'https://tetoncountywy.gov/sample.pdf',
        readOn: '2026-10-15',
        editionDate: '2026-03-09',
        lastElectionDate: '2026-11-03',
      }).map((r) => r.holder?.full),
    ).toEqual(['Staggered Teton']);

    const sheridanPages: PdfLine[][] = [
      [
        line(763, [
          [33, 'SHERIDAN COUNTY, WYOMING'],
          [287, 'ELECTED OFFICIALS'],
          [568, '6/12/2026'],
        ]),
        line(730, [
          [34, 'Office'],
          [156, 'Position'],
          [300, 'Term'],
          [372, '2026'],
          [446, '2028'],
        ]),
        line(431, [
          [34, 'City of Sheridan Officials'],
          [156, 'Mayor'],
          [290, '4 year term'],
          [345, 'Outgoing Sheridan'],
          [415, 'Staggered Sheridan'],
        ]),
      ],
    ];
    expect(
      parseWySheridanDirectoryPages(sheridanPages, {
        directory: 'wy-sheridan-local-directory',
        county: 'Sheridan',
        sourceUrl: 'https://cms2.revize.com/revize/sheridan/sample.pdf',
        readOn: '2026-10-15',
        editionDate: '2026-06-12',
        lastElectionDate: '2026-11-03',
      }).map((r) => r.holder?.full),
    ).toEqual(['Staggered Sheridan']);

    const conversePages: PdfLine[][] = [
      [
        line(760, [[50, 'Sample Hospital District']]),
        line(740, [[50, 'List of Directors current as of April 30, 2026']]),
        line(710, [
          [40, 'NAME'],
          [200, 'ELECTED'],
          [380, 'EXPIRATION'],
          [550, 'ADDRESS'],
        ]),
        line(685, [
          [40, 'Outgoing Converse'],
          [200, '11/2022'],
          [380, '11/2026'],
          [550, '100 Main St'],
        ]),
        line(665, [
          [40, 'Staggered Converse'],
          [200, '11/2024'],
          [380, '11/2028'],
          [550, '200 Oak St'],
        ]),
      ],
    ];
    expect(
      parseWyConverseDistrictPages(conversePages, {
        directory: 'wy-converse-local-directory',
        county: 'Converse',
        sourceUrl: 'https://conversecountywy.gov/sample-2026.pdf',
        readOn: '2026-10-15',
        editionDate: '2026-04-30',
        lastElectionDate: '2026-11-03',
      }).map((r) => r.holder?.full),
    ).toEqual(['Staggered Converse']);
  });
});

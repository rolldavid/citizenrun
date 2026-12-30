import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  loadCountyLocalDirectoriesSync,
  type CountyLocalDirectoryEntry,
} from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  discoverAdamsDriveDownloadUrl,
  filterMiStaggeredSchoolRows,
  isHeldByMiSchoolTurnover,
  isHeldByWiSpringTurnover,
  parseMiAntrimBookPages,
  parseMiCharemIsdPages,
  parseMiChippewaEupPages,
  parseMiEmmetHtml,
  parseMiHoughtonPages,
  parseMiIsabellaHtml,
  parseMiLuceHtml,
  parseMiMackinacHtml,
  parseMiMaresaPages,
  parseMiMecostaHtml,
  parseMiMenomineeBookPages,
  parseMiMuskegonDepartmentHtml,
  parseMiMuskegonDirectoryHtml,
  parseMiPresqueIsleHtml,
  parseMiWayneResaPages,
  parseMiWiTermEnd,
  parseWiAdamsBookPages,
  parseWiBarronHtml,
  parseWiEauClaireClerksPdf,
  parseWiEauClaireMunicipalitiesHtml,
  parseWiEauClaireTreasurersHtml,
  parseWiIowaBookPages,
  parseWiOcontoBookPages,
  parseWiPriceBookPages,
  parseWiTrempealeauBookPages,
} from './mi-wi-county-books.ts';
import { rowCarriesContact } from './types.ts';

const FIXTURE_DIR = fileURLToPath(new URL('./__fixtures__/mi-wi-county-books/', import.meta.url));

const entries = loadCountyLocalDirectoriesSync();
function entryFor(directory: string): CountyLocalDirectoryEntry {
  const found = entries.find((e) => e.directory === directory);
  if (!found) throw new Error(`Missing county-local-directories entry: ${directory}`);
  return found;
}

function pdfLine(items: readonly [x: number, str: string][], y = 700): PdfLine {
  return items.map(([x, str]) => ({ str, x, y, width: Math.max(str.length * 5, 10) }));
}

describe('Michigan and Wisconsin turnover guards and term parser', () => {
  it('parses Wisconsin short term ranges and Michigan full expiration dates', () => {
    expect(parseMiWiTermEnd('(Term 25-27)', 'WI')).toBe('2027-04');
    expect(parseMiWiTermEnd('(Term 26-28)', 'WI')).toBe('2028-04');
    expect(parseMiWiTermEnd('Term Expires: November 20, 2028', 'MI')).toBe('2028-11-20');
    expect(parseMiWiTermEnd('Term Expires: 12/31/2030', 'MI')).toBe('2030-12-31');
    expect(parseMiWiTermEnd('Term Expires 2026', 'MI')).toBe('2026-12-31');
  });

  it('holds pre-handover Wisconsin local rows on 2027-04-20 while preserving 26-28 terms and county boards', () => {
    expect(
      isHeldByWiSpringTurnover({
        state: 'WI',
        unitKind: 'town',
        termEnd: null,
        readOn: '2027-04-19',
        turnoverHoldOn: '2027-04-20',
        editionDate: '2026-10-30',
      }),
    ).toBe(false);
    expect(
      isHeldByWiSpringTurnover({
        state: 'WI',
        unitKind: 'town',
        termEnd: '2027-04',
        readOn: '2027-04-20',
        turnoverHoldOn: '2027-04-20',
        editionDate: '2026-05-19',
      }),
    ).toBe(true);
    expect(
      isHeldByWiSpringTurnover({
        state: 'WI',
        unitKind: 'village',
        termEnd: '2028-04',
        readOn: '2027-04-20',
        turnoverHoldOn: '2027-04-20',
        editionDate: '2026-05-19',
      }),
    ).toBe(false);
    expect(
      isHeldByWiSpringTurnover({
        state: 'WI',
        unitKind: 'county',
        termEnd: '2028-04',
        readOn: '2027-04-20',
        turnoverHoldOn: '2027-04-20',
        editionDate: '2026-05-19',
      }),
    ).toBe(false);
  });

  it('holds pre-2027 Michigan school rows without post-2026 term ends on 2027-01-01', () => {
    expect(
      isHeldByMiSchoolTurnover({
        state: 'MI',
        unitKind: 'school_district',
        termEnd: null,
        readOn: '2026-12-31',
        turnoverHoldOn: '2027-01-01',
        editionDate: '2026-09-01',
      }),
    ).toBe(false);
    expect(
      isHeldByMiSchoolTurnover({
        state: 'MI',
        unitKind: 'school_district',
        termEnd: null,
        readOn: '2027-01-01',
        turnoverHoldOn: '2027-01-01',
        editionDate: '2026-09-01',
      }),
    ).toBe(true);
    expect(
      isHeldByMiSchoolTurnover({
        state: 'MI',
        unitKind: 'school_district',
        termEnd: '2028-12-31',
        readOn: '2027-01-01',
        turnoverHoldOn: '2027-01-01',
        editionDate: '2026',
      }),
    ).toBe(false);
  });
});

describe('Wisconsin county book parsers', () => {
  it('parses Price County county board, towns, cities, villages, and school boards and holds local rows on 2027-04-20', () => {
    const entry = entryFor('wi-price-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfLine([[209, 'COUNTY BOARD OF SUPERVISORS']]),
        pdfLine([
          [3, '1. Larry Palecek'],
          [281, '715-555-0100'],
        ]),
        pdfLine([
          [3, '8. Brian Ernst*'],
          [281, '715-555-0108'],
        ]),
        pdfLine([[101, 'COUNTY BOARD MEMBERSHIP ON COMMITTEES, COMMISSIONS AND BOARDS']]),
        pdfLine([[3, 'CITY, VILLAGE AND TOWN OFFICIALS']]),
        pdfLine([[3, 'TOWN OF CATAWBA']]),
        pdfLine([
          [3, 'Chairperson....................................'],
          [281, 'Jeff Hoogland'],
        ]),
        pdfLine([[281, 'N4519 Moonshine Alley, Catawba, WI 54515 (715-555-0199)']]),
        pdfLine([
          [3, 'Supervisor.....................................'],
          [281, 'Mark Smugala'],
        ]),
        pdfLine([
          [3, 'Supervisor.....................................'],
          [281, 'Robert Strobl'],
        ]),
        pdfLine([
          [3, 'Clerk..........................................'],
          [281, 'Marissa Raab'],
        ]),
        pdfLine([
          [3, 'Assessor.......................................'],
          [281, 'Bridget Jeske Assessments'],
        ]),
        pdfLine([[3, 'VILLAGE OF CATAWBA']]),
        pdfLine([
          [3, 'President......................................'],
          [281, 'Cheryl Moore'],
        ]),
        pdfLine([[3, 'OTHER TAXING AUTHORITIES']]),
        pdfLine([[3, 'Northcentral Technical College']]),
        pdfLine([[3, 'Troy Brown']]),
        pdfLine([[3, 'Phillips School District']]),
        pdfLine([
          [3, 'Britt Bilgrien'],
          [281, 'Amie Burnis'],
        ]),
        pdfLine([
          [3, '715-555-0144'],
          [281, '715-555-0145'],
        ]),
        pdfLine([[3, 'AREA ZIP CODES']]),
      ],
    ];

    const res = parseWiPriceBookPages(pages, entry, entry.edition_link.direct_url, '2026-12-27');
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['county', 'Price County', 'County Board Supervisor', 'Larry Palecek'],
      ['county', 'Price County', 'County Board Supervisor', 'Brian Ernst'],
      ['town', 'Catawba', 'Town Board Chair', 'Jeff Hoogland'],
      ['town', 'Catawba', 'Supervisor', 'Mark Smugala'],
      ['town', 'Catawba', 'Supervisor', 'Robert Strobl'],
      ['town', 'Catawba', 'Clerk', 'Marissa Raab'],
      ['village', 'Catawba', 'Village President', 'Cheryl Moore'],
      ['school_district', 'Phillips School District', 'Board Member', 'Britt Bilgrien'],
      ['school_district', 'Phillips School District', 'Board Member', 'Amie Burnis'],
    ]);
    expect(res.rows[1]?.role).toBe('Chair');

    const held = parseWiPriceBookPages(pages, entry, entry.edition_link.direct_url, '2027-04-20');
    expect(held.rows).toHaveLength(2);
    expect(held.rows.every((r) => r.unit.kind === 'county')).toBe(true);
    expect(held.heldTurnoverRows).toBe(7);
  });

  it('parses Trempealeau multi-name wrapped Supervisors, Trustees, Council Members, and School Boards', () => {
    const entry = entryFor('wi-trempealeau-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfLine([[27, 'COUNTY BOARD OF SUPERVISORS']]),
        pdfLine([[29, '1 BRIDGETTE TURNER']]),
        pdfLine([[27, 'MEETINGS OF TREMPEALEAU COUNTY']]),
        pdfLine([[19, 'TOWN OF GALE']]),
        pdfLine([[19, 'Chairman ......................... Paul Halderson']]),
        pdfLine([[19, 'Clerk/Treasurer .................. Sue Henderson']]),
        pdfLine([[19, 'Assessor ......................... Irwin Appraisal']]),
        pdfLine([[18, 'Supervisors ............. Michael Oslie, Kevin Duch']]),
        pdfLine([[125, 'Matt Anderson, James Larson']]),
        pdfLine([[19, 'VILLAGE OF ELEVA']]),
        pdfLine([[19, 'President ........................ Brett Semingson']]),
        pdfLine([[20, 'Trustees: ......... Kyle Downing Brian Long, Jill Long']]),
        pdfLine([[23, 'TREMPEALEAU COUNTY SCHOOL DISTRICTS']]),
        pdfLine([[14, 'ARCADIA .......................... 608-555-0100']]),
        pdfLine([[14, 'President ........................ Dana Conrad']]),
        pdfLine([[14, 'Board Members .................... Vickie Kreibich,']]),
        pdfLine([[108, 'Adam Schlesser, Vicente Moreno']]),
      ],
    ];

    const res = parseWiTrempealeauBookPages(
      pages,
      entry,
      entry.edition_link.direct_url,
      '2026-12-27',
    );
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      res.rows.filter((r) => r.unit.name === 'Gale' && r.officeTitle === 'Supervisor'),
    ).toHaveLength(4);
    expect(
      res.rows
        .filter((r) => r.unit.name === 'Eleva' && r.officeTitle === 'Trustee')
        .map((r) => r.holder?.full),
    ).toEqual(['Kyle Downing', 'Brian Long', 'Jill Long']);
    expect(
      res.rows.filter((r) => r.unit.kind === 'school_district').map((r) => r.holder?.full),
    ).toEqual(['Dana Conrad', 'Vickie Kreibich', 'Adam Schlesser', 'Vicente Moreno']);
  });

  it('parses Eau Claire municipalities, treasurers, and clerks PDF across towns without PII', () => {
    const entry = entryFor('wi-eau-claire-local-directory');
    const muniHtml = `
      <article class="rz-block-list rz-business-directory">
        <div class="rz-business-block">
          <h3>Dave Bertrang</h3>
          <span class="rz-business-desc">Chair<br />Town of Fairchild</span>
          <a href="mailto:chair@example.org">chair@example.org</a>
        </div>
        <div class="rz-business-block">
          <h3>Tim Schnell</h3>
          <span class="rz-business-desc">First Supervisor<br />Town of Fairchild</span>
        </div>
        <div class="rz-business-block">
          <h3>Mark T. Garlick</h3>
          <span class="rz-business-desc">Assessor<br />Town of Fairchild</span>
        </div>
      </article>
    `;
    const treasHtml = `
      <main>
        <h4>Town of Bridge Creek</h4>
        <p>Juli Bethke<br/>PO Box 464, Augusta, WI 54722</p>
        <h4>City of Eau Claire</h4>
        <p>Kitzie Winters, Finance Dir<br/>PO Box 909</p>
      </main>
    `;
    const clerksPages: PdfLine[][] = [
      [
        pdfLine([
          [24, 'Town, Village, City'],
          [163, 'Municipal Clerk'],
        ]),
        pdfLine([
          [24, 'Bridge Creek W1-3'],
          [163, 'Elizabeth Pettis'],
          [253, '715-555-0101'],
        ]),
        pdfLine([
          [24, 'Union W1-5'],
          [163, 'Beverly'],
          [253, '715-555-0102'],
        ]),
        pdfLine([[163, 'Christopherson']]),
      ],
    ];

    const r1 = parseWiEauClaireMunicipalitiesHtml(muniHtml, entry, entry.landing_url, '2026-12-27');
    const r2 = parseWiEauClaireTreasurersHtml(treasHtml, entry, entry.landing_url, '2026-12-27');
    const r3 = parseWiEauClaireClerksPdf(
      clerksPages,
      entry,
      'https://eauclairecounty.gov/Documents/EAU%20CLAIRE%20CO%20POLLING%20PLACES%20updated10122026.pdf',
      '2026-12-27',
    );
    expect([...r1.rows, ...r2.rows, ...r3.rows].every((r) => !rowCarriesContact(r))).toBe(true);
    expect(r1.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Fairchild', 'Town Board Chair', null, 'Dave Bertrang'],
      ['Fairchild', 'Supervisor', 'Supervisor 1', 'Tim Schnell'],
    ]);
    expect(r2.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bridge Creek', 'Treasurer', 'Juli Bethke'],
    ]);
    expect(r3.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Bridge Creek', 'Clerk', 'Elizabeth Pettis', '2026-10-12'],
      ['Union', 'Clerk', 'Beverly Christopherson', '2026-10-12'],
    ]);
  });

  it('parses Iowa County two-column terms and preserves 26-28 terms past 2027-04-20', () => {
    const entry = entryFor('wi-iowa-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfLine([[87, 'County Board District Supervisors']]),
        pdfLine([[128, 'Term April 22, 2026 to April 18, 2028']]),
        pdfLine([[124, 'District 14 – John M Meyers (Board Chair)']]),
        pdfLine([[74, 'Town, Village and City Officers – Area Code 608']]),
        pdfLine([[131, 'TOWN OF DODGEVILLE']]),
        pdfLine([
          [20, 'Chairman (Term 25-27)'],
          [200, 'Clerk/Treasurer'],
        ]),
        pdfLine([
          [20, 'Curt Peterson'],
          [200, 'Sara Akins'],
        ]),
        pdfLine([
          [20, 'Supervisor (Term 26-28)'],
          [200, 'Supervisor (Term 25-27)'],
        ]),
        pdfLine([
          [20, 'Peter Vanderloo III'],
          [200, 'David Pope'],
        ]),
        pdfLine([[135, 'CITY OF DODGEVILLE']]),
        pdfLine([[20, 'Mayor (Term 26-28)']]),
        pdfLine([[20, 'Barry N Hottmann']]),
        pdfLine([
          [20, 'Wards 1, 2, 10 (Aldermanic Dist 1)'],
          [200, 'Wards 1, 2, 10 (Aldermanic Dist 1)'],
        ]),
        pdfLine([
          [20, '(Term 26-28) - Roxanne Reynolds-Lair'],
          [200, '(Term 25-27) - Shaun Sersch'],
        ]),
      ],
    ];

    const before = parseWiIowaBookPages(pages, entry, entry.edition_link.direct_url, '2026-12-27');
    expect(before.rows).toHaveLength(8);
    expect(before.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const after = parseWiIowaBookPages(pages, entry, entry.edition_link.direct_url, '2027-04-20');
    expect(after.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Iowa County', 'John M Meyers', '2028-04-18'],
      ['Dodgeville', 'Peter Vanderloo III', '2028-04'],
      ['Dodgeville', 'Barry N Hottmann', '2028-04'],
      ['Dodgeville', 'Roxanne Reynolds-Lair', '2028-04'],
    ]);
    expect(after.heldTurnoverRows).toBe(4);
  });

  it('parses Oconto county board, villages, cities, and school boards without duplicating towns', () => {
    const entry = entryFor('wi-oconto-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfLine([[40, 'Update 11/23/2026']]),
        pdfLine([[214, 'COUNTY BOARD OF SUPERVISORS']]),
        pdfLine([[261, 'Chair: AL SLEETER']]),
        pdfLine([[42, 'DISTRICT #1']]),
        pdfLine([
          [52, 'RICK SCHEFFEN'],
          [366, '804 Mourning Dove Road'],
        ]),
        pdfLine([[39, 'STANDING COMMITTEES']]),
        pdfLine([[237, 'TOWN OF UNDERHILL']]),
        pdfLine([
          [38, 'Chair'],
          [110, 'Mark Winkler'],
        ]),
        pdfLine([[234, 'VILLAGE OF LENA']]),
        pdfLine([
          [38, 'President'],
          [110, 'Steve Marquardt'],
          [290, '920-555-0100'],
        ]),
        pdfLine([
          [38, 'Municipal'],
          [110, 'Russell Buhr'],
        ]),
        pdfLine([[38, 'Judge']]),
        pdfLine([[205, 'COUNTY SCHOOL DISTRICTS']]),
        pdfLine([[221, 'COLEMAN SCHOOL DISTRICT']]),
        pdfLine([
          [39, 'School Board'],
          [125, 'Jeremy Hoida, Corey Kuchta'],
        ]),
      ],
    ];

    const res = parseWiOcontoBookPages(pages, entry, entry.edition_link.direct_url, '2026-12-27');
    expect(res.rows.every((r) => r.unit.kind !== 'town')).toBe(true);
    expect(res.rows.map((r) => [r.unit.kind, r.unit.name, r.holder?.full])).toEqual([
      ['county', 'Oconto County', 'Rick Scheffen'],
      ['village', 'Lena', 'Steve Marquardt'],
      ['school_district', 'Coleman School District', 'Jeremy Hoida'],
      ['school_district', 'Coleman School District', 'Corey Kuchta'],
    ]);
  });

  it('discovers Adams Drive link, fixes drop-cap offices, skips appointed clerks, and reads Barron Last, First names', () => {
    const clerkHtml = `<a href="https://drive.google.com/file/d/1kkYIPrUGd-ykkc4EgfVNPQIDvGrb1XoC/view?usp=drive_link">2026 Public Directory</a>`;
    expect(discoverAdamsDriveDownloadUrl(clerkHtml)).toBe(
      'https://drive.google.com/uc?export=download&id=1kkYIPrUGd-ykkc4EgfVNPQIDvGrb1XoC',
    );

    const adams = entryFor('wi-adams-local-directory');
    const adamsPages: PdfLine[][] = [
      [
        pdfLine([[36, 'Town Officials']]),
        pdfLine([[36, 'TOWN OF ADAMS Caucus']]),
        pdfLine([
          [41, 'C HAIR'],
          [154, 'WILLIAM EUCLIDE'],
        ]),
        pdfLine([
          [41, 'S UPERVISOR I'],
          [154, 'CHAD RHINEHART'],
        ]),
        pdfLine([
          [41, 'C LERK'],
          [154, 'MIRANDA CHRISTENSEN (Appointed)'],
        ]),
        pdfLine([
          [41, 'T REASURER'],
          [154, 'HOPE EGGERSDORF'],
        ]),
        pdfLine([[36, 'VILLAGE OF FRIENDSHIP Caucus']]),
        pdfLine([
          [41, 'T RUSTEE'],
          [153, 'NADINE ASHWORTH'],
          [269, 'MELVIN WALLER'],
        ]),
      ],
    ];
    const adamsRes = parseWiAdamsBookPages(
      adamsPages,
      adams,
      adams.edition_link.direct_url,
      '2026-12-27',
    );
    expect(adamsRes.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Adams', 'Town Board Chair', null, 'William Euclide'],
      ['Adams', 'Supervisor', 'Supervisor 1', 'Chad Rhinehart'],
      ['Adams', 'Treasurer', null, 'Hope Eggersdorf'],
      ['Friendship', 'Trustee', null, 'Nadine Ashworth'],
      ['Friendship', 'Trustee', null, 'Melvin Waller'],
    ]);

    const barron = entryFor('wi-barron-local-directory');
    const barronHtml = `
      <body>
        <table>
          <tr><td>&nbsp;&nbsp;City of Barron</td></tr>
          <tr><td>Mayor</td><td>Nordby, Rod</td></tr>
          <tr><td>Ald At Large 1</td><td>Johnston, Joe</td></tr>
          <tr><td>Assessor</td><td>Appraisal Services</td></tr>
          <tr><td>Town of Doyle</td></tr>
          <tr><td>Chair</td><td>Baisden, James</td></tr>
          <tr><td>Supervisor</td><td>Dirkes, Alan</td></tr>
        </table>
      </body>
    `;
    const barronRes = parseWiBarronHtml(
      barronHtml,
      barron,
      barron.edition_link.direct_url,
      '2026-12-27',
    );
    expect(
      barronRes.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['city', 'Barron', 'Mayor', 'Rod Nordby'],
      ['city', 'Barron', 'Alderperson', 'Joe Johnston'],
      ['town', 'Doyle', 'Town Board Chair', 'James Baisden'],
      ['town', 'Doyle', 'Supervisor', 'Alan Dirkes'],
    ]);
  });
});

describe('Michigan county books, HTML directories, and school board parsers', () => {
  it('parses Antrim County school boards, villages, and townships with term filtering', () => {
    const entry = entryFor('mi-antrim-local-directory');
    const pages: PdfLine[][] = [
      [
        pdfLine([[36, 'COUNTY SCHOOL']]),
        pdfLine([[46, 'CENTRAL LAKE PUBLIC SCHOOLS']]),
        pdfLine([[36, 'School Board Members:']]),
        pdfLine([[36, 'Gerry McAvoy, President']]),
        pdfLine([[36, 'Term Expires 2026']]),
        pdfLine([[36, 'Melanie Eckhardt, Treasurer']]),
        pdfLine([[36, 'Term Expires 2028']]),
        pdfLine([[72, 'VILLAGE OF BELLAIRE']]),
        pdfLine([[36, 'Dan Bennett, President']]),
        pdfLine([[36, 'Term Expires: November 20, 2026']]),
        pdfLine([[36, 'Patrick Boyd, Trustee']]),
        pdfLine([[36, 'Term Expires November 20, 2028']]),
        pdfLine([[94, 'TOWNSHIPS']]),
        pdfLine([[86, 'Banks Township']]),
        pdfLine([[36, 'Supervisor: Alex Busman']]),
        pdfLine([[36, 'Deputy Clerk: Bethany Cooper']]),
      ],
    ];
    // Pad >100 lines before TOWNSHIPS check not needed when index > 100, so test schools + villages directly
    const res = parseMiAntrimBookPages(pages, entry, entry.edition_link.direct_url, '2026-12-27');
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    // Dan Bennett expired 2026-11-20 (< 2026-12-27); Patrick Boyd (2028-11-20) and school members remain on 2026-12-27.
    expect(res.rows.map((r) => [r.unit.kind, r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['school_district', 'Central Lake Public Schools', 'Gerry McAvoy', '2026-12-31'],
      ['school_district', 'Central Lake Public Schools', 'Melanie Eckhardt', '2028-12-31'],
      ['village', 'Bellaire', 'Patrick Boyd', '2028-11-20'],
    ]);
    // On 2027-01-01, Gerry McAvoy (2026-12-31) expires while Melanie Eckhardt (2028-12-31) stays.
    const jan = parseMiAntrimBookPages(pages, entry, entry.edition_link.direct_url, '2027-01-01');
    expect(jan.rows.map((r) => r.holder?.full)).toEqual(['Melanie Eckhardt', 'Patrick Boyd']);
  });

  it('scopes Chippewa EUP directory strictly to Chippewa County and skips tribal and Luce pages', () => {
    const entry = entryFor('mi-chippewa-local-directory');
    const pages: PdfLine[][] = [
      [pdfLine([[200, 'Chippewa County']])],
      [
        pdfLine([[200, 'Bay Mills Indian Community']]),
        pdfLine([
          [95, 'Office'],
          [200, 'Official'],
          [380, 'Address'],
        ]),
        pdfLine([
          [78, 'President'],
          [160, 'Whitney Gravelle'],
        ]),
      ],
      [
        pdfLine([[200, 'Bruce Township']], 760),
        pdfLine(
          [
            [95, 'Office'],
            [228, 'Official'],
            [385, 'Address'],
          ],
          650,
        ),
        pdfLine([[151, 'Carl Marsh']], 630),
        pdfLine([[78, 'Supervisor']], 622),
        pdfLine([[151, 'supervisor@example.gov']], 614),
        pdfLine(
          [
            [78, 'Assessor'],
            [151, 'Kathy Loup'],
          ],
          590,
        ),
      ],
      [pdfLine([[200, 'Luce County']])],
      [
        pdfLine([[200, 'Columbus Township']]),
        pdfLine([
          [95, 'Office'],
          [200, 'Official'],
          [380, 'Address'],
        ]),
        pdfLine([
          [78, 'Supervisor'],
          [151, 'Roger Auble'],
        ]),
      ],
    ];

    const res = parseMiChippewaEupPages(pages, entry, entry.edition_link.direct_url, '2026-12-27');
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bruce', 'Supervisor', 'Carl Marsh'],
    ]);
  });

  it('parses Emmet, Isabella, Mackinac, Luce, Houghton, Mecosta, Presque Isle, and Muskegon cleanly with zero PII', () => {
    const emmet = entryFor('mi-emmet-local-directory');
    const emmetHtml = `
      <table><tr><td>COMMISSIONER DISTRICT 1<br/>Charles Laughbaum - R<br/>2251 Pleasantview Rd</td></tr></table>
      <h3>LOCAL UNIT OFFICIALS - CLERKS</h3>
      <table>
        <tr><td>TOWNSHIP</td><td>CLERK</td></tr>
        <tr><td>C = City Hall</td><td></td></tr>
        <tr><td>CROSS VILLAGE</td><td>Emma Radatovich<a class="__cf_email__">[email protected]</a></td></tr>
        <tr><td>MACKINAW</td><td>Lana Jaggi</td></tr>
      </table>
      <h3>LOCAL UNIT OFFICIALS - SUPERVISORS &amp; MANAGERS</h3>
      <table>
        <tr><td>TOWNSHIP</td><td>SUPERVISOR/MANAGER</td></tr>
        <tr><td>C = City Hall</td><td></td></tr>
        <tr><td>PETOSKEY</td><td>Shane Horn</td></tr>
        <tr><td>BEAR CREEK</td><td>Garrett Muir</td></tr>
      </table>
    `;
    const emmetRes = parseMiEmmetHtml(emmetHtml, emmet, emmet.landing_url, '2026-12-27');
    expect(
      emmetRes.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['county', 'Emmet County', 'County Commissioner', 'Charles Laughbaum'],
      ['township', 'Cross Village', 'Clerk', 'Emma Radatovich'],
      ['village', 'Mackinaw City', 'Clerk', 'Lana Jaggi'],
      ['township', 'Bear Creek', 'Supervisor', 'Garrett Muir'],
    ]);

    const isabella = entryFor('mi-isabella-local-directory');
    const isaHtml = `
      <nav><a>Emergency Management</a></nav>
      <div class="dynolink-municipality"><span class="dynolink-no_link_title">Broomfield Township</span></div>
      <div class="dynolink-municipality">
        <div class="dynolink-group-name">Neil Strong</div>
        <div class="dynolink-group-title">Supervisor</div>
        <div class="dynolink-group-phone">(989) 555-0100</div>
      </div>
      <div class="dynolink-municipality">
        <div class="dynolink-group-name">Equity Assessments Inc</div>
        <div class="dynolink-group-title">Assistant Assessor</div>
      </div>
    `;
    const isaRes = parseMiIsabellaHtml(isaHtml, isabella, isabella.landing_url, '2026-12-27');
    expect(isaRes.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Broomfield', 'Supervisor', 'Neil Strong'],
    ]);

    const mackinac = entryFor('mi-mackinac-local-directory');
    const mackHtml = `
      <h3>Bois Blanc Township</h3>
      <div><table>
        <tr><th>Position</th><th>Name</th><th>Telephone</th></tr>
        <tr><td>Supervisor</td><td>Damien Nelson</td><td>(906) 555-0100</td></tr>
        <tr><td>Assessor</td><td>Elizabeth Zabik</td><td>(906) 555-0101</td></tr>
      </table></div>
    `;
    expect(
      parseMiMackinacHtml(mackHtml, mackinac, mackinac.landing_url, '2026-12-27').rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
      ]),
    ).toEqual([['Bois Blanc', 'Supervisor', 'Damien Nelson']]);

    const luce = entryFor('mi-luce-local-directory');
    const luceHtml = `<body><p>COLUMBUS TOWNSHIP - 001</p><p>Assessor</p><p>Denise Taylor</p><p>Supervisor</p><p>Roger&nbsp;Auble</p><p>Township Trustees</p><p>Ed Stielstra</p><p>Laura Generou</p></body>`;
    expect(
      parseMiLuceHtml(luceHtml, luce, luce.landing_url, '2026-12-27').rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Columbus', 'Supervisor', 'Roger Auble'],
      ['Columbus', 'Trustee', 'Ed Stielstra'],
      ['Columbus', 'Trustee', 'Laura Generou'],
    ]);

    const houghton = entryFor('mi-houghton-local-directory');
    const houghtonPages: PdfLine[][] = [
      [
        pdfLine([[269, 'Adams Township']]),
        pdfLine([
          [149, 'Supervisor: Gerald Heikkinen'],
          [360, 'Clerk: Debra Pindral'],
        ]),
        pdfLine([
          [161, 'Treasurer: Tracy Nettell'],
          [345, 'Assessor: LuAnn Hayrynen'],
        ]),
        pdfLine([[273, 'City of Hancock']]),
        pdfLine([
          [160, 'Manager: Mary Babcock'],
          [361, 'Clerk: Linda Kalinec'],
        ]),
        pdfLine([[476, 'Updated as of 12/10/2026']]),
      ],
    ];
    const hRes = parseMiHoughtonPages(houghtonPages, houghton, houghton.landing_url, '2026-12-27');
    expect(hRes.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual(
      [
        ['township', 'Adams', 'Supervisor', 'Gerald Heikkinen'],
        ['township', 'Adams', 'Clerk', 'Debra Pindral'],
        ['township', 'Adams', 'Treasurer', 'Tracy Nettell'],
        ['city', 'Hancock', 'Clerk', 'Linda Kalinec'],
      ],
    );

    const mec = entryFor('mi-mecosta-local-directory');
    const mecHtml = `<main><p>Milbrook Township - 16</p><p>Supervisor</p><p>Bruce E. Eldred 4650 50th Ave</p><p>Trustees</p><p>Randy Spayd 1855 10th Ave</p><p>Township Hall</p></main>`;
    expect(
      parseMiMecostaHtml(mecHtml, mec, mec.landing_url, '2026-12-27').rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
      ]),
    ).toEqual([
      ['Millbrook', 'Supervisor', 'Bruce E. Eldred'],
      ['Millbrook', 'Trustee', 'Randy Spayd'],
    ]);

    const pi = entryFor('mi-presque-isle-local-directory');
    const piHtml = `<table><tr><td>Allis Township: 010-11<br/>David Schmoldt<br/>P.O. Box 751</td><td>City of Onaway: 160<br/>Crystal Veal<br/>20774 State St.</td></tr></table>`;
    expect(
      parseMiPresqueIsleHtml(piHtml, pi, pi.landing_url, '2026-12-27').rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.holder?.full,
      ]),
    ).toEqual([
      ['township', 'Allis', 'David Schmoldt'],
      ['city', 'Onaway', 'Crystal Veal'],
    ]);

    const musk = {
      ...entryFor('mi-presque-isle-local-directory'),
      directory: 'mi-muskegon-local-directory',
      county: 'Muskegon',
      county_geoid: '26121',
      publisher: 'Muskegon County',
      landing_url: 'https://co.muskegon.mi.us/directory.aspx',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url: 'https://co.muskegon.mi.us/directory.aspx',
        pick: 'direct' as const,
      },
    };
    const links = parseMiMuskegonDirectoryHtml(
      `<a href="/m/directory/department?did=92">Blue Lake Township</a><a href="/m/directory/department?did=88">Local Units</a>`,
      'https://co.muskegon.mi.us/m/directory',
    );
    expect(links).toHaveLength(1);
    const firstLink = links[0];
    if (!firstLink) throw new Error('expected Muskegon municipal link');
    const muskDept = `<main><div>Treasurer</div><div>Local Units</div><div>DT</div><div>Debbie Therrian</div><div>Treasurer</div></main>`;
    expect(
      parseMiMuskegonDepartmentHtml(muskDept, firstLink, musk, '2026-12-27').rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
      ]),
    ).toEqual([['Blue Lake', 'Treasurer', 'Debbie Therrian']]);
  });

  it('retains continuing staggered Wayne RESA and MARESA school board members on 2027-01-01 while holding expiring seats', () => {
    const wayne = entryFor('mi-wayne-school-boards');
    expect(wayne.turnover_hold_on).toBeNull();
    const waynePages: PdfLine[][] = [
      [
        pdfLine([[46, 'ALLEN PARK PUBLIC SCHOOLS']]),
        pdfLine([[46, 'Code No: 82-020']]),
        pdfLine([
          [46, 'BOARD OF EDUCATION MEMBERS'],
          [327, 'SENIOR HIGH SCHOOL'],
        ]),
        pdfLine([
          [46, 'President:'],
          [232, 'Dr. Jennifer Warren'],
          [327, 'Jason Skiba, Principal'],
        ]),
        pdfLine([
          [46, 'Trusteees:'],
          [248, 'Jason Babbage (2026)'],
        ]),
        pdfLine([[269, 'Mike Klein (2028)']]),
        pdfLine([[46, 'ADMINISTRATIVE PERSONNEL']]),
        pdfLine([[46, 'Michael H. Darga, Superintendent']]),
      ],
    ];
    const wBefore = parseMiWayneResaPages(
      waynePages,
      wayne,
      wayne.edition_link.direct_url,
      '2026-12-27',
    );
    expect(wBefore.rows.map((r) => [r.unit.name, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['Allen Park Public Schools', 'President', 'Jennifer Warren', null],
      ['Allen Park Public Schools', null, 'Jason Babbage', '2026-12-31'],
      ['Allen Park Public Schools', null, 'Mike Klein', '2028-12-31'],
    ]);
    // On 2027-01-01, continuing staggered members (Jennifer Warren, Mike Klein) do NOT vanish,
    // while explicitly expiring 2026 seat (Jason Babbage) drops cleanly.
    const wAfter = parseMiWayneResaPages(
      waynePages,
      wayne,
      wayne.edition_link.direct_url,
      '2027-01-01',
    );
    expect(wAfter.rows.map((r) => r.holder?.full)).toEqual(['Jennifer Warren', 'Mike Klein']);
    expect(wAfter.expiredTermRows).toBe(1);
    expect(wAfter.heldTurnoverRows).toBe(0);

    // When Nov 2026 canvass identifies expiring seats without printed term ends, only the
    // non-returning expiring seat is held while continuing staggered members and re-elected
    // incumbents survive.
    const wCanvassHeld = parseMiWayneResaPages(
      waynePages,
      wayne,
      wayne.edition_link.direct_url,
      '2027-01-01',
      {
        expiringMembersByDistrict: new Map([
          ['Allen Park Public Schools', new Set(['Jennifer Warren', 'Mike Klein'])],
        ]),
        canvassWinnersByDistrict: new Map([
          ['Allen Park Public Schools', new Set(['Jennifer Warren'])],
        ]),
      },
    );
    expect(wCanvassHeld.rows.map((r) => r.holder?.full)).toEqual(['Jennifer Warren']);
    expect(wCanvassHeld.heldTurnoverRows).toBe(1);

    const maresa = entryFor('mi-maresa-school-boards');
    expect(maresa.turnover_hold_on).toBeNull();
    const maresaPages: PdfLine[][] = [
      [
        pdfLine([[101, 'AUTRAIN-ONOTA PUBLIC SCHOOLS']]),
        pdfLine([[123, 'Code: 02-010 / Grades: Pre-K-08 / Class: Fourth']]),
        pdfLine([[33, 'BOARD OF EDUCATION']]),
        pdfLine([
          [33, 'President – Molly Carmody, P.O. Box 478, Munising, MI 49862 ... 906-555-0100'],
        ]),
        pdfLine([[33, 'Trustee – Jessie Torres, N8363 Onota Hill, Deerton, MI 49822']]),
        pdfLine([[36, 'ADMINISTRATIVE STAFF']]),
        pdfLine([[36, 'Elizabeth Fell, Business Manager']]),
      ],
    ];
    const mBefore = parseMiMaresaPages(
      maresaPages,
      maresa,
      maresa.edition_link.direct_url,
      '2026-12-27',
    );
    expect(mBefore.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(mBefore.rows.map((r) => [r.unit.county, r.unit.name, r.role, r.holder?.full])).toEqual([
      ['Alger', 'Autrain-Onota Public Schools', 'President', 'Molly Carmody'],
      ['Alger', 'Autrain-Onota Public Schools', null, 'Jessie Torres'],
    ]);
    // Continuing staggered MARESA members do NOT vanish on 2027-01-01; per-seat filter holds
    // only seats matched to expiring 2026 seats.
    const mAfter = parseMiMaresaPages(
      maresaPages,
      maresa,
      maresa.edition_link.direct_url,
      '2027-01-01',
    );
    expect(mAfter.rows.map((r) => r.holder?.full)).toEqual(['Molly Carmody', 'Jessie Torres']);
    const filtered = filterMiStaggeredSchoolRows(mAfter.rows, {
      readOn: '2027-01-01',
      expiringMembersByDistrict: new Map([
        ['Autrain-Onota Public Schools', new Set(['Jessie Torres'])],
      ]),
    });
    expect(filtered.kept.map((r) => r.holder?.full)).toEqual(['Molly Carmody']);
    expect(filtered.held.map((r) => r.holder?.full)).toEqual(['Jessie Torres']);

    const charem = entryFor('mi-charemisd-school-boards');
    const charemPages: PdfLine[][] = [
      // Appointed ISD page has no 5-digit K-12 code -> skipped
      [
        pdfLine([[40, 'CHARLEVOIX-EMMET INTERMEDIATE SCHOOL DISTRICT']]),
        pdfLine([[40, 'Board of Education']]),
        pdfLine([[40, 'President ............................ Avery Pine']]),
      ],
      // Constituent K-12 district (Alanson, Emmet County 24030)
      [
        pdfLine([[40, 'ALANSON PUBLIC SCHOOLS']]),
        pdfLine([[40, '24030 K-12']]),
        pdfLine([[40, '123 Main St, Alanson 49706']]),
        pdfLine([[40, 'Board of Education']]),
        pdfLine([[40, 'President ............................ Blake Cedar']]),
        pdfLine([[40, 'Vice President ....................... Casey Birch']]),
        pdfLine([[40, 'Secretary ............................ Dana Maple']]),
        pdfLine([[40, 'Treasurer ............................ Emery Oak']]),
        pdfLine([[40, 'Trustees ............................. Finley Spruce']]),
        pdfLine([[240, 'Glenn Willow']]),
        pdfLine([[40, 'Superintendent/K-12 Principal ........ Harper Alder']]),
      ],
    ];
    const cBefore = parseMiCharemIsdPages(
      charemPages,
      charem,
      charem.edition_link.direct_url,
      '2026-12-27',
    );
    expect(cBefore.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(cBefore.rows.map((r) => [r.unit.county, r.unit.name, r.role, r.holder?.full])).toEqual([
      ['Emmet', 'Alanson Public Schools', 'President', 'Blake Cedar'],
      ['Emmet', 'Alanson Public Schools', 'Vice President', 'Casey Birch'],
      ['Emmet', 'Alanson Public Schools', 'Secretary', 'Dana Maple'],
      ['Emmet', 'Alanson Public Schools', 'Treasurer', 'Emery Oak'],
      ['Emmet', 'Alanson Public Schools', null, 'Finley Spruce'],
      ['Emmet', 'Alanson Public Schools', null, 'Glenn Willow'],
    ]);
    const cAfter = parseMiCharemIsdPages(
      charemPages,
      charem,
      charem.edition_link.direct_url,
      '2027-01-01',
    );
    expect(cAfter.rows).toHaveLength(0);
    expect(cAfter.heldTurnoverRows).toBe(6);
  });

  it('preserves names starting with Ph or containing Hall and handles Muskegon Clerk/Treasurer', () => {
    const musk = {
      ...entryFor('mi-presque-isle-local-directory'),
      directory: 'mi-muskegon-local-directory',
      county: 'Muskegon',
      county_geoid: '26121',
      publisher: 'Muskegon County',
      landing_url: 'https://co.muskegon.mi.us/directory.aspx',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url: 'https://co.muskegon.mi.us/directory.aspx',
        pick: 'direct' as const,
      },
    };
    const fruitportDept = `<main><div>Treasurer</div><div>Local Units</div><div>AL</div><div>Ann Lacroix</div><div>Clerk/Treasurer</div></main>`;
    expect(
      parseMiMuskegonDepartmentHtml(
        fruitportDept,
        {
          unitName: 'Fruitport',
          unitKind: 'village',
          url: 'https://co.muskegon.mi.us/m/directory/department?did=109',
        },
        musk,
        '2026-12-27',
      ).rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([['village', 'Fruitport', 'Clerk-Treasurer', 'Ann Lacroix']]);

    const wayne = entryFor('mi-wayne-school-boards');
    const waynePages: PdfLine[][] = [
      [
        pdfLine([
          [45, 'LINCOLN PARK PUBLIC SCHOOLS'],
          [436, 'LincolnParkPublicSchools.com'],
        ]),
        pdfLine([[45, 'Code No: 82-090']]),
        pdfLine([[45, 'BOARD OF EDUCATION MEMBERS']]),
        pdfLine([
          [45, 'President:'],
          [229, 'Phyllis DeFiore'],
        ]),
        pdfLine([
          [45, 'Secretary & Sergeant of Arms:'],
          [229, 'Phillip Hall'],
        ]),
        pdfLine([
          [45, 'Treasurers:'],
          [229, 'Larry Phelps'],
        ]),
        pdfLine([
          [45, 'Members:'],
          [229, 'John Workman'],
        ]),
      ],
    ];
    const parsed = parseMiWayneResaPages(
      waynePages,
      wayne,
      wayne.edition_link.direct_url,
      '2026-12-27',
    );
    expect(parsed.rows.map((r) => [r.unit.name, r.role, r.holder?.full])).toEqual([
      ['Lincoln Park Public Schools', 'President', 'Phyllis DeFiore'],
      ['Lincoln Park Public Schools', 'Secretary', 'Phillip Hall'],
      ['Lincoln Park Public Schools', 'Treasurer', 'Larry Phelps'],
      ['Lincoln Park Public Schools', null, 'John Workman'],
    ]);
  });
});

describe('Saved official Michigan and Wisconsin county book fixtures', () => {
  it('parses the redacted Price County WI directory fixture and enforces spring turnover hold', async () => {
    const entry = entryFor('wi-price-local-directory');
    const { bytes, meta } = await readSavedSample(
      join(FIXTURE_DIR, 'wi-price-2026-directory.lines.json'),
    );
    const pages = JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfLine[][];

    const res = parseWiPriceBookPages(pages, entry, meta.url, '2026-12-27');
    expect(res.rows).toHaveLength(69);
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.every((r) => r.unit.county === 'Price')).toBe(true);
    expect(res.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(13);
    expect(res.rows.filter((r) => r.unit.kind === 'city')).toHaveLength(19);
    expect(res.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(17);
    expect(res.rows.filter((r) => r.unit.kind === 'town')).toHaveLength(7);
    expect(res.rows.filter((r) => r.unit.kind === 'school_district')).toHaveLength(13);

    const held = parseWiPriceBookPages(pages, entry, meta.url, '2027-04-20');
    expect(held.rows).toHaveLength(13);
    expect(held.rows.every((r) => r.unit.kind === 'county')).toBe(true);
    expect(held.heldTurnoverRows).toBe(56);
  });

  it('parses the redacted Iowa County WI directory fixture and keeps 26-28 terms past 2027-04-20', async () => {
    const entry = entryFor('wi-iowa-local-directory');
    const { bytes, meta } = await readSavedSample(
      join(FIXTURE_DIR, 'wi-iowa-2026-directory.lines.json'),
    );
    const pages = JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfLine[][];

    const before = parseWiIowaBookPages(pages, entry, meta.url, '2026-12-27');
    expect(before.rows).toHaveLength(54);
    expect(before.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(before.rows.every((r) => r.unit.county === 'Iowa')).toBe(true);

    const after = parseWiIowaBookPages(pages, entry, meta.url, '2027-04-20');
    expect(after.rows.length).toBeGreaterThan(15);
    expect(after.rows.length).toBeLessThan(before.rows.length);
    expect(after.heldTurnoverRows).toBeGreaterThan(0);
    expect(
      after.rows.every((r) => r.unit.kind === 'county' || (r.termEnd ?? '') >= '2028-04'),
    ).toBe(true);
  });

  it('parses the redacted Barron County WI municipal HTML fixture with flipped names and zero PII', async () => {
    const entry = entryFor('wi-barron-local-directory');
    const { bytes, meta } = await readSavedSample(join(FIXTURE_DIR, 'wi-barron-municipal.html'));
    const html = Buffer.from(bytes).toString('utf8');

    const res = parseWiBarronHtml(html, entry, meta.url, '2026-12-27');
    expect(res.rows).toHaveLength(22);
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.every((r) => r.unit.county === 'Barron')).toBe(true);
    expect(res.rows.some((r) => r.unit.kind === 'city' && r.unit.name === 'Barron')).toBe(true);
    expect(res.rows.some((r) => r.unit.kind === 'town' && r.unit.name === 'Doyle')).toBe(true);
    expect(res.rows.some((r) => r.unit.kind === 'village' && r.unit.name === 'Almena')).toBe(true);
  });

  it('parses the redacted Chippewa County MI EUP fixture without tribal or Luce County bleed', async () => {
    const entry = entryFor('mi-chippewa-local-directory');
    const { bytes, meta } = await readSavedSample(
      join(FIXTURE_DIR, 'mi-chippewa-2026-eup.lines.json'),
    );
    const pages = JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfLine[][];

    // Pre-election read (before 2026-11-03) emits Chippewa village rows alongside townships and cities.
    const preNov = parseMiChippewaEupPages(pages, entry, meta.url, '2026-10-15');
    expect(preNov.rows).toHaveLength(21);
    expect(preNov.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(preNov.rows.every((r) => r.unit.county === 'Chippewa')).toBe(true);
    expect(preNov.rows.some((r) => /Columbus/iu.test(r.unit.name))).toBe(false);
    expect(preNov.rows.some((r) => /Bay Mills Indian/iu.test(r.unit.name))).toBe(false);
    expect(preNov.rows.filter((r) => r.unit.kind === 'township')).toHaveLength(5);
    expect(preNov.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(9);
    expect(preNov.rows.filter((r) => r.unit.kind === 'city')).toHaveLength(7);

    // After the 2026-11-03 Michigan village election, undated village rows from the 2026-02 book are held.
    const res = parseMiChippewaEupPages(pages, entry, meta.url, '2026-12-27');
    expect(res.rows).toHaveLength(12);
    expect(res.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(0);
    expect(res.rows.filter((r) => r.unit.kind === 'township')).toHaveLength(5);
    expect(res.rows.filter((r) => r.unit.kind === 'city')).toHaveLength(7);
  });

  it('parses all 28 board members across 4 districts in the redacted Wayne RESA fixture', async () => {
    const entry = entryFor('mi-wayne-school-boards');
    const { bytes, meta } = await readSavedSample(
      join(FIXTURE_DIR, 'mi-wayne-2026-resa.lines.json'),
    );
    const pages = JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfLine[][];

    const res = parseMiWayneResaPages(pages, entry, meta.url, '2026-12-27');
    expect(res.rows).toHaveLength(28);
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.every((r) => r.unit.county === 'Wayne')).toBe(true);
    expect(res.rows.some((r) => /\.com\b/iu.test(r.unit.name))).toBe(false);
    expect(res.rows.filter((r) => r.unit.name === 'Ecorse Public Schools')).toHaveLength(7);
    expect(res.rows.filter((r) => r.unit.name === 'Highland Park School District')).toHaveLength(7);
    expect(res.rows.filter((r) => r.unit.name === 'Lincoln Park Public Schools')).toHaveLength(7);
    expect(
      res.rows.filter((r) => r.unit.name === 'Melvindale - Northern Allen Park Public Schools'),
    ).toHaveLength(7);

    // Continuing staggered members survive on 2027-01-01 instead of disappearing wholesale.
    const jan1 = parseMiWayneResaPages(pages, entry, meta.url, '2027-01-01');
    expect(jan1.rows).toHaveLength(28);
    expect(jan1.heldTurnoverRows).toBe(0);
  });

  it('parses the redacted Menominee County MI fixture across commissioners, cities, villages, townships, and schools', async () => {
    const entry = entryFor('mi-menominee-directory');
    const { bytes, meta } = await readSavedSample(
      join(FIXTURE_DIR, 'mi-menominee-2025-directory.lines.json'),
    );
    const pages = JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfLine[][];

    // Before the 2026-11-03 Michigan village election, all 18 undated village rows are emitted.
    const preNov = parseMiMenomineeBookPages(pages, entry, meta.url, '2026-10-15');
    expect(preNov.rows).toHaveLength(82);
    expect(preNov.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(18);
    expect(preNov.rows.some((r) => r.unit.kind === 'village' && r.unit.name === 'Powers')).toBe(
      true,
    );

    // After 2026-11-03 (including 2026-12-27 and 2027-02-01), undated village rows from the 2025
    // book are held so defeated village incumbents never stay published after the November vote.
    const res = parseMiMenomineeBookPages(pages, entry, meta.url, '2026-12-27');
    expect(res.rows).toHaveLength(64);
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.every((r) => r.unit.county === 'Menominee')).toBe(true);
    expect(res.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(9);
    expect(res.rows.filter((r) => r.unit.kind === 'city')).toHaveLength(12);
    expect(res.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(0);
    expect(res.rows.filter((r) => r.unit.kind === 'township')).toHaveLength(15);
    expect(res.rows.filter((r) => r.unit.kind === 'school_district')).toHaveLength(28);
    expect(res.rows.some((r) => r.holder?.full === 'Phillip Revall')).toBe(true);
    expect(
      res.rows.some(
        (r) =>
          r.unit.name === 'Faithorn' &&
          r.officeTitle === 'Treasurer' &&
          r.holder?.full === 'Mary Pollard',
      ),
    ).toBe(true);
    // On 2027-01-01 and 2027-02-01, 2026-12-31 school and Stephenson city seats expire while
    // 2028/2030 seats survive and undated village rows remain held.
    const jan = parseMiMenomineeBookPages(pages, entry, meta.url, '2027-01-01');
    expect(jan.rows.filter((r) => r.unit.kind === 'school_district')).toHaveLength(17);
    expect(jan.rows.filter((r) => r.unit.kind === 'county')).toHaveLength(9);
    expect(jan.rows.filter((r) => r.unit.kind === 'township')).toHaveLength(15);
    expect(jan.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(0);
    const feb = parseMiMenomineeBookPages(pages, entry, meta.url, '2027-02-01');
    expect(feb.rows.filter((r) => r.unit.kind === 'village')).toHaveLength(0);
  });
});

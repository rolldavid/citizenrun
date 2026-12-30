import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  canonicalizeSantaCruzUrl,
  countNewSanBernardinoNov2026RosterMatches,
  mergeSanBernardinoRosterAndInLieu,
  parseSacramentoOfficialsPage,
  parseSanBernardinoHtmlPage,
  parseSanBernardinoInLieuPdf,
  parseSantaCruzAllBoardLinks,
  parseSantaCruzBoardPage,
  parseSantaCruzCategoryLinks,
  parseSonomaSpecialDistrictRoster,
  readCaRegistrarDirectory,
  SACRAMENTO_OFFICIALS_PAGES,
  SANTA_CRUZ_CATEGORIES,
} from './ca-registrar-directories.ts';
import { rowCarriesContact } from './types.ts';

function pdfLine(y: number, items: readonly (readonly [number, string])[]): PdfLine {
  return items.map(([x, str]) => ({ str, x, y, width: str.length * 6 }));
}

describe('ca-registrar-directories', () => {
  describe('San Bernardino County', () => {
    const sbHtml = `
      <table>
        <tr><th>Elected Official</th><th>Phone</th><th>Website</th><th>Email</th></tr>
        <tr style="background-color: black;color: white;font-weight: bold"><th colspan="4">Big Bear Airport District</th></tr>
        <tr style="background-color: grey;color: white;font-weight: bold"><th colspan="4">Member, Board of Directors</th></tr>
        <tr><td>CARTER, MORGAN J.</td><td>(555)555-0119</td><td><a href="https://www.flybigbear.com/board-of-directors">Click Here</a></td><td>member1@example.invalid</td></tr>
        <tr><td>VACANT</td><td>(555)555-0119</td><td></td><td>None on record.</td></tr>
        <tr style="color: white;font-weight: bold;background-color: black"><td colspan="4">Town of Apple Valley</td></tr>
        <tr style="color: white;font-weight: bold;background-color: grey"><td colspan="4">Member, Town Council District 1</td></tr>
        <tr><td>ELLIS, JORDAN</td><td>(555)555-0120</td><td><a href="https://applevalley.org/council">Click Here</a></td><td>member2@example.invalid</td></tr>
        <tr style="color: white;font-weight: bold;background-color: black"><td colspan="4">County of Riverside</td></tr>
        <tr style="color: white;font-weight: bold;background-color: grey"><td colspan="4">Member, Board of Education Area 5</td></tr>
        <tr><td>BROOKS, CASEY “COACH”</td><td>(555)555-0127</td><td><a href="https://www.rcoe.us/">Click Here</a></td><td>member3@example.invalid</td></tr>
      </table>`;

    it('parses HTML tables without PII and resolves cross-county units', () => {
      const rows = parseSanBernardinoHtmlPage(sbHtml, {
        directory: 'ca-san-bernardino-local-directory',
        defaultKind: 'school_district',
        readOn: '2026-12-27',
        sourceUrl: 'https://elections.sbcounty.gov/elected-officials-candidates/school/',
      });
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
      expect(rows[0]?.holder?.full).toBe('Morgan J. Carter');
      expect(rows[0]?.unitSite).toBe('https://www.flybigbear.com/board-of-directors');
      expect(rows[1]?.unit.name).toBe('Apple Valley');
      expect(rows[1]?.unit.kind).toBe('town');
      expect(rows[1]?.seat).toBe('District 1');
      expect(rows[2]?.unit.county).toBe('Riverside');
      expect(rows[2]?.unit.name).toBe('Riverside County Board of Education');
      expect(rows[2]?.seat).toBe('Area 5');
    });

    it('parses Appointments in Lieu of Election PDF notices and enforces the 3-new-winners guard', () => {
      const specialPages: readonly (readonly PdfLine[])[] = [
        [
          pdfLine(740, [[185, 'NOVEMBER 3, 2026, GENERAL ELECTION']]),
          pdfLine(700, [[72, 'Board of Supervisors meeting held on October 6, 2026']]),
          pdfLine(660, [
            [127, 'Name'],
            [314, 'District / Office'],
            [506, 'Term'],
          ]),
          pdfLine(640, [[217, 'Apple Valley Foothill County Water District Member, Board']]),
          pdfLine(634, [
            [77, 'Justin Miller'],
            [501, '2 years'],
          ]),
          pdfLine(628, [[217, 'of Directors, (Short Term)']]),
          pdfLine(600, [
            [77, 'Richard Seifert'],
            [217, 'Big Bear Airport District Member, Board of Directors'],
            [501, '4 years'],
          ]),
          pdfLine(570, [[217, 'Inland Empire Utilities Agency Member, Board of']]),
          pdfLine(564, [
            [77, 'Michael Duenas'],
            [501, '4 years'],
          ]),
          pdfLine(558, [[217, 'Directors, Division 2']]),
        ],
      ];

      const inLieuRows = parseSanBernardinoInLieuPdf(specialPages, {
        directory: 'ca-san-bernardino-local-directory',
        kind: 'special_district',
        lastFirst: false,
        readOn: '2026-12-27',
        sourceUrl:
          'https://uploads.rov.sbcounty.gov/rov/News/2026/1103/PublicNotice_AppointmentsInLieuSpecials.pdf',
      });
      expect(inLieuRows).toHaveLength(3);
      expect(inLieuRows[0]?.termEnd).toBe('2028-12-01');
      expect(inLieuRows[0]?.asOf).toBe('2026-10-06');
      expect(inLieuRows[1]?.termEnd).toBe('2030-12-06');
      expect(inLieuRows[2]?.seat).toBe('Division 2');

      // Guard closed when HTML has < 3 new Nov 2026 sentinels
      const staleHtmlRows = parseSanBernardinoHtmlPage(sbHtml, {
        directory: 'ca-san-bernardino-local-directory',
        defaultKind: 'special_district',
        readOn: '2026-12-27',
        sourceUrl: 'https://elections.sbcounty.gov/elected-officials-candidates/special-district/',
      });
      const held = mergeSanBernardinoRosterAndInLieu(staleHtmlRows, inLieuRows);
      expect(held.rosterAdmitted).toBe(false);
      expect(held.newWinnerMatches).toBe(0);
      expect(held.rows).toHaveLength(3);

      // Guard opens once >= 3 new Nov 2026 sentinels appear on HTML roster, and notice wins on Division 2
      const refreshedHtml = `
        <table>
          <tr><th>Elected Official</th><th>Phone</th><th>Website</th><th>Email</th></tr>
          <tr style="background-color: black"><th colspan="4">Big Bear Airport District</th></tr>
          <tr style="background-color: grey"><th colspan="4">Member, Board of Directors</th></tr>
          <tr><td>SEIFERT, RICHARD</td><td>(909)555-0100</td><td></td><td></td></tr>
          <tr><td>CASTILLO, STEVEN J.</td><td>(909)555-0100</td><td></td><td></td></tr>
          <tr style="background-color: black"><th colspan="4">Apple Valley Foothill County Water District</th></tr>
          <tr style="background-color: grey"><th colspan="4">Member, Board of Directors</th></tr>
          <tr><td>MILLER, JUSTIN</td><td>(760)555-0100</td><td></td><td></td></tr>
          <tr style="background-color: black"><th colspan="4">Inland Empire Utilities Agency</th></tr>
          <tr style="background-color: grey"><th colspan="4">Member, Board of Directors Division 2</th></tr>
          <tr><td>OLD, INCUMBENT</td><td>(909)555-0100</td><td></td><td></td></tr>
          <tr style="background-color: black"><th colspan="4">Joshua Basin Water District</th></tr>
          <tr style="background-color: grey"><th colspan="4">Member, Board of Directors Division 1</th></tr>
          <tr><td>FAWKE, JANE</td><td>(760)555-0100</td><td></td><td></td></tr>
        </table>`;
      const refreshedRows = parseSanBernardinoHtmlPage(refreshedHtml, {
        directory: 'ca-san-bernardino-local-directory',
        defaultKind: 'special_district',
        readOn: '2026-12-27',
        sourceUrl: 'https://elections.sbcounty.gov/elected-officials-candidates/special-district/',
      });
      expect(countNewSanBernardinoNov2026RosterMatches(refreshedRows)).toBe(3);

      const opened = mergeSanBernardinoRosterAndInLieu(refreshedRows, inLieuRows);
      expect(opened.rosterAdmitted).toBe(true);
      // Old incumbent on IEUA Division 2 is overridden by Michael Duenas from the in-lieu notice;
      // Seifert and Miller are deduplicated across notice + HTML.
      expect(opened.rows.some((r) => r.holder?.full === 'Incumbent Old')).toBe(false);
      expect(opened.rows.some((r) => r.holder?.full === 'Michael Duenas')).toBe(true);
      expect(opened.rows.filter((r) => r.holder?.full === 'Richard Seifert')).toHaveLength(1);
      expect(opened.rows.some((r) => r.holder?.full === 'Steven J. Castillo')).toBe(true);
      expect(opened.rows.some((r) => r.holder?.full === 'Jane Fawke')).toBe(true);
    });
  });

  describe('Sacramento County', () => {
    it('strips zero-width spaces, skips appointed RCDs & expired short terms, and handles captions/cross-county', () => {
      const html = `
        <div>
          <h2>Fair Oaks Recreation and Park District</h2>
          <table><caption>Fulton-El Camino Recreation and Park District Emily Ballus, General Manager Telephone Number: (916)927-3802</caption></table>
          <table>
            <caption>Fulton-El Camino Recreation and Park District</caption>
            <tr><th>Position</th><th>Current Officeholder</th><th>Date Elected/Appointed</th><th>Next Election</th></tr>
            <tr><td>Director</td><td>Jack Welch III</td><td>12/10/2024 (appt.)</td><td>11/03/2026 (short term) 11/07/2028 (regular term)</td></tr>
            <tr><td>Director</td><td>&#8203;Nick C. Seppi - At Large</td><td>11/05/2024*</td><td>&#8203;11/07/2028</td></tr>
          </table>
          <h2>Lower Cosumnes Resource Conservation District</h2>
          <table>
            <caption>Lower Cosumnes Resource Conservation District</caption>
            <tr><th>Position</th><th>Current Officeholder</th><th>Date Appointed**</th><th>Term Ends</th></tr>
            <tr><td>Director</td><td>Doug Machado</td><td>12/26/2024**</td><td>12/2028</td></tr>
          </table>
          <h2>Placer County Board of Education (Controlled by Placer County)</h2>
          <table>
            <caption>Placer County Board of Education</caption>
            <tr><th>Position</th><th>Current Officeholder</th><th>Date Elected/Appointed</th><th>Next Election</th></tr>
            <tr><td>Board Member, Area 6</td><td>Robert (BJ) Snowden (Heather Davis resigned 01/01/2026)</td><td>10/13/2026 (appointed)</td><td>03/07/2028</td></tr>
          </table>
        </div>`;

      const recPage = SACRAMENTO_OFFICIALS_PAGES[5];
      expect(recPage).toBeDefined();
      const rows = parseSacramentoOfficialsPage(html, {
        directory: 'ca-sacramento-local-directory',
        kind: 'special_district',
        readOn: '2026-12-27',
        sourceUrl: recPage?.url ?? '',
      });

      expect(rows).toHaveLength(2);
      expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
      expect(rows[0]?.unit.name).toBe('Fulton-El Camino Recreation and Park District');
      expect(rows[0]?.holder?.full).toBe('Nick C. Seppi');
      expect(rows[0]?.electedFrom).toBe('At large');
      expect(rows[0]?.termEnd).toBe('2028-12-01');

      // Cross-county lead county preserved and resignation note stripped while keeping (BJ)
      expect(rows[1]?.unit.county).toBe('Placer');
      expect(rows[1]?.unit.name).toBe('Placer County Board of Education');
      expect(rows[1]?.seat).toBe('Area 6');
      expect(rows[1]?.holder?.last).toBe('Snowden');
    });
  });

  describe('Santa Cruz County', () => {
    it('discovers category board links cleanly', () => {
      const html = `
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx">Capitola</a>
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/capitola.aspx">Dup</a>
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts/Central.aspx">WrongCat</a>
      `;
      const cityCat = SANTA_CRUZ_CATEGORIES[0];
      expect(cityCat).toBeDefined();
      const links = parseSantaCruzCategoryLinks(html, cityCat?.url ?? '', cityCat?.slug ?? '');
      expect(links).toEqual([
        'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx',
      ]);
    });

    it('handles headerless Capitola table, Pajaro Valley Water appointed cutoff, appointed RCD exclusion, and lead county', () => {
      const capitolaHtml = `
        <body>
          <div>Kids Page</div>
          <div>Capitola City Council – Elected at large</div>
          <div>General Law</div>
          <div>www.CityofCapitola.org</div>
          <div>council@example.invalid</div>
          <table>
            <tr><td>Gerry Jensen</td><td>First Elected: 2024 Next Election: General 2028</td></tr>
            <tr><td>Vacant</td><td>First Elected: Next Election: General 2028</td></tr>
            <tr><td>Tory Del Favero</td><td>First Elected: 2026 Next Election: General 2030</td></tr>
          </table>
        </body>`;
      const capRows = parseSantaCruzBoardPage(capitolaHtml, {
        directory: 'ca-santa-cruz-local-directory',
        kind: 'city',
        readOn: '2026-12-27',
        sourceUrl:
          'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx',
      });
      expect(capRows).toHaveLength(2);
      expect(capRows[0]?.holder?.full).toBe('Gerry Jensen');
      expect(capRows[0]?.termEnd).toBe('2028-12-08');
      expect(capRows[1]?.holder?.full).toBe('Tory Del Favero');
      expect(capRows[1]?.termEnd).toBe('2030-12-13');

      const pvWaterHtml = `
        <body>
          <div>Kids Page</div>
          <div>Pajaro Valley Water Management District - (7) Directors: 4 elected 3 appointed</div>
          <div>File and Elected by Division</div>
          <table>
            <tr><th>Division</th><th>Director</th><th>Term of Office - 4 Years</th></tr>
            <tr><td>Division A</td><td>Stephen Pedersen</td><td>First Elected: 2026 Next Election: General 2030</td></tr>
            <tr><td>Division D (includes San Benito and Monterey counties)</td><td>Robert Culbertson III</td><td>First Appointed: 2017 Next Election: General 2028</td></tr>
            <tr><td colspan="3">The following were appointed</td></tr>
            <tr><td>Appointed by County of Santa Cruz</td><td>Tom Broz</td><td>Next Election: General 2028</td></tr>
          </table>
        </body>`;
      const pvRows = parseSantaCruzBoardPage(pvWaterHtml, {
        directory: 'ca-santa-cruz-local-directory',
        kind: 'special_district',
        readOn: '2026-12-27',
        sourceUrl:
          'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/WaterDistricts/PajaroValley.aspx',
      });
      expect(pvRows).toHaveLength(2);
      expect(pvRows[0]?.seat).toBe('Division A');
      expect(pvRows[1]?.seat).toBe('Division D');
      expect(pvRows.some((r) => r.holder?.full === 'Tom Broz')).toBe(false);

      const rcdHtml = `
        <body>
          <div>Kids Page</div>
          <div>Resource Conservation District of Santa Cruz County - (7) Directors</div>
          <div>Appointed by the Board of Supervisors</div>
          <table>
            <tr><th>Director</th><th>Term of office – 4 years</th></tr>
            <tr><td>John Ricker</td><td>First Appointed: 2000 Next Election: General 2028</td></tr>
          </table>
        </body>`;
      expect(
        parseSantaCruzBoardPage(rcdHtml, {
          directory: 'ca-santa-cruz-local-directory',
          kind: 'special_district',
          readOn: '2026-12-27',
          sourceUrl:
            'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/OtherDistricts/SantaCruzResourceConservationDistrict.aspx',
        }),
      ).toEqual([]);
    });
  });

  describe('Sonoma County Special District Roster PDF', () => {
    it('keeps elected future terms, strips roles/PII, and excludes appointed/BOS/expired/undated pages', () => {
      const pages: readonly (readonly PdfLine[])[] = [
        // Cover, Intro, TOC
        [pdfLine(580, [[181, 'Sonoma County']]), pdfLine(38, [[72, 'Updated March 2026']])],
        [pdfLine(340, [[252, 'Introduction']])],
        [pdfLine(726, [[230, 'Table of Contents']])],
        // Page 4: Elected fire district with mixed 2026 (expired) and 2028 (active)
        [
          pdfLine(740, [
            [72, 'Sonoma County'],
            [442, 'Special District Roster'],
          ]),
          pdfLine(700, [[160, 'Cloverdale Fire Protection District']]),
          pdfLine(670, [
            [150, 'DIRECTOR NAME'],
            [396, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [
            [150, 'Morgan Parker - President'],
            [393, 'December 2028'],
          ]),
          pdfLine(635, [
            [150, 'Jordan Ellis'],
            [393, 'December 2026'],
          ]),
          pdfLine(620, [
            [150, 'Casey Reed, ESQ'],
            [393, 'December 2029'],
          ]),
          pdfLine(580, [[250, 'CONTACT INFORMATION']]),
          pdfLine(560, [
            [78, 'Address:'],
            [318, '123 Main Blvd Cloverdale, CA 95425'],
          ]),
          pdfLine(545, [
            [78, 'Phone:'],
            [318, '(555) 555-0145'],
          ]),
          pdfLine(530, [
            [78, 'Website:'],
            [318, 'https://www.cloverdalefiredistrict.com/'],
          ]),
        ],
        // Page 5: Appointed cemetery district -> skip
        [
          pdfLine(740, [[72, 'Sonoma County Special District Roster']]),
          pdfLine(700, [[174, 'Green Valley Cemetery District']]),
          pdfLine(670, [
            [150, 'DIRECTOR NAME'],
            [396, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [
            [150, 'Bob Meade'],
            [420, '2030'],
          ]),
        ],
        // Page 6: Dependent Board of Supervisors sanitation district -> skip
        [
          pdfLine(740, [[72, 'Sonoma County Special District Roster']]),
          pdfLine(700, [[178, 'Geyserville Sanitation District']]),
          pdfLine(670, [
            [150, 'DIRECTOR NAME'],
            [396, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [
            [86, 'Supervisor Rebecca Hermosillo - 1st District'],
            [393, 'December 2028'],
          ]),
        ],
        // Page 7: Coast Life Support District -> skip (appointed trap)
        [
          pdfLine(740, [[72, 'Sonoma County Special District Roster']]),
          pdfLine(700, [[192, 'Coast Life Support District']]),
          pdfLine(670, [
            [150, 'DIRECTOR NAME'],
            [396, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [
            [165, 'Leslie Tittle'],
            [393, 'December 2028'],
          ]),
        ],
        // Page 8: Undated elected district -> skip on March 2026 edition
        [
          pdfLine(740, [[72, 'Sonoma County Special District Roster']]),
          pdfLine(700, [[170, 'Graton Community Services District']]),
          pdfLine(670, [
            [150, 'DIRECTOR NAME'],
            [396, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [[150, 'David Upchurch - President']]),
        ],
      ];

      const rows = parseSonomaSpecialDistrictRoster(pages, {
        directory: 'ca-sonoma-special-district-directory',
        readOn: '2026-12-27',
        sourceUrl: 'https://sonomacounty.gov/Sonoma%20County%20Special%20District%20Roster.pdf',
      });

      expect(rows).toHaveLength(3);
      expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
      expect(rows[0]?.holder?.full).toBe('Morgan Parker');
      expect(rows[0]?.role).toBe('President');
      expect(rows[0]?.termEnd).toBe('2028-12-01');
      expect(rows[0]?.asOf).toBe('2026-03');
      expect(rows[0]?.unitSite).toBe('https://www.cloverdalefiredistrict.com/');
      expect(rows[1]?.holder?.full).toBe('Jordan Ellis');
      expect(rows[1]?.termEnd).toBe('2026-12-04');
      expect(rows[2]?.holder?.full).toBe('Casey Reed');
      expect(rows[2]?.termEnd).toBe('2029-12-07');

      // When edition predates last_election_date (2026-03 < 2026-11-03), seats up in Dec 2026
      // are held even before Dec 2026 expires, while staggered 2028/2029 seats stay intact.
      const stalePages: PdfLine[][] = [
        [pdfLine(700, [[100, 'Updated March 2026']])],
        [],
        [],
        [
          pdfLine(720, [[150, 'Cloverdale Fire Protection District']]),
          pdfLine(680, [
            [150, 'DIRECTOR NAME'],
            [400, 'TERM EXPIRES'],
          ]),
          pdfLine(650, [
            [150, 'Outgoing Sonoma'],
            [400, 'December 2026'],
          ]),
          pdfLine(630, [
            [150, 'Staggered Sonoma'],
            [400, 'December 2028'],
          ]),
        ],
      ];
      const filtered = parseSonomaSpecialDistrictRoster(stalePages, {
        directory: 'ca-sonoma-special-district-directory',
        readOn: '2026-10-15',
        sourceUrl: 'https://sonomacounty.gov/sample.pdf',
        editionDate: '2026-03',
        lastElectionDate: '2026-11-03',
      });
      expect(filtered.map((r) => r.holder?.full)).toEqual(['Staggered Sonoma']);
    });
  });

  describe('dispatcher', () => {
    it('dispatches Sacramento multi-page read via readCaRegistrarDirectory', async () => {
      const sacCitiesUrl = SACRAMENTO_OFFICIALS_PAGES[0]?.url ?? '';
      const entry = {
        directory: 'ca-sacramento-local-directory',
        state: 'CA',
        county: 'Sacramento',
        county_geoid: '06067',
        publisher: 'Sacramento County Voter Registration and Elections',
        landing_url: sacCitiesUrl,
        edition_link: {
          href_pattern: null,
          text_pattern: null,
          direct_url: sacCitiesUrl,
          pick: 'direct',
        },
        format: 'html',
        shape: 'ca_registrar_directory',
        voter_report_kind: null,
        term_date_order: 'after_name',
        term_end_day: null,
        skip_words: [],
        expected_refresh_by: '2027-01-31',
        turnover_hold_on: null,
        edition_date: null,
        last_election_date: '2026-11-03',
        effective_from: null,
        expected_kinds: ['city', 'school_district', 'special_district'],
        county_board: null,
        column_split: false,
        title_after_name: false,
        name_order: 'first_last',
        max_bytes: 5_000_000,
        notes: null,
      } as CountyLocalDirectoryEntry;

      const ctx = {
        now: new Date('2026-12-27T12:00:00.000Z'),
        fetcher: {
          stream: async (
            req: { readonly url: string },
            consumer: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
          ) => {
            const html =
              req.url === sacCitiesUrl
                ? `<h2>City of Citrus Heights</h2><table><tr><th>Position</th><th>Current Officeholder</th><th>Date Elected/Appointed</th><th>Next Election</th></tr><tr><td>Councilmember, District 1</td><td>Kelsey N. Nelson</td><td>11/05/2024</td><td>11/07/2028</td></tr></table>`
                : '<html><body></body></html>';
            await consumer(Readable.from([Buffer.from(html, 'utf8')]));
            return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
          },
        },
      } as unknown as RunContext;

      const result = await readCaRegistrarDirectory(ctx, entry);
      expect(result.kind).toBe('ok');
      if (result.kind === 'ok') {
        expect(result.counts.documents).toBe(12);
        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]?.unit.name).toBe('Citrus Heights');
        expect(result.rows[0]?.seat).toBe('District 1');
      }
    });

    it('canonicalizes Santa Cruz board URLs to one spelling and follows every linked board page without duplicates', async () => {
      const base =
        'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty.aspx';
      expect(
        canonicalizeSantaCruzUrl(
          'http://VotesCount.SantaCruzCountyCA.gov/home/publicofficialsroster/electedofficialsofsantacruzcounty/City/Capitola.aspx?tab=1#top',
          base,
        ),
      ).toBe(
        'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx',
      );

      const mixedHtml = `
        <a href="http://votescount.santacruzcountyca.gov/home/publicofficialsroster/electedofficialsofsantacruzcounty/City/Capitola.aspx?v=2">Capitola</a>
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/city/capitola.aspx#roster">Capitola Dup</a>
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts/CentralFire.aspx">Central Fire</a>
        <a href="/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts.aspx">Category Index</a>
      `;
      const allBoards = parseSantaCruzAllBoardLinks(mixedHtml, base);
      expect(allBoards).toEqual([
        {
          url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx',
          kind: 'city',
        },
        {
          url: 'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts/CentralFire.aspx',
          kind: 'special_district',
        },
      ]);

      const entry = {
        directory: 'ca-santa-cruz-local-directory',
        state: 'CA',
        county: 'Santa Cruz',
        county_geoid: '06087',
        publisher: 'Santa Cruz County Elections',
        landing_url: base,
        edition_link: { href_pattern: null, text_pattern: null, direct_url: base, pick: 'direct' },
        format: 'html',
        shape: 'ca_registrar_directory',
        term_date_order: 'after_name',
        skip_words: ['appointed', 'vacant'],
        expected_refresh_by: '2028-12-15',
        turnover_hold_on: null,
        edition_date: null,
        last_election_date: '2026-11-03',
        effective_from: null,
        expected_kinds: ['city', 'school_district', 'special_district'],
        county_board: null,
        column_split: false,
        title_after_name: false,
        name_order: 'first_last',
        max_bytes: 5_000_000,
        notes: null,
      } as CountyLocalDirectoryEntry;

      const boardAUrl =
        'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/City/Capitola.aspx';
      const boardBUrl =
        'https://votescount.santacruzcountyca.gov/Home/Publicofficialsroster/ElectedOfficialsofSantaCruzCounty/FireDistricts/CentralFire.aspx';
      const seenBoardFetches: string[] = [];

      const ctx = {
        now: new Date('2026-12-29T12:00:00.000Z'),
        fetcher: {
          stream: async (
            req: { readonly url: string },
            consumer: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
          ) => {
            let html = '<html><body></body></html>';
            if (req.url === base) {
              html = mixedHtml;
            } else if (req.url === SANTA_CRUZ_CATEGORIES[0]?.url) {
              html = `<a href="http://votescount.santacruzcountyca.gov/home/publicofficialsroster/electedofficialsofsantacruzcounty/City/Capitola.aspx#dup">Cap</a>`;
            } else if (req.url === boardAUrl) {
              seenBoardFetches.push(req.url);
              html = `<body>\n<div>Kids Page</div>\n<div>Capitola City Council</div>\n<table><tr><td>Clara Vance</td><td>Next Election: General 2028</td></tr></table></body>`;
            } else if (req.url === boardBUrl) {
              seenBoardFetches.push(req.url);
              html = `<body>\n<div>Kids Page</div>\n<div>Central Fire Protection District</div>\n<table><tr><th>Director</th><th>Term of office - 4 years</th></tr><tr><td>Owen Mercer</td><td>Next Election: General 2028</td></tr></table></body>`;
            }
            await consumer(Readable.from([Buffer.from(html, 'utf8')]));
            return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
          },
        },
      } as unknown as RunContext;

      const res = await readCaRegistrarDirectory(ctx, entry);
      expect(res.kind).toBe('ok');
      if (res.kind !== 'ok') return;
      // Each canonical board page is fetched exactly once even though linked from both landing and category with mixed spellings.
      expect(seenBoardFetches).toEqual([boardAUrl, boardBUrl]);
      expect(res.rows.map((r) => [r.unit.name, r.holder?.full, r.sourceUrl])).toEqual([
        ['Capitola', 'Clara Vance', boardAUrl],
        ['Central Fire Protection District', 'Owen Mercer', boardBUrl],
      ]);
    });
  });
});

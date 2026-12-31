import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { resolveResultContest } from './contest.ts';
import { resolveOffice } from './contest-maps/mi.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import {
  MARQUETTE_ELECTION_ARCHIVE,
  MI_COUNTY_PDF_CATALOG,
  MI_ODD_YEAR_MUNICIPAL_PDFS,
  MI_RESULTS_SITE_COUNTIES,
  MI_SUPPLEMENTAL_COUNTY_RESULT_FILES,
  MI_TUSCOLA_ELECTED_LIBRARIES,
  MiMultiCountySchoolAggregator,
  findMiCountyPdfEntry,
  miCountyPdfResults,
  miCountyPdfTargetsForDate,
  miMarquetteArchiveResults,
  normalizeMiSchoolContestKey,
  parseMarquetteArchiveHtml,
  parseMiCountyCanvassLines,
  parseMiCountyCanvassPdf,
  parseMiPartyVoteLeaderLines,
  reconcileMiTownshipPartialTerms,
  reconcileTuscolaCountySplits,
  selectContestWinners,
  splitMiCandidatePartyLabel,
  verifiedMiCountyFiles,
} from './mi-county-pdfs.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__');

type DrawnCell = { readonly x: number; readonly text: string };

async function buildTabularSovPdf(
  pages: readonly (readonly (string | readonly DrawnCell[])[])[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const rows of pages) {
    const page = doc.addPage([792, 612]);
    let y = 570;
    for (const row of rows) {
      if (typeof row === 'string') {
        page.drawText(row, { x: 36, y, size: 9, font });
      } else {
        for (const cell of row) {
          page.drawText(cell.text, { x: cell.x, y, size: 8.5, font });
        }
      }
      y -= 14;
    }
  }
  return new Uint8Array(await doc.save());
}

const MARQUETTE_V1_HTML = `<!doctype html>
<html>
<body>
  <table id="search_results_table">
    <tbody>
      <tr id="contest-id-9001" class="election_item">
        <th class="year" data-sort="20261103">2026</th>
        <td class="stage">General</td>
        <td class="office">School Board Member</td>
        <td class="division">Marquette Area Public Schools</td>
        <td class="results">
          <details>
            <summary>4 candidates ran for 3 seats</summary>
            <table class="candidates">
              <tbody>
                <tr class="candidate-id-1 winner">
                  <td class="candidate"><div class="name">Kristen Halvorsen</div><div class="party">Nonpartisan</div></td>
                  <td class="number">6,410</td>
                </tr>
                <tr class="candidate-id-2 winner">
                  <td class="candidate"><div class="name">James Lindstrom</div><div class="party">Nonpartisan</div></td>
                  <td class="number">5,980</td>
                </tr>
                <tr class="candidate-id-3 winner">
                  <td class="candidate"><div class="name">Rachel Niemi</div><div class="party">Nonpartisan</div></td>
                  <td class="number">5,420</td>
                </tr>
                <tr class="candidate-id-4">
                  <td class="candidate"><div class="name">Thomas Koski</div><div class="party">Nonpartisan</div></td>
                  <td class="number">3,890</td>
                </tr>
                <tr class="non_candidate n_all_other_votes">
                  <td class="candidate">All Other Votes</td>
                  <td class="number">62</td>
                </tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-9002" class="election_item">
        <th class="year" data-sort="20260804">2026</th>
        <td class="stage">Democratic Primary</td>
        <td class="office">County Commissioner</td>
        <td class="division">District 2</td>
        <td class="results">
          <details>
            <summary>2 candidates ran for 1 seat</summary>
            <table class="candidates">
              <tbody>
                <tr class="candidate-id-10 winner">
                  <td class="candidate"><div class="name">Primary Nominee One</div><div class="party">Democratic</div></td>
                  <td class="number">1,250</td>
                </tr>
                <tr class="candidate-id-11">
                  <td class="candidate"><div class="name">Primary Nominee Two</div><div class="party">Democratic</div></td>
                  <td class="number">840</td>
                </tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-9003" class="election_item">
        <th class="year" data-sort="20241105">2024</th>
        <td class="stage">General</td>
        <td class="office">School Board Member</td>
        <td class="division">Gwinn Area Community Schools</td>
        <td class="results">
          <details>
            <summary>3 candidates ran for 2 seats</summary>
            <table class="candidates">
              <tbody>
                <tr class="candidate-id-20 winner">
                  <td class="candidate"><div class="name">Sandra Maki</div><div class="party">Nonpartisan</div></td>
                  <td class="number">2,310</td>
                </tr>
                <tr class="candidate-id-21 winner">
                  <td class="candidate"><div class="name">David Kangas</div><div class="party">Nonpartisan</div></td>
                  <td class="number">2,140</td>
                </tr>
                <tr class="candidate-id-22">
                  <td class="candidate"><div class="name">Paula Lahti</div><div class="party">Nonpartisan</div></td>
                  <td class="number">1,520</td>
                </tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-9004" class="election_item">
        <th class="year" data-sort="20221108">2022</th>
        <td class="stage">General</td>
        <td class="office">School Board Member</td>
        <td class="division">Negaunee Public Schools</td>
        <td class="results">
          <details>
            <summary>1 candidate ran unopposed</summary>
            <table class="candidates">
              <tbody>
                <tr class="candidate-id-30 winner">
                  <td class="candidate"><div class="name">Mark Seppanen</div><div class="party">Nonpartisan</div></td>
                  <td class="number">3,115</td>
                </tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
      <tr id="contest-id-9005" class="election_item">
        <th class="year" data-sort="20261103">2026</th>
        <td class="stage">General</td>
        <td class="office">City Commissioner</td>
        <td class="division">City of Marquette</td>
        <td class="results">
          <details>
            <summary>Official results</summary>
            <table class="candidates">
              <tbody>
                <tr class="candidate-id-40">
                  <td class="candidate"><div class="name">Owen Carlson</div><div class="party">Nonpartisan</div></td>
                  <td class="number">4,100</td>
                </tr>
                <tr class="candidate-id-41">
                  <td class="candidate"><div class="name">Hannah Korhonen</div><div class="party">Nonpartisan</div></td>
                  <td class="number">3,750</td>
                </tr>
              </tbody>
            </table>
          </details>
        </td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;

describe('mi-county-pdfs catalog and readers', () => {
  describe('53-county catalog and Michigan 83-county partition', () => {
    it('covers exactly 53 Michigan counties without a live results site and zero overlap with the other 30', () => {
      expect(MI_COUNTY_PDF_CATALOG).toHaveLength(53);
      expect(MI_RESULTS_SITE_COUNTIES).toHaveLength(30);

      const pdfFips = new Set(MI_COUNTY_PDF_CATALOG.map((c) => c.countyFips));
      const siteFips = new Set(MI_RESULTS_SITE_COUNTIES.map((c) => c.countyFips));
      expect(pdfFips.size).toBe(53);
      expect(siteFips.size).toBe(30);

      // Zero overlap between results-site counties and PDF catalog counties.
      for (const fips of pdfFips) {
        expect(siteFips.has(fips), fips).toBe(false);
      }

      // Union equals all 83 Michigan county FIPS codes (26001..26165 odd).
      const allFips = [...pdfFips, ...siteFips].sort();
      const expected83 = Array.from(
        { length: 83 },
        (_, i) => `26${String(1 + i * 2).padStart(3, '0')}`,
      );
      expect(allFips).toEqual(expected83);
    });

    it('uses official county HTTPS URLs for every county and never cites volunteer mirrors', () => {
      for (const entry of MI_COUNTY_PDF_CATALOG) {
        expect(entry.clerkUrl.startsWith('https://'), entry.county).toBe(true);
        expect(entry.clerkUrl.toLowerCase(), entry.county).not.toContain('openelections');
        expect(entry.clerkUrl.toLowerCase(), entry.county).not.toContain('github.com');
        for (const file of Object.values(entry.files)) {
          expect(file.url.startsWith('https://'), `${entry.county} ${file.electionDate}`).toBe(
            true,
          );
          expect(file.url.toLowerCase()).not.toContain('openelections');
          expect(file.url.toLowerCase()).not.toContain('github.com');
        }
      }

      // Alpena (2022, 2024, 2026), Wexford (2026), and Oceana (2026) verified official URLs.
      const alpena = findMiCountyPdfEntry('alpena');
      expect(alpena?.files['2022']?.url).toBe(
        'https://www.alpenacounty.org/DocumentCenter/View/1257',
      );
      expect(alpena?.files['2024']?.url).toBe(
        'https://www.alpenacounty.org/DocumentCenter/View/1795',
      );
      expect(alpena?.files['2026']?.url).toBe(
        'https://www.alpenacounty.org/DocumentCenter/View/2229',
      );

      const wexford = findMiCountyPdfEntry('Wexford County');
      expect(wexford?.files['2026']?.url).toBe(
        'https://wexfordcounty.org/wp-content/uploads/2026/11/NOVEMBER-3-2026-OFFICIAL-RESULTS.pdf',
      );

      const oceana = findMiCountyPdfEntry('26127');
      expect(oceana?.files['2026']?.url).toBe(
        'https://oceana.mi.us/wp-content/uploads/2026/11/OFFICIAL-Statement-of-Votes-Cast-Nov-3-2026-Oceana-County.pdf',
      );

      // Verified open files exclude image-only scans like Iron County.
      const verified2026 = verifiedMiCountyFiles('2026');
      expect(verified2026.length).toBeGreaterThanOrEqual(10);
      expect(verified2026.some((item) => item.entry.slug === 'iron')).toBe(false);

      // Odd-year municipal catalog marks only Detroit official and holds the other three.
      expect(MI_ODD_YEAR_MUNICIPAL_PDFS.filter((m) => m.official).map((m) => m.place)).toEqual([
        'Detroit',
      ]);
      expect(
        MI_ODD_YEAR_MUNICIPAL_PDFS.filter((m) => !m.official).every(
          (m) => m.holdReason !== undefined,
        ),
      ).toBe(true);
    });
  });

  describe('Alpena County Dominion Statement of Votes Cast PDF fixture', () => {
    it('extracts wrapped table-header candidate columns from a synthetic PDF and verifies every total row', async () => {
      const alpenaPdf = await buildTabularSovPdf([
        [
          'Statement of Votes Cast',
          'OFFICIAL RESULTS - 2026 General Election',
          'November 3, 2026',
          'Alpena County, Michigan',
          'Local School District Board Member for Alpena Public Schools (Vote for 3)',
          '6 Year Term',
          // Two-line wrapped candidate header above numeric column anchors.
          [
            { x: 185, text: 'Reg.' },
            { x: 245, text: 'Times' },
            { x: 310, text: 'Monica' },
            { x: 395, text: 'Eric' },
            { x: 480, text: 'Sarah' },
            { x: 565, text: 'Daniel' },
            { x: 645, text: 'Write-' },
            { x: 705, text: 'Total' },
          ],
          [
            { x: 36, text: 'Precinct' },
            { x: 185, text: 'Voters' },
            { x: 245, text: 'Counted' },
            { x: 310, text: 'Dziesinski' },
            { x: 395, text: 'Lawson' },
            { x: 480, text: 'Fritz' },
            { x: 565, text: 'Goddard' },
            { x: 645, text: 'in' },
            { x: 705, text: 'Votes' },
          ],
          [
            { x: 36, text: 'Alpena City Pct 1' },
            { x: 185, text: '2,100' },
            { x: 245, text: '1,340' },
            { x: 310, text: '720' },
            { x: 395, text: '680' },
            { x: 480, text: '615' },
            { x: 565, text: '410' },
            { x: 645, text: '15' },
            { x: 705, text: '2,440' },
          ],
          [
            { x: 36, text: 'Alpena Twp Pct 1' },
            { x: 185, text: '1,850' },
            { x: 245, text: '1,210' },
            { x: 310, text: '640' },
            { x: 395, text: '590' },
            { x: 480, text: '530' },
            { x: 565, text: '380' },
            { x: 645, text: '10' },
            { x: 705, text: '2,150' },
          ],
          [
            { x: 36, text: 'Total' },
            { x: 185, text: '3,950' },
            { x: 245, text: '2,550' },
            { x: 310, text: '1,360' },
            { x: 395, text: '1,270' },
            { x: 480, text: '1,145' },
            { x: 565, text: '790' },
            { x: 645, text: '25' },
            { x: 705, text: '4,590' },
          ],
          'City of Alpena Council Member (Vote for 2)',
          [
            { x: 36, text: 'Precinct' },
            { x: 185, text: 'Times Counted' },
            { x: 310, text: 'Carol Shafto' },
            { x: 430, text: 'Michael Nowak' },
            { x: 560, text: 'Amber Hess' },
            { x: 680, text: 'Total Votes' },
          ],
          [
            { x: 36, text: 'Alpena City Pct 1' },
            { x: 185, text: '1,340' },
            { x: 310, text: '710' },
            { x: 430, text: '645' },
            { x: 560, text: '420' },
            { x: 680, text: '1,775' },
          ],
          [
            { x: 36, text: 'Alpena City Pct 2' },
            { x: 185, text: '1,120' },
            { x: 310, text: '580' },
            { x: 430, text: '535' },
            { x: 560, text: '390' },
            { x: 680, text: '1,505' },
          ],
          [
            { x: 36, text: 'Total' },
            { x: 185, text: '2,460' },
            { x: 310, text: '1,290' },
            { x: 430, text: '1,180' },
            { x: 560, text: '810' },
            { x: 680, text: '3,280' },
          ],
        ],
      ]);

      const parsed = await parseMiCountyCanvassPdf(alpenaPdf, { county: 'Alpena County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(2);

      const school = parsed.tallies.find((t) => t.contestName.includes('Alpena Public Schools'));
      expect(school).toMatchObject({
        jurisdictionText: 'Alpena County',
        magnitude: 3,
        writeInTotal: 25,
        candidates: [
          { name: 'Daniel Goddard', votes: 790, writeIn: false },
          { name: 'Eric Lawson', votes: 1270, writeIn: false },
          { name: 'Monica Dziesinski', votes: 1360, writeIn: false },
          { name: 'Sarah Fritz', votes: 1145, writeIn: false },
        ],
      });

      const city = parsed.tallies.find((t) => t.contestName.includes('City of Alpena'));
      expect(city).toMatchObject({
        jurisdictionText: 'Alpena County',
        magnitude: 2,
        writeInTotal: 0,
        candidates: [
          { name: 'Amber Hess', votes: 810, writeIn: false },
          { name: 'Carol Shafto', votes: 1290, writeIn: false },
          { name: 'Michael Nowak', votes: 1180, writeIn: false },
        ],
      });

      // Verify Michigan contest-map resolution on the parsed Alpena contests.
      const parseCtx: ParseContext = {
        state: 'MI',
        today: '2026-12-26',
        checkedAt: '2026-12-26T00:00:00.000Z',
        jurisdictions: [
          {
            key: 'census:2602370',
            kind: 'school_district',
            name: 'Alpena Public Schools',
            parentKey: null,
          },
          { key: 'census:2601740', kind: 'city', name: 'Alpena city', parentKey: null },
        ],
        districts: [],
        offices: [
          {
            slug: 'mi-alpena-schools-board',
            title: 'Alpena Public Schools Board of Education',
            districtKey: 'census:2602370',
            officeTypeId: 'school-board',
            jurisdictionKey: 'census:2602370',
            placeholder: false,
            seats: 7,
          },
          {
            slug: 'mi-alpena-city-council',
            title: 'Alpena City Council',
            districtKey: 'census:2601740',
            officeTypeId: 'city-council',
            jurisdictionKey: 'census:2601740',
            placeholder: false,
            seats: 4,
          },
        ],
        elections: [],
        tracks: [],
        officeholders: [],
      };
      const asFilingRow = (title: string): AllowedFilingRow => ({
        name: 'Candidate',
        first_name: null,
        middle_name: null,
        last_name: null,
        suffix: null,
        office_text: title,
        district_text: null,
        jurisdiction_text: 'Alpena County',
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: '2026-11-03',
        source_url: 'https://www.alpenacounty.org/DocumentCenter/View/2229',
      });
      expect(school).toBeDefined();
      expect(city).toBeDefined();
      if (school === undefined || city === undefined) return;
      expect(resolveOffice(asFilingRow(school.contestName), parseCtx)).toBe(
        'mi-alpena-schools-board',
      );
      expect(resolveOffice(asFilingRow(city.contestName), parseCtx)).toBe('mi-alpena-city-council');
    });
  });

  describe('Wexford County Dominion SOVC fixture: multi-panel races and city vote-for hold rule', () => {
    it('merges wide multi-panel SOVC tables and holds any city contest that prints no vote-for count', () => {
      const wexfordLines = [
        'Statement of Votes Cast',
        'OFFICIAL RESULTS - 2026 General Election',
        'November 3, 2026',
        'Wexford County, Michigan',
        // Wide school board contest split horizontally across two column panels
        'Board Member School District of the City of Cadillac (Vote for 3)',
        'Precinct\tReg. Voters\tTimes Counted\tTurnout %\tBrenda Nelson\tCraig Miller\tDiana Ross',
        'Cadillac City Pct 1\t2,400\t1,500\t62.50%\t620\t580\t510',
        'Clam Lake Twp Pct 1\t1,900\t1,220\t64.21%\t490\t460\t420',
        'Total\t4,300\t2,720\t63.26%\t1,110\t1,040\t930',
        'Page 2 of 8',
        'Board Member School District of the City of Cadillac (Vote for 3)',
        'Precinct\tEvan Brooks\tWrite-in\tTotal Votes',
        'Cadillac City Pct 1\t340\t12\t2,062',
        'Clam Lake Twp Pct 1\t290\t8\t1,668',
        'Total\t630\t20\t3,730',
        // City contest WITH Vote for 1 -> accepted
        'City of Manton Mayor (Vote for 1)',
        'Precinct\tTimes Counted\tPatricia White\tSteven Clark\tTotal Votes',
        'Manton City\t540\t312\t218\t530',
        'Total\t540\t312\t218\t530',
        // City contest WITHOUT Vote for N -> MUST BE HELD!
        'City of Cadillac City Council At-Large',
        'Precinct\tTimes Counted\tRobert King\tLinda Hall\tMark Foster\tTotal Votes',
        'Cadillac City Pct 1\t1,500\t740\t690\t510\t1,940',
        'Cadillac City Pct 2\t1,300\t620\t580\t440\t1,640',
        'Total\t2,800\t1,360\t1,270\t950\t3,580',
      ];

      const parsed = parseMiCountyCanvassLines(wexfordLines, { county: 'Wexford County' });
      expect(parsed.tallies.map((t) => t.contestName)).toEqual([
        'Board Member School District of the City of Cadillac',
        'City of Manton Mayor',
      ]);

      const cadillacSchools = parsed.tallies.find((t) => t.contestName.includes('School District'));
      expect(cadillacSchools).toMatchObject({
        magnitude: 3,
        writeInTotal: 20,
        candidates: [
          { name: 'Brenda Nelson', votes: 1110, writeIn: false },
          { name: 'Craig Miller', votes: 1040, writeIn: false },
          { name: 'Diana Ross', votes: 930, writeIn: false },
          { name: 'Evan Brooks', votes: 630, writeIn: false },
        ],
      });

      // City of Cadillac Council without Vote-For count MUST be withheld!
      expect(parsed.withheld).toHaveLength(1);
      expect(parsed.withheld[0]).toMatchObject({
        contestName: 'City of Cadillac City Council At-Large',
        verification: 'withheld_missing_vote_for',
      });
    });
  });

  describe('Oceana County Dominion SOVC fixture: villages, schools, and arithmetic/alignment refusal', () => {
    it('parses valid Oceana contests and withholds corrupt columns or precinct-to-total mismatches', () => {
      const oceanaLines = [
        'Statement of Votes Cast',
        'OFFICIAL RESULTS - November 3, 2026',
        'Oceana County, Michigan',
        'Sch Bd Member for Shelby Public Schools (Vote for 3)',
        'Precinct\tReg. Voters\tTimes Counted\tRuth Garcia\tJason Meyers\tKaren Vries\tWrite-in\tTotal Votes',
        'Shelby Twp Pct 1\t1,600\t980\t410\t390\t360\t14\t1,174',
        'Benona Twp Pct 1\t1,100\t720\t310\t280\t255\t6\t851',
        'Total\t2,700\t1,700\t720\t670\t615\t20\t2,025',
        'Village Trustee for Village of Shelby (Vote for 3)',
        'Precinct\tTimes Counted\tCrystal Moore\tPaul Adams\tNancy Reed\tWrite-in\tTotal Votes',
        'Shelby Village\t620\t385\t340\t315\t8\t1,048',
        'Total\t620\t385\t340\t315\t8\t1,048',
        // Corrupt mismatch: printed Total for Alice is 900, but precinct rows sum to 500!
        'Hart Public School District Board Member (Vote for 2)',
        'Precinct\tTimes Counted\tAlice Wrong\tBob Right\tTotal Votes',
        'Hart City\t800\t300\t280\t580',
        'Hart Twp\t600\t200\t220\t420',
        'Total\t1,400\t900\t500\t1,400',
        // Misaligned / dropped column in precinct row -> MUST BE WITHHELD!
        'Walkerville Public Schools Board Member (Vote for 2)',
        'Precinct\tTimes Counted\tHelen Cruz\tPeter Stone\tTotal Votes',
        'Leavitt Twp\t400\t210\t190',
        'Total\t400\t210\t190\t400',
        // Ballot question -> skipped cleanly
        'Oceana County Road Millage Renewal',
        'Precinct\tTimes Counted\tYES\tNO\tTotal Votes',
        'Hart City\t800\t490\t280\t770',
        'Total\t800\t490\t280\t770',
      ];

      const parsed = parseMiCountyCanvassLines(oceanaLines, { county: 'Oceana County' });
      expect(parsed.skippedBallotQuestions).toBe(1);
      expect(parsed.tallies.map((t) => t.contestName)).toEqual([
        'Sch Bd Member for Shelby Public Schools',
        'Village Trustee for Village of Shelby',
      ]);

      expect(parsed.withheld).toHaveLength(2);
      expect(parsed.withheld.map((w) => [w.contestName, w.verification])).toEqual([
        ['Hart Public School District Board Member', 'withheld_arithmetic_mismatch'],
        ['Walkerville Public Schools Board Member', 'withheld_arithmetic_mismatch'],
      ]);
    });
  });

  describe('Marquette County 2022-2026 ElectionStats v1 archive', () => {
    it('reads th.year data-sort dates, keeps 2022-2026 general school contests, excludes August primaries, and holds city contests without seat counts', () => {
      expect(MARQUETTE_ELECTION_ARCHIVE.archiveUrl).toBe(
        'https://electionarchive.mqtco.org/eng/contests/search/year_from:2022/year_to:2026',
      );

      // All general elections 2022-2026: August 2026 primary is excluded, Marquette city contest
      // with no seat count is held.
      const allGenerals = parseMarquetteArchiveHtml(MARQUETTE_V1_HTML);
      expect(allGenerals.tallies).toHaveLength(3);
      expect(
        allGenerals.tallies.map((t) => [t.districtText, t.magnitude, t.electionLabel]),
      ).toEqual([
        ['Gwinn Area Community Schools', 2, '2024 General'],
        ['Marquette Area Public Schools', 3, '2026 General'],
        ['Negaunee Public Schools', 1, '2022 General'],
      ]);
      expect(allGenerals.withheld).toHaveLength(1);
      expect(allGenerals.withheld[0]).toMatchObject({
        contestName: 'City Commissioner',
        districtText: 'City of Marquette',
        verification: 'withheld_missing_vote_for',
      });

      // Filtering strictly to 2026-11-03 excludes 2026-08-04 primary AND 2022/2024 generals!
      const nov2026Only = parseMarquetteArchiveHtml(MARQUETTE_V1_HTML, {
        date: '2026-11-03',
        excludePrimaries: false,
      });
      expect(nov2026Only.tallies).toHaveLength(1);
      expect(nov2026Only.tallies[0]).toMatchObject({
        contestName: 'School Board Member',
        districtText: 'Marquette Area Public Schools',
        magnitude: 3,
        writeInTotal: 62,
      });
      const firstNov2026 = nov2026Only.tallies[0];
      expect(firstNov2026).toBeDefined();
      if (firstNov2026 === undefined) return;
      expect(selectContestWinners(firstNov2026)).toEqual({
        status: 'resolved',
        seats: 3,
        winners: [
          { name: 'Kristen Halvorsen', partyText: 'Nonpartisan', votes: 6410, writeIn: false },
          { name: 'James Lindstrom', partyText: 'Nonpartisan', votes: 5980, writeIn: false },
          { name: 'Rachel Niemi', partyText: 'Nonpartisan', votes: 5420, writeIn: false },
        ],
      });
    });
  });

  describe('multi-county Michigan school district aggregation', () => {
    it('normalizes county-specific school board headings and separates full-term from partial-term seats', () => {
      expect(
        normalizeMiSchoolContestKey(
          'Local School District Board Member for Alpena Public Schools (Vote for 3)',
        ),
      ).toBe('alpena public schools|full');
      expect(normalizeMiSchoolContestKey('Alpena Public Schools Board Member 6 Year Term')).toBe(
        'alpena public schools|full',
      );
      expect(
        normalizeMiSchoolContestKey(
          'Alpena Public Schools Board Member Partial Term Ending 12/31/2028',
        ),
      ).toBe('alpena public schools|partial');
    });

    it('holds incomplete multi-county school districts and sums all participating counties before naming winners', () => {
      // Alpena Public Schools crosses Alpena County and Presque Isle County.
      // Candidate Alice leads in Alpena County alone, but Bob overtakes Alice once Presque Isle
      // County's votes are summed!
      const alpenaParsed = parseMiCountyCanvassLines(
        [
          'Statement of Votes Cast',
          'OFFICIAL RESULTS - November 3, 2026',
          'Local School District Board Member for Alpena Public Schools (Vote for 2)',
          'Precinct\tTimes Counted\tAlice Mercer\tBob Carter\tCarol Vance\tWrite-in\tTotal Votes',
          'Alpena City Pct 1\t1,200\t520\t460\t390\t8\t1,378',
          'Alpena Twp Pct 1\t1,000\t410\t380\t360\t4\t1,154',
          'Total\t2,200\t930\t840\t750\t12\t2,532',
        ],
        { county: 'Alpena County' },
      );
      const presqueIsleParsed = parseMiCountyCanvassLines(
        [
          'Statement of Votes Cast',
          'OFFICIAL RESULTS - November 3, 2026',
          'Alpena Public Schools Board Member (Vote for 2)',
          'Precinct\tTimes Counted\tAlice Mercer\tBob Carter\tCarol Vance\tWrite-in\tTotal Votes',
          'Krakow Twp\t420\t90\t220\t260\t3\t573',
          'Presque Isle Twp\t510\t110\t250\t280\t2\t642',
          'Total\t930\t200\t470\t540\t5\t1,215',
        ],
        { county: 'Presque Isle County' },
      );

      const alpenaTally = alpenaParsed.tallies[0];
      const presqueTally = presqueIsleParsed.tallies[0];
      expect(alpenaTally).toBeDefined();
      expect(presqueTally).toBeDefined();
      if (alpenaTally === undefined || presqueTally === undefined) return;
      const contestKey = normalizeMiSchoolContestKey(alpenaTally.contestName);
      expect(contestKey).toBe(normalizeMiSchoolContestKey(presqueTally.contestName));

      const agg = new MiMultiCountySchoolAggregator();
      agg.registerDistrict({
        contestKey,
        districtName: 'Alpena Public Schools',
        electionDate: '2026-11-03',
        expectedCounties: ['Alpena County', 'Presque Isle County'],
      });

      // Only Alpena reported -> MUST BE HELD pending Presque Isle County!
      agg.addCountyTally({
        electionDate: '2026-11-03',
        contestKey,
        county: 'Alpena County',
        tally: alpenaTally,
      });
      expect(agg.resolve('2026-11-03', contestKey)).toEqual({
        status: 'pending_counties',
        contestKey,
        electionDate: '2026-11-03',
        reportedCounties: ['Alpena County'],
        missingCounties: ['Presque Isle County'],
      });
      expect(agg.completedTallies()).toEqual([]);

      // Now Presque Isle reports -> combined totals: Bob 1310, Carol 1290, Alice 1130 (Alice loses!).
      agg.addCountyTally({
        electionDate: '2026-11-03',
        contestKey,
        county: 'Presque Isle County',
        tally: presqueTally,
      });
      const resolved = agg.resolve('2026-11-03', contestKey);
      expect(resolved.status).toBe('complete');
      if (resolved.status === 'complete') {
        expect(resolved.tally.writeInTotal).toBe(17);
        expect(resolved.winnerSelection).toEqual({
          status: 'resolved',
          seats: 2,
          winners: [
            { name: 'Bob Carter', partyText: null, votes: 1310, writeIn: false },
            { name: 'Carol Vance', partyText: null, votes: 1290, writeIn: false },
          ],
        });
      }
      expect(agg.completedTallies()).toHaveLength(1);
    });

    it('holds exact boundary ties instead of arbitrarily picking a winner', () => {
      const tied = selectContestWinners({
        contestName: 'Fixture School Board',
        jurisdictionText: 'Alpena County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Candidate A', partyText: null, votes: 500, writeIn: false },
          { name: 'Candidate B', partyText: null, votes: 500, writeIn: false },
        ],
        writeInTotal: 0,
      });
      expect(tied).toEqual({
        status: 'held_boundary_tie',
        seats: 1,
        winners: [],
      });
    });

    it('registers expanded Michigan county result addresses and marks election-night prints as requiring second proof', () => {
      const totalCatalogFiles = MI_COUNTY_PDF_CATALOG.reduce(
        (sum, entry) => sum + Object.keys(entry.files).length,
        0,
      );
      expect(totalCatalogFiles + MI_SUPPLEMENTAL_COUNTY_RESULT_FILES.length).toBeGreaterThanOrEqual(
        95,
      );

      // Montcalm 2024, Menominee 2024, and Mackinac 2024 MUST be marked election-night prints requiring second proof.
      for (const slug of ['montcalm', 'menominee', 'mackinac']) {
        const entry = findMiCountyPdfEntry(slug);
        const file2024 = entry?.files['2024'];
        expect(file2024, slug).toBeDefined();
        expect(file2024?.verified, slug).toBe(false);
        expect(file2024?.electionNightPrint, slug).toBe(true);
        expect(file2024?.requiresSecondProof, slug).toBe(true);
      }

      // None of the election-night prints or refused Charlevoix file may appear in verifiedMiCountyFiles().
      const allVerified = verifiedMiCountyFiles();
      expect(
        allVerified.some(
          (item) =>
            item.year === '2024' && ['montcalm', 'menominee', 'mackinac'].includes(item.entry.slug),
        ),
      ).toBe(false);
      expect(allVerified.some((item) => item.entry.slug === 'charlevoix')).toBe(false);

      // Newly added open 2026 county files include Muskegon, Bay, Chippewa, Missaukee, and Montcalm.
      expect(findMiCountyPdfEntry('muskegon')?.files['2026']?.url).toBe(
        'https://co.muskegon.mi.us/DocumentCenter/View/22403/2026-11-03_Cumulative_Results',
      );
      expect(findMiCountyPdfEntry('bay')?.files['2026']?.url).toContain('baycountymi.gov');
      expect(findMiCountyPdfEntry('chippewa')?.files['2026']?.url).toContain(
        'chippewacountymi.gov',
      );
      expect(findMiCountyPdfEntry('missaukee')?.files['2026']?.url).toContain('missaukee.org');
      expect(findMiCountyPdfEntry('montcalm')?.files['2026']?.url).toBe(
        'https://www.montcalm.us/DocumentCenter/View/6395',
      );

      // Every supplemental file uses HTTPS and covers second-proof counties including Shiawassee and Marquette.
      expect(MI_SUPPLEMENTAL_COUNTY_RESULT_FILES.length).toBeGreaterThanOrEqual(14);
      for (const file of MI_SUPPLEMENTAL_COUNTY_RESULT_FILES) {
        expect(file.url.startsWith('https://'), `${file.county} ${file.year}`).toBe(true);
      }
    });
  });

  describe('real official Michigan county SOVC PDF and Marquette archive fixtures', () => {
    it('parses the real Alpena County 2026 Dominion SOVC PDF with exact printed-total verification', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'mi-alpena-2026-sovc-excerpt.pdf'),
      );
      const parsed = await parseMiCountyCanvassPdf(bytes, { county: 'Alpena County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(3);

      const school = parsed.tallies.find((t) => t.contestName.includes('Alpena Public Schools'));
      expect(school).toMatchObject({
        jurisdictionText: 'Alpena County',
        magnitude: 4,
        writeInTotal: 157,
      });
      expect(school?.candidates).toHaveLength(8);
      expect(school?.candidates.find((c) => c.name === 'Claire Kipfmiller')?.votes).toBe(6588);
      expect(school?.candidates.find((c) => c.name === 'Kayla Ratz')?.votes).toBe(6097);

      const city = parsed.tallies.find((t) => t.contestName.includes('City of Alpena'));
      expect(city).toMatchObject({
        magnitude: 2,
        writeInTotal: 63,
        candidates: [
          { name: 'Karol L. Walchak', votes: 2612, writeIn: false },
          { name: 'Kevin Currier', votes: 2812, writeIn: false },
        ],
      });

      const village = parsed.tallies.find((t) => t.contestName.includes('Village of Hillman'));
      expect(village).toMatchObject({
        magnitude: 1,
        candidates: [{ name: 'Dave Hornbacher', votes: 1, writeIn: false }],
      });
    });

    it('parses the real Wexford County 2026 Dominion SOVC PDF with horizontal continuation panels', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'mi-wexford-2026-sovc-excerpt.pdf'),
      );
      const parsed = await parseMiCountyCanvassPdf(bytes, { county: 'Wexford County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(2);

      const cadillac = parsed.tallies.find((t) =>
        t.contestName.includes('Cadillac Area Public Schools'),
      );
      expect(cadillac).toMatchObject({
        jurisdictionText: 'Wexford County',
        magnitude: 3,
        writeInTotal: 190,
      });
      expect(cadillac?.candidates.find((c) => c.name === 'Nicole Schultz')?.votes).toBe(5345);
      expect(cadillac?.candidates.find((c) => c.name === 'Anne Engels')?.votes).toBe(5154);

      const manton = parsed.tallies.find((t) =>
        t.contestName.includes('Manton Consolidated Schools'),
      );
      expect(manton).toMatchObject({
        magnitude: 3,
        writeInTotal: 70,
      });
      expect(manton?.candidates.find((c) => c.name === 'Candy Musselman')?.votes).toBe(1503);
    });

    it('parses the real Oceana County 2026 Dominion SOVC PDF for village and school contests', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'mi-oceana-2026-sovc-excerpt.pdf'),
      );
      const parsed = await parseMiCountyCanvassPdf(bytes, { county: 'Oceana County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(2);

      const hart = parsed.tallies.find((t) => t.contestName.includes('Hart School Board'));
      expect(hart).toMatchObject({
        jurisdictionText: 'Oceana County',
        magnitude: 4,
        writeInTotal: 29,
      });
      expect(hart?.candidates).toHaveLength(7);

      const newEra = parsed.tallies.find((t) => t.contestName.includes('New Era Village'));
      expect(newEra).toMatchObject({
        magnitude: 3,
        writeInTotal: 4,
      });
      expect(newEra?.candidates).toHaveLength(3);
    });

    it('parses the real Alger County 2026 Dominion SOVC PDF for city, village, and school contests', async () => {
      const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'mi-alger-2026-sovc-excerpt.pdf'));
      const parsed = await parseMiCountyCanvassPdf(bytes, { county: 'Alger County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(5);

      expect(parsed.tallies.map((t) => [t.contestName, t.magnitude])).toEqual([
        ['Au Train-Onota Schools Board Member', 3],
        ['City of Munising City Commissioner', 1],
        ['Munising Public Schools Board Member', 3],
        ['Superior Central School District Board Member', 4],
        ['Village of Chatham Council Member', 3],
      ]);
    });

    it('parses the real Alcona County 2026 90-degree rotated 2D-grid Dominion SOVC PDF', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'mi-alcona-2026-sovc-excerpt.pdf'),
      );
      const parsed = await parseMiCountyCanvassPdf(bytes, { county: 'Alcona County' });
      expect(parsed.vendor).toBe('dominion');
      expect(parsed.certification.certified).toBe(true);
      expect(parsed.withheld).toHaveLength(0);
      expect(parsed.tallies).toHaveLength(3);

      const alconaSchools = parsed.tallies.find((t) =>
        t.contestName.includes('Alcona Community Schools'),
      );
      expect(alconaSchools).toMatchObject({
        jurisdictionText: 'Alcona County',
        magnitude: 3,
        writeInTotal: 45,
      });
      expect(alconaSchools?.candidates).toHaveLength(3);
    });

    it('parses the real Marquette County 2022-2026 ElectionStats archive HTML and excludes primaries', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'mi-marquette-archive-2022-2026-excerpt.html'),
      );
      const html = new TextDecoder('utf-8').decode(bytes);
      const all = parseMarquetteArchiveHtml(html);
      expect(all.withheld).toHaveLength(0);
      // 3 November general contests (2026, 2024, 2022); the August 2026 primary is excluded.
      expect(all.tallies).toHaveLength(3);

      const nov2026 = await miMarquetteArchiveResults.parse(bytes, '2026-11-03');
      expect(nov2026).toHaveLength(1);
      expect(nov2026[0]).toMatchObject({
        contestName: 'City Commissioner',
        districtText: 'Marquette City',
        magnitude: 3,
      });
    });

    it('registers mi-county-pdfs and mi-marquette-archive in STATE_RESULTS_SOURCES.MI with county scoping', async () => {
      const miSources = STATE_RESULTS_SOURCES.MI ?? [];
      const ids = miSources.map((s) => s.id);
      expect(ids).toContain('mi-county-pdfs');
      expect(ids).toContain('mi-marquette-archive');
      expect(miCountyPdfResults.countyScoped).toBe(true);
      expect(miMarquetteArchiveResults.countyScoped).toBe(true);

      const dates = await miCountyPdfResults.listDates({} as never);
      expect(dates).toEqual(['2022-11-08', '2024-11-05', '2025-11-04', '2026-11-03']);

      // Robots-disallowed hosts (Cheboygan, Gogebic) and scan-only PDFs (Iron, Mackinac, Tuscola)
      // are excluded from live download targets.
      const targets2026 = miCountyPdfTargetsForDate('2026-11-03');
      const slugs2026 = targets2026.map((t) => t.slug);
      expect(slugs2026).toContain('alpena');
      expect(slugs2026).toContain('wexford');
      expect(slugs2026).toContain('oceana');
      expect(slugs2026).toContain('alger');
      expect(slugs2026).toContain('jackson');
      expect(slugs2026).toContain('oscoda');
      expect(slugs2026).not.toContain('cheboygan');
      expect(slugs2026).not.toContain('gogebic');
      expect(slugs2026).not.toContain('iron');
      expect(slugs2026).not.toContain('mackinac');
      expect(slugs2026).not.toContain('tuscola');
      expect(slugs2026).not.toContain('ontonagon');

      // Cross-county bleed guard through resolveResultContest on mi-county-pdfs.
      const parseCtx: ParseContext = {
        state: 'MI',
        today: '2026-12-27',
        checkedAt: '2026-12-27T00:00:00.000Z',
        jurisdictions: [
          { key: 'census:26165', kind: 'county', name: 'Wexford County', parentKey: null },
          { key: 'census:26075', kind: 'county', name: 'Jackson County', parentKey: null },
          {
            key: 'census:2647340',
            kind: 'township',
            name: 'Liberty township',
            parentKey: 'census:26165',
          },
          {
            key: 'census:2647320',
            kind: 'township',
            name: 'Liberty township',
            parentKey: 'census:26075',
          },
        ],
        districts: [],
        offices: [
          {
            slug: 'mi-wexford-liberty-clerk',
            title: 'Liberty Township Clerk',
            districtKey: 'census:2647340',
            officeTypeId: 'city-officer',
            jurisdictionKey: 'census:2647340',
            placeholder: false,
            seats: 1,
          },
          {
            slug: 'mi-jackson-liberty-clerk',
            title: 'Liberty Township Clerk',
            districtKey: 'census:2647320',
            officeTypeId: 'city-officer',
            jurisdictionKey: 'census:2647320',
            placeholder: false,
            seats: 1,
          },
        ],
        elections: [],
        tracks: [],
        officeholders: [],
      };
      const inventory = {
        rules: [],
        units: [
          {
            key: 'census:26165',
            name: 'Wexford County',
            folded: 'wexford county',
            kind: 'county' as const,
            active: true,
            countyGeoids: ['26165'],
          },
          {
            key: 'census:26075',
            name: 'Jackson County',
            folded: 'jackson county',
            kind: 'county' as const,
            active: true,
            countyGeoids: ['26075'],
          },
          {
            key: 'census:2647340',
            name: 'Liberty township',
            folded: 'liberty township',
            kind: 'township' as const,
            active: true,
            countyGeoids: ['26165'],
          },
          {
            key: 'census:2647320',
            name: 'Liberty township',
            folded: 'liberty township',
            kind: 'township' as const,
            active: true,
            countyGeoids: ['26075'],
          },
        ],
        offices: [],
      };

      const resolvedWexford = resolveResultContest(
        'MI',
        {
          contestName: 'Liberty Township Clerk Partial Term Ending 12/01/2028',
          jurisdictionText: 'Wexford County',
          districtText: null,
          partyText: null,
          electionLabel: '2026 General Election',
          magnitude: 1,
          candidates: [
            { name: 'Amanda Kimbel-Sparks', partyText: null, votes: 270, writeIn: false },
          ],
          writeInTotal: 0,
        },
        '2026-11-03',
        'https://wexfordcounty.org/wp-content/uploads/2026/11/NOVEMBER-3-2026-OFFICIAL-RESULTS.pdf',
        parseCtx,
        miCountyPdfResults,
        inventory,
      );
      expect(resolvedWexford?.officeSlug).toBe('mi-wexford-liberty-clerk');
    });
  });

  describe('party-labeled township vote leaders, NPA preservation, and partial-term holds', () => {
    it('registers Houghton 2026 official summary in the catalog and preserves NPA distinctly from NP and write-in W', () => {
      const houghton = findMiCountyPdfEntry('houghton');
      expect(houghton?.files['2026']?.url).toBe(
        'https://www.houghtoncounty.net/docs/election_summary_11-03-26.pdf',
      );
      expect(houghton?.files['2026']?.verified).toBe(true);

      expect(splitMiCandidatePartyLabel('Jordan Avery (NPA)')).toEqual({
        name: 'Jordan Avery',
        rawPartyCode: 'NPA',
        writeIn: false,
      });
      expect(splitMiCandidatePartyLabel('Morgan Patel, NPA')).toEqual({
        name: 'Morgan Patel',
        rawPartyCode: 'NPA',
        writeIn: false,
      });
      expect(splitMiCandidatePartyLabel('Samira Vance, REP')).toEqual({
        name: 'Samira Vance',
        rawPartyCode: 'REP',
        writeIn: false,
      });
      expect(splitMiCandidatePartyLabel('Casey Rowan W')).toEqual({
        name: 'Casey Rowan',
        rawPartyCode: 'W',
        writeIn: true,
      });
    });

    it('derives Clinton-style precinct townships, skips turnout overflow pages, and handles Houghton vs Alpena write-in total modes', () => {
      const clintonLines = [
        'Registered Voters 4,200',
        'Ballots Cast 3,150',
        'Trustee',
        'Vote For 2',
        'Bath Charter Township Precinct 1',
        'Bath Charter Township Precinct 2',
        'Alice Mercer, REP       1,850',
        'Brian Holloway (NPA)    1,420',
        'Claire Morales, DEM       980',
        'Unresolved Write-Ins       15',
        'Cast Votes              4,265',
        'Supervisor',
        'Bath Charter Township Precinct 1',
        'DeWitt Charter Township Precinct 1',
        'David Park, REP           500',
        'Cast Votes                500',
      ];

      const clinton = parseMiPartyVoteLeaderLines(clintonLines, {
        county: 'Clinton County',
        electionDate: '2024-11-05',
      });
      expect(clinton.skippedOverflowPages).toBe(2);
      expect(clinton.contests).toHaveLength(1);
      expect(clinton.contests[0]).toMatchObject({
        township: 'Bath Charter Township',
        role: 'trustee',
        magnitude: 2,
        printedTotalVotes: 4265,
        totalIncludesWriteIns: true,
        verification: 'verified',
      });
      expect(
        clinton.contests[0]?.candidates.map((c) => [c.name, c.rawPartyCode, c.isLeader]),
      ).toEqual([
        ['Alice Mercer', 'REP', true],
        ['Brian Holloway', 'NPA', true],
        ['Claire Morales', 'DEM', false],
      ]);
      // Multi-township block under generic heading is held as ambiguous.
      expect(clinton.withheld).toHaveLength(1);
      expect(clinton.withheld[0]?.verification).toBe('held_ambiguous_township');

      // Houghton Portage Clerk convention: printed total excludes write-ins and write-in row repeats.
      const houghtonLines = [
        'Portage Charter Township Clerk',
        'Vote For 1',
        'Elena Vance (DEM)       1,170',
        'Write-Ins                  28',
        'Total Votes             1,170',
        'Write-Ins                  28',
      ];
      const houghton = parseMiPartyVoteLeaderLines(houghtonLines, {
        county: 'Houghton County',
        electionDate: '2024-11-05',
      });
      expect(houghton.contests).toHaveLength(1);
      expect(houghton.contests[0]).toMatchObject({
        township: 'Portage Charter Township',
        role: 'clerk',
        printedTotalVotes: 1170,
        unresolvedWriteIns: 28,
        totalIncludesWriteIns: false,
        verification: 'verified',
      });
    });

    it('holds prior trustee boards on later partial-term elections and records single-seat party shifts as winner replacements', () => {
      const regular = parseMiPartyVoteLeaderLines(
        [
          'DeWitt Charter Township Supervisor',
          'Vote For 1',
          'Alice Mercer, REP    4,100',
          'Total Votes          4,100',
          'Bath Charter Township Trustee',
          'Vote For 4',
          'Brian Holloway, REP  2,200',
          'Claire Park, REP     2,100',
          'David Solis, DEM     1,950',
          'Elena Lin, NPA       1,800',
          'Total Votes          8,050',
        ],
        { county: 'Clinton County', electionDate: '2024-11-05' },
      );

      const partial = parseMiPartyVoteLeaderLines(
        [
          'DeWitt Charter Township Supervisor - Partial Term Ending 12/01/2028',
          'Vote For 1',
          'Frank Rivera, DEM    3,900',
          'Total Votes          3,900',
          'Bath Charter Township Trustee - Partial Term Ending 12/01/2028',
          'Vote For 1',
          'Grace Patel, REP     2,050',
          'Total Votes          2,050',
        ],
        { county: 'Clinton County', electionDate: '2026-11-03' },
      );

      const reconciled = reconcileMiTownshipPartialTerms(regular.contests, partial.contests);
      const supervisor = reconciled.find((r) => r.role === 'supervisor');
      expect(supervisor).toMatchObject({
        status: 'replaced_by_partial_winner',
        partialTermEnd: '2028-12-01',
        partyChangedByReplacement: true,
      });

      const trustees = reconciled.find((r) => r.role === 'trustee');
      expect(trustees).toMatchObject({
        status: 'held_subsequent_partial_term',
        partialTermEnd: '2028-12-01',
        partyChangedByReplacement: false,
      });
      expect(trustees?.regularLeaders).toHaveLength(4);
      expect(trustees?.partialLeaders).toHaveLength(1);
    });
  });

  describe('Tuscola County elected district libraries and combined multi-county certificate slices', () => {
    it('documents both Tuscola elected district libraries with distinct January start rules', () => {
      expect(MI_TUSCOLA_ELECTED_LIBRARIES).toEqual([
        expect.objectContaining({
          censusKey: 'census:217058',
          boardSize: 7,
          termYears: 4,
          termStartRule: 'january_organizational_meeting',
          autoPromoteJan1: false,
        }),
        expect.objectContaining({
          censusKey: 'census:195492',
          boardSize: 7,
          termYears: 4,
          termStartRule: 'january_1',
          autoPromoteJan1: true,
          partialTermEnd: '2028-12-31',
        }),
      ]);
    });

    it('reconciles multi-county splits with explicit zeros, holds cross-file disagreements, and handles no-filer vs declared write-in contests', () => {
      // Explicit zero in Lapeer proves scope (not missing).
      const kingston = reconcileTuscolaCountySplits({
        contestKey: 'kingston-school-full',
        jurisdictionName: 'Kingston Community Schools',
        officeRole: 'School Board Member',
        electionDate: '2026-11-03',
        certificationDate: '2026-11-12',
        observedDate: '2026-12-30',
        filenameDate: '2026-12-28',
        isPartialTerm: false,
        partialTermEnd: null,
        voteFor: 2,
        expectedCounties: ['Tuscola', 'Lapeer'],
        candidates: [
          {
            name: 'Alice Mercer',
            writeIn: false,
            countyVotes: { Tuscola: 920, Lapeer: 0 },
            combinedVotes: 920,
          },
          {
            name: 'Brian Holloway',
            writeIn: false,
            countyVotes: { Tuscola: 845, Lapeer: 0 },
            combinedVotes: 845,
          },
        ],
        unresolvedWriteIns: 12,
        printedTotalVotes: 1777,
      });
      expect(kingston.status).toBe('verified');
      expect(kingston.partisan).toBe(false);
      expect(kingston.missingCounties).toEqual([]);
      expect(kingston.zeroVoteCounties).toEqual(['Lapeer']);
      expect(kingston.winners.map((w) => w.name)).toEqual(['Alice Mercer', 'Brian Holloway']);

      // Millington-Arbela pattern: two official files disagree even though both close internally -> HOLD!
      const libraryDisagreement = reconcileTuscolaCountySplits({
        contestKey: 'millington-arbela-library-full',
        jurisdictionName: 'Millington-Arbela District Library',
        officeRole: 'Library Board Trustee',
        electionDate: '2026-11-03',
        certificationDate: '2026-11-12',
        observedDate: '2026-12-30',
        filenameDate: null,
        isPartialTerm: false,
        partialTermEnd: null,
        voteFor: 4,
        expectedCounties: ['Tuscola'],
        candidates: [
          {
            name: 'Claire Park',
            writeIn: false,
            countyVotes: { Tuscola: 1963 },
            combinedVotes: 1963,
          },
          {
            name: 'David Solis',
            writeIn: false,
            countyVotes: { Tuscola: 1818 },
            combinedVotes: 1818,
          },
          { name: 'Elena Lin', writeIn: true, countyVotes: { Tuscola: 92 }, combinedVotes: 92 },
          { name: 'Frank Rivera', writeIn: true, countyVotes: { Tuscola: 22 }, combinedVotes: 22 },
        ],
        unresolvedWriteIns: null,
        printedTotalVotes: 3895,
        alternateOfficialTotals: {
          'Claire Park': 1963,
          'David Solis': 1817,
          'Elena Lin': 92,
          'Frank Rivera': 28,
        },
      });
      expect(libraryDisagreement.status).toBe('held_source_disagreement');
      expect(libraryDisagreement.disagreements).toEqual([
        { candidate: 'David Solis', primaryVotes: 1818, alternateVotes: 1817 },
        { candidate: 'Frank Rivera', primaryVotes: 22, alternateVotes: 28 },
      ]);
      expect(libraryDisagreement.winners).toEqual([]);

      // Reese Village President pattern: zero regular filers + 59 unresolved write-in marks -> HOLD!
      const noFilerUnresolved = reconcileTuscolaCountySplits({
        contestKey: 'reese-village-president',
        jurisdictionName: 'Village of Reese',
        officeRole: 'Village President',
        electionDate: '2026-11-03',
        certificationDate: '2026-11-12',
        observedDate: '2026-12-30',
        filenameDate: null,
        isPartialTerm: false,
        partialTermEnd: null,
        voteFor: 1,
        expectedCounties: ['Tuscola'],
        candidates: [],
        unresolvedWriteIns: 59,
        printedTotalVotes: 59,
      });
      expect(noFilerUnresolved.status).toBe('held_no_regular_filer_unresolved');
      expect(noFilerUnresolved.winners).toEqual([]);

      // Partial village trustee with zero regular filers + 1 declared named write-in -> verified!
      const declaredWriteInPartial = reconcileTuscolaCountySplits({
        contestKey: 'reese-village-trustee-partial',
        jurisdictionName: 'Village of Reese',
        officeRole: 'Village Trustee',
        electionDate: '2026-11-03',
        certificationDate: '2026-11-12',
        observedDate: '2026-12-30',
        filenameDate: null,
        isPartialTerm: true,
        partialTermEnd: '2028-11-20',
        voteFor: 1,
        expectedCounties: ['Tuscola'],
        candidates: [
          { name: 'Grace Patel', writeIn: true, countyVotes: { Tuscola: 4 }, combinedVotes: 4 },
        ],
        unresolvedWriteIns: 0,
        printedTotalVotes: 4,
      });
      expect(declaredWriteInPartial.status).toBe('verified');
      expect(declaredWriteInPartial.winners).toEqual([
        { name: 'Grace Patel', votes: 4, writeIn: true },
      ]);
    });
  });

  describe('CR-87 Montcalm November 2026 clerk URL and CR-88 unresolved write-in winner guard', () => {
    it('points Montcalm clerkUrl to November 3, 2026 Election Results while isolating 2024 warning on 2024', () => {
      const montcalm = findMiCountyPdfEntry('montcalm');
      expect(montcalm?.clerkUrl).toBe(
        'https://www.montcalm.us/957/November-3-2026-Election-Results',
      );
      expect(montcalm?.files['2024']?.verified).toBe(false);
      expect(montcalm?.files['2024']?.electionNightPrint).toBe(true);
      expect(montcalm?.files['2026']?.verified).toBe(true);
      expect(montcalm?.files['2026']?.electionNightPrint).toBeUndefined();
    });

    it('never promotes write-in or ballot winners when unresolved writeInTotal >= top or cutoff candidate votes', () => {
      // Single-seat named write-in 1 vs unresolved 79 -> HELD!
      const singleWriteIn = selectContestWinners({
        contestName: 'Village of Alpha President',
        districtText: null,
        jurisdictionText: 'Iron County',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 79,
        noBallotCandidate: true,
        candidates: [{ name: 'Alice Writein', partyText: null, votes: 1, writeIn: true }],
      });
      expect(singleWriteIn).toEqual({
        status: 'held_unresolved_write_in',
        seats: 1,
        winners: [],
      });

      // Multi-seat named write-ins (4 and 3) vs unresolved 69 -> HELD!
      const multiWriteIn = selectContestWinners({
        contestName: 'Village of Alpha Trustee',
        districtText: null,
        jurisdictionText: 'Iron County',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 2,
        writeInTotal: 69,
        noBallotCandidate: true,
        candidates: [
          { name: 'Alice Writein', partyText: null, votes: 4, writeIn: true },
          { name: 'Bob Writein', partyText: null, votes: 3, writeIn: true },
        ],
      });
      expect(multiWriteIn).toEqual({
        status: 'held_unresolved_write_in',
        seats: 2,
        winners: [],
      });

      // Regular ballot leader clearly ahead of small unresolved write-in tail -> RESOLVED!
      const clearBallot = selectContestWinners({
        contestName: 'Village of Alpha Clerk',
        districtText: null,
        jurisdictionText: 'Iron County',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 10,
        candidates: [{ name: 'Clara Ballot', partyText: null, votes: 210, writeIn: false }],
      });
      expect(clearBallot.status).toBe('resolved');
      expect(clearBallot.winners.map((w) => w.name)).toEqual(['Clara Ballot']);
    });
  });
});

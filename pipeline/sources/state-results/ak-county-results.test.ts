import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AK_COUNTY_SOURCE_ID,
  AK_LOCAL_CANVASS_SITES,
  akCountyResults,
  akLocalSiteFromStored,
  akLocalStoredFileName,
  discoverAkCertificateLinks,
  extractAkElectionDate,
  normalizeInvertedCandidateName,
  parseAkCordovaCanvassLines,
  parseAkFnsbCanvassLines,
  parseAkKodiakCanvassLines,
  parseAkLocalCanvassPdf,
  parseAkMatsuCanvassLines,
  parseAkWrangellCanvassLines,
  resolveAkCounty,
} from './ak-county-results.ts';
import type { InventoryResolveContext } from './contest.ts';
import { STATE_RESULTS_SOURCES, runStateResults } from './index.ts';
import { ResultsFormatError } from './types.ts';

async function syntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

async function syntheticTwoColumnPdf(
  leftLines: readonly string[],
  rightLines: readonly string[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let yL = 740;
  for (const line of leftLines) {
    page.drawText(line, { x: 40, y: yL, size: 9, font });
    yL -= 14;
  }
  let yR = 660;
  for (const line of rightLines) {
    page.drawText(line, { x: 340, y: yR, size: 9, font });
    yR -= 14;
  }
  return new Uint8Array(await doc.save());
}

describe('ak-county-results', () => {
  it('registers ak-county-results on AK alongside ak-doe-results and normalizes helper metadata', () => {
    expect(STATE_RESULTS_SOURCES.AK?.map((s) => s.id)).toEqual([
      'ak-doe-results',
      'ak-county-results',
    ]);
    expect(AK_LOCAL_CANVASS_SITES).toHaveLength(5);
    expect(normalizeInvertedCandidateName('BERGEY, Thomas E.')).toBe('Thomas E. Bergey');
    expect(normalizeInvertedCandidateName('LICHT Jr., Philip')).toBe('Philip Licht Jr.');
    expect(normalizeInvertedCandidateName('MCCOLLUM, Kathy')).toBe('Kathy McCollum');
    expect(
      extractAkElectionDate(
        'appointed at the Regular Meeting of September 17, 2026, for the Regular Election of October 6, 2026',
      ),
    ).toBe('2026-10-06');
    expect(extractAkElectionDate('NOVEMBER 3, 2026 REGULAR BOROUGH ELECTION')).toBe('2026-11-03');
  });

  it('parses Matanuska-Susitna Borough matrix lines with leading/trailing total self-verification and skips propositions', () => {
    const lines = [
      'MATANUSKA-SUSITNA BOROUGH',
      'NOVEMBER 3, 2026',
      'REGULAR BOROUGH ELECTION OFFICIAL RESULTS',
      'TOTAL 25-305 25-310 Election Night Early Voting FINAL TOTAL',
      '41.32% VOTER TURNOUT 30.33% 24.23% 41.32%',
      '98738 REGISTERED VOTERS 3693 1919 98738',
      'Assembly District No. 1',
      '3581 BERGEY, Thomas E. 586 345 3337 231 13 3581',
      '2464 HEUN, Michelle 354 265 2275 181 8 2464',
      '42 Write-In 6 7 40 2 0 42',
      'Assembly District No. 2',
      '2799 LICHT Jr., Philip 208 215 2523 247 29 2799',
      '1788 LINDBLOOM, Scott M. 120 130 1637 131 20 1788',
      '25 Write-In 4 2 25 0 0 25',
      'School Board District No. 3',
      '4369 MCCOLLUM, Kathy 422 320 4012 332 25 4369',
      '286 Write-In 18 19 264 22 0 286',
      'PROPOSITION A Changing School Board Terms from 3 Years to 4 Years',
      '20052 Yes 500 175 17489 2166 397 20052',
      '19655 No 565 276 17244 2032 379 19655',
    ];
    const parsed = parseAkMatsuCanvassLines(lines);
    expect(parsed.electionDate).toBe('2026-11-03');
    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.skippedBallotQuestions).toBe(1);
    expect(parsed.withheldCount).toBe(0);
    expect(parsed.tallies).toHaveLength(3);
    expect(parsed.tallies[0]).toEqual({
      contestName: 'Assembly District No. 1',
      jurisdictionText: 'Matanuska-Susitna Borough',
      districtText: null,
      partyText: null,
      electionLabel: 'Regular Borough Election',
      magnitude: 1,
      candidates: [
        { name: 'Michelle Heun', partyText: null, votes: 2464, writeIn: false },
        { name: 'Thomas E. Bergey', partyText: null, votes: 3581, writeIn: false },
      ],
      writeInTotal: 42,
    });
    expect(parsed.tallies[1]?.candidates.map((c) => c.name)).toEqual([
      'Philip Licht Jr.',
      'Scott M. Lindbloom',
    ]);
    expect(parsed.tallies[2]?.candidates.map((c) => c.name)).toEqual(['Kathy McCollum']);

    // Mismatched leading/trailing totals withhold that contest cleanly.
    const bad = parseAkMatsuCanvassLines([
      'MATANUSKA-SUSITNA BOROUGH',
      'REGULAR BOROUGH ELECTION OFFICIAL RESULTS',
      'Assembly District No. 4',
      '3816 SUMNER, Maxwell H. 423 3390 9999',
    ]);
    expect(bad.tallies).toEqual([]);
    expect(bad.withheldCount).toBe(1);
  });

  it('parses Fairbanks North Star Borough Dominion summary via county-canvass-pdf while truncating appended precinct pages', () => {
    const lines = [
      'Page: 1 of 2 10/14/2026 9:08:59 AM',
      'Regular Election',
      'Fairbanks North Star Borough',
      'October 6, 2026',
      'Certified Results 10/22/2026',
      'BOROUGH ASSEMBLY SEAT D (Vote for 1)',
      'FNSB',
      'Election Day Absentee Early Voting Question Total',
      'Times Cast 12,538 662 2,603 374 16,177 / 77,227 20.95%',
      'Undervotes 606 35 117 31 789',
      'Overvotes 1 0 1 0 2',
      'Candidate Election Day Absentee Early Voting Question Total',
      'Miguel Ramirez 6,251 270 856 165 7,542',
      'Alexis Howell 5,612 354 1,618 175 7,759',
      'Write-in 68 3 11 3 85',
      'Total Votes 11,931 627 2,485 343 15,386',
      'Page: 2 of 2 10/14/2026 9:08:59 AM',
      'SCHOOL BOARD SEAT E (Vote for 1)',
      'FNSB',
      'Candidate Election Day Absentee Early Voting Question Total',
      'Tim Doran 6,259 378 1,762 188 8,587',
      'Sally L Gant 5,597 250 739 151 6,737',
      'Write-in 65 2 7 3 77',
      'Total Votes 11,921 630 2,508 342 15,401',
      'FAIRBANKS NORTH STAR BOROUGH PROPOSITION 1 (Vote for 1)',
      'FNSB',
      'Candidate Election Day Absentee Early Voting Question Total',
      'YES 8,085 374 1,327 220 10,006',
      'NO 4,114 264 1,208 139 5,725',
      'Total Votes 12,199 638 2,535 359 15,731',
      // Appended precinct-by-precinct SOVC pages must be truncated so counts are not doubled.
      '1 BOROUGH ASSEMBLY SEAT D',
      '31-446 Aurora 210 190 400',
    ];
    const parsed = parseAkFnsbCanvassLines(lines);
    expect(parsed.electionDate).toBe('2026-10-06');
    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.skippedBallotQuestions).toBe(1);
    expect(parsed.withheldCount).toBe(0);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'BOROUGH ASSEMBLY SEAT D',
      'SCHOOL BOARD SEAT E',
    ]);
    expect(parsed.tallies[0]?.candidates).toEqual([
      { name: 'Alexis Howell', partyText: null, votes: 7759, writeIn: false },
      { name: 'Miguel Ramirez', partyText: null, votes: 7542, writeIn: false },
    ]);
    expect(parsed.tallies[0]?.writeInTotal).toBe(85);
  });

  it('parses Kodiak Island Borough certificate keeping 3-Year and 1-Year Borough Assembly separate and handling named write-ins', () => {
    const lines = [
      '1 CERTIFICATE OF THE ELECTION RESULTS',
      '3 We, the undersigned, duly appointed at the Regular Meeting of September 17, 2026, to serve',
      '4 as Canvass Board judges in the Regular Election of October 6, 2026, do hereby certify',
      '25 WHEREAS, the Canvass Board has completed the canvass of the Regular Election, and',
      '26 has presented the Certificate of Canvass as follows:',
      '28 BOROUGH ASSEMBLY',
      '29 Three Seats, Three-Year Terms',
      'Scott Arndt 632',
      'Mark Anthony G. Vizcocho 757',
      'Jeremy Williamson 602',
      'Shawn Brekke 341',
      '30 BOROUGH ASSEMBLY',
      '31 One Seat, One-Year Term',
      'Caroline Roberts 636',
      'Alexander Sweeney 668',
      '33 SCHOOL BOARD',
      '34 Two Seats, Three-Year Terms',
      'Kerry Irons 1089',
      'Duncan Fields 902',
      '36 BAY VIEW ROAD SERVICE AREA BOARD',
      '37 One Seat, Three-Year Term',
      '38 There were no candidates. The seat will be filled by Assembly appointment.',
      '42 MONASHKA BAY ROAD SERVICE AREA BOARD',
      '43 One Seat, Three-Year Term',
      'James Casey Anderson (Write-in) 1',
      'Patrick O’Donnell (Write-in) 3',
      '52 *KIBC 7.30.125 (A)(2) Write-in votes shall not be tallied',
      '58 NOW, THEREFORE, IN CONSIDERATION OF THE ABOVE FACTS, THE FOLLOWING',
    ];
    const parsed = parseAkKodiakCanvassLines(lines);
    expect(parsed.electionDate).toBe('2026-10-06');
    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.tallies.map((t) => [t.contestName, t.magnitude])).toEqual([
      ['BOROUGH ASSEMBLY (1-Year Term)', 1],
      ['BOROUGH ASSEMBLY (3-Year Term)', 3],
      ['MONASHKA BAY ROAD SERVICE AREA BOARD', 1],
      ['SCHOOL BOARD', 2],
    ]);
    const writeInRace = parsed.tallies.find((t) => t.contestName.includes('MONASHKA'));
    expect(writeInRace?.candidates).toEqual([
      { name: 'James Casey Anderson', partyText: null, votes: 1, writeIn: true },
      { name: 'Patrick O’Donnell', partyText: null, votes: 3, writeIn: true },
    ]);
  });

  it('parses City of Cordova two-column PDF cleanly without interleaving left and right tables', async () => {
    const pdf = await syntheticTwoColumnPdf(
      [
        'CERTIFICATION OF THE OFFICIAL RESULTS',
        'OF THE MARCH 3, 2026, CITY OF CORDOVA GENERAL ELECTION',
        'WHEREAS, the City of Cordova held its general election on March 3, 2026; and',
        'City Council (2 seats) Votes',
        'Lee Collins 300',
        'Kasey Kinsman 207',
        'John Renner 164',
        'Proposition 1 Approval of DEC loan',
        'Yes 343',
        'No 85',
      ],
      [
        'Hospital Services Board (1 seat) Votes',
        'Kelsey Hayden 400',
        'School Board (1 seat) Votes',
        'Malani Towle 407',
        'Total Ballots Cast:',
        '429',
      ],
    );
    const parsed = await parseAkLocalCanvassPdf(pdf, 'cordova');
    expect(parsed.electionDate).toBe('2026-03-03');
    expect(parsed.skippedBallotQuestions).toBe(1);
    expect(parsed.tallies.map((t) => [t.contestName, t.magnitude])).toEqual([
      ['City Council', 2],
      ['Hospital Services Board', 1],
      ['School Board', 1],
    ]);
    expect(parsed.tallies[0]?.candidates).toEqual([
      { name: 'John Renner', partyText: null, votes: 164, writeIn: false },
      { name: 'Kasey Kinsman', partyText: null, votes: 207, writeIn: false },
      { name: 'Lee Collins', partyText: null, votes: 300, writeIn: false },
    ]);

    // Unofficial Cordova document must be rejected.
    expect(() =>
      parseAkCordovaCanvassLines([
        'UNOFFICIAL RESULTS',
        'City Council (2 seats) Votes',
        'Lee Collins 300',
      ]),
    ).toThrow(ResultsFormatError);
  });

  it('parses Wrangell certifying resolution while fixing trailing Ill -> III and withholding OCR-corrupted contests', () => {
    const lines = [
      'CITY AND BOROUGH OF WRANGELL',
      'A RESOLUTION CERTIFYING AND DECLARING THE RESULTS OF THE REGULAR BOROUGH ELECTION HELD OCTOBER 6, 2026',
      'WHEREAS, the election Canvass Board has ascertained the vote for candidates to be as follows:',
      'BOROUGH MAYOR',
      'One ( 1 ) - Two-Year Term',
      'Patricia Gilbert',
      'Write-ins',
      'ASSEMBLY',
      'Two (2) -Three-Year Terms',
      'LaDonna Botsford 104',
      'Phillip Mach 152',
      'S.R. Privett Ill 251',
      'John A. Yeager 299',
      'SCHOOL BOARD',
      'One (1 ) -Three-Year Term',
      'John DeRuvter 95',
      'Jayme Howell .I:\\T',
      'PORT COMMISSION',
      'One ( 1 ) - Three-Year Term',
      'Mechel Lynn Meek 89',
      'Antonio Silva 333',
      'PORT COMMISSION',
      'One ( 1 ) - Unexpired 2-year Term',
      'Donald "DJ" Mcconachie Jr',
      'NOW, THEREFORE, BE IT RESOLVED BY THE ASSEMBLY OF THE CITY & BOROUGH OF WRANGELL ALASKA, THAT:',
      'SECTION 2. The following people received the greatest number of votes cast:',
      'PATRICIA GILBERT',
      'SR P-TT Ill',
      'JOHN A. YEAGER',
      'JAYME H0lh7ELL',
      'DONALD "DJ" MCCONACHIE JR.',
      'SECTION 3. The Borough Clerk is directed to prepare a Certificate of Election.',
    ];
    const parsed = parseAkWrangellCanvassLines(lines);
    expect(parsed.electionDate).toBe('2026-10-06');
    // School Board had OCR-garbled vote count `.I:\T` -> MUST be withheld!
    expect(parsed.withheldCount).toBe(1);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'ASSEMBLY',
      'BOROUGH MAYOR',
      'PORT COMMISSION (3-Year Term)',
      'PORT COMMISSION (Unexpired Term)',
    ]);
    const assembly = parsed.tallies.find((t) => t.contestName === 'ASSEMBLY');
    expect(assembly?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['John A. Yeager', 299],
      ['LaDonna Botsford', 104],
      ['Phillip Mach', 152],
      ['S.R. Privett III', 251],
    ]);
    const mayor = parsed.tallies.find((t) => t.contestName === 'BOROUGH MAYOR');
    expect(mayor?.unopposedNoVotes).toBe(true);
    expect(mayor?.candidates).toEqual([
      { name: 'Patricia Gilbert', partyText: null, votes: 0, writeIn: false, isWinner: true },
    ]);
  });

  it('discovers Cordova and Wrangell official certification PDF links while ignoring unofficial and application PDFs', () => {
    const cordovaHtml = `<html><body>
      <a href="/wp-content/uploads/2026/04/March-3-2026-Regular-Election-Council-Certification-of-Results.pdf">2026 Cert</a>
      <a href="/wp-content/uploads/2026/04/March-3-2026-Regular-City-Election-Returns-of-All-Ballots-Cast.pdf">2026 Returns</a>
      <a href="/wp-content/uploads/2026/03/March-3-2026-Unofficial-Results.pdf">Unofficial</a>
      <a href="/wp-content/uploads/2022/06/Voter-Registration-App-06-09-22.pdf">Voter App</a>
    </body></html>`;
    expect(
      discoverAkCertificateLinks(
        'cordova',
        cordovaHtml,
        'https://www.cityofcordova.net/about-cordova/election-information/',
      ),
    ).toEqual([
      {
        siteKey: 'cordova',
        date: '2026-03-03',
        url: 'https://www.cityofcordova.net/wp-content/uploads/2026/04/March-3-2026-Regular-City-Election-Returns-of-All-Ballots-Cast.pdf',
      },
    ]);

    const wrangellHtml = `<html><body>
      <a href="https://www.wrangell.com/sites/default/files/fileattachments/administration/page/3375/20261008_res_10-26-2027.pdf">Resolution 10-26-2027</a>
      <a href="https://www.wrangell.com/sites/default/files/fileattachments/administration/page/3375/application_for_ballot_fax.pdf">Ballot Application</a>
    </body></html>`;
    expect(
      discoverAkCertificateLinks(
        'wrangell',
        wrangellHtml,
        'https://www.wrangell.com/administration/borough-local-election-information',
      ),
    ).toEqual([
      {
        siteKey: 'wrangell',
        date: '2026-10-06',
        url: 'https://www.wrangell.com/sites/default/files/fileattachments/administration/page/3375/20261008_res_10-26-2027.pdf',
      },
    ]);
  });

  it('resolves Alaska local contests strictly onto reporting borough/city offices and runs end-to-end through runStateResults', async () => {
    const matsuSite = AK_LOCAL_CANVASS_SITES.find((s) => s.key === 'matanuska-susitna');
    if (matsuSite === undefined) throw new Error('missing mat-su site');
    expect(
      akLocalSiteFromStored({
        objectKey: `datasets/ak-county-results-20261103/2026-12-27/${akLocalStoredFileName(matsuSite, '2026-11-03')}`,
        url: 'https://matsugov.us/data/elections/results.pdf',
      })?.key,
    ).toBe('matanuska-susitna');

    const matsuPdf = await syntheticPdf([
      'MATANUSKA-SUSITNA BOROUGH',
      'NOVEMBER 3, 2026',
      'REGULAR BOROUGH ELECTION OFFICIAL RESULTS',
      'Assembly District No. 1',
      '3581 BERGEY, Thomas E. 586 3337 3581',
      '2464 HEUN, Michelle 354 2275 2464',
      '42 Write-In 6 40 42',
    ]);

    const jurisdictions: ContestJurisdiction[] = [
      { key: 'census:02170', kind: 'county', name: 'Matanuska-Susitna Borough', parentKey: null },
      { key: 'census:02150', kind: 'county', name: 'Kodiak Island Borough', parentKey: null },
    ];
    const offices: ContestOffice[] = [
      {
        slug: 'ak-matsu-assembly-district-1',
        title: 'Matanuska-Susitna Borough Assembly Member, District 1',
        jurisdictionKey: 'census:02170',
        districtKey: 'ak-matsu-d1',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ak-kodiak-assembly',
        title: 'Kodiak Island Borough Assembly',
        jurisdictionKey: 'census:02150',
        districtKey: 'census:02150',
        officeTypeId: 'county-commission',
        seats: 7,
        placeholder: false,
      },
    ];
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:02170',
          kind: 'county',
          name: 'Matanuska-Susitna Borough',
          folded: 'matanuska-susitna borough',
          active: true,
          countyGeoids: ['02170'],
        },
        {
          key: 'census:02150',
          kind: 'county',
          name: 'Kodiak Island Borough',
          folded: 'kodiak island borough',
          active: true,
          countyGeoids: ['02150'],
        },
      ],
      offices: [],
    };
    const parseContext: ParseContext = {
      state: 'AK',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00.000Z',
      jurisdictions,
      offices,
      districts: [],
      tracks: [],
      officeholders: [],
      elections: [
        {
          key: 'ak-matsu-assembly-district-1|2026-11-03|general|',
          officeSlug: 'ak-matsu-assembly-district-1',
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };

    // Direct resolver check: Kodiak 1-Year Term resolves as `special` so it stays distinct from 3-Year `general`.
    const kodiakShort = resolveAkCounty(
      {
        contestName: 'BOROUGH ASSEMBLY (1-Year Term)',
        jurisdictionText: 'Kodiak Island Borough',
        districtText: null,
        partyText: null,
        electionLabel: 'Regular Election',
        magnitude: 1,
        candidates: [{ name: 'Alexander Sweeney', partyText: null, votes: 668, writeIn: false }],
        writeInTotal: 0,
      },
      '2026-10-06',
      parseContext,
      akCountyResults,
      inventory,
    );
    expect(kodiakShort).toEqual({
      officeSlug: 'ak-kodiak-assembly',
      kind: 'special',
      party: null,
      electionKey: null,
    });

    // End-to-end runStateResults fetch + parse + placement for Matanuska-Susitna Borough.
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch() {
        return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
      },
      async download(req, key) {
        if (req.url === 'https://matsugov.us/data/elections/results.pdf') {
          await bucket.putBytes(key, matsuPdf, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            bytes: matsuPdf.byteLength,
            sha256: 'c'.repeat(64),
            etag: '"matsu-2026"',
            lastModified: null,
            cacheKey: key,
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
      stream() {
        return Promise.reject(new Error('unexpected stream'));
      },
    };
    const env: PipelineEnv = Object.freeze({
      DATA_BUCKET: 'fixture',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture',
      DATA_SECRET_ACCESS_KEY: 'fixture',
      S3_FORCE_PATH_STYLE: true,
      LOG_LEVEL: 'error',
      PIPELINE_RUN_ID: 'fixture-run',
      FEC_API_KEY: null,
      PIPELINE_SCRATCH_URL: null,
      ANTHROPIC_API_KEY: null,
      AI_BUDGET_USD: null,
      AI_LABELS_BUDGET_USD: null,
      isCi: false,
    });
    const ctx = createRunContext({
      env,
      now: new Date('2026-12-27T18:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    const outcome = await runStateResults(ctx, 'AK', {
      parseContext,
      certificationByElectionKey: new Map([
        ['ak-matsu-assembly-district-1|2026-11-03|general|', '2026-11-17'],
      ]),
      inventory,
      sources: [akCountyResults],
    });

    expect(AK_COUNTY_SOURCE_ID).toBe('ak-county-results');
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]).toMatchObject({
      office_key: 'ak-matsu-assembly-district-1',
      election_date: '2026-11-03',
      kind: 'general',
      certified: true,
      total_votes: 6087,
      candidates: [
        { name: 'Thomas E. Bergey', party: null, votes: 3581, winner: true },
        { name: 'Michelle Heun', party: null, votes: 2464, winner: false },
      ],
    });
  });
});

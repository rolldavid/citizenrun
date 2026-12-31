import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import {
  NY_COUNTY_BOE_SOURCES,
  OSWEGO_RESULTS_INDEX_URL,
  SCHOHARIE_RESULTS_INDEX_URL,
  SENECA_RESULTS_INDEX_URL,
  formatNyCandidateName,
  nyOswegoResults,
  nySchoharieResults,
  nySenecaResults,
  parseContestOverviewHtml,
  parseOswegoElectionBook,
  parseOswegoResultsLinks,
  parseSchoharieResults,
  parseSchoharieResultsLinks,
  parseSenecaResults,
  parseSenecaResultsLinks,
  parseSenecaSubpagePdfLink,
} from './ny-oswego-schoharie-seneca.ts';
import { ResultsFormatError } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ny-oswego-schoharie-seneca');

describe('NY Oswego, Schoharie, and Seneca official county BOE results', () => {
  it('registers all three counties as county-scoped NY export sources under their own BOE IDs', () => {
    expect(NY_COUNTY_BOE_SOURCES.map((s) => s.id)).toEqual([
      'ny-oswego-results',
      'ny-schoharie-results',
      'ny-seneca-results',
    ]);
    for (const source of NY_COUNTY_BOE_SOURCES) {
      expect(source).toMatchObject({
        state: 'NY',
        status: 'export',
        resolver: 'inventory',
        countyScoped: true,
      });
    }
  });

  it('formats ALL-CAPS NY candidate names cleanly while preserving initials and suffixes', () => {
    expect(formatNyCandidateName('TIMOTHY PLUNKETT')).toBe('Timothy Plunkett');
    expect(formatNyCandidateName('JOHN M. PERKINS III')).toBe('John M. Perkins III');
    expect(formatNyCandidateName('JAMES MCCLUSKY')).toBe('James McClusky');
    expect(formatNyCandidateName('HOWARD L. ALLEN JR.')).toBe('Howard L. Allen Jr.');
    expect(formatNyCandidateName('MJ Persing, Jr.')).toBe('MJ Persing, Jr.');
  });

  describe('official index link extractors', () => {
    it('extracts official Oswego General Election PDFs and rejects unofficial/primary/Excel links', () => {
      const html = `<html><body>
        <a href="https://www.oswegocountyny.gov/2026 GE Election Book.pdf?t=1">2026 General Election Official Results (PDF)</a>
        <a href="https://www.oswegocountyny.gov/Official GE26 Results by ED.xls?t=1">2026 General Election Official Results (Excel)</a>
        <a href="https://www.oswegocountyny.gov/GE25 Election Book.pdf?t=1">2025 General Election Official Results (PDF)</a>
        <a href="https://www.oswegocountyny.gov/Unofficial GE26.pdf">2026 General Election Unofficial Results (PDF)</a>
        <a href="https://www.oswegocountyny.gov/Official Results PE26.pdf">2026 Primary Election Official Results (PDF)</a>
        <a href="https://example.org/2026 GE Election Book.pdf">2026 General Election Official Results (PDF)</a>
      </body></html>`;
      const links = parseOswegoResultsLinks(html, OSWEGO_RESULTS_INDEX_URL);
      expect([...links.entries()]).toEqual([
        ['2026-11-03', 'https://www.oswegocountyny.gov/2026%20GE%20Election%20Book.pdf?t=1'],
        ['2025-11-04', 'https://www.oswegocountyny.gov/GE25%20Election%20Book.pdf?t=1'],
      ]);
    });

    it('extracts official Schoharie General Election links and prefers Contest Overview HTML', () => {
      const html = `<html><body>
        <a href="https://www.schohariecounty-ny.gov/Documents/Departments/Board of Elections/2026 Election Documents/Contest Overview Data_OfficialGE26.HTML?t=1">November General Election - Official Results</a>
        <a href="https://www.schohariecounty-ny.gov/Documents/Departments/Board of Elections/2025 Election Docs/Contest Overview Data_Official.HTML?t=2">2025 General Election Official Results</a>
        <a href="https://www.schohariecounty-ny.gov/Documents/Departments/Board of Elections/2026 Election Documents/Contest Overview Data_Official.HTML?t=3">2026 June Primary Election Official Results</a>
        <a href="https://www.schohariecounty-ny.gov/Documents/Departments/Board of Elections/2026 Election Documents/UnofficialGE26.HTML">2026 General Election Unofficial Results</a>
      </body></html>`;
      const links = parseSchoharieResultsLinks(html, SCHOHARIE_RESULTS_INDEX_URL);
      expect([...links.entries()]).toEqual([
        [
          '2026-11-03',
          'https://www.schohariecounty-ny.gov/Documents/Departments/Board%20of%20Elections/2026%20Election%20Documents/Contest%20Overview%20Data_OfficialGE26.HTML?t=1',
        ],
        [
          '2025-11-04',
          'https://www.schohariecounty-ny.gov/Documents/Departments/Board%20of%20Elections/2025%20Election%20Docs/Contest%20Overview%20Data_Official.HTML?t=2',
        ],
      ]);
    });

    it('extracts official Seneca General Election subpages and Contest Overview PDF links', () => {
      const indexHtml = `<html><body>
        <a href="/466/2026-General-Official-Election-Results">2026 General Official Election Results</a>
        <a href="/166/2025-General-Official-Election-Results">2025 General Official Election Results</a>
        <a href="/167/2025-Primary-Election-Results">2025 Primary Election Results</a>
        <a href="/168/2025-Waterloo-Village-Official-Election-">2025 Waterloo Village Official Election Results</a>
        <a href="/169/2024-Primary-Election-Unofficial-Results">2024 Primary Election Unofficial Results</a>
      </body></html>`;
      const links = parseSenecaResultsLinks(indexHtml, SENECA_RESULTS_INDEX_URL);
      expect([...links.entries()]).toEqual([
        ['2026-11-03', 'https://www.senecacountyny.gov/466/2026-General-Official-Election-Results'],
        ['2025-11-04', 'https://www.senecacountyny.gov/166/2025-General-Official-Election-Results'],
      ]);

      const subpage2026 = `<html><body>
        <a href="/DocumentCenter/View/1672/SENECA-GE2026-Contest-Overview-Data">SENECA GE2026 Contest Overview Data</a>
        <a href="/DocumentCenter/View/1675/SENECA-GE2026-NYS-ALL-Subtotals-by-DISTRICT">SENECA GE2026 NYS ALL Subtotals by DISTRICT</a>
      </body></html>`;
      expect(
        parseSenecaSubpagePdfLink(
          subpage2026,
          'https://www.senecacountyny.gov/466/2026-General-Official-Election-Results',
          2026,
        ),
      ).toBe(
        'https://www.senecacountyny.gov/DocumentCenter/View/1672/SENECA-GE2026-Contest-Overview-Data',
      );

      const subpage2025 = `<html><body><table><tr><td>Contest Overview Data</td></tr></table></body></html>`;
      expect(
        parseSenecaSubpagePdfLink(
          subpage2025,
          'https://www.senecacountyny.gov/166/2025-General-Official-Election-Results',
          2025,
        ),
      ).toBeNull();
    });
  });

  describe('real saved county BOE fixtures', () => {
    it('parses Oswego County 2026 official Election Book PDF excerpt with fusion and Vote-For', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'oswego-2026-official-excerpt.pdf'),
      );
      const parsed = await parseOswegoElectionBook(bytes, '2026-11-03');
      expect(parsed.official).toBe(true);
      expect(parsed.tallies).toHaveLength(9);

      // Fuses Timothy Plunkett (REP 320 + CON 99 = 419) against independent-line Andrew Hinman (192).
      const ward6 = parsed.tallies.find(
        (t) => t.contestName === 'OSWEGO CITY COUNCILOR WARD 6 (1 YR FILL VAC)',
      );
      expect(ward6).toMatchObject({
        jurisdictionText: 'Oswego County',
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 12,
        candidates: [
          { name: 'Andrew Hinman', partyText: null, votes: 192, writeIn: false },
          { name: 'Timothy Plunkett', partyText: 'REP', votes: 419, writeIn: false },
        ],
      });

      // Multi-seat Vote For 2 village trustee contest.
      const pulaski2 = parsed.tallies.find((t) => t.contestName === 'VILLAGE OF PULASKI TRUSTEE');
      expect(pulaski2).toMatchObject({
        jurisdictionText: 'Oswego County',
        magnitude: 2,
        writeInTotal: 16,
        candidates: [
          { name: 'Melissa Wadkinson', partyText: 'REP', votes: 525, writeIn: false },
          { name: 'Patti Kingsley', partyText: 'REP', votes: 542, writeIn: false },
        ],
      });

      // Separate 1-year vacancy contest on same ballot.
      const pulaskiVac = parsed.tallies.find(
        (t) => t.contestName === 'VILLAGE OF PULASKI TRUSTEE (1 YR FILL VACANCY)',
      );
      expect(pulaskiVac).toBeDefined();
      expect(pulaskiVac?.magnitude).toBe(1);

      // Write-in-only contest keeps magnitude and writeInTotal without fabricating a winner.
      const amboyVac = parsed.tallies.find(
        (t) => t.contestName === 'AMBOY TOWN COUNCIL MEMBER (1-YR. FILL VACANY)',
      );
      expect(amboyVac).toMatchObject({
        magnitude: 1,
        candidates: [],
        writeInTotal: 47,
      });

      // Multi-seat Town Justice Vote For 2.
      const volneyJustice = parsed.tallies.find((t) => t.contestName === 'VOLNEY TOWN JUSTICE');
      expect(volneyJustice?.magnitude).toBe(2);
    });

    it('parses Oswego County 2025 official Election Book PDF excerpt including Columns Continued and skips Proposition #1', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'oswego-2025-official-excerpt.pdf'),
      );
      const parsed = await parseOswegoElectionBook(bytes, '2025-11-04');
      expect(parsed.official).toBe(true);
      // 8 office contests (9 Summary pages minus 1 continuation merge minus 1 Proposition #1 skipped).
      expect(parsed.tallies).toHaveLength(7);
      expect(parsed.tallies.some((t) => /PROPOSITION/iu.test(t.contestName))).toBe(false);

      // 2-page Columns Continued race fused across DEM + WFP and REP + CON lines.
      const sc5 = parsed.tallies.find(
        (t) => t.contestName === 'STATE SUPREME COURT JUSTICE 5TH JUDICIAL',
      );
      expect(sc5?.magnitude).toBe(4);
      expect(sc5?.writeInTotal).toBe(17);
      const kilmartin = sc5?.candidates.find((c) => c.name === 'Patrick Kilmartin');
      // 7,044 (REP) + 1,420 (CON) = 8,464.
      expect(kilmartin).toMatchObject({ name: 'Patrick Kilmartin', partyText: 'REP', votes: 8464 });

      // Both full-term (Vote for 2) and 2Y FV (Vote for 1) council contests present for Hannibal.
      const hannibalFull = parsed.tallies.find(
        (t) => t.contestName === 'HANNIBAL TOWN COUNCIL MEMBER',
      );
      const hannibalVac = parsed.tallies.find(
        (t) => t.contestName === 'HANNIBAL TOWN COUNCIL MEMBER (2Y FV)',
      );
      expect(hannibalFull?.magnitude).toBe(2);
      expect(hannibalVac?.magnitude).toBe(1);
    });

    it('parses Schoharie County 2026 official HTML excerpt without double-counting party lines or post-Total write-ins', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'schoharie-2026-official-excerpt.html'),
      );
      const parsed = await parseSchoharieResults(bytes, '2026-11-03');
      expect(parsed.official).toBe(true);
      // 10 contests minus 1 skipped Proposal = 9 office contests.
      expect(parsed.tallies).toHaveLength(9);
      expect(parsed.tallies.some((t) => /Proposal/iu.test(t.contestName))).toBe(false);

      const gov = parsed.tallies.find((t) => t.contestName === 'Governor and Lieutenant Governor');
      expect(gov).toMatchObject({
        jurisdictionText: 'Schoharie County',
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 34,
        candidates: [
          { name: 'Bruce A. Blakeman', partyText: 'REP', votes: 8139, writeIn: false },
          { name: 'Kathy C. Hochul', partyText: 'DEM', votes: 4630, writeIn: false },
        ],
      });

      const cobleskill2 = parsed.tallies.find(
        (t) => t.contestName === 'Village Trustee - Village Cobleskill',
      );
      expect(cobleskill2?.magnitude).toBe(2);

      const cobleskillUnexp = parsed.tallies.find(
        (t) => t.contestName === 'Village Trustee (Unexpired Term) - Village Cobleskill',
      );
      expect(cobleskillUnexp?.magnitude).toBe(1);

      // Write-in-only race with initial-only post-Total write-ins keeps empty ballot candidates.
      const carlisleJustice = parsed.tallies.find(
        (t) => t.contestName === 'Town Justice - Town of Carlisle',
      );
      expect(carlisleJustice?.candidates).toEqual([]);
      expect(carlisleJustice?.writeInTotal).toBeGreaterThan(0);
    });

    it('parses Schoharie County 2025 official HTML excerpt and enriches unitless headings from Precincts reported', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'schoharie-2025-official-excerpt.html'),
      );
      const parsed = await parseSchoharieResults(bytes, '2025-11-04');
      expect(parsed.official).toBe(true);
      // 7 contests minus 1 skipped Proposal = 6 office contests.
      expect(parsed.tallies).toHaveLength(6);

      expect(parsed.tallies.some((t) => t.contestName === 'Collector - Town of Conesville')).toBe(
        true,
      );
      expect(
        parsed.tallies.some(
          (t) => t.contestName === 'Council Member (To Fill Vacancy) - Town of Fulton',
        ),
      ).toBe(true);
      expect(
        parsed.tallies.some(
          (t) => t.contestName === 'Village Trustee (Unexpired Term) - Village Sharon Springs',
        ),
      ).toBe(true);
    });

    it('parses Seneca County 2026 official Contest Overview Data PDF completely (21 office contests, 0 arithmetic mismatches)', async () => {
      const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'seneca-2026-official.pdf'));
      const parsed = await parseSenecaResults(bytes, '2026-11-03');
      expect(parsed.official).toBe(true);
      expect(parsed.tallies).toHaveLength(21);
      expect(parsed.tallies.some((t) => /Proposal/iu.test(t.contestName))).toBe(false);

      const sheriff = parsed.tallies.find((t) => t.contestName === 'Sheriff');
      expect(sheriff).toMatchObject({
        jurisdictionText: 'Seneca County',
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 8,
        candidates: [
          { name: 'Kristin Fleming', partyText: 'DEM', votes: 5698, writeIn: false },
          { name: 'Michael Passalacqua', partyText: 'REP', votes: 6099, writeIn: false },
        ],
      });

      const sfSup = parsed.tallies.find(
        (t) => t.contestName === 'County Supervisor - Town of Seneca Falls',
      );
      expect(sfSup).toMatchObject({
        magnitude: 2,
        writeInTotal: 2,
      });
      const sfSorted = [...(sfSup?.candidates ?? [])].sort((a, b) => b.votes - a.votes);
      expect(sfSorted.slice(0, 2).map((c) => [c.name, c.partyText, c.votes])).toEqual([
        ['Paul Kronenwetter', 'REP', 1635],
        ['Jennifer Wick', 'DEM', 1605],
      ]);

      const fayetteClerk = parsed.tallies.find(
        (t) => t.contestName === 'Town Clerk (To Fill Vacancy) (1 Year Term) - Town of Fayette',
      );
      expect(fayetteClerk).toMatchObject({
        magnitude: 1,
        candidates: [{ name: 'Morgan Surine', partyText: 'REP', votes: 1178, writeIn: false }],
      });
    });

    it('parses Seneca County 2025 embedded official HTML excerpt and enriches Waterloo unitless contests', async () => {
      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'seneca-2025-official-excerpt.html'),
      );
      const parsed = await parseSenecaResults(bytes, '2025-11-04');
      expect(parsed.official).toBe(true);
      // 9 contests minus 1 skipped Proposal = 8 office contests.
      expect(parsed.tallies).toHaveLength(8);

      const treasurer = parsed.tallies.find((t) => t.contestName === 'County Treasurer');
      expect(treasurer).toMatchObject({
        jurisdictionText: 'Seneca County',
        electionLabel: '2025 General Election',
        magnitude: 1,
        writeInTotal: 49,
        candidates: [{ name: 'Les Marquart', partyText: 'REP', votes: 4774, writeIn: false }],
      });

      const waterlooVac = parsed.tallies.find(
        (t) => t.contestName === 'Town Council (To Fill Vacancy) (2-Year Term) - Town of Waterloo',
      );
      expect(waterlooVac?.magnitude).toBe(1);
      expect(parsed.tallies.some((t) => t.contestName === 'Tax Collector - Town of Waterloo')).toBe(
        true,
      );
    });
  });

  describe('certification and arithmetic guards', () => {
    it('rejects unofficial, preliminary, or unmarked Contest Overview HTML reports', () => {
      const unofficial = Buffer.from(
        `<html><body>
          <table><tr><td>Contest Overview Data</td></tr><tr><td>2026 General Election</td></tr><tr><td>UNOFFICIAL RESULTS</td></tr></table>
          <h2 class="contest">Sheriff (Vote for 1)</h2>
          <table><tr><td>Jane Doe (REP)</td><td>100</td></tr><tr><td>Total</td><td>100</td></tr></table>
        </body></html>`,
      );
      expect(() =>
        parseContestOverviewHtml(unofficial, 'Schoharie County', 'ny-schoharie-results'),
      ).toThrow(ResultsFormatError);

      const unmarked = Buffer.from(
        `<html><body>
          <table><tr><td>Contest Overview Data</td></tr><tr><td>2026 General Election</td></tr></table>
          <h2 class="contest">Sheriff (Vote for 1)</h2>
          <table><tr><td>Jane Doe (REP)</td><td>100</td></tr><tr><td>Total</td><td>100</td></tr></table>
        </body></html>`,
      );
      expect(() =>
        parseContestOverviewHtml(unmarked, 'Schoharie County', 'ny-schoharie-results'),
      ).toThrow(ResultsFormatError);
    });

    it('rejects Contest Overview reports with arithmetic mismatches against printed Total', () => {
      const mismatched = Buffer.from(
        `<html><body>
          <table><tr><td>Contest Overview Data</td></tr><tr><td>2026 General Election</td></tr><tr><td>Official</td></tr></table>
          <h2 class="contest">Sheriff (Vote for 1)</h2>
          <table>
            <tr><td>Jane Doe (REP)</td><td>100</td><td>50.0%</td></tr>
            <tr><td>John Roe (DEM)</td><td>90</td><td>45.0%</td></tr>
            <tr><td>Write-in</td><td>5</td><td>2.5%</td></tr>
            <tr class="total"><td>Total</td><td>250</td><td>100.0%</td></tr>
          </table>
        </body></html>`,
      );
      expect(() =>
        parseContestOverviewHtml(mismatched, 'Schoharie County', 'ny-schoharie-results'),
      ).toThrow(ResultsFormatError);
    });

    it('rejects non-PDF bytes and mismatched election years cleanly', async () => {
      await expect(parseOswegoElectionBook(Buffer.from('not a pdf'), '2026-11-03')).rejects.toThrow(
        ResultsFormatError,
      );

      const { bytes } = await readSavedSample(
        join(FIXTURES_DIR, 'oswego-2026-official-excerpt.pdf'),
      );
      await expect(parseOswegoElectionBook(bytes, '2025-11-04')).rejects.toThrow(
        ResultsFormatError,
      );
    });
  });

  describe('county-scoped NY contest resolution via resolveResultContest', () => {
    const parse: ParseContext = {
      state: 'NY',
      today: '2026-12-27',
      checkedAt: '2026-12-27T12:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
      jurisdictions: [
        { key: 'state:NY', kind: 'state', name: 'New York', parentKey: null },
        { key: 'census:360750', kind: 'county', name: 'Oswego County', parentKey: null },
        { key: 'census:360950', kind: 'county', name: 'Schoharie County', parentKey: null },
        { key: 'census:360990', kind: 'county', name: 'Seneca County', parentKey: null },
        { key: 'census:3655574', kind: 'city', name: 'Oswego city', parentKey: 'census:360750' },
        {
          key: 'census:3660015',
          kind: 'city',
          name: 'Pulaski village',
          parentKey: 'census:360750',
        },
        {
          key: 'census:36095001',
          kind: 'township',
          name: 'Blenheim town',
          parentKey: 'census:360950',
        },
        {
          key: 'census:36099001',
          kind: 'township',
          name: 'Fayette town',
          parentKey: 'census:360990',
        },
      ],
      offices: [
        {
          slug: 'ny-governor',
          title: 'Governor of New York',
          jurisdictionKey: 'state:NY',
          districtKey: 'state:NY',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-oswego-county-legislature-district-1',
          title: 'Oswego County Legislature, District 1',
          jurisdictionKey: 'census:360750',
          districtKey: 'parent_fallback:census:360750:district-1',
          officeTypeId: 'county-commission',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-oswego-city-council',
          title: 'Oswego city Council',
          jurisdictionKey: 'census:3655574',
          districtKey: 'census:3655574',
          officeTypeId: 'city-council',
          seats: 7,
          placeholder: false,
        },
        {
          slug: 'ny-pulaski-village-trustee',
          title: 'Pulaski village Trustee',
          jurisdictionKey: 'census:3660015',
          districtKey: 'census:3660015',
          officeTypeId: 'city-council',
          seats: 4,
          placeholder: false,
        },
        {
          slug: 'ny-blenheim-town-supervisor',
          title: 'Blenheim town Supervisor',
          jurisdictionKey: 'census:36095001',
          districtKey: 'census:36095001',
          officeTypeId: 'township-board',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-fayette-town-clerk',
          title: 'Fayette town Clerk',
          jurisdictionKey: 'census:36099001',
          districtKey: 'census:36099001',
          officeTypeId: 'township-officer',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };

    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:360750',
          name: 'Oswego County',
          folded: 'oswego county',
          kind: 'county',
          active: true,
          countyGeoids: ['36075'],
        },
        {
          key: 'census:360950',
          name: 'Schoharie County',
          folded: 'schoharie county',
          kind: 'county',
          active: true,
          countyGeoids: ['36095'],
        },
        {
          key: 'census:360990',
          name: 'Seneca County',
          folded: 'seneca county',
          kind: 'county',
          active: true,
          countyGeoids: ['36099'],
        },
        {
          key: 'census:3655574',
          name: 'Oswego city',
          folded: 'oswego city',
          kind: 'city',
          active: true,
          countyGeoids: ['36075'],
        },
        {
          key: 'census:3660015',
          name: 'Pulaski village',
          folded: 'pulaski village',
          kind: 'city',
          active: true,
          countyGeoids: ['36075'],
        },
        {
          key: 'census:36095001',
          name: 'Blenheim town',
          folded: 'blenheim town',
          kind: 'township',
          active: true,
          countyGeoids: ['36095'],
        },
        {
          key: 'census:36099001',
          name: 'Fayette town',
          folded: 'fayette town',
          kind: 'township',
          active: true,
          countyGeoids: ['36099'],
        },
      ],
      offices: [],
    };

    it('resolves wholly contained local contests, separates vacancy kinds, and blocks statewide or out-of-county offices', async () => {
      const mustFind = <T extends { readonly contestName: string }>(
        list: readonly T[],
        name: string,
      ): T => {
        const found = list.find((t) => t.contestName === name);
        if (found === undefined) throw new Error(`missing tally: ${name}`);
        return found;
      };

      const oswegoBytes = (
        await readSavedSample(join(FIXTURES_DIR, 'oswego-2026-official-excerpt.pdf'))
      ).bytes;
      const oswegoTallies = (await parseOswegoElectionBook(oswegoBytes, '2026-11-03')).tallies;

      // Statewide Governor must NEVER be placed from a single county's partial returns.
      const govTally = mustFind(oswegoTallies, 'GOVERNOR / LIEUTENANT GOVERNOR');
      expect(
        resolveResultContest(
          'NY',
          govTally,
          '2026-11-03',
          'https://www.oswegocountyny.gov/2026%20GE%20Election%20Book.pdf',
          parse,
          nyOswegoResults,
          inventory,
        ),
      ).toBeNull();

      // Oswego Legislative District 1 resolves as general.
      const ld1 = mustFind(oswegoTallies, 'LEGISLATIVE DISTRICT 1');
      expect(
        resolveResultContest(
          'NY',
          ld1,
          '2026-11-03',
          'https://www.oswegocountyny.gov/2026%20GE%20Election%20Book.pdf',
          parse,
          nyOswegoResults,
          inventory,
        ),
      ).toMatchObject({
        officeSlug: 'ny-oswego-county-legislature-district-1',
        kind: 'general',
        party: null,
      });

      // Pulaski regular (Vote for 2) -> general; Pulaski 1-yr fill vacancy -> special (no key collision!).
      const pulaskiFull = mustFind(oswegoTallies, 'VILLAGE OF PULASKI TRUSTEE');
      const pulaskiVac = mustFind(oswegoTallies, 'VILLAGE OF PULASKI TRUSTEE (1 YR FILL VACANCY)');
      expect(
        resolveResultContest(
          'NY',
          pulaskiFull,
          '2026-11-03',
          'https://www.oswegocountyny.gov/2026%20GE%20Election%20Book.pdf',
          parse,
          nyOswegoResults,
          inventory,
        ),
      ).toMatchObject({ officeSlug: 'ny-pulaski-village-trustee', kind: 'general' });
      expect(
        resolveResultContest(
          'NY',
          pulaskiVac,
          '2026-11-03',
          'https://www.oswegocountyny.gov/2026%20GE%20Election%20Book.pdf',
          parse,
          nyOswegoResults,
          inventory,
        ),
      ).toMatchObject({ officeSlug: 'ny-pulaski-village-trustee', kind: 'special' });

      // Schoharie Blenheim town supervisor resolves under Schoharie, rejected if reported by Oswego.
      const schoharieBytes = (
        await readSavedSample(join(FIXTURES_DIR, 'schoharie-2026-official-excerpt.html'))
      ).bytes;
      const schoharieTallies = (await parseSchoharieResults(schoharieBytes, '2026-11-03')).tallies;
      const blenheim = mustFind(schoharieTallies, 'Supervisor - Town of Blenheim');
      expect(
        resolveResultContest(
          'NY',
          blenheim,
          '2026-11-03',
          SCHOHARIE_RESULTS_INDEX_URL,
          parse,
          nySchoharieResults,
          inventory,
        ),
      ).toMatchObject({ officeSlug: 'ny-blenheim-town-supervisor', kind: 'general' });
      expect(
        resolveResultContest(
          'NY',
          { ...blenheim, jurisdictionText: 'Oswego County' },
          '2026-11-03',
          OSWEGO_RESULTS_INDEX_URL,
          parse,
          nyOswegoResults,
          inventory,
        ),
      ).toBeNull();

      // Seneca Fayette Town Clerk (To Fill Vacancy) resolves as special.
      const senecaBytes = (await readSavedSample(join(FIXTURES_DIR, 'seneca-2026-official.pdf')))
        .bytes;
      const senecaTallies = (await parseSenecaResults(senecaBytes, '2026-11-03')).tallies;
      const fayetteClerk = mustFind(
        senecaTallies,
        'Town Clerk (To Fill Vacancy) (1 Year Term) - Town of Fayette',
      );
      expect(
        resolveResultContest(
          'NY',
          fayetteClerk,
          '2026-11-03',
          SENECA_RESULTS_INDEX_URL,
          parse,
          nySenecaResults,
          inventory,
        ),
      ).toMatchObject({ officeSlug: 'ny-fayette-town-clerk', kind: 'special' });
    });
  });
});

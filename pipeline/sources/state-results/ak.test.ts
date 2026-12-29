import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { akParseContext } from '../../filings/adapters/ak-elections/__fixtures__/zz-parse-context.fixtures.ts';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { contestRow, kindFromSource, resolveResultContest } from './contest.ts';
import { akListHeading, resolveOffice, senateClassOfYear } from './contest-maps/ak.ts';
import {
  AK_CERTIFIED_LABEL,
  AK_REAA_CERTIFIED_LABEL,
  AK_RESULTS_URL,
  SOURCE,
  SOURCE_IDS,
  akElectionPageUrl,
  akElections,
  akPrecinctExport,
  akResults,
  isAkReaaSummaryPdf,
  parseAkExport,
} from './ak.ts';
import { decodeText } from './read.ts';
import { carriesCertifiedLabel } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/ak');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('ak-doe-results parse', () => {
  it('reads a ranked-choice general: majority winners kept, contests going to rounds left out', async () => {
    const { bytes } = await sample('24GENR-ENRbyPrecinct.csv');
    const list = await akResults.parse(bytes, '2024-11-05');
    // House District 6 (Vance 5,360 of 11,682 ballots less under- and overvotes) went to
    // further rounds; the retention of District Court Judge Pickrell is no contest.
    expect(list.map((t) => t.contestName)).toEqual(['House District 1', 'Senate District B']);
    // Hand-checked: every precinct's row summed; Bynum's 4,243 is more than half of 8,386.
    const house = find(list, 'House District 1');
    expect(house).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      writeInTotal: 0,
    });
    expect(votes(house)).toEqual([
      ['Bynum, Jeremy T.', 'REP', 4243],
      ['Echohawk, Grant', 'NON', 1909],
      ['Moran, Agnes C.', 'NON', 1995],
    ]);
    expect(votes(find(list, 'Senate District B'))).toEqual([['Kiehl, Jesse', 'DEM', 15508]]);
  });

  it('reads a top-four primary: every contest kept, four to advance', async () => {
    const { bytes } = await sample('24PRIM-ENRbyPrecinct.csv');
    const list = await akResults.parse(bytes, '2024-08-20');
    expect(list.map((t) => [t.contestName, t.magnitude, t.partyText])).toEqual([
      ['House District 1', 4, null],
      ['House District 6', 4, null],
    ]);
    expect(votes(find(list, 'House District 1'))).toEqual([
      ['Bynum, Jeremy T.', 'REP', 1437],
      ['EchoHawk, Grant', 'NON', 790],
      ['Moran, Agnes C.', 'NON', 707],
    ]);
    expect(votes(find(list, 'House District 6'))).toEqual([
      ['Greear, Alana L.', 'NON', 790],
      ['Johnson, Brent', 'NON', 1569],
      ['Slaughter, Dawson R.', 'REP', 265],
      ['Vance, Sarah L.', 'REP', 1998],
    ]);
  });

  it('an export without its columns, or with a count that is no number, fails', async () => {
    expect(() => parseAkExport('Precinct_name,Contest_title\n"a","b"\n', '2024-11-05')).toThrow(
      ResultsFormatError,
    );
    const { bytes } = await sample('24PRIM-ENRbyPrecinct.csv');
    const [header = '', first = ''] = decodeText(bytes).split('\n');
    // The first row's `total_votes` (after `Candidate_Type`, `cand_seq_nbr`, `Party_Code` and
    // `total_ballots`) made no number.
    const broken = `${header}\n${first.replace(/,C,(\d+),("[A-Z/]*"),(\d+),\d+,/u, ',C,$1,$2,$3,x,')}\n`;
    expect(broken).not.toBe(`${header}\n${first}\n`);
    expect(() => parseAkExport(broken, '2024-08-20')).toThrow(ResultsFormatError);
    await expect(akResults.parse(new TextEncoder().encode(''), '2024-08-20')).rejects.toThrow(
      ResultsFormatError,
    );
  });
});

describe('ak-doe-results pages and downloads', () => {
  it('is the registered shape and checks the exact official status phrase on election pages and REAA PDFs', async () => {
    expect(SOURCE_IDS).toEqual(['ak-doe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ak-doe-results',
      state: 'AK',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: AK_CERTIFIED_LABEL,
      parserVersion: 1,
    });
    const entry = (await loadSources()).find((s) => s.id === 'ak-doe-results');
    expect(entry?.certified_label).toBe('Results Status: Official');

    expect(
      akElectionPageUrl('https://www.elections.alaska.gov/results/24GENR/ENRbyPrecinct.csv'),
    ).toBe('https://www.elections.alaska.gov/election-results/e/?id=24genr');
    expect(
      akElectionPageUrl(
        'https://www.elections.alaska.gov/enr/26GENR/results/GA_ENR_Precinct_State_of_Alaska.csv',
      ),
    ).toBe('https://www.elections.alaska.gov/election-results/e/?id=26genr');
    expect(
      isAkReaaSummaryPdf(
        'https://www.elections.alaska.gov/results/25REAA/ElectionSummaryReport.pdf',
      ),
    ).toBe(true);
    expect(
      isAkReaaSummaryPdf('https://www.elections.alaska.gov/results/24GENR/ENRbyPrecinct.csv'),
    ).toBe(false);

    const stateStored = {
      date: '2024-11-05',
      objectKey: 'datasets/ak-doe-results-20241105/2026-12-01/export.csv',
      url: 'https://www.elections.alaska.gov/results/24GENR/ENRbyPrecinct.csv',
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-01T00:00:00.000Z',
    };
    const reaaStored = {
      ...stateStored,
      date: '2025-10-07',
      url: 'https://www.elections.alaska.gov/results/25REAA/ElectionSummaryReport.pdf',
    };
    expect(SOURCE.certifiedLabelUrl?.(stateStored)).toBe(
      'https://www.elections.alaska.gov/election-results/e/?id=24genr',
    );
    expect(SOURCE.certifiedLabelUrl?.(reaaStored)).toBeNull();
    expect(SOURCE.certifiedLabelFor?.(stateStored)).toBe(AK_CERTIFIED_LABEL);
    expect(SOURCE.certifiedLabelFor?.(reaaStored)).toBe(AK_REAA_CERTIFIED_LABEL);

    // Matches the live Division of Elections HTML span while refusing bare "Unofficial" or boilerplate "certified".
    expect(
      carriesCertifiedLabel(
        new TextEncoder().encode(
          '<p><em>Results Status: <span style="color: #B30000;">Official</span></em></p>',
        ),
        AK_CERTIFIED_LABEL,
      ),
    ).toBe(true);
    expect(
      carriesCertifiedLabel(
        new TextEncoder().encode(
          '<p><em>Results Status: <span>Unofficial</span></em> (not yet certified)</p>',
        ),
        AK_CERTIFIED_LABEL,
      ),
    ).toBe(false);
  });

  it('reads the results table and an election page’s precinct export', async () => {
    const page = await sample('election-results.html');
    expect(page.url).toBe(AK_RESULTS_URL);
    const elections = akElections(decodeText(page.bytes));
    // The rows of the page's four tables, less their header rows.
    expect(elections).toHaveLength(17);
    expect(elections).toContainEqual({
      name: '2022 SPECIAL PRIMARY ELECTION',
      date: '2022-06-11',
      url: 'https://www.elections.alaska.gov/election-results/e/?id=22sspe',
    });
    const general = await sample('e-24genr.html');
    expect(akPrecinctExport(decodeText(general.bytes), general.url)).toBe(
      (await sample('24GENR-ENRbyPrecinct.csv')).url,
    );
    const older = await sample('e-22genr.html');
    expect(akPrecinctExport(decodeText(older.bytes), older.url)).toBeNull();
  });

  it('lists the dates whose page links a precinct export, and downloads one', async () => {
    const files = [
      'election-results.html',
      'e-24genr.html',
      'e-24prim.html',
      'e-22genr.html',
      'e-26genr.html',
    ];
    const pages = new Map<string, Uint8Array>();
    for (const file of files) {
      const { bytes, url } = await sample(file);
      pages.set(url, bytes);
    }
    const primary = await sample('24PRIM-ENRbyPrecinct.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      const page = pages.get(url);
      if (page !== undefined) return { kind: 'body', contentType: 'text/html', body: page };
      if (url === primary.url)
        return { kind: 'body', contentType: 'text/csv', body: primary.bytes };
      // zz: the other elections' pages are not saved; their dates are then not listed.
      return undefined;
    });
    expect(await akResults.listDates(ctx)).toEqual(['2024-08-20', '2024-11-05', '2026-11-03']);
    expect(await akResults.fetchDate(ctx, '2024-08-20', null)).toMatchObject({
      date: '2024-08-20',
      url: primary.url,
    });
    expect(await akResults.fetchDate(ctx, '2022-11-08', null)).toBeNull();
    const requests = fetcher.requests.map((r) => [r.mode, r.url]);
    expect(requests[0]).toEqual(['fetch', AK_RESULTS_URL]);
    expect(requests.at(-1)).toEqual(['download', primary.url]);
    // The results page and each listed election's page, once each.
    expect(requests.filter(([mode]) => mode === 'fetch')).toHaveLength(18);
  });
});

/** A one-candidate tally of a contest, as the reader gives it: no party and no election label. */
function contestTally(contestName: string): ContestTally {
  return {
    contestName,
    jurisdictionText: null,
    districtText: null,
    partyText: null,
    electionLabel: null,
    magnitude: null,
    candidates: [{ name: 'Fixture Person', partyText: 'NON', votes: 1, writeIn: false }],
    writeInTotal: 0,
  };
}

const EXPORT_URL =
  'https://www.elections.alaska.gov/enr/26GENR/results/GA_ENR_Precinct_State_of_Alaska.csv';

function placed(contestName: string, date = '2026-11-03'): string | null {
  return resolveOffice(
    contestRow('AK', contestTally(contestName), date, EXPORT_URL),
    akParseContext,
  );
}

describe('the Alaska results contest map', () => {
  it('writes each contest back as the candidate list’s heading', () => {
    expect(akListHeading('U.S. Senator')).toBe('UNITED STATES SENATOR');
    expect(akListHeading('United States Senator')).toBe('UNITED STATES SENATOR');
    expect(akListHeading('U.S. Representative')).toBe('UNITED STATES REPRESENTATIVE');
    expect(akListHeading('United States Representative in Congress')).toBe(
      'UNITED STATES REPRESENTATIVE',
    );
    expect(akListHeading('Governor / Lieutenant Governor')).toBe('GOVERNOR');
    expect(akListHeading('Governor and Lt. Governor')).toBe('GOVERNOR');
    expect(akListHeading('House District 1')).toBe('HOUSE DISTRICT 1');
    expect(akListHeading('State House District 1')).toBe('HOUSE DISTRICT 1');
    expect(akListHeading('Senate District B')).toBe('SENATE DISTRICT B');
    expect(akListHeading('State Senate District B')).toBe('SENATE DISTRICT B');
    for (const other of [
      'U.S. President / Vice President',
      'BM#1 23RCF2',
      'Supreme Court - Pate',
      'District Court JD1 - Pickrell',
    ]) {
      expect(akListHeading(other)).toBeNull();
    }
  });

  it('places each office family as the candidate list’s map does', () => {
    expect(placed('U.S. Senator')).toBe('ak-alaska-u-s-senator-class-2');
    expect(placed('U.S. Representative')).toBe(
      'ak-alaska-u-s-representative-congressional-district-at-large',
    );
    expect(placed('Governor / Lieutenant Governor')).toBe('ak-governor-of-alaska');
    expect(placed('House District 1')).toBe('ak-alaska-state-house-district-1');
    expect(placed('Senate District A')).toBe('ak-alaska-state-senate-district-a');
    // The fixture context holds no House District 6.
    expect(placed('House District 6')).toBeNull();
    expect(placed('U.S. President / Vice President')).toBeNull();
  });

  it('a U.S. Senator contest on a date with no Senate election is the seat of the class up that year', () => {
    expect(senateClassOfYear(2024)).toBe(1);
    expect(senateClassOfYear(2026)).toBe(2);
    expect(senateClassOfYear(2028)).toBe(3);
    expect(senateClassOfYear(2020)).toBe(2);
    expect(senateClassOfYear(2027)).toBeNull();
    // The primaries: the stage outputs hold the Senate's general elections only.
    expect(placed('U.S. Senator', '2026-08-18')).toBe('ak-alaska-u-s-senator-class-2');
    expect(placed('U.S. Senator', '2028-08-15')).toBe('ak-alaska-u-s-senator-class-3');
    expect(placed('U.S. Senator', '2027-08-17')).toBeNull();
  });

  it('a date with no election in the stage outputs takes its kind from its month', () => {
    const tally = contestTally('House District 1');
    expect(kindFromSource('AK', tally, '2024-08-20', akParseContext)).toBe('primary');
    expect(kindFromSource('AK', tally, '2024-11-05', akParseContext)).toBe('general');
    expect(kindFromSource('AK', tally, '2022-06-11', akParseContext)).toBe('special');
  });

  it('the source’s tallies reach the map when the inventory places none', async () => {
    const inventory = { rules: [], units: [], offices: [] };
    const { bytes, url } = await sample('26PRIM-GA_ENR_Precinct_State_of_Alaska.csv');
    const primary = await akResults.parse(bytes, '2026-08-18');
    // The ballot measure is no contest.
    expect(primary.map((t) => [t.contestName, t.candidates.length])).toEqual([
      ['Governor / Lieutenant Governor', 17],
      ['House District 1', 2],
      ['Senate District A', 1],
      ['U.S. Representative', 15],
      ['U.S. Senator', 16],
    ]);
    // Hand-checked: the two precincts' rows summed.
    expect(votes(find(primary, 'House District 1'))).toEqual([
      ['Bynum, Jeremy T.', 'REP', 348],
      ['EchoHawk, Grant', 'NON', 392],
    ]);
    const resolved = primary.map((tally) =>
      resolveResultContest('AK', tally, '2026-08-18', url, akParseContext, akResults, inventory),
    );
    expect(resolved).toEqual([
      {
        officeSlug: 'ak-governor-of-alaska',
        kind: 'primary',
        party: null,
        electionKey: 'ak-governor-of-alaska|2026-08-18|primary|',
      },
      {
        officeSlug: 'ak-alaska-state-house-district-1',
        kind: 'primary',
        party: null,
        electionKey: 'ak-alaska-state-house-district-1|2026-08-18|primary|',
      },
      {
        officeSlug: 'ak-alaska-state-senate-district-a',
        kind: 'primary',
        party: null,
        electionKey: 'ak-alaska-state-senate-district-a|2026-08-18|primary|',
      },
      // No federal primary is in the stage outputs: the kind is the date's.
      {
        officeSlug: 'ak-alaska-u-s-representative-congressional-district-at-large',
        kind: 'primary',
        party: null,
        electionKey: null,
      },
      {
        officeSlug: 'ak-alaska-u-s-senator-class-2',
        kind: 'primary',
        party: null,
        electionKey: null,
      },
    ]);
    // A 2024 general, before the stage outputs' window.
    const general = await sample('24GENR-ENRbyPrecinct.csv');
    const house = find(await akResults.parse(general.bytes, '2024-11-05'), 'House District 1');
    expect(
      resolveResultContest(
        'AK',
        house,
        '2024-11-05',
        general.url,
        akParseContext,
        akResults,
        inventory,
      ),
    ).toEqual({
      officeSlug: 'ak-alaska-state-house-district-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });
});

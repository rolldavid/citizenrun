import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  RI_CERTIFIED_LABEL,
  RI_INDEX_URL,
  SOURCE,
  SOURCE_IDS,
  parseRiText,
  riElectionDate,
  riElectionPageUrl,
  riElectionPaths,
  riLongZip,
  riResults,
} from './ri.ts';
import { carriesCertifiedLabel, certifiedPageSeen } from './store.ts';
import { decodeText, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/ri');
const GENERAL = '2024-11-05';
const PRIMARY = '2018-09-12';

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

/** The long results file of a saved zip, as text. */
async function longText(file: string, entry: string): Promise<string> {
  const { bytes } = await sample(file);
  return withZip('ri-boe-results', bytes, async (zip) =>
    new TextDecoder('latin1').decode(await zip.read(entry)),
  );
}

describe('ri-boe-results parse', () => {
  it('reads a general: state and town contests summed over their precincts', async () => {
    const { bytes } = await sample('rigen2024l.zip');
    const list = await riResults.parse(bytes, GENERAL);
    // Hand-checked against the file: four candidate contests; the referendum's lines are left
    // out, and so is the older results file in the zip's folder.
    expect(list.map((t) => [t.contestName, t.districtText, t.jurisdictionText])).toEqual([
      ['Moderator TOWN OF BARRINGTON', 'Town of Barrington', 'Barrington'],
      ['Non-Partisan City Council Central Falls Ward 1', 'Central Falls Ward 1', 'Central Falls'],
      ['Senator in General Assembly District 7', 'District 7', null],
      ['Town Council TOWN OF BARRINGTON', 'Town of Barrington', 'Barrington'],
    ]);
    // Three seats; the party code before each name is the line's party, not the name's.
    const council = find(list, 'Town Council TOWN OF BARRINGTON');
    expect(council).toMatchObject({
      partyText: null,
      electionLabel: 'General Election',
      magnitude: 3,
      writeInTotal: 78,
    });
    expect(votes(council)).toEqual([
      ['Brian D. Hughes', 'Ind', 4439],
      ['Bryan D. Hoffman', 'Ind', 3792],
      ['Derick E. Daley', 'Ind', 3186],
      ['Jordan M. Jancosek', 'DEM', 4447],
      ["Kerry G. O'Neill", 'DEM', 4650],
      ['Liana M. Cassar', 'DEM', 5031],
    ]);
    // A non-partisan seat: its candidate's party code is NON.
    expect(votes(find(list, 'Non-Partisan City Council Central Falls Ward 1'))).toEqual([
      ['Alberto Rivas Lugo', null, 593],
    ]);
    // A district of two towns (Johnston and Providence) has no one jurisdiction.
    const senate = find(list, 'Senator in General Assembly District 7');
    expect(senate).toMatchObject({ magnitude: 1, writeInTotal: 264 });
    expect(votes(senate)).toEqual([['Frank A. Ciccone', 'DEM', 5340]]);
  });

  it('reads a primary: each contest’s party is its lines’ party, the incumbent’s mark dropped', async () => {
    const { bytes } = await sample('ripri2018l.zip');
    const list = await riResults.parse(bytes, PRIMARY);
    expect(list.map((t) => [t.contestName, t.jurisdictionText, t.partyText])).toEqual([
      ['Council Ward 8 Warwick', 'Warwick', 'DEM'],
      ['Mayor City of Warwick', 'Warwick', 'DEM'],
      // The title says Warwick; the precincts are West Warwick's.
      ['Town Council Ward 2 Warwick', 'West Warwick', 'DEM'],
    ]);
    const mayor = find(list, 'Mayor City of Warwick');
    expect(mayor).toMatchObject({
      districtText: null,
      electionLabel: 'Statewide Primary',
      magnitude: 1,
      writeInTotal: 0,
    });
    // `Joseph J. Solomon*` is the incumbent.
    expect(votes(mayor)).toEqual([
      ['Gerald Carbone', 'DEM', 1579],
      ['Joseph J. Solomon', 'DEM', 6776],
      ['Richard C. Corrente', 'DEM', 1835],
      ['Vincent M. Ferla', 'DEM', 207],
    ]);
  });

  it('a special primary’s party is the code before its title', async () => {
    const text = await longText('ripri2018l.zip', 'ripri2018l.asc');
    // zz: the saved primary's mayoral lines retitled as a special election's party contest.
    const retitled = text
      .split('\r\n')
      .filter((line) => line.startsWith('0442'))
      .map(
        (line) =>
          `${line.slice(0, 111)}${'DEM Mayor City of Warwick'.padEnd(56)}${line.slice(167)}`,
      )
      .join('\r\n');
    const [mayor] = parseRiText(retitled, 'rispecial2023l.txt');
    expect(mayor).toMatchObject({
      contestName: 'Mayor City of Warwick',
      partyText: 'DEM',
      electionLabel: 'Special Election',
    });
    // Without the code, a special election's contest has no party.
    const [plain] = parseRiText(
      text
        .split('\r\n')
        .filter((line) => line.startsWith('0442'))
        .join('\r\n'),
      'rispecial2023l.txt',
    );
    expect(plain?.partyText).toBeNull();
  });

  it('a line of another layout, an unknown file name or a zip without the file fails', async () => {
    const text = await longText('ripri2018l.zip', 'ripri2018l.asc');
    expect(() => parseRiText(`${text}short line\r\n`, 'ripri2018l.asc')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseRiText(text, 'results.txt')).toThrow(ResultsFormatError);
    const { bytes } = await sample('index.html');
    await expect(riResults.parse(bytes, PRIMARY)).rejects.toThrow(ResultsFormatError);
  });
});

describe('ri-boe-results index and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['ri-boe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ri-boe-results',
      state: 'RI',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: RI_CERTIFIED_LABEL,
      parserVersion: 3,
    });
  });

  it('reads the index, the summaries’ dates and the data pages’ long files', async () => {
    const paths = riElectionPaths(decodeText((await sample('index.html')).bytes));
    expect(paths).toContain('2024/presidential_preference_primary');
    expect(paths).toContain('2023/special_election');
    expect(paths).toContain('2008/general_election');
    expect(paths).toHaveLength(26);
    expect(
      riElectionDate(decodeText((await sample('statewide-2024-general_election.json')).bytes)),
    ).toBe(GENERAL);
    expect(
      riElectionDate(decodeText((await sample('statewide-2018-statewide_primary.json')).bytes)),
    ).toBe(PRIMARY);
    expect(
      riElectionDate(decodeText((await sample('statewide-2023-special_election.json')).bytes)),
    ).toBe('2023-09-05');
    expect(() => riElectionDate('{}')).toThrow(ResultsFormatError);
    expect(riLongZip(decodeText((await sample('data-2024-general_election.html')).bytes))).toBe(
      'rigen2024l.zip',
    );
    expect(riLongZip('<a href="files/rispec2023l.zip">Special</a>')).toBe('files/rispec2023l.zip');
    expect(riLongZip('<a href="RIPPP2024L.ZIP">PPP</a>')).toBe('RIPPP2024L.ZIP');
    expect(riLongZip('<html></html>')).toBeNull();
    expect(riElectionDate(JSON.stringify({ election_date: '2024-09-10' }))).toBe('2024-09-10');
  });

  it('lists the dates from 2018 on and downloads a date’s long file', async () => {
    const index = await sample('index.html');
    const general = await sample('statewide-2024-general_election.json');
    const primary = await sample('statewide-2018-statewide_primary.json');
    const special = await sample('statewide-2023-special_election.json');
    const data = await sample('data-2024-general_election.html');
    const zip = await sample('rigen2024l.zip');
    const summaries = new Map([
      [general.url, general.bytes],
      [primary.url, primary.bytes],
      [special.url, special.bytes],
    ]);
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === RI_INDEX_URL)
        return { kind: 'body', contentType: 'text/html', body: index.bytes };
      const summary = summaries.get(url);
      if (summary !== undefined)
        return { kind: 'body', contentType: 'application/json', body: summary };
      if (url === data.url) return { kind: 'body', contentType: 'text/html', body: data.bytes };
      if (url === zip.url) return { kind: 'body', contentType: 'application/zip', body: zip.bytes };
      // zz: the other elections' summaries are not saved; a missing summary leaves its election out.
      return undefined;
    });
    expect(await riResults.listDates(ctx)).toEqual([PRIMARY, '2023-09-05', GENERAL]);
    expect(await riResults.fetchDate(ctx, GENERAL, null)).toMatchObject({
      date: GENERAL,
      url: zip.url,
    });
    expect(await riResults.fetchDate(ctx, '2024-11-06', null)).toBeNull();
    const requests = fetcher.requests.map((r) => [r.mode, r.url]);
    // The index once, a summary per election from 2018 on, then the data page and the zip.
    expect(requests[0]).toEqual(['fetch', RI_INDEX_URL]);
    expect(requests.filter(([, url]) => url?.endsWith('statewide.json'))).toHaveLength(13);
    expect(requests.slice(-2)).toEqual([
      ['fetch', data.url],
      ['download', zip.url],
    ]);
  });

  it('accepts 262-character trimmed lines, N flags, and special-election file names', () => {
    const pad = (s: string, n: number) => s.padEnd(n, ' ').slice(0, n);
    // Construct a 262-character line (trimmed trailing space, flag omitted) with synthetic candidate.
    // 1-4 contest, 5-7 cand, 8-11 prec, 12-17 votes, 18-101 counts, 102-104 party, 105-107 dtype,
    // 108-111 dcode, 112-167 contest title (56), 168-205 cand name (38), 206-235 prec name (30),
    // 236-260 dist name (25), 261-262 votes allowed (2).
    const line262 =
      '0001' +
      '001' +
      '0101' +
      '000100' +
      '0'.repeat(84) +
      'DEM' +
      'SEN' +
      '0001' +
      pad('Senator in General Assembly District 1', 56) +
      pad('Synthetic Candidate', 38) +
      pad('Barrington 0101A', 30) +
      pad('District 1', 25) +
      '01';
    expect(line262.length).toBe(262);
    const list = parseRiText(`${line262}\n`, 'rispec2023l.txt');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      contestName: 'Senator in General Assembly District 1',
      jurisdictionText: 'Barrington',
      electionLabel: 'Special Election',
      candidates: [{ name: 'Synthetic Candidate', partyText: 'DEM', votes: 100, writeIn: false }],
    });
  });

  it('recognizes Official results on election pages by year and kind and rejects unofficial pages', async () => {
    const zipUrl = 'https://www.ri.gov/election/results/2024/general_election/data/rigen2024l.zip';
    const pageUrl = 'https://www.ri.gov/election/results/2024/general_election/';
    expect(riElectionPageUrl(zipUrl)).toBe(pageUrl);
    expect(
      riElectionPageUrl(
        'https://www.ri.gov/election/results/2018/statewide_primary/data/ripri2018l.zip',
      ),
    ).toBe('https://www.ri.gov/election/results/2018/statewide_primary/');
    expect(riElectionPageUrl('https://www.ri.gov/election/results/')).toBeNull();

    const stored = {
      date: GENERAL,
      objectKey: 'datasets/ri-boe-results-20241105/2026-12-15/rigen2024l.zip',
      url: zipUrl,
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(riResults.certifiedLabelUrl?.(stored)).toBe(pageUrl);

    const officialHtml = new TextEncoder().encode(
      '<p class="status">Official results: Updated November 20, 2024 3:15 PM</p>',
    );
    const unofficialHtml = new TextEncoder().encode(
      '<p class="status">Unofficial results: Updated November 6, 2024 1:00 AM</p>',
    );
    expect(carriesCertifiedLabel(officialHtml, RI_CERTIFIED_LABEL)).toBe(true);
    expect(carriesCertifiedLabel(unofficialHtml, RI_CERTIFIED_LABEL)).toBe(false);

    const officialRun = scriptedRun((url) =>
      url === pageUrl ? { kind: 'body', contentType: 'text/html', body: officialHtml } : undefined,
    );
    expect(await certifiedPageSeen(officialRun.ctx, riResults, stored)).toBe(true);

    const unofficialRun = scriptedRun((url) =>
      url === pageUrl
        ? { kind: 'body', contentType: 'text/html', body: unofficialHtml }
        : undefined,
    );
    expect(await certifiedPageSeen(unofficialRun.ctx, riResults, stored)).toBe(false);
  });
});

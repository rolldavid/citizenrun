import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  CIVERA_COLUMNS,
  CT_CONFIG,
  SOURCE,
  SOURCE_IDS,
  civeraDownloadUrl,
  civeraEvents,
  ctResults,
  parseCiveraText,
} from './ct.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/ct');
const MUNICIPAL = '2023-11-07';
const PRIMARY = '2018-08-14';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(
  list: readonly ContestTally[],
  name: string,
  district: string | null,
  town: string | null,
): ContestTally {
  const found = list.find(
    (t) => t.contestName === name && t.districtText === district && t.jurisdictionText === town,
  );
  if (found === undefined) throw new Error(`no contest ${name} ${district ?? ''} ${town ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('ct-sots-results parse', () => {
  it('reads a November municipal election by town', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await ctResults.parse(bytes, MUNICIPAL);
    // Hand-checked against the file: the aldermen contest the file carries for several cities is
    // one contest per city, and each other contest is one town's.
    expect(list.map((t) => [t.contestName, t.districtText, t.jurisdictionText])).toEqual([
      ['Board of Aldermen/women', '1', 'Ansonia'],
      ['Board of Aldermen/women', '1', 'New Haven'],
      ['Board of Assessment Appeals', 'Bethel', 'Bethel'],
      ['Board of Education', 'Milford - 01', 'Milford'],
    ]);
    // Bethel's contest has polling-place rows only; two candidates stood on two party lines,
    // whose rows are summed (and whose party is then not one).
    const bethel = find(list, 'Board of Assessment Appeals', 'Bethel', 'Bethel');
    expect(bethel).toMatchObject({
      partyText: null,
      electionLabel: 'General',
      // The database writes one seat for every Connecticut contest, so none is read.
      magnitude: null,
      writeInTotal: 0,
    });
    expect(votes(bethel)).toEqual([
      ['Barbara Lyon', 'Democratic', 1959],
      ['Bruce A. Cornwell', null, 2319],
      ['Kate Jordan', null, 2322],
      ['Marissa Allen-Amundsen', 'Democratic', 1914],
    ]);
  });

  it('a contest filed for several cities keeps each city’s own candidates', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await ctResults.parse(bytes, MUNICIPAL);
    // Ansonia's town rows: election day and absentee lines summed; the other cities' candidates
    // appear there with no votes and are not Ansonia's.
    expect(votes(find(list, 'Board of Aldermen/women', '1', 'Ansonia'))).toEqual([
      ['Alisha Freelove', 'Democratic', 157],
      ['Daniel King', 'Republican', 312],
      ['Gary Farrar, Jr', 'Republican', 306],
      ['Lynne Ann Schwarzenberg', 'Democratic', 153],
    ]);
    expect(votes(find(list, 'Board of Aldermen/women', '1', 'New Haven'))).toEqual([
      ['Kiana E Flores', 'Democratic', 94],
    ]);
  });

  it('polling-place rows that name no town take the town from the district', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await ctResults.parse(bytes, MUNICIPAL);
    expect(votes(find(list, 'Board of Education', 'Milford - 01', 'Milford'))).toEqual([
      ['Christina Prete', 'Republican', 1870],
      ['Erin Pinsince', 'Democratic', 1370],
      ['Gary Peluchette', 'Democratic', 1465],
      ['Scott Firmender', 'Republican', 1722],
    ]);
  });

  it('reads a primary with its party, summed at the town level', async () => {
    const { bytes } = await sample('download_search-2018-08-14.csv');
    const list = await ctResults.parse(bytes, PRIMARY);
    expect(list).toHaveLength(1);
    const house = find(list, 'State Representative', '128', 'Bridgeport');
    expect(house).toMatchObject({
      partyText: 'Republican',
      electionLabel: 'Primary',
      magnitude: null,
    });
    // The town rows only: the polling-place rows repeat them.
    expect(votes(house)).toEqual([
      ['Ethan Book, Jr.', 'Republican', 37],
      ['Luis A. Colon', 'Republican', 10],
    ]);
  });

  it('a division listed twice counts once; two different counts for it fail', async () => {
    const { bytes } = await sample('download_search-2018-08-14.csv');
    const text = decodeText(bytes);
    const line = text.split('\n').find((l) => l.includes(',City/Town,Bridgeport,Election Day,'));
    if (line === undefined) throw new Error('no town line');
    const twice = parseCiveraText(CT_CONFIG, `${text}${line}\n`, PRIMARY);
    expect(twice).toEqual(parseCiveraText(CT_CONFIG, text, PRIMARY));
    const changed = line.replace(
      /,(?<votes>\d+),City\/Town,Bridgeport,,$/u,
      ',999,City/Town,Bridgeport,,',
    );
    expect(changed).not.toBe(line);
    expect(() => parseCiveraText(CT_CONFIG, `${text}${changed}\n`, PRIMARY)).toThrow(
      ResultsFormatError,
    );
  });

  it('votes for a candidate the database does not name fail', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const text = decodeText(bytes);
    // The `Unknown Candidate` lines carry no votes in the saved file.
    expect(text).toMatch(/,0,Unknown Candidate,,,449,City\/Town,Ansonia,,false,1,,,0,/u);
    const changed = text.replace(
      /,0,Unknown Candidate,,,449,City\/Town,Ansonia,,false,1,,,0,/u,
      ',0,Unknown Candidate,,,449,City/Town,Ansonia,,false,1,,,5,',
    );
    expect(() => parseCiveraText(CT_CONFIG, changed, MUNICIPAL)).toThrow(ResultsFormatError);
  });

  it('rows of another date, ballot questions and rows of no office are left out', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    await expect(ctResults.parse(bytes, '2023-11-08')).resolves.toEqual([]);
    const [header] = decodeText(bytes).split('\n');
    const question = `${header ?? ''}\n42164,593,2025-11-04T00:00:00Z,Municipal,,,,,,,1,County,Norwalk,9,Yes,,,1,City/Town,Norwalk,,false,1,,,10,City/Town,Norwalk,,\n`;
    expect(parseCiveraText(CT_CONFIG, question, '2025-11-04')).toEqual([]);
  });

  it('an unknown header or a broken file fails', async () => {
    const { bytes } = await sample('download_search-2018-08-14.csv');
    const text = decodeText(bytes);
    expect(() =>
      parseCiveraText(CT_CONFIG, text.replace('contest_id,', 'race_id,'), PRIMARY),
    ).toThrow(ResultsFormatError);
    expect(() => parseCiveraText(CT_CONFIG, `${text}"unclosed,1\n`, PRIMARY)).toThrow(
      ResultsFormatError,
    );
  });

  it('the header is the saved file’s', async () => {
    const { bytes } = await sample('download_search-2018-08-14.csv');
    const [header] = decodeText(bytes).split('\n');
    expect(header?.split(',')).toEqual(CIVERA_COLUMNS);
  });
});

describe('ct-sots-results search page and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['ct-sots-results']);
    expect(SOURCE).toBe(ctResults);
    expect(SOURCE).toMatchObject({
      id: 'ct-sots-results',
      state: 'CT',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
  });

  it('lists the database’s elections by date', async () => {
    const { bytes } = await sample('search-page.html');
    const events = civeraEvents(CT_CONFIG.sourceId, decodeText(bytes));
    expect(events).toContainEqual({ id: 584, date: MUNICIPAL, label: 'General' });
    expect(events).toContainEqual({ id: 14, date: PRIMARY, label: 'Primary' });
    expect(events).toContainEqual({ id: 346, date: '2021-11-02', label: 'Municipal' });
    expect(events).toContainEqual({ id: 512, date: '2021-11-02', label: 'Special General' });
  });

  it('the download of a date’s elections is the one the saved file came from', async () => {
    expect(civeraDownloadUrl(CT_CONFIG.downloadUrl, [584])).toBe(
      (await sample('download_search-2023-11-07.csv')).url,
    );
    expect(civeraDownloadUrl(CT_CONFIG.downloadUrl, [14])).toBe(
      (await sample('download_search-2018-08-14.csv')).url,
    );
  });

  it('a page without the list fails', () => {
    expect(() => civeraEvents(CT_CONFIG.sourceId, '<html><body></body></html>')).toThrow(
      ResultsFormatError,
    );
  });

  it('lists the dates from 2018 on and downloads a date’s elections together', async () => {
    const page = await sample('search-page.html');
    const municipal = await sample('download_search-2023-11-07.csv');
    const both = civeraDownloadUrl(CT_CONFIG.downloadUrl, [512, 346]);
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === CT_CONFIG.searchUrl)
        return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === municipal.url || url === both)
        return { kind: 'body', contentType: 'text/csv', body: municipal.bytes };
      return undefined;
    });
    const dates = await ctResults.listDates(ctx);
    expect(dates?.[0]).toBe('2018-01-09');
    expect(dates).toContain('2018-05-08');
    expect(dates).toContain('2023-12-26');
    expect(dates).not.toContain('2017-11-07');
    // Two elections of one day are one date.
    expect(dates?.filter((d) => d === '2021-11-02')).toHaveLength(1);
    expect(dates).toHaveLength(53);
    expect(await ctResults.fetchDate(ctx, MUNICIPAL, null)).toMatchObject({
      date: MUNICIPAL,
      url: municipal.url,
    });
    expect(await ctResults.fetchDate(ctx, '2021-11-02', null)).toMatchObject({ url: both });
    expect(both).toContain(encodeURIComponent('{"events":[346,512]}'));
    expect(await ctResults.fetchDate(ctx, '2023-11-08', null)).toBeNull();
    // The search page is read once per run.
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', CT_CONFIG.searchUrl],
      ['download', municipal.url],
      ['download', both],
    ]);
  });

  it('a search page that is gone lists nothing', async () => {
    const { ctx } = scriptedRun(() => undefined);
    expect(await ctResults.listDates(ctx)).toBeNull();
  });
});

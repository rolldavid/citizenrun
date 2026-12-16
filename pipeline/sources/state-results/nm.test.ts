import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  NM_RESULTS_COLUMNS,
  NM_SEARCH_URL,
  SOURCE,
  SOURCE_IDS,
  nmDownloadUrl,
  nmEvents,
  nmResults,
  parseNmText,
} from './nm.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-2/nm');
const LOCAL = '2023-11-07';
const PRIMARY = '2024-06-04';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string, district: string | null): ContestTally {
  const found = list.find((t) => t.contestName === name && t.districtText === district);
  if (found === undefined) throw new Error(`no contest ${name} ${district ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, number][] {
  return t.candidates.map((c) => [c.name, c.votes]);
}

describe('nm-sos-results parse', () => {
  it('reads a regular local election: each contest summed over its county rows', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await nmResults.parse(bytes, LOCAL);
    // Hand-checked against the file: six candidate contests, one with a suppressed count left out,
    // and the ballot question's rows skipped.
    expect(list.map((t) => [t.contestName, t.districtText])).toEqual([
      ['City Councilor', 'Sunland Park - 5'],
      ['Municipal Judge', 'Angel Fire - 600'],
      ['Soil-Water Supervisor', 'Carrizozo'],
      ['Soil-Water Supervisor Landowner', 'Ciudad'],
      ['Village Councilor At Large', 'Chama - 215'],
    ]);
    const judge = find(list, 'Municipal Judge', 'Angel Fire - 600');
    expect(judge).toMatchObject({
      jurisdictionText: 'Colfax',
      partyText: null,
      electionLabel: 'Regular Local Election',
      magnitude: 1,
      writeInTotal: 0,
    });
    // The count lines `Total Votes Cast` and `Total Ballots Cast` are no candidates.
    expect(votes(judge)).toEqual([['Richard Steven Hill', 324]]);
    expect(votes(find(list, 'City Councilor', 'Sunland Park - 5'))).toEqual([
      ['Maria M. Burciaga', 80],
      ['Olga Nunez', 50],
    ]);
    const chama = find(list, 'Village Councilor At Large', 'Chama - 215');
    expect(chama).toMatchObject({ jurisdictionText: 'Rio Arriba', magnitude: 2 });
    expect(votes(chama)).toEqual([
      ['Jolene L. Jones', 93],
      ['Jose Andres Martinez', 95],
    ]);
  });

  it('a contest in several counties has no one jurisdiction', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const list = await nmResults.parse(bytes, LOCAL);
    const ciudad = find(list, 'Soil-Water Supervisor Landowner', 'Ciudad');
    expect(ciudad).toMatchObject({ jurisdictionText: null, magnitude: 2 });
    expect(votes(ciudad)).toEqual([
      ['Leonard Severin Pederson II', 13122],
      ['Maria Christina Young', 37795],
      ['Richard J. Torres', 21043],
      ['Thomas Ivey Allen', 27666],
    ]);
    expect(find(list, 'Soil-Water Supervisor', 'Carrizozo').jurisdictionText).toBeNull();
  });

  it('a contest whose county rows hold a suppressed count is left out', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const text = decodeText(bytes);
    // Vaughn's municipal judge: its Guadalupe County voter-privacy rows read `*`.
    expect(text).toMatch(/^13759,.*,County,Guadalupe,Voter Privacy,.*,\*,/mu);
    const list = parseNmText(text, LOCAL);
    expect(list.some((t) => t.districtText === 'Vaughn')).toBe(false);
  });

  it('reads a primary with its party', async () => {
    const { bytes } = await sample('download_search-2024-06-04.csv');
    const list = await nmResults.parse(bytes, PRIMARY);
    expect(list).toHaveLength(5);
    const commission = find(list, 'County Commissioner', 'Bernalillo - 2');
    expect(commission).toMatchObject({
      jurisdictionText: 'Bernalillo',
      partyText: 'Democratic',
      electionLabel: 'Primary',
      magnitude: 1,
    });
    expect(votes(commission)).toEqual([
      ['Frank A. Baca', 4107],
      ['William J. Walker', 1188],
    ]);
    const chaves = find(list, 'County Commissioner', 'Chaves - 2');
    expect(chaves.partyText).toBe('Republican');
    expect(votes(chaves)).toEqual([
      ['Charles W. Waltrip', 172],
      ['R. Cliff Waide', 785],
    ]);
    const house = list.filter((t) => t.contestName === 'United States Representative');
    expect(house.map((t) => [t.partyText, votes(t)])).toEqual([
      ['Democratic', [['Gabriel Vasquez', 29549]]],
      ['Republican', [['Yvette Herrell', 23093]]],
    ]);
  });

  it('rows of another date are not this export’s', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    await expect(nmResults.parse(bytes, '2023-11-08')).resolves.toEqual([]);
  });

  it('an unknown header fails', async () => {
    const { bytes } = await sample('download_search-2023-11-07.csv');
    const text = decodeText(bytes).replace('contest_id,', 'race_id,');
    expect(() => parseNmText(text, LOCAL)).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    const { bytes } = await sample('download_search-2023-11-07-truncated.csv');
    await expect(nmResults.parse(bytes, LOCAL)).rejects.toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', async () => {
    const { bytes } = await sample('download_search-2024-06-04.csv');
    const [header] = decodeText(bytes).split('\n');
    expect(header?.split(',')).toEqual(NM_RESULTS_COLUMNS);
  });
});

describe('nm-sos-results search page and downloads', () => {
  it('lists the database’s elections by date', async () => {
    const { bytes } = await sample('search-page.html');
    const events = nmEvents(decodeText(bytes));
    expect(events).toContainEqual({ id: 29, date: LOCAL, label: 'Regular Local Election' });
    expect(events).toContainEqual({ id: 30, date: PRIMARY, label: 'Primary' });
    expect(events).toContainEqual({ id: 26, date: '2021-06-01', label: 'Special' });
  });

  it('the download of a date’s elections is the one the saved file came from', async () => {
    expect(nmDownloadUrl([29])).toBe((await sample('download_search-2023-11-07.csv')).url);
    expect(nmDownloadUrl([30])).toBe((await sample('download_search-2024-06-04.csv')).url);
  });

  it('a page without the list fails', () => {
    expect(() => nmEvents('<html><body></body></html>')).toThrow(ResultsFormatError);
  });

  it('lists the dates from 2018 on and downloads a date through the fetch layer', async () => {
    const page = await sample('search-page.html');
    const local = await sample('download_search-2023-11-07.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === NM_SEARCH_URL)
        return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === local.url) return { kind: 'body', contentType: 'text/csv', body: local.bytes };
      return undefined;
    });
    expect(await nmResults.listDates(ctx)).toEqual([
      '2018-06-05',
      '2018-11-06',
      '2019-11-05',
      '2020-06-02',
      '2020-11-03',
      '2021-06-01',
      '2021-11-02',
      '2022-06-07',
      '2022-11-08',
      '2023-11-07',
      '2024-06-04',
      '2024-11-05',
      '2025-11-04',
      '2026-06-02',
    ]);
    const stored = await nmResults.fetchDate(ctx, LOCAL, null);
    expect(stored).toMatchObject({ date: LOCAL, url: local.url });
    // A date the database does not hold asks for nothing more.
    expect(await nmResults.fetchDate(ctx, '2023-11-08', null)).toBeNull();
    // The search page is read once per run.
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', NM_SEARCH_URL],
      ['download', local.url],
    ]);
  });

  it('is New Mexico’s export source, read through the inventory', () => {
    expect(SOURCE).toBe(nmResults);
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'nm-sos-results',
      state: 'NM',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
    });
  });
});

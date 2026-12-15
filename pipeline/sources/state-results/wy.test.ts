import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  SOURCE,
  SOURCE_IDS,
  WY_INDEX_URL,
  wyElectionDate,
  wyResults,
  wyResultsPages,
  wyResultsZip,
} from './wy.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/wy');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(
  list: readonly ContestTally[],
  name: string,
  party: string | null = null,
): ContestTally {
  const found = list.find((t) => t.contestName === name && t.partyText === party);
  if (found === undefined) throw new Error(`no contest ${name} ${party ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('wy-sos-results parse', () => {
  it('reads a primary: a workbook per county, each party’s block its own contest', async () => {
    const { bytes } = await sample('2018_Wyoming_Primary_Results.zip');
    const list = await wyResults.parse(bytes, '2018-08-21');
    // Hand-checked against the sheet's `Total` row; `Charlie\nHardy*` carries the withdrawal
    // footnote mark, and the total ballots cast workbook is not read.
    const senate = find(list, 'United States Senator', 'Republican');
    expect(senate).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      electionLabel: 'Primary Election',
      magnitude: null,
      writeInTotal: 2,
    });
    expect(votes(senate)).toEqual([
      ['Anthony L. Van Risseghem', 'Republican', 16],
      ['Charlie Hardy', 'Republican', 18],
      ['Dave Dodson', 'Republican', 188],
      ['John Barrasso', 'Republican', 707],
      ['John Holtz', 'Republican', 35],
      ['Roque "Rocky" De La Fuente', 'Republican', 9],
    ]);
    // `United States Senator, Continued` over `Democratic` is the same contest in the other party.
    expect(votes(find(list, 'United States Senator', 'Democratic'))).toEqual([
      ['Gary Trauner', 'Democratic', 28],
    ]);
    expect(find(list, 'House District 2', 'Republican')).toMatchObject({
      writeInTotal: 4,
      candidates: [{ name: 'Hans Hunt', partyText: 'Republican', votes: 919, writeIn: false }],
    });
    expect(list.every((t) => t.partyText === 'Republican' || t.partyText === 'Democratic')).toBe(
      true,
    );
  });

  it('reads a general: the party from each candidate header, questions and retention left out', async () => {
    const { bytes } = await sample('2020_Wyoming_General_Results.zip');
    const list = await wyResults.parse(bytes, '2020-11-03');
    expect(list.map((t) => t.contestName)).toEqual([
      'House District 2',
      'United States President',
      'United States Representative',
      'United States Senator',
    ]);
    const house = find(list, 'United States Representative');
    expect(house.writeInTotal).toBe(2);
    expect(votes(house)).toEqual([
      ['Jeff Haggit', 'CONST.', 58],
      ['Liz Cheney', 'R', 1053],
      ['Lynnette Grey Bull', 'D', 145],
      ['Richard Brubaker', 'L', 31],
    ]);
    expect(votes(find(list, 'United States President'))).toEqual([
      ['Brock Pierce and Karla Ballard', 'I', 11],
      ['Donald J. Trump and Michael R. Pence', 'R', 1118],
      ['Jo Jorgensen and Jeremy "Spike" Cohen', 'L', 21],
      ['Joseph R. Biden and Kamala D. Harris', 'D', 155],
    ]);
  });

  it('reads a workbook of county sheets, summing a contest over the counties', async () => {
    const { bytes } = await sample('2024_Wyoming_General_Results.zip');
    const list = await wyResults.parse(bytes, '2024-11-05');
    // Hand-checked: Niobrara's and Weston's `Total` rows added.
    const president = find(list, 'United States President');
    expect(president.writeInTotal).toBe(22);
    expect(votes(president)).toEqual([
      ['Chase Oliver and Mike ter Maat', 'L', 57],
      ['Donald J. Trump and JD Vance', 'R', 4177],
      ['Kamala D. Harris and Tim Walz', 'D', 490],
    ]);
    expect(find(list, 'House District 2')).toMatchObject({
      writeInTotal: 204,
      candidates: [{ name: 'JD Williams', partyText: 'R', votes: 2709, writeIn: false }],
    });
    expect(list.some((t) => /Supreme Court|Amendment/u.test(t.contestName))).toBe(false);
  });

  it('a sheet titled with another election’s date, or a zip with no workbook, fails', async () => {
    const { bytes } = await sample('2024_Wyoming_General_Results.zip');
    await expect(wyResults.parse(bytes, '2024-08-20')).rejects.toThrow(ResultsFormatError);
    const page = await sample('ElectionResults.html');
    await expect(wyResults.parse(page.bytes, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});

describe('wy-sos-results pages and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['wy-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'wy-sos-results',
      state: 'WY',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
  });

  it('reads the index’s results pages, a page’s zip and the election days', async () => {
    const index = await sample('ElectionResults.html');
    expect(index.url).toBe(WY_INDEX_URL);
    const pages = wyResultsPages(decodeText(index.bytes));
    // The special elections' pages (2014, 2016) are not primary or general pages.
    expect(pages).toHaveLength(14);
    expect(pages[0]).toEqual({
      year: 2026,
      kind: 'primary',
      url: 'https://sos.wyo.gov/Elections/Docs/2026/2026PrimaryResults.aspx',
    });
    const page = await sample('2024GeneralResults.html');
    expect(wyResultsZip(decodeText(page.bytes), page.url)).toBe(
      (await sample('2024_Wyoming_General_Results.zip')).url,
    );
    expect(wyResultsZip('<a href="x.pdf">x</a>', page.url)).toBeNull();
    expect(wyElectionDate(2018, 'primary')).toBe('2018-08-21');
    expect(wyElectionDate(2022, 'primary')).toBe('2022-08-16');
    expect(wyElectionDate(2026, 'primary')).toBe('2026-08-18');
    expect(wyElectionDate(2024, 'general')).toBe('2024-11-05');
  });

  it('lists the dates of the pages that link a zip, and downloads one', async () => {
    const files = [
      'ElectionResults.html',
      '2018PrimaryResults.html',
      '2020GeneralResults.html',
      '2024GeneralResults.html',
      '2026GeneralResults.html',
    ];
    const pages = new Map<string, Uint8Array>();
    for (const file of files) {
      const { bytes, url } = await sample(file);
      pages.set(url, bytes);
    }
    const zip = await sample('2020_Wyoming_General_Results.zip');
    const { ctx, fetcher } = scriptedRun((url) => {
      const page = pages.get(url);
      if (page !== undefined) return { kind: 'body', contentType: 'text/html', body: page };
      if (url === zip.url) return { kind: 'body', contentType: 'application/zip', body: zip.bytes };
      // zz: the other years' pages are not saved; their elections are then not listed.
      return undefined;
    });
    expect(await wyResults.listDates(ctx)).toEqual([
      '2018-08-21',
      '2020-11-03',
      '2024-11-05',
      '2026-11-03',
    ]);
    expect(await wyResults.fetchDate(ctx, '2020-11-03', null)).toMatchObject({
      date: '2020-11-03',
      url: zip.url,
    });
    expect(await wyResults.fetchDate(ctx, '2022-11-08', null)).toBeNull();
    const requests = fetcher.requests.map((r) => [r.mode, r.url]);
    expect(requests[0]).toEqual(['fetch', WY_INDEX_URL]);
    expect(requests.at(-1)).toEqual(['download', zip.url]);
    // The index and the ten results pages from 2018 on, once each.
    expect(requests.filter(([mode]) => mode === 'fetch')).toHaveLength(11);
  });
});

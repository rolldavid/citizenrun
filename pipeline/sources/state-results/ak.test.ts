import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  AK_RESULTS_URL,
  SOURCE,
  SOURCE_IDS,
  akElections,
  akPrecinctExport,
  akResults,
  parseAkExport,
} from './ak.ts';
import { decodeText } from './read.ts';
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
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['ak-doe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ak-doe-results',
      state: 'AK',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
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

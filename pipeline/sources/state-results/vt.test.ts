import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { CIVERA_COLUMNS, civeraDownloadUrl, civeraEvents, parseCiveraText } from './ct.ts';
import { decodeText } from './read.ts';
import { SOURCE, SOURCE_IDS, VT_CONFIG, vtResults } from './vt.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/vt');
const PRIMARY = '2022-08-09';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], district: string, party: string): ContestTally {
  const found = list.find((t) => t.districtText === district && t.partyText === party);
  if (found === undefined) throw new Error(`no contest ${district} ${party}`);
  return found;
}

describe('vt-sos-results parse', () => {
  it('reads a primary: each party’s contest summed over its town rows', async () => {
    const { bytes } = await sample('download_search-2022-08-09.csv');
    const list = await vtResults.parse(bytes, PRIMARY);
    expect(list.map((t) => [t.contestName, t.districtText, t.partyText])).toEqual([
      ['State Senate', 'Chittenden Central', 'Progressive'],
      ['State Senate', 'Grand Isle', 'Democratic'],
    ]);
    // Hand-checked against the file: Grand Isle's district runs over five towns, so no one town is
    // its jurisdiction; `Write-Ins` is the write-in total and the over- and undervote and total
    // lines are no candidates. The precinct rows of Colchester repeat its town rows.
    const grandIsle = find(list, 'Grand Isle', 'Democratic');
    expect(grandIsle).toMatchObject({
      jurisdictionText: null,
      electionLabel: 'Primary Election',
      magnitude: 1,
      writeInTotal: 44,
      candidates: [{ name: 'Richard Mazza', partyText: null, votes: 2977, writeIn: false }],
    });
  });

  it('reads the seat count; a primary with write-ins only has no candidates', async () => {
    const { bytes } = await sample('download_search-2022-08-09.csv');
    const list = await vtResults.parse(bytes, PRIMARY);
    expect(find(list, 'Chittenden Central', 'Progressive')).toMatchObject({
      magnitude: 3,
      candidates: [],
      writeInTotal: 53,
    });
  });
});

describe('vt-sos-results general', () => {
  it('reads a general: a two-seat district of one town, its precinct rows left out', async () => {
    const { bytes } = await sample('download_search-2024-11-05.csv');
    const list = await vtResults.parse(bytes, '2024-11-05');
    // Hand-checked against the file: Bennington's town rows hold its whole count.
    expect(
      list.map((t) => [t.districtText, t.jurisdictionText, t.magnitude, t.writeInTotal]),
    ).toEqual([
      ['Bennington 2', 'Bennington', 2, 52],
      ['Addison 1', 'Middlebury', 2, 163],
    ]);
    const bennington = list[0];
    expect(bennington).toMatchObject({
      contestName: 'State Representative',
      partyText: null,
      electionLabel: 'General Election',
    });
    expect(bennington?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Anthony A. Cook', 'Republican', 1363],
      ['Timothy R. Corcoran Ii', 'Democratic', 2136],
      ['William "Will" Greer', 'Democratic', 1858],
    ]);
  });

  it('keeps multi-town Probate District contests summed as one countywide tally', () => {
    const row = (town: string, votes: string) =>
      [
        '999',
        '320',
        '2022-11-08',
        'General Election',
        '',
        '',
        '',
        '10',
        'Probate Judge',
        '',
        '20',
        'Probate District',
        'Addison',
        '100',
        'Fixture Judge',
        '',
        '',
        town,
        'City/Town',
        town,
        'Total',
        'true',
        '1',
        '1',
        'Democratic',
        votes,
        '',
        '',
        '',
        '',
      ].join(',');
    const csv = [CIVERA_COLUMNS.join(','), row('Middlebury', '1200'), row('Vergennes', '800')].join(
      '\n',
    );
    const list = parseCiveraText(VT_CONFIG, csv, '2022-11-08');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      contestName: 'Probate Judge',
      districtText: 'Addison',
      jurisdictionText: null,
      candidates: [{ name: 'Fixture Judge', partyText: 'Democratic', votes: 2000, writeIn: false }],
    });
  });
});

describe('vt-sos-results search page and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['vt-sos-results']);
    expect(SOURCE).toBe(vtResults);
    expect(SOURCE).toMatchObject({
      id: 'vt-sos-results',
      state: 'VT',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('lists the archive’s elections from 2018 on and downloads one', async () => {
    const page = await sample('search-page.html');
    const primary = await sample('download_search-2022-08-09.csv');
    expect(civeraDownloadUrl(VT_CONFIG.downloadUrl, [322])).toBe(primary.url);
    expect(civeraEvents(VT_CONFIG.sourceId, decodeText(page.bytes))).toContainEqual({
      id: 323,
      date: '2024-03-05',
      label: 'Primary Election',
    });
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === VT_CONFIG.searchUrl)
        return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === primary.url)
        return { kind: 'body', contentType: 'text/csv', body: primary.bytes };
      return undefined;
    });
    expect(await vtResults.listDates(ctx)).toEqual([
      '2018-08-14',
      '2018-11-06',
      '2020-03-03',
      '2020-08-11',
      '2020-11-03',
      '2022-08-09',
      '2022-11-08',
      '2024-03-05',
      '2024-08-13',
      '2024-11-05',
      '2026-08-11',
      '2026-11-03',
    ]);
    expect(await vtResults.fetchDate(ctx, PRIMARY, null)).toMatchObject({
      date: PRIMARY,
      url: primary.url,
    });
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', VT_CONFIG.searchUrl],
      ['download', primary.url],
    ]);
  });

  it('marks exports certified only when official winner determinations are recorded for the date', async () => {
    const stored = {
      date: '2022-11-08',
      objectKey: 'k',
      url: 'https://vt2.elstats.civera.com/api/download_search.csv',
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-23T00:00:00Z',
    };
    const makeRow = (winner: string) =>
      [
        '999',
        '320',
        '2022-11-08',
        'General Election',
        '',
        '',
        '',
        '10',
        'Governor',
        '',
        '1',
        'State',
        'Vermont',
        '100',
        'Fixture Candidate',
        '',
        '',
        '1',
        'City/Town',
        'Montpelier',
        'Total',
        winner,
        '1',
        '1',
        'Democratic',
        '500',
        '',
        '',
        '',
        '',
      ].join(',');

    const certifiedBytes = new TextEncoder().encode(
      `${CIVERA_COLUMNS.join(',')}\n${makeRow('true')}\n`,
    );
    const pendingBytes = new TextEncoder().encode(
      `${CIVERA_COLUMNS.join(',')}\n${makeRow('false')}\n`,
    );
    expect(await vtResults.certifiedStored?.(stored, certifiedBytes)).toBe(true);
    expect(await vtResults.certifiedStored?.(stored, pendingBytes)).toBe(false);
    expect(await vtResults.certifiedStored?.(stored, new TextEncoder().encode('invalid'))).toBe(
      false,
    );
  });
});

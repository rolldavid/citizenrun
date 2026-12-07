import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { STATE_STATISTICS_READERS } from './index.ts';
import { StateStatisticsFileSchema, loadStateStatistics } from './schema.ts';
import type { StateStatisticsEntry } from './schema.ts';
import {
  SOURCE_IDS,
  STATE_STATISTICS_EDITION,
  countyNameKey,
  districtCodes,
  districtKey,
  excelSerialDate,
  fillTemplate,
  findHeader,
  newestLink,
  parseCount,
  parseStatedDate,
  readStateStatistics,
} from './state-statistics.ts';
import type { DistrictLookup } from './state-statistics.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const FIPS = '99';
const ID = 'zz-registration-stats';
const FILE_URL = 'https://stats.example.test/zz/registration.csv';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const DISTRICTS = new Set([
  'tiger:state:99',
  'tiger:county:99001',
  'tiger:county:99003',
  'tiger:cd:9901',
  'tiger:cd:9902',
  'tiger:sldu:99001',
  'tiger:sldl:99001',
  'tiger:sldl:99002',
]);

const COUNTY_NAMES: ReadonlyMap<string, string | null> = new Map([
  ['fixture', 'tiger:county:99001'],
  ['sample', 'tiger:county:99003'],
]);

const LOOKUP: DistrictLookup = {
  state: 'ZZ',
  stateFips: FIPS,
  districts: DISTRICTS,
  countyNames: COUNTY_NAMES,
};

function source(url: string = FILE_URL) {
  return SourceEntrySchema.parse({
    id: ID,
    kind: 'adapter',
    name: 'Fixture registration statistics',
    publisher: 'Fixture election office',
    url,
    terms_url: null,
    terms_read_on: null,
    basis: 'A test fixture.',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
  });
}

function entry(overrides: Partial<StateStatisticsEntry> = {}): StateStatisticsEntry {
  return StateStatisticsFileSchema.parse({
    states: [
      {
        id: ID,
        state: 'ZZ',
        list_format: 'csv_file',
        sheet: null,
        levels: [
          {
            level: 'county',
            label_column: 'District',
            count_column: 'Registered',
            active_column: 'Active',
            filter: { column: 'Level', value: 'County' },
          },
          {
            level: 'sldl',
            label_column: 'District',
            count_column: 'Registered',
            active_column: 'Active',
            filter: { column: 'Level', value: 'House' },
          },
        ],
        as_of: { kind: 'column', column: 'As Of' },
        ...overrides,
      },
    ],
  }).states[0] as StateStatisticsEntry;
}

type Served = { body: Uint8Array | string; contentType: string };

/**
 * A fetcher that answers pages from `pages` (stored under the raw cache, as the real one does)
 * and downloads from `files`; any other URL answers 404. Every request is recorded.
 */
function servingFetcher(
  bucket: MemoryBucket,
  served: { pages?: Record<string, Served>; files?: Record<string, Served> },
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const bytes = (body: Uint8Array | string) =>
    typeof body === 'string' ? new TextEncoder().encode(body) : body;
  const missing: FetchResult = { kind: 'error', status: 404, reason: 'http_status' };
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const page = served.pages?.[req.url];
      if (page === undefined) return missing;
      const written = await bucket.putBytes(
        `cache/raw/${String(requests.length)}.html`,
        bytes(page.body),
        page.contentType,
      );
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: page.contentType,
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: `cache/raw/${String(requests.length)}.html`,
      };
    },
    async download(req, key) {
      requests.push(req);
      const file = served.files?.[req.url];
      if (file === undefined) return missing;
      const written = await bucket.putBytes(key, bytes(file.body), file.contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: file.contentType,
        etag: '"fixture"',
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: `cache/raw/${written.sha256}.bin`,
      };
    },
    stream: () => Promise.reject(new Error('the fixture fetcher streams nothing')),
  };
}

async function csvFixture(): Promise<string> {
  return readFile(join(import.meta.dirname, '__fixtures__', 'zz-statistics.csv'), 'utf8');
}

const INPUT = { districts: DISTRICTS, stateFips: FIPS, fetch: true } as const;

describe('readStateStatistics over a CSV file', () => {
  it('maps the county and legislative rows of one file to their levels', async () => {
    const bucket = createMemoryBucket();
    const fetcher = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: await csvFixture(), contentType: 'text/csv' } },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readStateStatistics(ctx, entry(), INPUT, {
      source: source(),
      countyNames: COUNTY_NAMES,
    });
    expect(
      read.rows.map((row) => [
        row.level,
        row.label,
        row.districtKey,
        row.registered,
        row.active,
        row.asOf,
      ]),
    ).toEqual([
      ['county', 'Fixture', 'tiger:county:99001', 1200, 1100, '2026-11-30'],
      ['county', 'Sample County', 'tiger:county:99003', 800, null, '2026-11-30'],
      ['sldl', 'House District 1', 'tiger:sldl:99001', 900, 850, '2026-11-30'],
      ['sldl', 'House District 2', 'tiger:sldl:99002', 700, 690, '2026-11-30'],
    ]);
    expect(read.rows.every((row) => row.sourceUrl === FILE_URL)).toBe(true);
    expect(read.rows.every((row) => row.checkedAt === '2026-12-06T00:00:00.000Z')).toBe(true);
    // "Nowhere" is no county of stage 1 and "House District 9" no district: each is counted.
    expect(read.unmapped).toEqual({ county: 1, sldl: 1 });
    expect(read.mismatches).toEqual([]);
    expect(read.datasets).toEqual({
      [ID]: {
        edition: STATE_STATISTICS_EDITION,
        downloaded_on: '2026-12-06',
        source_url: FILE_URL,
      },
    });
    expect(
      await bucket.head(bucketKeys.dataset(ID, STATE_STATISTICS_EDITION, 'statistics.csv')),
    ).not.toBeNull();
  });

  it('counts an unmapped legislative label once however many rows carry it', async () => {
    const csv = `${(await csvFixture()).trimEnd()}\r\nHouse,House District 9,10,9,11/30/2026\r\n`;
    const bucket = createMemoryBucket();
    const fetcher = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: csv, contentType: 'text/csv' } },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const read = await readStateStatistics(ctx, entry(), INPUT, {
      source: source(),
      countyNames: COUNTY_NAMES,
    });
    expect(read.unmapped['sldl']).toBe(1);
    expect(read.rows.filter((row) => row.level === 'sldl')).toHaveLength(2);
  });

  it('without --fetch reads the stored copy, and with none gives no rows and says why', async () => {
    const bucket = createMemoryBucket();
    const fetcher = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: await csvFixture(), contentType: 'text/csv' } },
    });
    const deps = { source: source(), countyNames: COUNTY_NAMES };
    const none = await readStateStatistics(
      fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW }),
      entry(),
      { ...INPUT, fetch: false },
      deps,
    );
    expect(none).toEqual({
      rows: [],
      unmapped: {},
      datasets: {},
      mismatches: ['statistics.csv: unavailable (not_fetched)'],
    });
    await readStateStatistics(fixtureContext({ bucket, fetcher, now: NOW }), entry(), INPUT, deps);
    const stored = await readStateStatistics(
      fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW }),
      entry(),
      { ...INPUT, fetch: false },
      deps,
    );
    expect(stored.rows).toHaveLength(4);
    expect(stored.rows[0]?.sourceUrl).toBe(FILE_URL);
  });

  it('a failed request falls back to the stored copy', async () => {
    const bucket = createMemoryBucket();
    const deps = { source: source(), countyNames: COUNTY_NAMES };
    const serving = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: await csvFixture(), contentType: 'text/csv' } },
    });
    await readStateStatistics(
      fixtureContext({ bucket, fetcher: serving, now: NOW }),
      entry(),
      INPUT,
      deps,
    );
    const refusing = servingFetcher(bucket, {});
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher: refusing, now: NOW }),
      entry(),
      INPUT,
      deps,
    );
    expect(refusing.requests.map((req) => req.url)).toEqual([FILE_URL]);
    expect(read.rows).toHaveLength(4);
  });

  it('county names are read from stage 1 when none are given', async () => {
    const bucket = createMemoryBucket();
    await writeStageOutput(bucket, 's01-base', 'ZZ', {
      districts: [
        { source_key: 'tiger:state:99', name: 'Fixture State' },
        { source_key: 'tiger:county:99001', name: 'Fixture County' },
        { source_key: 'tiger:county:99003', name: 'Sample County' },
      ],
    });
    const fetcher = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: await csvFixture(), contentType: 'text/csv' } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry(),
      INPUT,
      {
        source: source(),
      },
    );
    expect(read.rows.filter((row) => row.level === 'county').map((row) => row.districtKey)).toEqual(
      ['tiger:county:99001', 'tiger:county:99003'],
    );
  });
});

describe('readStateStatistics over a workbook', () => {
  it('a filter keeps only its level, and the as-of column may be an Excel date serial', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Fixture Sheet',
        rows: [
          ['Kind', 'Name', 'Total', 'Date'],
          ['County', 'Fixture', 1200, 46296],
          ['Senate', '1', 5000, 46296],
          ['County', 'Sample', 800, 46296],
          ['Congress', '1', 9000, 46296],
        ],
      },
    ]);
    const bucket = createMemoryBucket();
    const url = 'https://stats.example.test/zz/registration.xlsx';
    const fetcher = servingFetcher(bucket, {
      files: { [url]: { body: workbook, contentType: XLSX_TYPE } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        list_format: 'xlsx_file',
        sheet: 'Fixture Sheet',
        levels: [
          {
            level: 'sldu',
            label_column: 'Name',
            count_column: 'Total',
            active_column: null,
            filter: { column: 'Kind', value: 'Senate' },
          },
        ],
        as_of: { kind: 'column', column: 'Date' },
      }),
      INPUT,
      { source: source(url), countyNames: COUNTY_NAMES },
    );
    expect(read.rows.map((row) => [row.level, row.districtKey, row.registered, row.asOf])).toEqual([
      ['sldu', 'tiger:sldu:99001', 5000, '2026-10-01'],
    ]);
    expect(read.unmapped).toEqual({ sldu: 0 });
  });

  it('with no sheet named, each level is read from the sheet whose header names its columns', async () => {
    const workbook = await writeXlsx([
      {
        name: 'By County',
        rows: [
          ['Date', 'County', 'Total'],
          [46296, 'Fixture', 10],
          [46296, 'Sample', 20],
        ],
      },
      {
        name: 'By Congressional District',
        rows: [
          ['Date', 'U.S. Congressional District', 'Total'],
          [46296, 'U.S. Representative 1', 30],
          [46296, 'U.S. Representative 2', 40],
        ],
      },
    ]);
    const bucket = createMemoryBucket();
    const url = 'https://stats.example.test/zz/registration.xlsx';
    const fetcher = servingFetcher(bucket, {
      files: { [url]: { body: workbook, contentType: XLSX_TYPE } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        list_format: 'xlsx_file',
        levels: [
          {
            level: 'county',
            label_column: 'County',
            count_column: 'Total',
            active_column: null,
            filter: null,
          },
          {
            level: 'cd',
            label_column: 'U.S. Congressional District',
            count_column: 'Total',
            active_column: null,
            filter: null,
          },
        ],
        as_of: { kind: 'column', column: 'Date' },
      }),
      INPUT,
      { source: source(url), countyNames: COUNTY_NAMES },
    );
    expect(read.rows.map((row) => [row.districtKey, row.registered])).toEqual([
      ['tiger:county:99001', 10],
      ['tiger:county:99003', 20],
      ['tiger:cd:9901', 30],
      ['tiger:cd:9902', 40],
    ]);
  });

  it('takes the as-of date from the text above a header found below the first row', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Reg Voter',
        rows: [
          ['Information as of 11/30/2026', null, null],
          [null, null, null],
          ['CountyName', null, 'Total Count of All Voters'],
          ['FIXTURE', null, 1234],
          ['SAMPLE', null, 567],
        ],
      },
    ]);
    const bucket = createMemoryBucket();
    const url = 'https://stats.example.test/zz/currentstats.xlsx';
    const fetcher = servingFetcher(bucket, {
      files: { [url]: { body: workbook, contentType: XLSX_TYPE } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        list_format: 'xlsx_file',
        sheet: 'Reg Voter',
        levels: [
          {
            level: 'county',
            label_column: 'CountyName',
            count_column: 'Total Count of All Voters',
            active_column: null,
            filter: null,
          },
        ],
        as_of: { kind: 'page_text', pattern: 'Information as of (\\d{1,2}/\\d{1,2}/\\d{4})' },
      }),
      INPUT,
      { source: source(url), countyNames: COUNTY_NAMES },
    );
    expect(read.rows.map((row) => [row.label, row.districtKey, row.asOf])).toEqual([
      ['FIXTURE', 'tiger:county:99001', '2026-11-30'],
      ['SAMPLE', 'tiger:county:99003', '2026-11-30'],
    ]);
  });

  it('a level whose header is nowhere is a mismatch; the other levels are still read', async () => {
    const workbook = await writeXlsx([
      {
        name: 'By County',
        rows: [
          ['Date', 'County', 'Total'],
          [46296, 'Fixture', 10],
        ],
      },
    ]);
    const bucket = createMemoryBucket();
    const url = 'https://stats.example.test/zz/registration.xlsx';
    const fetcher = servingFetcher(bucket, {
      files: { [url]: { body: workbook, contentType: XLSX_TYPE } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        list_format: 'xlsx_file',
        levels: [
          {
            level: 'county',
            label_column: 'County',
            count_column: 'Total',
            active_column: null,
            filter: null,
          },
          {
            level: 'sldu',
            label_column: 'Senate',
            count_column: 'Total',
            active_column: null,
            filter: null,
          },
        ],
        as_of: { kind: 'column', column: 'Date' },
      }),
      INPUT,
      { source: source(url), countyNames: COUNTY_NAMES },
    );
    expect(read.rows.map((row) => row.districtKey)).toEqual(['tiger:county:99001']);
    expect(read.mismatches).toEqual(['sldu: no sheet has a header naming Senate, Total, Date']);
  });
});

const PAGE = 'https://stats.example.test/zz/statistics.html';
const LINKS = `<html><body>
  <a href="/zz/csv/By_House_2026_10_01_053000.csv">October</a>
  <a href="/zz/csv/By_House_2026_12_01_054018.csv">November</a>
  <a href="/zz/csv/By_House_2026_11_01_054000.csv">October again</a>
  <a href="https://elsewhere.example.test/zz/csv/By_House_2027_01_01_000000.csv">another host</a>
  <a href="/zz/csv/By_Locality_2026_12_01_054510.csv">Localities</a>
</body></html>`;

describe('readStateStatistics with a listing or a template', () => {
  it("follows each level's newest link on the listing page's own host and dates it by the URL", async () => {
    const house =
      'House,Precinct,All,District All\nHSE 001,P1,10,25\nHSE 001,P2,15,25\nHSE 002,P3,7,7\nHSE ,P4,1,1\n';
    const locality =
      'Locality,AllVoters,ActiveVoters\nLocality: 001 FIXTURE,"1,000",900\nLocality: 001 FIXTURE,200,150\nLocality: 003 SAMPLE,50,\n';
    const bucket = createMemoryBucket();
    const fetcher = servingFetcher(bucket, {
      pages: { [PAGE]: { body: LINKS, contentType: 'text/html; charset=utf-8' } },
      files: {
        'https://stats.example.test/zz/csv/By_House_2026_12_01_054018.csv': {
          body: house,
          contentType: 'text/csv',
        },
        'https://stats.example.test/zz/csv/By_Locality_2026_12_01_054510.csv': {
          body: locality,
          contentType: 'text/csv',
        },
      },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        source: {
          kind: 'listing',
          link_pattern: '/By_Locality_(?<yyyy>\\d{4})_(?<mm>\\d{2})_(?<dd>\\d{2})_\\d{6}\\.csv$',
        },
        levels: [
          {
            level: 'county',
            label_column: 'Locality',
            label_pattern: '^Locality: (\\d{3}) ',
            count_column: 'AllVoters',
            active_column: 'ActiveVoters',
            filter: null,
            aggregate: 'sum',
          },
          {
            level: 'sldl',
            label_column: 'House',
            count_column: 'District All',
            active_column: null,
            filter: null,
            aggregate: 'repeated',
            link_pattern: '/By_House_(?<yyyy>\\d{4})_(?<mm>\\d{2})_(?<dd>\\d{2})_\\d{6}\\.csv$',
          },
        ],
        as_of: { kind: 'url_date', pattern: '_(\\d{4}_\\d{2}_\\d{2})_\\d{6}\\.csv$' },
      }),
      INPUT,
      { source: source(PAGE), countyNames: COUNTY_NAMES },
    );
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      PAGE,
      'https://stats.example.test/zz/csv/By_Locality_2026_12_01_054510.csv',
      'https://stats.example.test/zz/csv/By_House_2026_12_01_054018.csv',
    ]);
    expect(
      read.rows.map((row) => [row.level, row.districtKey, row.registered, row.active, row.asOf]),
    ).toEqual([
      // The precinct rows of a locality are summed; an active count missing on one leaves it null.
      ['county', 'tiger:county:99001', 1200, 1050, '2026-12-01'],
      ['county', 'tiger:county:99003', 50, null, '2026-12-01'],
      // The district total each precinct row repeats is taken once.
      ['sldl', 'tiger:sldl:99001', 25, null, '2026-12-01'],
      ['sldl', 'tiger:sldl:99002', 7, null, '2026-12-01'],
    ]);
    // "HSE" names no district and is counted.
    expect(read.unmapped).toEqual({ county: 0, sldl: 1 });
  });

  it('rows of one district that repeat different totals are not read', async () => {
    const house = 'House,District All\nHSE 001,25\nHSE 001,26\nHSE 002,7\n';
    const bucket = createMemoryBucket();
    const url = 'https://stats.example.test/zz/house_2026_12_01.csv';
    const fetcher = servingFetcher(bucket, {
      files: { [url]: { body: house, contentType: 'text/csv' } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        levels: [
          {
            level: 'sldl',
            label_column: 'House',
            count_column: 'District All',
            active_column: null,
            filter: null,
            aggregate: 'repeated',
          },
        ],
        as_of: { kind: 'url_date', pattern: '_(\\d{4}_\\d{2}_\\d{2})\\.csv$' },
      }),
      INPUT,
      { source: source(url), countyNames: COUNTY_NAMES },
    );
    expect(read.rows.map((row) => [row.districtKey, row.registered])).toEqual([
      ['tiger:sldl:99002', 7],
    ]);
  });

  it("a template is tried for the run's month and then earlier months until one answers", async () => {
    const bucket = createMemoryBucket();
    const october = 'https://stats.example.test/zz/2026/10-2026-registration.csv';
    const fetcher = servingFetcher(bucket, {
      files: {
        [october]: {
          body: 'Level,District,Registered,Active,As Of\nCounty,Fixture,5,4,10/01/2026\n',
          contentType: 'text/csv',
        },
      },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({
        source: {
          kind: 'template',
          template: 'https://stats.example.test/zz/{yyyy}/{mm}-{yyyy}-registration.csv',
        },
      }),
      INPUT,
      { source: source(), countyNames: COUNTY_NAMES },
    );
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      'https://stats.example.test/zz/2026/12-2026-registration.csv',
      'https://stats.example.test/zz/2026/11-2026-registration.csv',
      october,
    ]);
    expect(read.rows.map((row) => [row.districtKey, row.asOf, row.sourceUrl])).toEqual([
      ['tiger:county:99001', '2026-10-01', october],
    ]);
  });

  it('an as-of rule the URL does not satisfy is a mismatch and reads nothing', async () => {
    const bucket = createMemoryBucket();
    const fetcher = servingFetcher(bucket, {
      files: { [FILE_URL]: { body: await csvFixture(), contentType: 'text/csv' } },
    });
    const read = await readStateStatistics(
      fixtureContext({ bucket, fetcher, now: NOW }),
      entry({ as_of: { kind: 'url_date', pattern: '(\\d{8})' } }),
      INPUT,
      { source: source(), countyNames: COUNTY_NAMES },
    );
    expect(read.rows).toEqual([]);
    expect(read.mismatches).toEqual([
      'county: the file URL states no date the as-of pattern reads',
      'sldl: the file URL states no date the as-of pattern reads',
    ]);
  });
});

describe('the parts of the reader', () => {
  it('reads the dates states write and refuses the rest', () => {
    expect(parseStatedDate('11/30/2026')).toBe('2026-11-30');
    expect(parseStatedDate('2026-12-01')).toBe('2026-12-01');
    expect(parseStatedDate('2026_12_01')).toBe('2026-12-01');
    expect(parseStatedDate('20261201')).toBe('2026-12-01');
    expect(parseStatedDate('1-5-2026')).toBe('2026-01-05');
    expect(parseStatedDate('November 30, 2026')).toBe('2026-11-30');
    expect(parseStatedDate('Nov. 30 2026')).toBe('2026-11-30');
    expect(parseStatedDate('02/30/2026')).toBeNull();
    expect(parseStatedDate('October 2026')).toBeNull();
    expect(parseStatedDate('')).toBeNull();
    expect(excelSerialDate(46296)).toBe('2026-10-01');
    expect(excelSerialDate(46296.75)).toBe('2026-10-01');
    expect(excelSerialDate(0)).toBeNull();
  });

  it('reads counts with and without thousands commas and nothing else', () => {
    expect(parseCount(1200)).toBe(1200);
    expect(parseCount('1,200')).toBe(1200);
    expect(parseCount(' 6,529,107 ')).toBe(6_529_107);
    expect(parseCount('1200')).toBe(1200);
    for (const bad of [-1, 1.5, '12,00', '-88', '', null, 'n/a', true]) {
      expect(parseCount(bad), String(bad)).toBeNull();
    }
  });

  it('finds the header within the first rows only', () => {
    const rows = [['title'], [], ['A', 'B', 'C']];
    expect(findHeader(rows, ['C', 'A'])).toEqual({
      row: 2,
      positions: new Map([
        ['C', 2],
        ['A', 0],
      ]),
    });
    const deep = [...Array.from({ length: 30 }, () => ['x']), ['A', 'B']];
    expect(findHeader(deep, ['A'])).toBeNull();
  });

  it('maps county codes and names, and a name two counties share to nothing', () => {
    expect(districtKey('county', '001', LOOKUP)).toBe('tiger:county:99001');
    expect(districtKey('county', '99003', LOOKUP)).toBe('tiger:county:99003');
    expect(districtKey('county', '01003', LOOKUP)).toBeNull();
    expect(districtKey('county', 'SAMPLE COUNTY', LOOKUP)).toBe('tiger:county:99003');
    expect(districtKey('county', 'Elsewhere', LOOKUP)).toBeNull();
    const shared = { ...LOOKUP, countyNames: new Map([['fixture', null]]) };
    expect(districtKey('county', 'Fixture', shared)).toBeNull();
    expect(countyNameKey("St. Fixture's  Parish")).toBe('st fixtures');
    expect(districtKey('cd', '1', LOOKUP)).toBe('tiger:cd:9901');
    expect(districtKey('cd', '7', LOOKUP)).toBeNull();
    expect(districtKey('sldl', '002', LOOKUP)).toBe('tiger:sldl:99002');
  });

  it('takes district numbers from labels with one shared prefix and leaves named districts whole', () => {
    expect([
      ...districtCodes('sldu', ['Fixture Senate 1', 'Fixture Senate 40', '7'], undefined),
    ]).toEqual([
      ['Fixture Senate 1', '1'],
      ['Fixture Senate 40', '40'],
      ['7', '7'],
    ]);
    // Lettered and named districts (as in New England) are never turned into numbers.
    expect([
      ...districtCodes('sldl', ['Fixture-Lettered 12', 'Sample-Named 3', 'Third A'], undefined),
    ]).toEqual([
      ['Fixture-Lettered 12', null],
      ['Sample-Named 3', null],
      ['Third A', null],
    ]);
    expect([...districtCodes('sldl', ['HSE 001', 'HSE'], '^HSE (\\d+)$')]).toEqual([
      ['HSE 001', '001'],
      ['HSE', null],
    ]);
  });

  it('takes the newest matching link of the page host and fills a template', () => {
    expect(
      newestLink(
        LINKS,
        PAGE,
        '/By_House_(?<yyyy>\\d{4})_(?<mm>\\d{2})_(?<dd>\\d{2})_\\d{6}\\.csv$',
      ),
    ).toBe('https://stats.example.test/zz/csv/By_House_2026_12_01_054018.csv');
    expect(newestLink(LINKS, PAGE, '/By_Senate_(?<yyyy>\\d{4})')).toBeNull();
    expect(
      fillTemplate('https://x.test/{yyyy}/{mm}-{m}-{month}-{Month}-{MONTH}.xlsx', 2026, 3),
    ).toBe('https://x.test/2026/03-3-march-March-MARCH.xlsx');
  });
});

describe('the registry', () => {
  it("SOURCE_IDS are the register's ids, and every one has the reader", async () => {
    const register = await loadStateStatistics();
    expect([...SOURCE_IDS].sort()).toEqual(register.states.map((item) => item.id).sort());
    for (const id of SOURCE_IDS) {
      expect(STATE_STATISTICS_READERS[id], id).toBe(readStateStatistics);
    }
  });
});

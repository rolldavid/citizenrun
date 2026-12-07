import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  WikidataQueryError,
  WikidataStateFipsError,
  localHoldersQuery,
  localHoldersUrl,
  parseLocalHolders,
  wikidataLocalHolders,
} from './wikidata-local.ts';
import type { LocalPositionHolder } from './wikidata-local.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'wikidata-local');
const ENTITY = 'http://www.wikidata.org/entity/';

async function zz(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(FIXTURES, name), 'utf8'));
}

type Fields = {
  code: string;
  kind?: string;
  position: string;
  role?: string;
  person: string;
  label: string;
  start?: string;
  precision?: string;
  image?: string;
};

/** A made-up SPARQL answer in the saved answer's shape. */
function answer(rows: readonly Fields[]): unknown {
  return {
    head: { vars: [] },
    results: {
      bindings: rows.map((row) => ({
        unit: { type: 'uri', value: `${ENTITY}Q999000001` },
        kind: { type: 'literal', value: row.kind ?? 'place' },
        code: { type: 'literal', value: row.code },
        position: { type: 'uri', value: `${ENTITY}${row.position}` },
        role: { type: 'literal', value: row.role ?? 'mayor' },
        person: { type: 'uri', value: `${ENTITY}${row.person}` },
        personLabel: { type: 'literal', value: row.label },
        ...(row.start === undefined ? {} : { start: { type: 'literal', value: row.start } }),
        ...(row.precision === undefined
          ? {}
          : { startPrecision: { type: 'literal', value: row.precision } }),
        ...(row.image === undefined ? {} : { image: { type: 'uri', value: row.image } }),
      })),
    },
  };
}

// Washington (53), read 2026-12-06. Twelve bindings: Spokane's position names two current holders
// (one with no English label), so neither is kept; Snohomish County's and one city's sole holder
// have no English label; Bellevue's start is given to the month only.
const WA_HOLDERS: readonly LocalPositionHolder[] = [
  {
    unitFips: '5305210',
    unitKind: 'place',
    positionQid: 'Q81875649',
    role: 'mayor',
    personQid: 'Q111972824',
    label: 'Lynne Robinson',
    start: null,
    photoFile: null,
  },
  {
    unitFips: '5315290',
    unitKind: 'place',
    positionQid: 'Q109620193',
    role: 'mayor',
    personQid: 'Q115027281',
    label: 'Margaret Harto',
    start: null,
    photoFile: null,
  },
  {
    unitFips: '5322640',
    unitKind: 'place',
    positionQid: 'Q109302642',
    role: 'mayor',
    personQid: 'Q112136800',
    label: 'Cassie Franklin',
    start: '2018-01-01',
    photoFile: null,
  },
  {
    unitFips: '5335940',
    unitKind: 'place',
    positionQid: 'Q109620217',
    role: 'mayor',
    personQid: 'Q126166214',
    label: 'Kelli Curtis',
    start: null,
    photoFile: null,
  },
  {
    unitFips: '53053',
    unitKind: 'county',
    positionQid: 'Q109801902',
    role: 'county_executive',
    personQid: 'Q135647405',
    label: 'Ryan Mello',
    start: '2025-01-01',
    photoFile: null,
  },
  {
    unitFips: '5363000',
    unitKind: 'place',
    positionQid: 'Q32945293',
    role: 'mayor',
    personQid: 'Q135927619',
    label: 'Katie Wilson',
    start: '2026-01-01',
    photoFile: 'Katie Wilson Seattle mayoral candidate (cropped).jpg',
  },
  {
    unitFips: '5372625',
    unitKind: 'place',
    positionQid: 'Q19864152',
    role: 'mayor',
    personQid: 'Q127603458',
    label: 'Thomas McLeod',
    start: '2024-01-01',
    photoFile: null,
  },
  {
    unitFips: '5374060',
    unitKind: 'place',
    positionQid: 'Q109302604',
    role: 'mayor',
    personQid: 'Q16213603',
    label: 'Tim Leavitt',
    start: null,
    photoFile: 'Tim Leavitt 2009.jpg',
  },
];

describe('wikidataLocalHolders', () => {
  it('the saved answer parses to hand-counted holders', async () => {
    const sample = await readSavedSample(join(FIXTURES, 'wa.json'));
    expect(sample.meta.url).toBe(localHoldersUrl('53'));
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: sample.bytes,
      contentType: sample.meta.contentType,
    }));
    const holders = await wikidataLocalHolders(s09Context(bucket, fetcher), '53');
    expect(holders).toEqual([...WA_HOLDERS].sort((a, b) => (a.unitFips < b.unitFips ? -1 : 1)));
    expect(holders).toHaveLength(8);
    expect(fetcher.requests).toHaveLength(1);
    const req = fetcher.requests[0]?.req;
    expect(req?.class).toBe('api');
    expect(req?.headers).toEqual({ Accept: 'application/sparql-results+json' });
    expect(req?.url).toBe(localHoldersUrl('53'));
    const url = new URL(req?.url ?? '');
    expect(url.origin + url.pathname).toBe('https://query.wikidata.org/sparql');
    expect(url.searchParams.get('query')).toBe(localHoldersQuery('53'));
  });

  it('a holder with an end time is absent', async () => {
    expect(localHoldersQuery('53')).toContain('FILTER NOT EXISTS { ?st pq:P582 ?end }');
    expect(parseLocalHolders(await zz('zz-ended.json'))).toEqual([
      {
        unitFips: '5399001',
        unitKind: 'place',
        positionQid: 'Q999000101',
        role: 'mayor',
        personQid: 'Q999000202',
        label: 'Fixture Member 2',
        start: '2022-01-03',
        photoFile: null,
      },
    ]);
  });

  it('a label that is only a Q-id is dropped', () => {
    const holders = parseLocalHolders(
      answer([
        { code: '5399001', position: 'Q999000101', person: 'Q999000201', label: 'Q999000201' },
        { code: '5399002', position: 'Q999000102', person: 'Q999000202', label: '  ' },
        {
          code: '5399003',
          position: 'Q999000103',
          person: 'Q999000203',
          label: 'Fixture Member 3',
        },
      ]),
    );
    expect(holders.map((holder) => holder.personQid)).toEqual(['Q999000203']);
  });

  it('a position naming two current holders keeps neither', () => {
    const holders = parseLocalHolders(
      answer([
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000201',
          label: 'Fixture Member 1',
        },
        { code: '5399001', position: 'Q999000101', person: 'Q999000202', label: 'Q999000202' },
        {
          code: '5399002',
          position: 'Q999000102',
          person: 'Q999000203',
          label: 'Fixture Member 3',
        },
      ]),
    );
    expect(holders.map((holder) => holder.personQid)).toEqual(['Q999000203']);
  });

  it('a start is kept only to the day, one statement gives one holder, and the photo is decoded', () => {
    const image = 'http://commons.wikimedia.org/wiki/Special:FilePath/';
    const holders = parseLocalHolders(
      answer([
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          start: '2019-01-01T00:00:00Z',
          precision: '9',
          image: `${image}Fixture%20Member%201%20%282020%29.jpg`,
        },
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          image: `${image}A%20second%20file.jpg`,
        },
        {
          code: '53999',
          kind: 'county',
          role: 'county_executive',
          position: 'Q999000102',
          person: 'Q999000202',
          label: 'Fixture Member 2',
          start: '2023-01-02T00:00:00Z',
          precision: '11',
        },
        {
          code: '53999',
          kind: 'county',
          role: 'county_executive',
          position: 'Q999000102',
          person: 'Q999000202',
          label: 'Fixture Member 2',
          start: '2023-01-09T00:00:00Z',
          precision: '11',
        },
        // a place code of the wrong length and an unknown role are not units of this query
        { code: '539999', position: 'Q999000103', person: 'Q999000203', label: 'Fixture Member 3' },
        {
          code: '5399004',
          role: 'governor',
          position: 'Q999000104',
          person: 'Q999000204',
          label: 'Fixture Member 4',
        },
      ]),
    );
    expect(holders).toEqual([
      {
        unitFips: '5399001',
        unitKind: 'place',
        positionQid: 'Q999000101',
        role: 'mayor',
        personQid: 'Q999000201',
        label: 'Fixture Member 1',
        start: null,
        photoFile: 'A second file.jpg',
      },
      {
        unitFips: '53999',
        unitKind: 'county',
        positionQid: 'Q999000102',
        role: 'county_executive',
        personQid: 'Q999000202',
        label: 'Fixture Member 2',
        start: null,
        photoFile: null,
      },
    ]);
  });

  it("the query names the state's FIPS prefix and no other", async () => {
    const query = localHoldersQuery('48');
    expect(query).toContain('FILTER(REGEX(?code, "^48[0-9]{5}$"))');
    expect(query).toContain('FILTER(REGEX(?code, "^48[0-9]{3}$"))');
    expect([...query.matchAll(/"\^(\d+)\[/g)].map((match) => match[1])).toEqual(['48', '48']);
    expect(query).toContain('wdt:P774 ?raw');
    expect(query).toContain('wdt:P882 ?raw');
    expect(query).toContain('?position wdt:P279* wd:Q30185 .');
    expect(query).toContain('?position wdt:P279* wd:Q2998914 .');
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => undefined);
    const ctx = s09Context(bucket, fetcher);
    for (const bad of ['5', '530', 'WA', '5"', '']) {
      expect(() => localHoldersQuery(bad)).toThrow(WikidataStateFipsError);
      await expect(wikidataLocalHolders(ctx, bad)).rejects.toBeInstanceOf(WikidataStateFipsError);
    }
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a refused query throws WikidataQueryError', async () => {
    const bucket = createMemoryBucket();
    const refused = scriptFetcher(bucket, () => ({ kind: 'disallowed', reason: 'blocked_host' }));
    await expect(wikidataLocalHolders(s09Context(bucket, refused), '53')).rejects.toMatchObject({
      constructor: WikidataQueryError,
      reason: 'blocked_host',
    });
    const garbled = scriptFetcher(bucket, () => ({
      body: '{"results":{}}',
      contentType: 'application/sparql-results+json',
    }));
    await expect(wikidataLocalHolders(s09Context(bucket, garbled), '53')).rejects.toMatchObject({
      constructor: WikidataQueryError,
      reason: 'invalid_shape',
    });
  });
});

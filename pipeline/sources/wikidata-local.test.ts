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
  localPastHoldersQuery,
  localPastHoldersUrl,
  mergeNationalMayorsWithPositionHolders,
  nationalMayorsQuery,
  nationalMayorsUrl,
  parseLocalHolders,
  parseLocalPastHolders,
  parseNationalMayors,
  wikidataLocalHolders,
  wikidataNationalMayors,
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

type PastFields = {
  st?: string;
  person: string;
  label: string;
  start?: string;
  startPrecision?: string;
  end?: string;
  refUrl?: string;
  statedIn?: string;
};

/** A made-up answer to the past holdings query: Fixtureville's mayor position (Q999000101). */
function pastAnswer(rows: readonly PastFields[]): unknown {
  const time = (value: string) => ({ type: 'literal', value });
  return {
    head: { vars: [] },
    results: {
      bindings: rows.map((row) => ({
        unit: { type: 'uri', value: `${ENTITY}Q999000001` },
        kind: { type: 'literal', value: 'place' },
        code: { type: 'literal', value: '5399001' },
        position: { type: 'uri', value: `${ENTITY}Q999000101` },
        role: { type: 'literal', value: 'mayor' },
        ...(row.st === undefined
          ? {}
          : { st: { type: 'uri', value: `${ENTITY}statement/${row.st}` } }),
        person: { type: 'uri', value: `${ENTITY}${row.person}` },
        personLabel: { type: 'literal', value: row.label },
        ...(row.start === undefined
          ? {}
          : {
              start: time(row.start),
              startPrecision: time(row.startPrecision ?? '11'),
            }),
        ...(row.end === undefined ? {} : { end: time(row.end), endPrecision: time('11') }),
        ...(row.refUrl === undefined ? {} : { refUrl: { type: 'uri', value: row.refUrl } }),
        ...(row.statedIn === undefined ? {} : { statedIn: { type: 'uri', value: row.statedIn } }),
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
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
    end: null,
    reference: null,
    photoFile: 'Tim Leavitt 2009.jpg',
  },
];

describe('wikidataLocalHolders', () => {
  it('the saved answer parses to hand-counted holders', async () => {
    const sample = await readSavedSample(join(FIXTURES, 'wa.json'));
    // The captured request predates the FIPS prefilter and earlier P39 join.
    // Every other byte of the saved query, including the full FIPS checks, must agree.
    const joinClauses = '  ?st ps:P39 ?position .\n  ?person p:P39 ?st .\n';
    const captured = localHoldersQuery('53')
      .replaceAll(' FILTER(STRSTARTS(?raw, "53"))', '')
      .replace(joinClauses, '')
      .replace('  ?st wikibase:rank', joinClauses + '  ?st wikibase:rank')
      .replace('wikibase:language "en,mul"', 'wikibase:language "en"');
    expect(sample.meta.url).toBe(
      'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(captured),
    );
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: sample.bytes,
      contentType: sample.meta.contentType,
    }));
    const holders = await wikidataLocalHolders(s09Context(bucket, fetcher), '53');
    expect(holders).toEqual([...WA_HOLDERS].sort((a, b) => (a.unitFips < b.unitFips ? -1 : 1)));
    expect(holders).toHaveLength(8);
    // The current holders' query, then the past holdings' query (whose answer here is the same
    // saved one, with no ended statement in it, so it adds no one).
    expect(fetcher.requests).toHaveLength(2);
    const req = fetcher.requests[0]?.req;
    expect(req?.class).toBe('api');
    expect(req?.headers).toEqual({ Accept: 'application/sparql-results+json' });
    expect(req?.url).toBe(localHoldersUrl('53'));
    const url = new URL(req?.url ?? '');
    expect(url.origin + url.pathname).toBe('https://query.wikidata.org/sparql');
    expect(url.searchParams.get('query')).toBe(localHoldersQuery('53'));
    const past = fetcher.requests[1]?.req;
    expect(past?.class).toBe('api');
    expect(past?.headers).toEqual({ Accept: 'application/sparql-results+json' });
    expect(past?.url).toBe(localPastHoldersUrl('53'));
    expect(new URL(past?.url ?? '').searchParams.get('query')).toBe(localPastHoldersQuery('53'));
  });

  it('the past query reads statements ended since 2017 with their start, end and reference', () => {
    const query = localPastHoldersQuery('53');
    expect(query).toContain('?st pqv:P582 ?endValue');
    expect(query).toContain('FILTER(?end >= "2017-01-01T00:00:00Z"^^xsd:dateTime)');
    expect(query).toContain('OPTIONAL { ?st pqv:P580 ?startValue');
    expect(query).toContain('pr:P854 ?refUrl');
    expect(query).toContain('pr:P248 ?statedIn');
    expect(query).toContain('FILTER(?rank != wikibase:DeprecatedRank)');
    // a past holder who has died since is still a past holder
    expect(query).not.toContain('P570');
    expect(query).not.toContain('FILTER NOT EXISTS');
    expect(query).toContain('FILTER(REGEX(?code, "^53[0-9]{5}$"))');
    expect(query).toContain('?position wdt:P279* wd:Q30185 .');
    expect(() => localPastHoldersQuery('5')).toThrow(WikidataStateFipsError);
  });

  it('a mayor whose statement ended in 2019 is a past holder; one with no start, or a coarse start, is none', () => {
    const holders = parseLocalPastHolders(
      pastAnswer([
        // two references multiply the rows of one statement
        {
          st: 'Q999000201-AAAA',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          start: '2014-01-06T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
          refUrl: 'https://www.example.gov/fixture-mayors',
        },
        {
          st: 'Q999000201-AAAA',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          start: '2014-01-06T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
          statedIn: `${ENTITY}Q999000900`,
        },
        // the successor, whose statement also ended: several past holders of one position stay
        {
          st: 'Q999000202-BBBB',
          person: 'Q999000202',
          label: 'Fixture Member 2',
          start: '2019-01-07T00:00:00Z',
          end: '2023-01-02T00:00:00Z',
          statedIn: `${ENTITY}Q999000900`,
        },
        // no start: never invented
        {
          st: 'Q999000203-CCCC',
          person: 'Q999000203',
          label: 'Fixture Member 3',
          end: '2020-06-30T00:00:00Z',
        },
        // a start given to the year only
        {
          st: 'Q999000204-DDDD',
          person: 'Q999000204',
          label: 'Fixture Member 4',
          start: '2016-01-01T00:00:00Z',
          startPrecision: '9',
          end: '2020-06-30T00:00:00Z',
        },
        // an end before the floor, an end before its start, and no English label
        {
          st: 'Q999000205-EEEE',
          person: 'Q999000205',
          label: 'Fixture Member 5',
          start: '2012-01-02T00:00:00Z',
          end: '2016-12-31T00:00:00Z',
        },
        {
          st: 'Q999000206-FFFF',
          person: 'Q999000206',
          label: 'Fixture Member 6',
          start: '2021-01-02T00:00:00Z',
          end: '2020-12-31T00:00:00Z',
        },
        {
          st: 'Q999000207-GGGG',
          person: 'Q999000207',
          label: 'Q999000207',
          start: '2018-01-02T00:00:00Z',
          end: '2020-12-31T00:00:00Z',
        },
        // a binding with no statement node names no statement
        {
          person: 'Q999000208',
          label: 'Fixture Member 8',
          start: '2018-01-02T00:00:00Z',
          end: '2020-12-31T00:00:00Z',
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
        start: '2014-01-06',
        end: '2019-01-07',
        reference: 'https://www.example.gov/fixture-mayors',
        photoFile: null,
      },
      {
        unitFips: '5399001',
        unitKind: 'place',
        positionQid: 'Q999000101',
        role: 'mayor',
        personQid: 'Q999000202',
        label: 'Fixture Member 2',
        start: '2019-01-07',
        end: '2023-01-02',
        reference: 'https://www.wikidata.org/wiki/Q999000900',
        photoFile: null,
      },
    ]);
    // The current parser reads none of them: each has an end time.
    expect(
      parseLocalHolders(
        pastAnswer([
          {
            st: 'Q1-A',
            person: 'Q999000201',
            label: 'Fixture Member 1',
            start: '2014-01-06T00:00:00Z',
            end: '2019-01-07T00:00:00Z',
          },
        ]),
      ),
    ).toEqual([]);
  });

  it('a statement given two different ends gives no past holder', () => {
    const holders = parseLocalPastHolders(
      pastAnswer([
        {
          st: 'Q999000201-AAAA',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          start: '2014-01-06T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
        },
        {
          st: 'Q999000201-AAAA',
          person: 'Q999000201',
          label: 'Fixture Member 1',
          start: '2014-01-06T00:00:00Z',
          end: '2019-02-07T00:00:00Z',
        },
      ]),
    );
    expect(holders).toEqual([]);
  });

  it('the past holders follow the current ones, and a failed past query fails the read', async () => {
    const bucket = createMemoryBucket();
    const current = answer([
      { code: '5399002', position: 'Q999000102', person: 'Q999000209', label: 'Fixture Member 9' },
    ]);
    const past = pastAnswer([
      {
        st: 'Q999000201-AAAA',
        person: 'Q999000201',
        label: 'Fixture Member 1',
        start: '2014-01-06T00:00:00Z',
        end: '2019-01-07T00:00:00Z',
      },
    ]);
    const fetcher = scriptFetcher(bucket, (req) => ({
      body: JSON.stringify(req.url === localPastHoldersUrl('53') ? past : current),
      contentType: 'application/sparql-results+json',
    }));
    const holders = await wikidataLocalHolders(s09Context(bucket, fetcher), '53');
    expect(holders.map((holder) => [holder.personQid, holder.start, holder.end])).toEqual([
      ['Q999000209', null, null],
      ['Q999000201', '2014-01-06', '2019-01-07'],
    ]);
    const refusedPast = scriptFetcher(bucket, (req) =>
      req.url === localPastHoldersUrl('53')
        ? { kind: 'disallowed', reason: 'blocked_host' }
        : { body: JSON.stringify(current), contentType: 'application/sparql-results+json' },
    );
    await expect(wikidataLocalHolders(s09Context(bucket, refusedPast), '53')).rejects.toMatchObject(
      { constructor: WikidataQueryError, reason: 'blocked_host' },
    );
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
        end: null,
        reference: null,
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
        end: null,
        reference: null,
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
        end: null,
        reference: null,
        photoFile: null,
      },
    ]);
  });

  it('filters the state and joins actual holdings before expanding position classes', () => {
    for (const query of [localHoldersQuery('39'), localPastHoldersQuery('39')]) {
      expect(query.match(/FILTER\(STRSTARTS\(\?raw, "39"\)\)/g)).toHaveLength(2);
      expect(query).toContain('?st ps:P39 ?position .\n  ?person p:P39 ?st .');
      expect(query.indexOf('ps:P39')).toBeLessThan(query.indexOf('wdt:P279*'));
    }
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

  it('requests en,mul labels on local queries and provides national P6 mayor query beside P39 positions', async () => {
    expect(localHoldersQuery('53')).toContain('wikibase:language "en,mul"');
    expect(localPastHoldersQuery('53')).toContain('wikibase:language "en,mul"');

    const national = nationalMayorsQuery();
    expect(national).toContain('?unit p:P6 ?st .');
    expect(national).toContain('?unit wdt:P774 ?raw .');
    expect(national).toContain('wikibase:language "en,mul"');
    expect(nationalMayorsUrl()).toContain(encodeURIComponent('?unit p:P6 ?st .'));

    const stateOnly = nationalMayorsQuery('53');
    expect(stateOnly).toContain('FILTER(STRSTARTS(?raw, "53"))');
    expect(stateOnly).toContain('FILTER(REGEX(?fips, "^53[0-9]{5}$"))');
    expect(() => nationalMayorsQuery('WA')).toThrow(WikidataStateFipsError);

    const parsed = parseNationalMayors({
      head: { vars: [] },
      results: {
        bindings: [
          {
            unit: { type: 'uri', value: `${ENTITY}Q1001` },
            fips: { type: 'literal', value: '53-63000' },
            person: { type: 'uri', value: `${ENTITY}Q2001` },
            personLabel: { type: 'literal', value: 'Jordan Example' },
            start: { type: 'literal', value: '2024-01-01T00:00:00Z' },
            startPrecision: { type: 'literal', value: '11' },
            image: {
              type: 'uri',
              value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Jordan_Example.jpg',
            },
            site: { type: 'uri', value: 'https://seattle.gov/mayor' },
          },
          // Q-id-only label dropped
          {
            unit: { type: 'uri', value: `${ENTITY}Q1002` },
            fips: { type: 'literal', value: '5305210' },
            person: { type: 'uri', value: `${ENTITY}Q2002` },
            personLabel: { type: 'literal', value: 'Q2002' },
          },
          // Ambiguous place with two current P6 holders dropped
          {
            unit: { type: 'uri', value: `${ENTITY}Q1003` },
            fips: { type: 'literal', value: '5370000' },
            person: { type: 'uri', value: `${ENTITY}Q2003` },
            personLabel: { type: 'literal', value: 'First Mayor' },
          },
          {
            unit: { type: 'uri', value: `${ENTITY}Q1003` },
            fips: { type: 'literal', value: '5370000' },
            person: { type: 'uri', value: `${ENTITY}Q2004` },
            personLabel: { type: 'literal', value: 'Second Mayor' },
          },
        ],
      },
    });
    expect(parsed).toEqual([
      {
        unitQid: 'Q1001',
        unitFips: '5363000',
        personQid: 'Q2001',
        label: 'Jordan Example',
        start: '2024-01-01',
        photoFile: 'Jordan Example.jpg',
        website: 'https://seattle.gov/mayor',
      },
    ]);

    // Merging keeps existing P39 mayors and county executives and adds only uncovered P6 places.
    const existing: LocalPositionHolder[] = [
      {
        unitFips: '53033',
        unitKind: 'county',
        positionQid: 'Q9001',
        role: 'county_executive',
        personQid: 'Q9101',
        label: 'County Exec Sample',
        start: '2025-01-01',
        end: null,
        reference: null,
        photoFile: null,
      },
      {
        unitFips: '5305210',
        unitKind: 'place',
        positionQid: 'Q9002',
        role: 'mayor',
        personQid: 'Q9102',
        label: 'Existing P39 Mayor',
        start: '2024-01-01',
        end: null,
        reference: null,
        photoFile: null,
      },
    ];
    const merged = mergeNationalMayorsWithPositionHolders(existing, [
      ...parsed,
      {
        unitQid: 'Q1009',
        unitFips: '5305210',
        personQid: 'Q2009',
        label: 'Duplicate P6 Mayor',
        start: null,
        photoFile: null,
        website: null,
      },
    ]);
    expect(merged.map((h) => [h.unitFips, h.role, h.label])).toEqual([
      ['53033', 'county_executive', 'County Exec Sample'],
      ['5305210', 'mayor', 'Existing P39 Mayor'],
      ['5363000', 'mayor', 'Jordan Example'],
    ]);

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: JSON.stringify({
        head: { vars: [] },
        results: {
          bindings: [
            {
              unit: { type: 'uri', value: `${ENTITY}Q1001` },
              fips: { type: 'literal', value: '5363000' },
              person: { type: 'uri', value: `${ENTITY}Q2001` },
              personLabel: { type: 'literal', value: 'Jordan Example' },
            },
          ],
        },
      }),
      contentType: 'application/sparql-results+json',
    }));
    const fetched = await wikidataNationalMayors(s09Context(bucket, fetcher), '53');
    expect(fetched).toHaveLength(1);
    expect(fetched[0]?.label).toBe('Jordan Example');
  });

  it('a position with multiple un-ended holders keeps the single newest starter within one term at low confidence', () => {
    const rescued = parseLocalHolders(
      answer([
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000201',
          label: 'Historical Mayor One',
          start: '1895-01-01T00:00:00Z',
          precision: '11',
        },
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000202',
          label: 'Historical Mayor Two',
        },
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000203',
          label: 'Current Mayor Fixture',
          start: '2026-12-14T00:00:00Z',
          precision: '11',
        },
      ]),
      '2026-12-28',
    );
    expect(rescued).toEqual([
      {
        unitFips: '5399001',
        unitKind: 'place',
        positionQid: 'Q999000101',
        role: 'mayor',
        personQid: 'Q999000203',
        label: 'Current Mayor Fixture',
        start: '2026-12-14',
        end: null,
        reference: null,
        photoFile: null,
        lowConfidence: true,
      },
    ]);

    // Two recent starters within one term remain ambiguous and both are dropped.
    const twoRecent = parseLocalHolders(
      answer([
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000204',
          label: 'Recent Mayor One',
          start: '2022-12-20T00:00:00Z',
          precision: '11',
        },
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000205',
          label: 'Recent Mayor Two',
          start: '2026-12-14T00:00:00Z',
          precision: '11',
        },
      ]),
      '2026-12-28',
    );
    expect(twoRecent).toEqual([]);

    // Multiple holders all older than one term window are dropped.
    const allOld = parseLocalHolders(
      answer([
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000206',
          label: 'Old Mayor One',
          start: '2015-01-01T00:00:00Z',
          precision: '11',
        },
        {
          code: '5399001',
          position: 'Q999000101',
          person: 'Q999000207',
          label: 'Old Mayor Two',
          start: '2019-01-01T00:00:00Z',
          precision: '11',
        },
      ]),
      '2026-12-28',
    );
    expect(allOld).toEqual([]);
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

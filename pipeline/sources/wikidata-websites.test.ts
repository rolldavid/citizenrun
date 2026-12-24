import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from './dataset.fixtures.ts';
import { WIKIDATA_SPARQL } from './wikidata.ts';
import {
  OFFICIAL_WEBSITE_QUERY_KINDS,
  WikidataQueryError,
  WikidataStateFipsError,
  mergeOfficialWebsiteResponses,
  nationalOfficialWebsitesQuery,
  nationalOfficialWebsitesUrl,
  officialWebsites,
  parseOfficialWebsites,
  partitionOfficialWebsitesByState,
} from './wikidata-websites.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'wikidata-websites', 'zz-answer.json');

async function answer(): Promise<unknown> {
  return JSON.parse(await readFile(FIXTURE, 'utf8'));
}

type SparqlJson = { results: { bindings: Record<string, { value: string }>[] } };

function splitFixtureByKind(raw: SparqlJson): Record<'place' | 'county' | 'nces', SparqlJson> {
  return {
    place: { results: { bindings: raw.results.bindings.filter((b) => b['fips'] !== undefined) } },
    county: {
      results: { bindings: raw.results.bindings.filter((b) => b['county'] !== undefined) },
    },
    nces: { results: { bindings: raw.results.bindings.filter((b) => b['nces'] !== undefined) } },
  };
}

describe('Wikidata official websites', () => {
  it('two official websites give none', async () => {
    const items = parseOfficialWebsites(await answer());
    expect(items.map((item) => item.qid)).not.toContain('Q999200002');
    expect(items.find((item) => item.qid === 'Q999200001')).toEqual({
      qid: 'Q999200001',
      site: 'https://www.fixtureville.example.test/',
      fips: ['9900001'],
      county: [],
      nces: [],
    });
  });

  it('a county by P882', async () => {
    const items = parseOfficialWebsites(await answer());
    expect(items.find((item) => item.qid === 'Q999200003')).toEqual({
      qid: 'Q999200003',
      site: 'https://www.kent-fixture.example.test/',
      fips: [],
      county: ['99001'],
      nces: [],
    });
  });

  it('a school district by P2483, and a place code written with a hyphen', async () => {
    const items = parseOfficialWebsites(await answer());
    expect(items.find((item) => item.qid === 'Q999200004')?.nces).toEqual(['9900010']);
    expect(items.find((item) => item.qid === 'Q999200005')?.fips).toEqual(['9900003']);
    expect(items.map((item) => item.qid)).toEqual([
      'Q999200001',
      'Q999200003',
      'Q999200004',
      'Q999200005',
    ]);
  });

  it('builds three separate national queries without UNION or REGEX and validates state FIPS', async () => {
    const placeQuery = nationalOfficialWebsitesQuery('place');
    const countyQuery = nationalOfficialWebsitesQuery('county');
    const ncesQuery = nationalOfficialWebsitesQuery('nces');
    expect(placeQuery).toContain('wdt:P774');
    expect(countyQuery).toContain('wdt:P882');
    expect(ncesQuery).toContain('wdt:P2483');
    for (const kind of OFFICIAL_WEBSITE_QUERY_KINDS) {
      const q = nationalOfficialWebsitesQuery(kind);
      expect(q).toContain('p:P856');
      expect(q).toContain('wikibase:DeprecatedRank');
      expect(q).not.toContain('UNION');
      expect(q).not.toContain('REGEX');
      expect(
        nationalOfficialWebsitesUrl(kind).startsWith(`${WIKIDATA_SPARQL}?format=json&query=`),
      ).toBe(true);
    }
    const { ctx } = scriptedRun(() => undefined);
    await expect(officialWebsites(ctx, '1')).rejects.toThrow(WikidataStateFipsError);
    await expect(officialWebsites(ctx, '10"} . ?x ?y ?z')).rejects.toThrow(WikidataStateFipsError);
  });

  it('merges codes across the three national queries and partitions cleanly by state FIPS', () => {
    const placeJson: SparqlJson = {
      results: {
        bindings: [
          {
            item: { value: 'http://www.wikidata.org/entity/Q10' },
            fips: { value: '10-12345' },
            site: { value: 'https://www.consolidated.example.gov/' },
          },
          {
            item: { value: 'http://www.wikidata.org/entity/Q20' },
            fips: { value: '0612345' },
            site: { value: 'https://www.ca-city.example.gov/' },
          },
          {
            item: { value: 'http://www.wikidata.org/entity/Q30' },
            fips: { value: '1099999' },
            site: { value: 'https://one.example.gov/' },
          },
        ],
      },
    };
    const countyJson: SparqlJson = {
      results: {
        bindings: [
          {
            item: { value: 'http://www.wikidata.org/entity/Q10' },
            county: { value: '10001' },
            site: { value: 'https://www.consolidated.example.gov/' },
          },
          {
            item: { value: 'http://www.wikidata.org/entity/Q30' },
            county: { value: '10003' },
            site: { value: 'https://two.example.gov/' },
          },
        ],
      },
    };
    const ncesJson: SparqlJson = {
      results: {
        bindings: [
          {
            item: { value: 'http://www.wikidata.org/entity/Q40' },
            nces: { value: '0600001' },
            site: { value: 'https://www.ca-usd.example.edu/' },
          },
        ],
      },
    };

    const merged = mergeOfficialWebsiteResponses([placeJson, countyJson, ncesJson]);
    // Q30 had two distinct websites across place and county queries, so it is dropped.
    expect(merged.map((item) => item.qid)).toEqual(['Q10', 'Q20', 'Q40']);
    const partitioned = partitionOfficialWebsitesByState(merged);
    expect(partitioned.get('10')).toEqual([
      {
        qid: 'Q10',
        site: 'https://www.consolidated.example.gov/',
        fips: ['1012345'],
        county: ['10001'],
        nces: [],
      },
    ]);
    expect(partitioned.get('06')).toEqual([
      {
        qid: 'Q20',
        site: 'https://www.ca-city.example.gov/',
        fips: ['0612345'],
        county: [],
        nces: [],
      },
      {
        qid: 'Q40',
        site: 'https://www.ca-usd.example.edu/',
        fips: [],
        county: [],
        nces: ['0600001'],
      },
    ]);
    expect(partitioned.get('48')).toBeUndefined();
  });

  it('an answer that is not SPARQL JSON fails', () => {
    expect(() => parseOfficialWebsites({ rows: [] })).toThrow(WikidataQueryError);
  });

  it('fetches the three national queries once per RunContext and serves multiple states from the partition', async () => {
    const raw = (await answer()) as SparqlJson;
    const byKind = splitFixtureByKind(raw);
    const urls = new Map(
      OFFICIAL_WEBSITE_QUERY_KINDS.map((kind) => [
        nationalOfficialWebsitesUrl(kind),
        JSON.stringify(byKind[kind]),
      ]),
    );
    const { ctx, fetcher } = scriptedRun((url) => {
      const body = urls.get(url);
      return body === undefined
        ? undefined
        : { kind: 'body', contentType: 'application/sparql-results+json', body };
    });
    const items99 = await officialWebsites(ctx, '99');
    expect(items99).toHaveLength(4);
    expect(items99.map((item) => item.qid)).toEqual([
      'Q999200001',
      'Q999200003',
      'Q999200004',
      'Q999200005',
    ]);
    // A second state lookup on the same RunContext reuses the cached national partition.
    expect(await officialWebsites(ctx, '10')).toEqual([]);
    expect(fetcher.requests).toHaveLength(3);
    expect(fetcher.requests.map((entry) => entry.req.url)).toEqual(
      OFFICIAL_WEBSITE_QUERY_KINDS.map((kind) => nationalOfficialWebsitesUrl(kind)),
    );
    for (const entry of fetcher.requests) {
      expect(entry.req).toMatchObject({
        class: 'api',
        headers: { Accept: 'application/sparql-results+json' },
      });
    }
  });

  it('a refused query fails with its reason', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'disallowed', reason: 'daily_cap' }));
    await expect(officialWebsites(ctx, '99')).rejects.toMatchObject({
      name: 'WikidataQueryError',
      reason: 'daily_cap',
    });
  });
});

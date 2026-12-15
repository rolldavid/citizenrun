import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from './dataset.fixtures.ts';
import { WIKIDATA_SPARQL } from './wikidata.ts';
import {
  WikidataQueryError,
  WikidataStateFipsError,
  officialWebsites,
  officialWebsitesQuery,
  officialWebsitesUrl,
  parseOfficialWebsites,
} from './wikidata-websites.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'wikidata-websites', 'zz-answer.json');

async function answer(): Promise<unknown> {
  return JSON.parse(await readFile(FIXTURE, 'utf8'));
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

  it('one query a state over the three codes, and a bad state code is refused', () => {
    const query = officialWebsitesQuery('10');
    expect(query).toContain('wdt:P774');
    expect(query).toContain('wdt:P882');
    expect(query).toContain('wdt:P2483');
    expect(query).toContain('p:P856');
    expect(query).toContain('"^10[0-9]{5}$"');
    expect(query).toContain('"^10[0-9]{3}$"');
    expect(query).toContain('wikibase:DeprecatedRank');
    expect(officialWebsitesUrl('10').startsWith(`${WIKIDATA_SPARQL}?format=json&query=`)).toBe(
      true,
    );
    expect(() => officialWebsitesQuery('1')).toThrow(WikidataStateFipsError);
    expect(() => officialWebsitesQuery('10"} . ?x ?y ?z')).toThrow(WikidataStateFipsError);
  });

  it('an answer that is not SPARQL JSON fails', () => {
    expect(() => parseOfficialWebsites({ rows: [] })).toThrow(WikidataQueryError);
  });

  it('asks once through the fetcher as an api request and reads the cached answer', async () => {
    const body = JSON.stringify(await answer());
    const { ctx, fetcher } = scriptedRun((url) =>
      url.startsWith(WIKIDATA_SPARQL)
        ? { kind: 'body', contentType: 'application/sparql-results+json', body }
        : undefined,
    );
    const items = await officialWebsites(ctx, '99');
    expect(items).toHaveLength(4);
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]?.req).toMatchObject({
      url: officialWebsitesUrl('99'),
      class: 'api',
      headers: { Accept: 'application/sparql-results+json' },
    });
  });

  it('a refused query fails with its reason', async () => {
    const { ctx } = scriptedRun(() => ({ kind: 'disallowed', reason: 'daily_cap' }));
    await expect(officialWebsites(ctx, '99')).rejects.toMatchObject({
      name: 'WikidataQueryError',
      reason: 'daily_cap',
    });
  });
});

import { describe, expect, it } from 'vitest';
import type { WebsiteVerdict } from '../../crawlers/website-validate.ts';
import type { DotgovRow } from '../../sources/dotgov.ts';
import type { OfficialWebsite } from '../../sources/wikidata-websites.ts';
import { discoverWebsites, wikidataCode } from './websites.ts';
import type {
  DiscoveredSite,
  DiscoveryCounter,
  DiscoveryInput,
  DiscoveryUnit,
} from './websites.ts';

const CHECKED_AT = '2026-12-01T04:13:00.000Z';
const REGISTRY = 'https://raw.githubusercontent.com/cisagov/dotgov-data/main/current-full.csv';

const FIXTUREVILLE: DiscoveryUnit = {
  pid6: '990001',
  name: 'Fixtureville city',
  feature: { layer: 'place', geoid: '9900001' },
  listed: false,
};

function dotgovRow(domain: string, organization: string, domainType = 'City'): DotgovRow {
  return { domain, domainType, organization, city: null, state: 'ZZ' };
}

function item(qid: string, site: string, codes: Partial<OfficialWebsite>): OfficialWebsite {
  return { qid, site, fips: [], county: [], nces: [], ...codes };
}

function home(title: string): string {
  return `<html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`;
}

/** A discovery over scripted answers: each address's verdict and home page. */
function run(
  input: Partial<DiscoveryInput> & { readonly units: readonly DiscoveryUnit[] },
  sites: Readonly<Record<string, { verdict: WebsiteVerdict; html?: string }>>,
) {
  const validated: string[] = [];
  const homes: string[] = [];
  const counters = new Map<DiscoveryCounter, number>();
  const result = discoverWebsites({
    state: 'ZZ',
    dotgov: { sourceUrl: REGISTRY, rows: [] },
    wikidata: [],
    previous: () => null,
    checkedAt: CHECKED_AT,
    ...input,
    validate: (address) => {
      validated.push(address);
      return Promise.resolve(sites[address]?.verdict ?? { kind: 'invalid' });
    },
    fetchHome: (address) => {
      homes.push(address);
      return Promise.resolve(sites[address]?.html ?? null);
    },
    count: (counter) => {
      counters.set(counter, (counters.get(counter) ?? 0) + 1);
    },
  });
  return { result, validated, homes, counters };
}

describe('website discovery', () => {
  it('the registry comes first', async () => {
    const { result, validated, homes, counters } = run(
      {
        units: [FIXTUREVILLE],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [dotgovRow('fixturevillezz.gov', 'City of Fixtureville')],
        },
        wikidata: [
          item('Q999200001', 'https://www.fixtureville.example.test/', { fips: ['9900001'] }),
        ],
      },
      {
        'https://fixturevillezz.gov': {
          verdict: { kind: 'valid', website: 'https://www.fixturevillezz.gov/' },
          html: home('Welcome to Fixtureville, ZZ'),
        },
        'https://www.fixtureville.example.test/': {
          verdict: { kind: 'valid', website: 'https://www.fixtureville.example.test/' },
          html: home('Fixtureville'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('990001')).toEqual({
      url: 'https://www.fixturevillezz.gov/',
      meta: {
        source_url: REGISTRY,
        quote: 'fixturevillezz.gov | City of Fixtureville | ZZ',
        confidence: 'medium',
        checked_at: CHECKED_AT,
      },
    });
    // The Wikidata candidate is never requested once the registry's is kept, and the home page is
    // the one the validation fetched.
    expect(validated).toEqual(['https://fixturevillezz.gov']);
    expect(homes).toEqual(['https://fixturevillezz.gov']);
    expect(counters.get('website_discovered:dotgov')).toBe(1);
    expect(counters.get('website_discovered:wikidata')).toBeUndefined();
  });

  it('the Wikidata item is kept with low confidence when the registry names nothing', async () => {
    const { result, counters } = run(
      {
        units: [FIXTUREVILLE],
        wikidata: [
          item('Q999200001', 'https://www.fixtureville.example.test/', { fips: ['9900001'] }),
        ],
      },
      {
        'https://www.fixtureville.example.test/': {
          verdict: { kind: 'valid', website: 'https://www.fixtureville.example.test/' },
          html: home('City of Fixtureville'),
        },
      },
    );
    expect((await result).get('990001')).toEqual({
      url: 'https://www.fixtureville.example.test/',
      meta: {
        source_url: 'https://www.wikidata.org/wiki/Q999200001',
        quote: 'Q999200001 P856 https://www.fixtureville.example.test/',
        confidence: 'low',
        checked_at: CHECKED_AT,
      },
    });
    expect(counters.get('website_discovered:wikidata')).toBe(1);
  });

  it('an unconfirmed site is not kept', async () => {
    const { result, counters } = run(
      {
        units: [FIXTUREVILLE],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [dotgovRow('fixturevillezz.gov', 'City of Fixtureville')],
        },
      },
      {
        'https://fixturevillezz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturevillezz.gov/' },
          html: home('Chamber'),
        },
      },
    );
    expect((await result).get('990001')).toBeNull();
    expect(counters.get('website_discovery_unconfirmed')).toBe(1);
    expect(counters.get('website_discovered:dotgov')).toBeUndefined();
  });

  it('two units with one name key get nothing', async () => {
    const township: DiscoveryUnit = {
      pid6: '990002',
      name: 'Fixtureville township',
      feature: { layer: 'cousub', geoid: '9900100005' },
      listed: false,
    };
    const { result, validated } = run(
      {
        units: [FIXTUREVILLE, township],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [dotgovRow('fixturevillezz.gov', 'Town of Fixtureville')],
        },
      },
      {
        'https://fixturevillezz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturevillezz.gov/' },
          html: home('Fixtureville'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('990001')).toBeNull();
    expect(sites.get('990002')).toBeNull();
    expect(validated).toEqual([]);
  });

  it('a row of another state or of a unit with a listed address is not a candidate', async () => {
    const listed: DiscoveryUnit = {
      pid6: '990003',
      name: 'Kent Fixture County',
      feature: { layer: 'county', geoid: '99001' },
      listed: true,
    };
    const { result, validated } = run(
      {
        units: [FIXTUREVILLE, listed],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            { ...dotgovRow('fixturevillezz.gov', 'City of Fixtureville'), state: 'YY' },
            dotgovRow('kentfixturezz.gov', 'Kent Fixture County', 'County'),
          ],
        },
        wikidata: [item('Q999200003', 'https://kent.example.test/', { county: ['99001'] })],
      },
      {},
    );
    const sites = await result;
    expect(validated).toEqual([]);
    expect(sites.has('990003')).toBe(false);
    expect(sites.get('990001')).toBeNull();
  });

  it('no verdict keeps the last good website; an invalid candidate does not', async () => {
    const before: DiscoveredSite = {
      url: 'https://fixturevillezz.gov/',
      meta: {
        source_url: REGISTRY,
        quote: 'fixturevillezz.gov | City of Fixtureville | ZZ',
        confidence: 'medium',
        checked_at: '2026-11-01T04:13:00.000Z',
      },
    };
    const rows = [dotgovRow('fixturevillezz.gov', 'City of Fixtureville')];
    const unchecked = run(
      {
        units: [FIXTUREVILLE],
        dotgov: { sourceUrl: REGISTRY, rows },
        previous: (pid6) => (pid6 === '990001' ? before : null),
      },
      { 'https://fixturevillezz.gov': { verdict: { kind: 'unchecked', reason: 'daily_cap' } } },
    );
    expect((await unchecked.result).get('990001')).toEqual(before);
    const invalid = run(
      {
        units: [FIXTUREVILLE],
        dotgov: { sourceUrl: REGISTRY, rows },
        previous: (pid6) => (pid6 === '990001' ? before : null),
      },
      { 'https://fixturevillezz.gov': { verdict: { kind: 'invalid' } } },
    );
    expect((await invalid.result).get('990001')).toBeNull();
    // An unreadable registry may have named a candidate: the last good website stays.
    const unread = run({ units: [FIXTUREVILLE], dotgov: null, previous: () => before }, {});
    expect((await unread.result).get('990001')).toEqual(before);
  });

  it('an item that two units share, or a code two items share, names no one', async () => {
    const twin: DiscoveryUnit = {
      pid6: '990004',
      name: 'Fixture Twin',
      feature: { layer: 'concity', geoid: '9900001' },
      listed: false,
    };
    const shared = run(
      {
        units: [FIXTUREVILLE, twin],
        wikidata: [item('Q999200001', 'https://a.example.test/', { fips: ['9900001'] })],
      },
      {},
    );
    await shared.result;
    expect(shared.validated).toEqual([]);
    const doubled = run(
      {
        units: [FIXTUREVILLE],
        wikidata: [
          item('Q999200001', 'https://a.example.test/', { fips: ['9900001'] }),
          item('Q999200009', 'https://b.example.test/', { fips: ['9900001'] }),
        ],
      },
      {},
    );
    await doubled.result;
    expect(doubled.validated).toEqual([]);
  });

  it('a unit is keyed to its item by its own layer', () => {
    expect(wikidataCode({ layer: 'county', geoid: '10001' })).toEqual({
      property: 'county',
      code: '10001',
    });
    expect(wikidataCode({ layer: 'place', geoid: '1077580' })).toEqual({
      property: 'fips',
      code: '1077580',
    });
    expect(wikidataCode({ layer: 'cousub', geoid: '3400559010' })).toEqual({
      property: 'fips',
      code: '3459010',
    });
    expect(wikidataCode({ layer: 'unsd', geoid: '1000080' })).toEqual({
      property: 'nces',
      code: '1000080',
    });
    expect(wikidataCode({ layer: 'sldu', geoid: '10001' })).toBeNull();
    expect(wikidataCode(null)).toBeNull();
  });
});

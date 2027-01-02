import { describe, expect, it } from 'vitest';
import type { WebsiteVerdict } from '../../crawlers/website-validate.ts';
import type { DotgovRow } from '../../sources/dotgov.ts';
import type { OfficialWebsite } from '../../sources/wikidata-websites.ts';
import { discoverWebsites, resolveLiveIpedsCollegeBoards, wikidataCode } from './websites.ts';
import type { IpedsInstitution } from '../../sources/ipeds-hd.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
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

  it('disambiguates same-name city, town, village, township, and county units by kind and designator', async () => {
    const city: DiscoveryUnit = {
      pid6: '991001',
      name: 'Fixture city',
      kind: 'city',
      feature: { layer: 'place', geoid: '9901001' },
      listed: false,
    };
    const town: DiscoveryUnit = {
      pid6: '991002',
      name: 'Fixture town',
      kind: 'township',
      feature: { layer: 'cousub', geoid: '9900101002' },
      listed: false,
    };
    const village: DiscoveryUnit = {
      pid6: '991003',
      name: 'Fixture village',
      kind: 'city',
      feature: { layer: 'place', geoid: '9901003' },
      listed: false,
    };
    const township: DiscoveryUnit = {
      pid6: '991004',
      name: 'Fixture charter township',
      kind: 'township',
      feature: { layer: 'cousub', geoid: '9900101004' },
      listed: false,
    };
    const county: DiscoveryUnit = {
      pid6: '991005',
      name: 'Fixture County',
      kind: 'county',
      feature: { layer: 'county', geoid: '99001' },
      listed: false,
    };
    const { result } = run(
      {
        units: [city, town, village, township, county],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            dotgovRow('fixturecityzz.gov', 'City of Fixture', 'City'),
            dotgovRow('fixturetownzz.gov', 'Town of Fixture', 'City'),
            dotgovRow('fixturevillagezz.gov', 'Village of Fixture', 'City'),
            dotgovRow('fixturetwpzz.gov', 'Charter Township of Fixture', 'City'),
            dotgovRow('fixturecountyzz.gov', 'Fixture County', 'County'),
          ],
        },
      },
      {
        'https://fixturecityzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturecityzz.gov/' },
          html: home('City of Fixture'),
        },
        'https://fixturetownzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturetownzz.gov/' },
          html: home('Town of Fixture'),
        },
        'https://fixturevillagezz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturevillagezz.gov/' },
          html: home('Village of Fixture'),
        },
        'https://fixturetwpzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturetwpzz.gov/' },
          html: home('Fixture Charter Township'),
        },
        'https://fixturecountyzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturecountyzz.gov/' },
          html: home('Fixture County'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('991001')?.url).toBe('https://fixturecityzz.gov/');
    expect(sites.get('991002')?.url).toBe('https://fixturetownzz.gov/');
    expect(sites.get('991003')?.url).toBe('https://fixturevillagezz.gov/');
    expect(sites.get('991004')?.url).toBe('https://fixturetwpzz.gov/');
    expect(sites.get('991005')?.url).toBe('https://fixturecountyzz.gov/');
  });

  it('never matches across incompatible domain types or conflicting municipal designators', async () => {
    const city: DiscoveryUnit = {
      pid6: '992001',
      name: 'Fixture city',
      kind: 'city',
      feature: { layer: 'place', geoid: '9902001' },
      listed: false,
    };
    const { result, validated } = run(
      {
        units: [city],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            dotgovRow('fixturecountyzz.gov', 'Fixture County', 'County'),
            dotgovRow('fixtureschoolzz.gov', 'Fixture', 'School District'),
            dotgovRow('fixturespecialzz.gov', 'Fixture', 'Special District'),
            dotgovRow('fixturetownzz.gov', 'Town of Fixture', 'City'),
          ],
        },
      },
      {
        'https://fixturecountyzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturecountyzz.gov/' },
          html: home('Fixture County'),
        },
        'https://fixtureschoolzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixtureschoolzz.gov/' },
          html: home('Fixture Schools'),
        },
        'https://fixturespecialzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturespecialzz.gov/' },
          html: home('Fixture District'),
        },
        'https://fixturetownzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturetownzz.gov/' },
          html: home('Town of Fixture'),
        },
      },
    );
    expect((await result).get('992001')).toBeNull();
    expect(validated).toEqual([]);
  });

  it('keeps ambiguous same-kind units unmatched while allowing unique same-family fallback', async () => {
    const firstTwp: DiscoveryUnit = {
      pid6: '993001',
      name: 'Fixture township',
      kind: 'township',
      feature: { layer: 'cousub', geoid: '9900103001' },
      listed: false,
    };
    const secondTwp: DiscoveryUnit = {
      pid6: '993002',
      name: 'Fixture township',
      kind: 'township',
      feature: { layer: 'cousub', geoid: '9900203002' },
      listed: false,
    };
    const county: DiscoveryUnit = {
      pid6: '993003',
      name: 'Fixture County',
      kind: 'county',
      feature: { layer: 'county', geoid: '99003' },
      listed: false,
    };
    const { result, validated } = run(
      {
        units: [firstTwp, secondTwp, county],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            dotgovRow('fixturetwpzz.gov', 'Township of Fixture', 'City'),
            dotgovRow('fixturecountyzz.gov', 'Fixture', 'County'),
          ],
        },
      },
      {
        'https://fixturetwpzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturetwpzz.gov/' },
          html: home('Township of Fixture'),
        },
        'https://fixturecountyzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturecountyzz.gov/' },
          html: home('Fixture County'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('993001')).toBeNull();
    expect(sites.get('993002')).toBeNull();
    expect(sites.get('993003')?.url).toBe('https://fixturecountyzz.gov/');
    expect(validated).toEqual(['https://fixturecountyzz.gov']);
  });

  it('matches .gov abbreviations for school districts, special districts, townships, and geographic prefixes', async () => {
    const units: DiscoveryUnit[] = [
      {
        pid6: '994001',
        name: 'Fixture Valley Independent School District',
        kind: 'school_district',
        feature: { layer: 'unsd', geoid: '9904001' },
        listed: false,
      },
      {
        pid6: '994002',
        name: 'Fixture Ridge Community School Corporation',
        kind: 'school_district',
        feature: { layer: 'unsd', geoid: '9904002' },
        listed: false,
      },
      {
        pid6: '994003',
        name: 'Fixture Creek Soil & Water Conservation District',
        kind: 'special_district',
        feature: null,
        listed: false,
      },
      {
        pid6: '994004',
        name: 'Fixture Pine Fire Protection District',
        kind: 'special_district',
        feature: null,
        listed: false,
      },
      {
        pid6: '994005',
        name: 'St. Fixture township',
        kind: 'township',
        feature: { layer: 'cousub', geoid: '9900104005' },
        listed: false,
      },
      {
        pid6: '994006',
        name: 'Mt. Fixture borough',
        kind: 'city',
        feature: { layer: 'place', geoid: '9904006' },
        listed: false,
      },
      {
        pid6: '994007',
        name: 'Fixture School District No. 12',
        kind: 'school_district',
        feature: { layer: 'unsd', geoid: '9904007' },
        listed: false,
      },
      {
        pid6: '994008',
        name: 'Fixture School District No. 2',
        kind: 'school_district',
        feature: { layer: 'unsd', geoid: '9904008' },
        listed: false,
      },
    ];
    const { result } = run(
      {
        units,
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            dotgovRow('fixturevalleyisdzz.gov', 'Fixture Valley ISD', 'School District'),
            dotgovRow('fixtureridgepszz.gov', 'Fixture Ridge Public Schools', 'School District'),
            dotgovRow('fixturecreekswcdzz.gov', 'Fixture Creek SWCD', 'Special District'),
            dotgovRow('fixturepinefpdzz.gov', 'Fixture Pine FPD', 'Special District'),
            dotgovRow('saintfixturetwpzz.gov', 'Saint Fixture Twp.', 'City'),
            dotgovRow('mountfixtureborozz.gov', 'Mount Fixture Boro', 'City'),
            dotgovRow('fixturesd12zz.gov', 'Fixture SD #12', 'School District'),
          ],
        },
      },
      {
        'https://fixturevalleyisdzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturevalleyisdzz.gov/' },
          html: home('Fixture Valley ISD'),
        },
        'https://fixtureridgepszz.gov': {
          verdict: { kind: 'valid', website: 'https://fixtureridgepszz.gov/' },
          html: home('Fixture Ridge Public Schools'),
        },
        'https://fixturecreekswcdzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturecreekswcdzz.gov/' },
          html: home('Fixture Creek SWCD'),
        },
        'https://fixturepinefpdzz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturepinefpdzz.gov/' },
          html: home('Fixture Pine Fire District'),
        },
        'https://saintfixturetwpzz.gov': {
          verdict: { kind: 'valid', website: 'https://saintfixturetwpzz.gov/' },
          html: home('Saint Fixture Township'),
        },
        'https://mountfixtureborozz.gov': {
          verdict: { kind: 'valid', website: 'https://mountfixtureborozz.gov/' },
          html: home('Mount Fixture Borough'),
        },
        'https://fixturesd12zz.gov': {
          verdict: { kind: 'valid', website: 'https://fixturesd12zz.gov/' },
          html: home('Fixture School District #12'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('994001')?.url).toBe('https://fixturevalleyisdzz.gov/');
    expect(sites.get('994002')?.url).toBe('https://fixtureridgepszz.gov/');
    expect(sites.get('994003')?.url).toBe('https://fixturecreekswcdzz.gov/');
    expect(sites.get('994004')?.url).toBe('https://fixturepinefpdzz.gov/');
    expect(sites.get('994005')?.url).toBe('https://saintfixturetwpzz.gov/');
    expect(sites.get('994006')?.url).toBe('https://mountfixtureborozz.gov/');
    expect(sites.get('994007')?.url).toBe('https://fixturesd12zz.gov/');
    // District #12 never spills onto District #2.
    expect(sites.get('994008')).toBeNull();
  });

  it('discovers verified CivicPatch websites while rejecting social and mismatched hosts', async () => {
    const arriba: DiscoveryUnit = {
      pid6: '995001',
      name: 'Arriba town',
      kind: 'city',
      feature: { layer: 'place', geoid: '9950001' },
      listed: false,
    };
    const blanca: DiscoveryUnit = {
      pid6: '995002',
      name: 'Blanca town',
      kind: 'city',
      feature: { layer: 'place', geoid: '9950002' },
      listed: false,
    };
    const { result, counters } = run(
      {
        units: [arriba, blanca],
        civicpatch: [
          { state: 'ZZ', unit: 'Arriba town', site: 'https://townofarriba.zz.gov/' },
          { state: 'ZZ', unit: 'Blanca town', site: 'https://facebook.com/' },
        ],
      },
      {
        'https://townofarriba.zz.gov/': {
          verdict: { kind: 'valid', website: 'https://townofarriba.zz.gov/' },
          html: home('Town of Arriba Official Website'),
        },
        'https://facebook.com/': {
          verdict: { kind: 'valid', website: 'https://facebook.com/' },
          html: home('Blanca Town'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('995001')).toEqual({
      url: 'https://townofarriba.zz.gov/',
      meta: {
        source_url: 'https://github.com/CivicPatch/open-data',
        quote: 'CivicPatch | Arriba town | https://townofarriba.zz.gov/',
        confidence: 'low',
        checked_at: CHECKED_AT,
      },
    });
    expect(sites.get('995002')).toBeNull();
    expect(counters.get('website_discovered:civicpatch')).toBe(1);
  });

  it('discovers public college board websites from IPEDS HD2024 and confirms them with federal second names', async () => {
    const stateCenter: DiscoveryUnit = {
      pid6: '210022',
      name: 'State Center Community College District',
      kind: 'school_district',
      feature: null,
      listed: false,
    };
    const sonoma: DiscoveryUnit = {
      pid6: '123701',
      name: 'Sonoma County Junior College District',
      kind: 'school_district',
      feature: null,
      listed: false,
    };
    const { result, counters } = run(
      {
        state: 'CA',
        units: [stateCenter, sonoma],
        ipeds: [
          {
            unit: 'census:210022',
            state: 'CA',
            unitid: '123925',
            sector: 0,
            officialName: 'State Center Community College District',
            alternateNames: [],
            website: 'https://www.scccd.edu/',
          },
          {
            unit: 'census:123701',
            state: 'CA',
            unitid: '123013',
            sector: 4,
            officialName: 'Santa Rosa Junior College',
            alternateNames: [],
            website: 'https://www.santarosa.edu/',
          },
        ],
      },
      {
        'https://www.scccd.edu/': {
          verdict: { kind: 'valid', website: 'https://www.scccd.edu/' },
          html: home('State Center Community College District'),
        },
        'https://www.santarosa.edu/': {
          verdict: { kind: 'valid', website: 'https://www.santarosa.edu/' },
          html: home('Home | Santa Rosa Junior College'),
        },
      },
    );
    const sites = await result;
    expect(sites.get('210022')).toEqual({
      url: 'https://www.scccd.edu/',
      meta: {
        source_url: 'https://nces.ed.gov/ipeds/datacenter/data/HD2024.zip',
        quote:
          'IPEDS HD2024 UNITID 123925 | State Center Community College District | CA | https://www.scccd.edu/',
        confidence: 'medium',
        checked_at: CHECKED_AT,
      },
    });
    expect(sites.get('123701')?.url).toBe('https://www.santarosa.edu/');
    expect(counters.get('website_discovered:ipeds')).toBe(2);
  });

  it('uses strict site identity to save district sites refused by bare name matching and block wrong-state lookalikes', async () => {
    const waterDistrict: DiscoveryUnit = {
      pid6: '996001',
      name: 'Oak Valley Municipal Utility District',
      kind: 'special_district',
      city: 'Fixtureville',
      county: 'Fixture County',
      zip: '43001',
      feature: null,
      listed: false,
    };
    const ohCity: DiscoveryUnit = {
      pid6: '996002',
      name: 'Cedarburg city',
      kind: 'city',
      city: 'Cedarburg',
      county: 'Fixture County',
      zip: '43002',
      feature: { layer: 'place', geoid: '3900002' },
      listed: false,
    };
    const { result, counters } = run(
      {
        state: 'OH',
        units: [waterDistrict, ohCity],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            {
              domain: 'oakvalleywateroh.gov',
              domainType: 'Special District',
              organization: 'Oak Valley Municipal Utility District',
              city: 'Fixtureville',
              state: 'OH',
            },
            {
              domain: 'cedarburgtx.gov',
              domainType: 'City',
              organization: 'City of Cedarburg',
              city: 'Cedarburg',
              state: 'OH',
            },
          ],
        },
      },
      {
        'https://oakvalleywateroh.gov': {
          verdict: { kind: 'valid', website: 'https://oakvalleywateroh.gov/' },
          // Bare namesUnit fails ("Oak Valley Water Services" lacks "Municipal Utility District"),
          // but confirmSiteIdentity accepts via core name + ZIP (Proof B).
          html: '<html><head><title>Oak Valley Water Services</title></head><body><h1>Oak Valley</h1><p>123 Main St, Fixtureville, OH 43001</p></body></html>',
        },
        'https://cedarburgtx.gov': {
          verdict: { kind: 'valid', website: 'https://cedarburgtx.gov/' },
          // Bare namesUnit matches "Cedarburg", but confirmSiteIdentity refuses wrong state title.
          html: '<html><head><title>City of Cedarburg, TX</title></head><body><h1>City of Cedarburg</h1><p>Cedarburg, TX 75001</p></body></html>',
        },
      },
    );
    const sites = await result;
    expect(sites.get('996001')?.url).toBe('https://oakvalleywateroh.gov/');
    expect(sites.get('996002')).toBeNull();
    expect(counters.get('website_discovered:dotgov')).toBe(1);
    expect(counters.get('website_discovery_unconfirmed')).toBe(1);
  });

  it('rescues an official-list site via confirmSiteIdentity address/ZIP proof and refuses a surrounding city site for a school district', async () => {
    const portalCity: DiscoveryUnit = {
      pid6: '996001',
      name: 'Fixtureville city',
      kind: 'city',
      feature: { layer: 'place', geoid: '9960001' },
      listed: false,
      city: 'Fixtureville',
      zip: '99001',
      address1: '100 Main St',
    };
    const schoolDist: DiscoveryUnit = {
      pid6: '996002',
      name: 'Jefferson City Sch Dist',
      kind: 'school_district',
      feature: { layer: 'unsd', geoid: '9960002' },
      listed: false,
      city: 'Jefferson City',
      zip: '99002',
    };
    const { result, counters } = run(
      {
        units: [portalCity, schoolDist],
        dotgov: {
          sourceUrl: REGISTRY,
          rows: [
            dotgovRow('fixturevillezz.gov', 'City of Fixtureville', 'City'),
            dotgovRow('jeffersoncityzz.gov', 'Jefferson City Sch Dist', 'School District'),
          ],
        },
      },
      {
        'https://fixturevillezz.gov': {
          verdict: { kind: 'valid', website: 'https://www.fixturevillezz.gov/' },
          html: '<html><head><title>Official Portal</title></head><body><p>100 Main St, Fixtureville, ZZ 99001</p></body></html>',
        },
        'https://jeffersoncityzz.gov': {
          verdict: { kind: 'valid', website: 'https://www.jeffersoncityzz.gov/' },
          html: '<html><head><title>City of Jefferson, ZZ</title></head><body><h1>City Hall</h1><p>City Council agendas and minutes. ZZ 99002.</p></body></html>',
        },
      },
    );
    const sites = await result;
    expect(sites.get('996001')?.url).toBe('https://www.fixturevillezz.gov/');
    expect(sites.get('996002')).toBeNull();
    expect(counters.get('website_discovered:dotgov')).toBe(1);
    expect(counters.get('website_discovery_unconfirmed')).toBe(1);
  });
});

describe('resolveLiveIpedsCollegeBoards', () => {
  const ctx = () =>
    fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: NO_FETCHER,
      now: new Date(CHECKED_AT),
    });

  it('returns empty immediately when no unlisted college-like units remain or when already matched', async () => {
    const out = await resolveLiveIpedsCollegeBoards(ctx(), {
      state: 'CA',
      units: [
        { pid6: '123456', state: 'CA', name: 'Fixtureville City' },
        { pid6: '654321', state: 'CA', name: 'Already Covered Community College District' },
      ],
      existingPid6s: new Set(['654321']),
    });
    expect(out).toEqual([]);
  });

  it('handles unavailable/empty IPEDS directory safely without throwing', async () => {
    const out = await resolveLiveIpedsCollegeBoards(ctx(), {
      state: 'CA',
      units: [{ pid6: '222333', state: 'CA', name: 'Redwood Valley Community College District' }],
      institutions: null,
    });
    expect(out).toEqual([]);
  });

  it('matches unlisted public college boards against IPEDS institutions and prefers SECTOR 0 district offices', async () => {
    const districtOffice: IpedsInstitution = {
      unitid: '900001',
      instnm: 'Redwood Valley Community College District',
      aliases: ['Redwood Valley College District'],
      state: 'CA',
      city: 'Fixtureville',
      zip5: '95501',
      county: 'Humboldt',
      sector: 0,
      control: 1,
      webAddress: 'https://district.redwoodvalley.edu/',
      host: 'district.redwoodvalley.edu',
      matchesStreetAddress: () => false,
    };
    const memberCollege: IpedsInstitution = {
      unitid: '900002',
      instnm: 'Redwood Valley College',
      aliases: [],
      state: 'CA',
      city: 'Fixtureville',
      zip5: '95501',
      county: 'Humboldt',
      sector: 4,
      control: 1,
      webAddress: 'https://campus.redwoodvalley.edu/',
      host: 'campus.redwoodvalley.edu',
      matchesStreetAddress: () => false,
    };
    const out = await resolveLiveIpedsCollegeBoards(ctx(), {
      state: 'CA',
      units: [
        {
          pid6: '222333',
          state: 'CA',
          name: 'Redwood Valley Community College District',
          zip: '95501',
        },
      ],
      institutions: new Map([
        [districtOffice.unitid, districtOffice],
        [memberCollege.unitid, memberCollege],
      ]),
    });
    expect(out).toEqual([
      {
        unit: 'census:222333',
        state: 'CA',
        unitid: '900001',
        sector: 0,
        officialName: 'Redwood Valley Community College District',
        alternateNames: ['Redwood Valley College District'],
        website: 'https://district.redwoodvalley.edu/',
      },
    ]);
  });
});

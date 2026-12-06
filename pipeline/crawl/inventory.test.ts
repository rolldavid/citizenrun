import { describe, expect, it } from 'vitest';
import { BucketKeyError } from '../lib/bucket.ts';
import { fixtureUnit } from './__fixtures__/inventory/zz-units.ts';
import { assembleInventory, crawlSitesKey, siteIdentity } from './inventory.ts';
import type { InventoryRegisters } from './inventory.ts';
import { loadCrawlRegistries } from './registry-schema.ts';
import type { CategorisedEntry } from './registry-schema.ts';
import { loadTemplatePages } from './template-pages.ts';
import type { TemplatePage } from './template-pages.ts';

const UNIT_LIST = { source: 'unit-websites', page: 'https://www.example.gov/units.zip' };

function registryEntry(
  category: CategorisedEntry['category'],
  key: string,
  state: string,
  site: string,
  pages: CategorisedEntry['entry']['pages'] = [],
): CategorisedEntry {
  return {
    category,
    entry: {
      key,
      state,
      name: `Fixture ${key}`,
      site,
      pages,
      listed_by: { source: 'fixture-list', page: 'https://www.example.gov/list' },
      read_on: '2026-12-01',
      terms: { url: null, read_on: '2026-12-01', decision: 'no_terms_found' },
    },
  };
}

function registers(overrides: Partial<InventoryRegisters> = {}): InventoryRegisters {
  return {
    registries: [],
    excludedHosts: new Set(),
    refusedHosts: new Set(),
    unitListedBy: UNIT_LIST,
    ...overrides,
  };
}

const COUNTY = fixtureUnit({
  source_key: 'census:000001',
  name: 'Fixture County',
  population: 52_000,
  website: 'https://www.fixture-county.example.gov/',
});
const TOWN = fixtureUnit({
  source_key: 'census:000002',
  kind: 'city',
  name: 'Fixture Town',
  population: 3_100,
  website: 'https://fixture-town.example.gov/home',
});
const NO_SITE = fixtureUnit({ source_key: 'census:000003', name: 'Fixture Township' });

describe('assembleInventory', () => {
  it('lists units with a website, each with its home page first, and not units without one', () => {
    const { sites, counts } = assembleInventory('NC', [TOWN, NO_SITE, COUNTY], registers());
    expect(sites).toEqual([
      {
        site_key: 'census:000001',
        state: 'NC',
        category: 'unit',
        name: 'Fixture County',
        site: 'https://www.fixture-county.example.gov/',
        host: 'www.fixture-county.example.gov',
        pages: [{ url: 'https://www.fixture-county.example.gov/', page_kind: 'site' }],
        listed_by: UNIT_LIST,
        population: 52_000,
        also: [],
      },
      {
        site_key: 'census:000002',
        state: 'NC',
        category: 'unit',
        name: 'Fixture Town',
        site: 'https://fixture-town.example.gov/home',
        host: 'fixture-town.example.gov',
        pages: [{ url: 'https://fixture-town.example.gov/home', page_kind: 'site' }],
        listed_by: UNIT_LIST,
        population: 3_100,
        also: [],
      },
    ]);
    expect(counts).toMatchObject({ unitsKnown: true, unitsWithWebsite: 2, sites: 2, merged: 0 });
    expect(counts.byCategory.unit).toBe(2);
  });

  it('merges a registry entry and a unit on one site under the registry category, keeping the unit key', () => {
    const office = registryEntry(
      'election_authority',
      'nc-fixture-county-elections',
      'NC',
      'https://www.fixture-county.example.gov',
      [{ url: 'https://www.fixture-county.example.gov/elections', page_kind: 'notice' }],
    );
    const { sites, counts } = assembleInventory(
      'NC',
      [COUNTY],
      registers({ registries: [office] }),
    );
    expect(sites).toEqual([
      {
        site_key: 'election_authority:nc-fixture-county-elections',
        state: 'NC',
        category: 'election_authority',
        name: 'Fixture nc-fixture-county-elections',
        site: 'https://www.fixture-county.example.gov/',
        host: 'www.fixture-county.example.gov',
        pages: [
          { url: 'https://www.fixture-county.example.gov/', page_kind: 'site' },
          { url: 'https://www.fixture-county.example.gov/elections', page_kind: 'notice' },
        ],
        listed_by: { source: 'fixture-list', page: 'https://www.example.gov/list' },
        population: 52_000,
        also: ['census:000001'],
      },
    ]);
    expect(counts.byCategory).toMatchObject({ unit: 0, election_authority: 1 });
    expect(counts.merged).toBe(1);
  });

  it('drops a site on a host refused by a terms decision or excluded by the sources register', () => {
    const refused = registryEntry(
      'court',
      'nc-fixture-court',
      'NC',
      'https://court.fixture.example.gov/',
    );
    const { sites, counts } = assembleInventory(
      'NC',
      [COUNTY, TOWN],
      registers({
        registries: [refused],
        refusedHosts: new Set(['court.fixture.example.gov']),
        excludedHosts: new Set(['fixture-town.example.gov']),
      }),
    );
    expect(sites.map((site) => site.site_key)).toEqual(['census:000001']);
    expect(counts).toMatchObject({ droppedRefused: 1, droppedExcluded: 1, sites: 1 });
  });

  it('puts a US entry only in the US inventory, which lists no units', () => {
    const national = registryEntry(
      'finance_agency',
      'us-fixture-finance',
      'US',
      'https://www.fixture-finance.example.gov/',
    );
    const withUs = registers({ registries: [national] });
    expect(assembleInventory('NC', [COUNTY], withUs).sites.map((s) => s.site_key)).toEqual([
      'census:000001',
    ]);
    const us = assembleInventory('US', [COUNTY], withUs);
    expect(us.sites.map((s) => [s.site_key, s.state])).toEqual([
      ['finance_agency:us-fixture-finance', 'US'],
    ]);
    expect(us.counts.byCategory.unit).toBe(0);
  });

  it('lists only the entries of the state asked for', () => {
    const other = registryEntry(
      'legislature',
      'va-fixture-assembly',
      'VA',
      'https://fixture-assembly.example.gov/',
    );
    expect(assembleInventory('NC', [], registers({ registries: [other] })).sites).toEqual([]);
    expect(
      assembleInventory('VA', [], registers({ registries: [other] })).sites.map((s) => s.site_key),
    ).toEqual(['legislature:va-fixture-assembly']);
  });

  it('caps a site at 12 watched pages with its home page first', () => {
    const pages = Array.from({ length: 12 }, (_, index) => ({
      url: `https://fixture-assembly.example.gov/p${String(index)}`,
      page_kind: 'notice' as const,
    }));
    const big = registryEntry(
      'legislature',
      'nc-fixture-assembly',
      'NC',
      'https://fixture-assembly.example.gov/',
      pages,
    );
    const [site] = assembleInventory('NC', [], registers({ registries: [big] })).sites;
    expect(site?.pages).toHaveLength(12);
    expect(site?.pages[0]).toEqual({
      url: 'https://fixture-assembly.example.gov/',
      page_kind: 'site',
    });
  });

  it('merges two units on one site under the first key', () => {
    const twin = fixtureUnit({
      source_key: 'census:000009',
      name: 'Fixture School District',
      website: 'https://www.fixture-county.example.gov/',
    });
    const { sites } = assembleInventory('NC', [twin, COUNTY], registers());
    expect(sites.map((s) => [s.site_key, s.also])).toEqual([['census:000001', ['census:000009']]]);
  });

  it('reads units as not known when the state has no stage 1 output', () => {
    expect(assembleInventory('NC', null, registers()).counts.unitsKnown).toBe(false);
  });
});

describe('siteIdentity', () => {
  it('treats a trailing slash on a path and the host case as the same site', () => {
    expect(siteIdentity('https://WWW.Fixture.example.gov/elections/')).toBe(
      siteIdentity('https://www.fixture.example.gov/elections'),
    );
    expect(siteIdentity('https://www.fixture.example.gov/a')).not.toBe(
      siteIdentity('https://www.fixture.example.gov/b'),
    );
  });
});

describe('crawlSitesKey', () => {
  it('keys a state and the national inventory and refuses anything else', () => {
    expect(crawlSitesKey('NC')).toBe('pipeline-state/crawl/sites/NC.ndjson.gz');
    expect(crawlSitesKey('US')).toBe('pipeline-state/crawl/sites/US.ndjson.gz');
    expect(() => crawlSitesKey('../x')).toThrow(BucketKeyError);
  });
});

describe('template pages', () => {
  const pages: TemplatePage[] = [
    { url: 'https://www.ncleg.example.gov/statutes/163-106', page_kind: 'statute' },
    { url: 'https://files.fixture-county.example.gov/board', page_kind: 'notice' },
    { url: 'https://files.unlisted.example.net/charter.pdf', page_kind: 'statute' },
    { url: 'https://www.excluded.example.gov/page', page_kind: 'notice' },
    { url: 'https://www.ncsbe.example.gov/calendar', page_kind: 'calendar' },
  ];

  it('places each page on the site of its host or domain, else on the election authority', () => {
    const { sites, counts } = assembleInventory(
      'NC',
      [COUNTY],
      registers({
        registries: [
          registryEntry('legislature', 'nc-leg', 'NC', 'https://www.ncleg.example.gov/'),
          registryEntry('election_authority', 'nc-board', 'NC', 'https://www.ncsbe.example.gov/', [
            { url: 'https://www.ncsbe.example.gov/calendar', page_kind: 'calendar' },
          ]),
        ],
        excludedHosts: new Set(['www.excluded.example.gov']),
        templatePages: new Map([['NC', pages]]),
        registeredHosts: new Set(['www.ncleg.example.gov', 'www.ncsbe.example.gov']),
      }),
    );
    const byKey = new Map(sites.map((entry) => [entry.site_key, entry]));
    expect(byKey.get('legislature:nc-leg')?.template_pages).toEqual([pages[0]]);
    expect(byKey.get(COUNTY.source_key)?.template_pages).toEqual([pages[1]]);
    // No site on its domain: the state's election authority carries it; a page a site already
    // names is not repeated.
    expect(byKey.get('election_authority:nc-board')?.template_pages).toEqual([pages[2]]);
    expect(counts).toMatchObject({
      templatePages: 4,
      templatePagesScreened: 2,
      templatePagesExcluded: 1,
      templatePagesUnplaced: 0,
    });
  });

  it('leaves a page unplaced in a state with no site to carry it', () => {
    const { sites, counts } = assembleInventory(
      'NC',
      [],
      registers({ templatePages: new Map([['NC', pages.slice(0, 1)]]) }),
    );
    expect(sites).toEqual([]);
    expect(counts.templatePagesUnplaced).toBe(1);
  });

  it('places every page the North Carolina and Virginia templates cite', async () => {
    const templates = await loadTemplatePages();
    const { entries } = await loadCrawlRegistries();
    for (const state of ['NC', 'VA']) {
      const cited = templates.get(state) ?? [];
      expect(cited.length, state).toBeGreaterThan(40);
      const { sites, counts } = assembleInventory(
        state,
        null,
        registers({ registries: entries, templatePages: templates }),
      );
      const watched = new Set(
        sites
          .flatMap((entry) => [...entry.pages, ...(entry.template_pages ?? [])])
          .map((p) => p.url),
      );
      for (const page of cited) {
        expect(watched.has(page.url), page.url).toBe(true);
      }
      expect(counts.templatePages).toBe(cited.length);
    }
  }, 60_000);
});

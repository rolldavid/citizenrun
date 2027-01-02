import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness } from '../crawlers/discover.fixtures.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { fixtureUnit } from './__fixtures__/inventory/zz-units.ts';
import {
  assembleInventory,
  buildInventory,
  crawlSitesKey,
  loadInventoryRegisters,
  mergeInventoryBodies,
  readInventory,
  siteIdentity,
} from './inventory.ts';
import type { InventoryRegisters } from './inventory.ts';
import { loadCrawlRegistries } from './registry-schema.ts';
import type { CategorisedEntry, GoverningBodyRow } from './registry-schema.ts';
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
  }, 120_000);
});

describe('governing bodies', () => {
  const C = 'https://www.fixture-county.example.gov';
  const COUNTY_BODY: GoverningBodyRow = {
    unit_key: 'census:000001',
    office_type_ids: ['county-commission'],
    name: 'Board of Commissioners',
    site: `${C}/`,
    platform: 'civicplus',
    pages: [
      { url: `${C}/170/Board-of-Commissioners`, page_kind: 'site', role: 'home' },
      { url: `${C}/171/Commissioners`, page_kind: 'roster', role: 'members' },
      {
        url: 'https://fixturecounty.legistar.com/Calendar.aspx',
        page_kind: 'site',
        role: 'meetings',
      },
    ],
    found_via: 'unit_website',
    read_on: '2026-12-14',
    terms: { url: null, read_on: '2026-12-14', decision: 'no_terms_found' },
  };
  const D = 'https://fixturevalleywater.example.org';
  const DISTRICT_BODY: GoverningBodyRow = {
    unit_key: 'census:000004',
    office_type_ids: ['water-district-board'],
    name: 'Board of Directors',
    site: `${D}/`,
    platform: 'wordpress',
    pages: [{ url: `${D}/board-of-directors/`, page_kind: 'site', role: 'home' }],
    found_via: 'state_directory',
    read_on: '2026-12-14',
    terms: { url: null, read_on: '2026-12-14', decision: 'no_terms_found' },
  };
  const DISTRICT = fixtureUnit({
    source_key: 'census:000004',
    kind: 'special_district',
    name: 'Fixture Valley Water District',
    population: null,
  });

  it('joins a body on its unit site to that site, the unit keeping its key', () => {
    const { sites, counts } = assembleInventory('NC', [COUNTY], registers(), [COUNTY_BODY]);
    expect(sites).toEqual([
      {
        site_key: 'census:000001',
        state: 'NC',
        category: 'unit',
        name: 'Fixture County',
        site: `${C}/`,
        host: 'www.fixture-county.example.gov',
        pages: [
          { url: `${C}/`, page_kind: 'site' },
          { url: `${C}/170/Board-of-Commissioners`, page_kind: 'site' },
          { url: `${C}/171/Commissioners`, page_kind: 'roster' },
          { url: 'https://fixturecounty.legistar.com/Calendar.aspx', page_kind: 'site' },
        ],
        listed_by: UNIT_LIST,
        population: 52_000,
        also: ['governing_body:census:000001'],
      },
    ]);
    expect(counts).toMatchObject({ governingBodies: 1, sites: 1, merged: 1 });
    expect(counts.byCategory).toMatchObject({ unit: 1, governing_body: 0 });
  });

  it('lists a body on a site of its own as a governing_body site', () => {
    const { sites, counts } = assembleInventory('NC', [DISTRICT], registers(), [DISTRICT_BODY]);
    expect(sites).toEqual([
      {
        site_key: 'governing_body:census:000004',
        state: 'NC',
        category: 'governing_body',
        name: 'Board of Directors',
        site: `${D}/`,
        host: 'fixturevalleywater.example.org',
        pages: [
          { url: `${D}/`, page_kind: 'site' },
          { url: `${D}/board-of-directors/`, page_kind: 'site' },
        ],
        listed_by: UNIT_LIST,
        population: null,
        also: [],
      },
    ]);
    expect(counts.byCategory.governing_body).toBe(1);
  });

  it('puts a verified entry in place of its unit discovered body, and adds one discovery missed', () => {
    const corrected = {
      ...COUNTY_BODY,
      state: 'NC',
      site: 'https://commissioners.fixture-county.example.gov/',
      pages: [
        {
          url: 'https://commissioners.fixture-county.example.gov/members',
          page_kind: 'roster' as const,
          role: 'members' as const,
        },
      ],
      found_via: 'registry' as const,
    };
    const added = { ...DISTRICT_BODY, state: 'NC' };
    const elsewhere = { ...DISTRICT_BODY, unit_key: 'census:000009', state: 'VA' };
    const { sites, counts } = assembleInventory(
      'NC',
      [COUNTY, DISTRICT],
      registers({ governingBodies: [corrected, added, elsewhere] }),
      [COUNTY_BODY],
    );
    expect(
      sites.map((site) => [site.site_key, site.category, site.pages.map((p) => p.url)]),
    ).toEqual([
      ['census:000001', 'unit', [`${C}/`]],
      [
        'governing_body:census:000001',
        'governing_body',
        [
          'https://commissioners.fixture-county.example.gov/',
          'https://commissioners.fixture-county.example.gov/members',
        ],
      ],
      ['governing_body:census:000004', 'governing_body', [`${D}/`, `${D}/board-of-directors/`]],
    ]);
    expect(counts.governingBodies).toBe(2);
  });

  it('leaves out body pages on an excluded or refused host, and a body site on one', () => {
    const { sites, counts } = assembleInventory(
      'NC',
      [COUNTY, DISTRICT],
      registers({
        excludedHosts: new Set(['fixturecounty.legistar.com']),
        refusedHosts: new Set(['fixturevalleywater.example.org']),
      }),
      [COUNTY_BODY, DISTRICT_BODY],
    );
    expect(sites.map((site) => site.site_key)).toEqual(['census:000001']);
    expect(sites[0]?.pages.map((p) => p.url)).not.toContain(
      'https://fixturecounty.legistar.com/Calendar.aspx',
    );
    expect(counts.droppedRefused).toBe(1);
  });

  it('lists no body in the national inventory', () => {
    const { sites, counts } = assembleInventory('US', [], registers(), [COUNTY_BODY]);
    expect(sites).toEqual([]);
    expect(counts.governingBodies).toBe(0);
  });

  it('reads the discovered bodies of the state from body discovery output', async () => {
    const { ctx, bucket } = harness({}, new Date('2026-12-14T12:00:00.000Z'));
    await writeStageOutput(bucket, 's01-base', 'NC', { jurisdictions: [COUNTY, DISTRICT] });
    await writeStageOutput(bucket, 's09-bodies', 'NC', { bodies: [COUNTY_BODY, DISTRICT_BODY] });
    const counts = await buildInventory(ctx, 'NC', registers());
    expect(counts).toMatchObject({ governingBodies: 2, sites: 2 });
    expect((await readInventory(bucket, 'NC'))?.map((site) => site.site_key)).toEqual([
      'census:000001',
      'governing_body:census:000004',
    ]);
    // A state body discovery has not reached has no body yet.
    await writeStageOutput(bucket, 's01-base', 'VA', { jurisdictions: [] });
    expect((await buildInventory(ctx, 'VA', registers())).governingBodies).toBe(0);
  });

  it('merges discoveredBodiesForState into buildInventory with stored-body precedence and excluded-host filtering', async () => {
    const storedBody: GoverningBodyRow = {
      ...COUNTY_BODY,
      unit_key: 'census:202719',
      name: 'Stored Addison Selectboard',
      site: 'https://addisonvt.gov/',
      pages: [
        {
          url: 'https://addisonvt.gov/selectboard/',
          page_kind: 'roster',
          role: 'members',
        },
      ],
    };
    const discoveredDup: GoverningBodyRow = {
      ...storedBody,
      name: 'Discovered Duplicate Name',
      pages: [
        {
          url: 'https://addisonvt.gov/selectboard',
          page_kind: 'roster',
          role: 'members',
        },
        {
          url: 'https://addisonvt.gov/officials',
          page_kind: 'roster',
          role: 'members',
        },
      ],
    };
    const discoveredNew: GoverningBodyRow = {
      ...DISTRICT_BODY,
      unit_key: 'census:202999',
      name: 'Discovered Town Board',
    };
    const merged = mergeInventoryBodies([storedBody], [discoveredDup, discoveredNew]);
    expect(merged.map((b) => b.unit_key)).toEqual(['census:202719', 'census:202999']);
    // Stored row metadata takes precedence and trailing-slash duplicate URL is deduplicated.
    expect(merged[0]?.name).toBe('Stored Addison Selectboard');
    expect(merged[0]?.pages.map((p) => p.url)).toEqual([
      'https://addisonvt.gov/selectboard/',
      'https://addisonvt.gov/officials',
    ]);

    // buildInventory merges discoveredBodiesForState when includeDiscoveredBodies is true.
    const { ctx, bucket } = harness({}, new Date('2026-12-14T12:00:00.000Z'));
    await writeStageOutput(bucket, 's01-base', 'VT', { jurisdictions: [] });
    const counts = await buildInventory(
      ctx,
      'VT',
      registers({
        includeDiscoveredBodies: true,
        excludedHosts: new Set(['addisonvt.gov']),
      }),
    );
    expect(counts.governingBodies).toBeGreaterThan(20);
    const inv = await readInventory(bucket, 'VT');
    expect(inv).not.toBeNull();
    expect(inv?.some((site) => site.host === 'addisonvt.gov')).toBe(false);
    expect(inv?.some((site) => site.category === 'governing_body')).toBe(true);

    // Production default loadInventoryRegisters() enables includeDiscoveredBodies.
    const emptyTemplatesDir = await mkdtemp(join(tmpdir(), 'inv-templates-'));
    try {
      const defaultRegisters = await loadInventoryRegisters({ templatesDir: emptyTemplatesDir });
      expect(defaultRegisters.includeDiscoveredBodies).toBe(true);
    } finally {
      await rm(emptyTemplatesDir, { recursive: true, force: true });
    }
  });
});

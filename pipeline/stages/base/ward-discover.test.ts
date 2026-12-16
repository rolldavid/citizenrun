// Ward layer discovery on made-up catalog answers of the fixture state ZZ (FIPS 99): the city
// Fixturecity, its county and a made-up mapping club.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { BoundarySourceSchema } from '../../lib/data-files.ts';
import type { BoundarySource } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { quietLogger } from '../../lib/fetch/test-fakes.ts';
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import { GovernmentTypeSchema } from '../../templates/schema.ts';
import type { GovernmentType, StateTemplate } from '../../templates/schema.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NO_LICENCE_TEXT,
  acceptLayer,
  arcgisSearchUrl,
  discoverWards,
  governmentOrganization,
  nameKey,
  nextWardJournal,
  readWardJournal,
  readWardReport,
  sameGovernmentHost,
  socrataSearchUrl,
  wardCandidates,
  wardJournalKey,
  wardReportKey,
  wardUnits,
} from './ward-discover.ts';
import type { DiscoveredLayer, WardCandidate, WardReportRow, WardUnit } from './ward-discover.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'ward-discover');
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');
const WARDS_GEOJSON = JSON.parse(fixture('zz-wards.geojson')) as {
  features: { properties: Record<string, unknown> }[];
};

const CITE = {
  source_url: 'https://www.example.gov/charter',
  quote: 'The council shall consist of members elected by district.',
  citation: 'Fixture Charter 1-1',
} as const;

function council(
  key: string,
  seats: {
    arrangement: 'at_large' | 'by_district' | 'mixed';
    district_count?: number;
    label_pattern?: string;
    count?: number;
  },
  officeType = 'city-council',
) {
  return {
    key,
    office_type: officeType,
    applies_to: null,
    title: '{jurisdiction} Council Member',
    seats: {
      arrangement: seats.arrangement,
      count: seats.count === undefined ? null : { value: seats.count, ...CITE },
      district_count:
        seats.district_count === undefined ? null : { value: seats.district_count, ...CITE },
      label_pattern: seats.label_pattern ?? null,
    },
    body_size: null,
    stagger: [],
    term_years: null,
    term_limit_terms: null,
    schedule: 'zz_muni',
    track_set: 'zz_muni',
    partisan: null,
    powers: [],
    pay: null,
    pay_range: null,
    benefits: null,
    eligibility: [],
    job_restrictions: [],
    district: null,
    wikidata_position: null,
    roster_url: null,
  };
}

function governmentType(
  key: string,
  kind: GovernmentType['kind'],
  codes: number[] | null,
  offices: unknown[],
): GovernmentType {
  return GovernmentTypeSchema.parse({
    key,
    kind,
    unit_type_codes: codes,
    school_levels: null,
    elected: { value: true, ...CITE },
    offices,
  });
}

/** Cities by district (code 2), towns at large (code 3 is townships, so towns use their own type). */
const TEMPLATE: Pick<StateTemplate, 'government_types'> = {
  government_types: [
    governmentType('zz-county', 'county', null, [
      council(
        'commission',
        { arrangement: 'by_district', district_count: 5, label_pattern: 'District {n}' },
        'county-commission',
      ),
    ]),
    governmentType('zz-city', 'city', null, [
      council('mayor', { arrangement: 'at_large', count: 1 }, 'mayor'),
      council('council-district', {
        arrangement: 'by_district',
        district_count: 3,
        label_pattern: 'District {n}',
      }),
    ]),
  ],
};

/** The same state where one city type is at large and another mixed, by name. */
function cityTypes(): Pick<StateTemplate, 'government_types'> {
  const byName = (pattern: string, entry: ReturnType<typeof council>) => ({
    ...entry,
    applies_to: { name_pattern: pattern, population_min: null, population_max: null },
  });
  return {
    government_types: [
      governmentType('zz-city', 'city', null, [
        byName(
          '^(Alpha|Delta|Echo) city$',
          council('council-district', {
            arrangement: 'by_district',
            district_count: 3,
            label_pattern: 'District {n}',
          }),
        ),
        byName(
          '^Bravo city$',
          council('council-mixed', {
            arrangement: 'mixed',
            count: 2,
            district_count: 4,
            label_pattern: 'Ward {n}',
          }),
        ),
        byName(
          '^Charlie city$',
          council('council-at-large', { arrangement: 'at_large', count: 7 }),
        ),
      ]),
    ],
  };
}

function unit(name: string, population: number | null, extra: Partial<WardUnit> = {}): WardUnit {
  const pid = String(100_000 + ((population ?? 0) % 899_999)).slice(0, 6);
  return {
    key: `census:${pid}`,
    kind: 'city',
    name,
    population,
    censusActive: true,
    unitTypeCode: 2,
    schoolLevel: null,
    countyGeoid: '99001',
    placeGeoid: `99${String(population ?? 0)
      .padStart(5, '0')
      .slice(-5)}`,
    website: null,
    ...extra,
  };
}

const COUNTY: WardUnit = unit('Fixture County', 400_000, {
  key: 'census:990001',
  kind: 'county',
  unitTypeCode: 1,
  placeGeoid: null,
  website: 'https://www.fixturecounty.gov/home',
});

const FIXTURECITY: WardUnit = unit('Fixturecity city', 50_000, {
  key: 'census:990002',
  placeGeoid: '9912345',
  website: 'https://www.fixturecity.gov',
});

function candidate(): WardCandidate {
  const [only] = wardCandidates('ZZ', TEMPLATE, [COUNTY, FIXTURECITY]);
  if (only === undefined) throw new Error('no candidate');
  return only;
}

function layer(overrides: Partial<DiscoveredLayer> = {}): DiscoveredLayer {
  return {
    source: 'arcgis',
    title: 'Council Districts',
    url: 'https://gis.fixturecity.gov/arcgis/rest/services/Council_Districts/MapServer/2/query?where=1%3D1&outFields=*&f=geojson',
    featureCount: 3,
    fields: ['OBJECTID', 'NAME', 'DISTRICT'],
    geojson: WARDS_GEOJSON,
    orgName: null,
    licence: null,
    ...overrides,
  };
}

function relabelled(values: (string | number)[]): unknown {
  return {
    ...WARDS_GEOJSON,
    features: WARDS_GEOJSON.features.map((feature, i) => ({
      ...feature,
      properties: { DISTRICT: values[i] },
    })),
  };
}

type Route = { status?: number; body: string } | Exclude<StreamResult, { kind: 'streamed' }>;

/** A fetcher whose `stream` answers by URL from `routes`; any other URL is a 404. */
function routedFetcher(routes: Record<string, Route>): {
  fetcher: Fetcher;
  requests: FetchRequest[];
} {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('discovery only streams');
  };
  const fetcher: Fetcher = {
    fetch: fail,
    download: fail,
    async stream(req, consume) {
      requests.push(req);
      const route = routes[req.url] ?? { status: 404, body: '{}' };
      if ('kind' in route) return route;
      const status = route.status ?? 200;
      await consume(Readable.from([Buffer.from(route.body)]), {
        status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: null,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: Buffer.byteLength(route.body),
        aborted: false,
      };
    },
  };
  return { fetcher, requests };
}

const SERVICE =
  'https://services9.arcgis.com/zzFixtureOrg1/arcgis/rest/services/Fixture_County_Districts/FeatureServer';
const CITY_LAYER = 'https://gis.fixturecity.gov/arcgis/rest/services/Council_Districts/MapServer/2';
const meta = (layerUrl: string) =>
  `${layerUrl}/query?where=1%3D1&outFields=*&returnGeometry=false&f=json`;
const geojson = (layerUrl: string) => `${layerUrl}/query?where=1%3D1&outFields=*&f=geojson`;

function fixtureRoutes(city: WardCandidate): Record<string, Route> {
  return {
    [arcgisSearchUrl(city)]: { body: fixture('zz-arcgis-search.json') },
    [socrataSearchUrl(city)]: { body: fixture('zz-socrata-empty.json') },
    [`${SERVICE}?f=json`]: { body: fixture('zz-service.json') },
    [meta(`${SERVICE}/0`)]: { body: fixture('zz-superset-meta.json') },
    [meta(CITY_LAYER)]: { body: fixture('zz-wards-meta.json') },
    [geojson(CITY_LAYER)]: { body: fixture('zz-wards.geojson') },
    'https://www.arcgis.com/sharing/rest/portals/zzFixtureOrg1?f=json': {
      body: fixture('zz-portal.json'),
    },
  };
}

async function discover(
  routes: Record<string, Route>,
  candidates: readonly WardCandidate[],
  registered: readonly BoundarySource[] = [],
) {
  const bucket = createMemoryBucket();
  const { fetcher, requests } = routedFetcher(routes);
  const result = await discoverWards(
    { fetcher, bucket, log: quietLogger(), today: '2026-12-14' },
    { state: 'ZZ', candidates, registered },
  );
  const stored = await bucket.getBytes(wardReportKey('ZZ'));
  const lines =
    stored === null
      ? []
      : gunzipSync(stored)
          .toString('utf8')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as WardReportRow);
  return { result, requests, lines };
}

describe('ward candidates', () => {
  it('only district-elected cities of 10,000 or more', () => {
    const listing = [
      unit('Alpha city', 50_000),
      unit('Bravo city', 12_000),
      unit('Charlie city', 80_000),
      unit('Delta city', 9_999),
      unit('Echo city', 30_000, { censusActive: false }),
    ];
    const found = wardCandidates('ZZ', cityTypes(), listing);
    expect(found.map((c) => [c.name, c.population])).toEqual([
      ['Alpha city', 50_000],
      ['Bravo city', 12_000],
    ]);
    expect(found[0]?.labelSets).toEqual([
      { labels: ['District 1', 'District 2', 'District 3'], prefixes: ['', 'District '] },
    ]);
    expect(found[1]?.labelSets[0]?.labels).toEqual(['Ward 1', 'Ward 2', 'Ward 3', 'Ward 4']);
    expect(found.every((c) => c.kind === 'city' && c.state === 'ZZ')).toBe(true);
  });

  it('a city with no population, or no place, is not searched', () => {
    const listing = [unit('Alpha city', null), unit('Alpha city', 40_000, { placeGeoid: null })];
    expect(wardCandidates('ZZ', cityTypes(), listing)).toEqual([]);
  });

  it('the union of several fixed-label entries is the first label set', () => {
    const fixed = (n: number) =>
      council(`district-${String(n)}`, {
        arrangement: 'by_district',
        district_count: 1,
        label_pattern: `District ${String(n)}`,
      });
    const template = {
      government_types: [governmentType('zz-city', 'city', null, [fixed(1), fixed(2)])],
    };
    const [only] = wardCandidates('ZZ', template, [unit('Alpha city', 50_000)]);
    expect(only?.labelSets.map((set) => set.labels)).toEqual([
      ['District 1', 'District 2'],
      ['District 1'],
      ['District 2'],
    ]);
  });

  it('counties are searched only when asked, and carry no county of their own', () => {
    expect(wardCandidates('ZZ', TEMPLATE, [COUNTY, FIXTURECITY]).map((c) => c.kind)).toEqual([
      'city',
    ]);
    const both = wardCandidates('ZZ', TEMPLATE, [COUNTY, FIXTURECITY], ['city', 'county']);
    expect(both.map((c) => [c.kind, c.geoid, c.county?.name ?? null])).toEqual([
      ['county', '99001', null],
      ['city', '9912345', 'Fixture County'],
    ]);
  });

  it('builds the units from the jurisdictions and the listing', () => {
    const jurisdiction = (over: Partial<BJurisdiction>): BJurisdiction => ({
      source_key: 'census:990002',
      kind: 'city',
      name: 'Fixturecity city',
      state: 'ZZ',
      census_id: '990002',
      parent_key: null,
      population: 50_000,
      website: 'https://www.fixturecity.gov',
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
      ...over,
    });
    const listed: ParsedListingRow = {
      tab: 'General Purpose',
      pid6: '990002',
      unit_name: 'CITY OF FIXTURECITY',
      unit_type: '2 - MUNICIPAL',
      title: null,
      city: null,
      state: null,
      zip: null,
      web_address: null,
      political_code_description: null,
      population: 50_000,
      population_source_year: 2024,
      fips_state: '99',
      fips_county: '001',
      fips_place: '12345',
      county_area_name: null,
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: null,
      parent_pid6: null,
      parent_unit_name: null,
    };
    const listing = new Map<string, ParsedListingRow>([['990002', listed]]);
    const units = wardUnits(
      'ZZ',
      [jurisdiction({}), jurisdiction({ source_key: 'state:ZZ', kind: 'state', census_id: null })],
      listing,
    );
    expect(units).toEqual([
      {
        key: 'census:990002',
        kind: 'city',
        name: 'Fixturecity city',
        population: 50_000,
        censusActive: true,
        unitTypeCode: 2,
        schoolLevel: null,
        countyGeoid: '99001',
        placeGeoid: '9912345',
        website: 'https://www.fixturecity.gov',
      },
    ]);
  });
});

describe('the registration rules', () => {
  it('the count must equal the districts', () => {
    const city = candidate();
    expect(acceptLayer(layer({ featureCount: 4 }), city, '2026-12-14')).toEqual({
      ok: false,
      rule: 'count',
    });
    expect(acceptLayer(layer({ featureCount: null }), city, '2026-12-14')).toEqual({
      ok: false,
      rule: 'count',
    });
    // A metadata count that the download does not bear out fails the count too.
    const fewer = { ...WARDS_GEOJSON, features: WARDS_GEOJSON.features.slice(0, 2) };
    expect(acceptLayer(layer({ geojson: fewer }), city, '2026-12-14')).toEqual({
      ok: false,
      rule: 'count',
    });
  });

  it('labels must match the pattern', () => {
    const city = candidate();
    const wards = layer({
      fields: ['DISTRICT'],
      geojson: relabelled(['Ward 1', 'Ward 2', 'Ward 3']),
    });
    expect(acceptLayer(wards, city, '2026-12-14')).toEqual({ ok: false, rule: 'labels' });
    const repeated = layer({ fields: ['DISTRICT'], geojson: relabelled([1, 1, 2]) });
    expect(acceptLayer(repeated, city, '2026-12-14')).toEqual({ ok: false, rule: 'labels' });
    const missing = layer({ fields: ['DISTRICT'], geojson: relabelled([1, 2, 4]) });
    expect(acceptLayer(missing, city, '2026-12-14')).toEqual({ ok: false, rule: 'labels' });
    // The pattern's own words, written by the layer, need no prefix.
    const written = layer({
      fields: ['DISTRICT'],
      geojson: relabelled(['District 3', 'district 1', 'DISTRICT 2']),
    });
    const accepted = acceptLayer(written, city, '2026-12-14');
    expect(accepted.ok && accepted.entry.label_field).toBe('DISTRICT');
    expect(accepted.ok && 'label_prefix' in accepted.entry).toBe(false);
    // Two fields that label the features differently leave no label field.
    const ambiguous = {
      ...WARDS_GEOJSON,
      features: WARDS_GEOJSON.features.map((feature, i) => ({
        ...feature,
        properties: { DISTRICT: i + 1, COUNCIL: 3 - i },
      })),
    };
    expect(
      acceptLayer(
        layer({ fields: ['DISTRICT', 'COUNCIL'], geojson: ambiguous }),
        city,
        '2026-12-14',
      ),
    ).toEqual({ ok: false, rule: 'labels' });
    // A row-number field that happens to count 1 to 3 is never the label field.
    const numbered = {
      ...WARDS_GEOJSON,
      features: WARDS_GEOJSON.features.map((feature, i) => ({
        ...feature,
        properties: { OBJECTID: i + 1 },
      })),
    };
    expect(
      acceptLayer(layer({ fields: ['OBJECTID'], geojson: numbered }), city, '2026-12-14'),
    ).toEqual({ ok: false, rule: 'labels' });
  });

  it('a government host passes the publisher rule', () => {
    const city = candidate();
    expect(city.website).toBe('https://www.fixturecity.gov');
    const result = acceptLayer(layer(), city, '2026-12-14');
    expect(result).toEqual({
      ok: true,
      entry: {
        key: 'zz-fixturecity-council-districts',
        place_geoid: '9912345',
        url: layer().url,
        publisher: 'Fixturecity city',
        licence_text: NO_LICENCE_TEXT,
        retrieved_on: '2026-12-14',
        label_field: 'DISTRICT',
        label_prefix: 'District ',
        format: 'geojson',
      },
    });
    expect(result.ok && BoundarySourceSchema.safeParse(result.entry).success).toBe(true);
    // The county's own host passes for its cities, naming the county.
    const county = acceptLayer(
      layer({
        url: 'https://maps.fixturecounty.gov/server/rest/services/Wards/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson',
      }),
      city,
      '2026-12-14',
    );
    expect(county.ok && county.entry.publisher).toBe('Fixture County');
    expect(sameGovernmentHost('gis.fixturecity.gov', 'https://fixturecity.gov')).toBe(true);
    expect(sameGovernmentHost('gis.fixture.zz.us', 'https://fixture.zz.us')).toBe(true);
    expect(sameGovernmentHost('gis.other.zz.us', 'https://fixture.zz.us')).toBe(false);
    expect(sameGovernmentHost('fakefixturecity.gov', 'https://www.fixturecity.gov')).toBe(false);
    expect(sameGovernmentHost('services.arcgis.com', 'https://fixture.maps.arcgis.com')).toBe(
      false,
    );
  });

  it('a government organization passes the publisher rule by name', () => {
    const city = candidate();
    const hosted = layer({
      url: 'https://services9.arcgis.com/zzFixtureOrg1/arcgis/rest/services/W/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson',
    });
    const byCity = acceptLayer(
      { ...hosted, orgName: 'City of Fixturecity, ZZ' },
      city,
      '2026-12-14',
    );
    expect(byCity.ok && byCity.entry.publisher).toBe('City of Fixturecity, ZZ');
    const byCounty = acceptLayer({ ...hosted, orgName: 'Fixture County GIS' }, city, '2026-12-14');
    expect(byCounty.ok && byCounty.entry.publisher).toBe('Fixture County GIS');
    expect(
      governmentOrganization('Fixturecity Transit Authority', nameKey('Fixturecity city')),
    ).toBe(false);
  });

  it('an unknown organization fails', () => {
    const city = candidate();
    const hosted = layer({
      url: 'https://services9.arcgis.com/zzFixtureOrg1/arcgis/rest/services/W/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson',
      orgName: 'Fixture Mapping Club',
    });
    expect(acceptLayer(hosted, city, '2026-12-14')).toEqual({ ok: false, rule: 'publisher' });
    expect(acceptLayer({ ...hosted, orgName: null }, city, '2026-12-14')).toEqual({
      ok: false,
      rule: 'publisher',
    });
    // A town of another name fails though it is a government.
    expect(acceptLayer({ ...hosted, orgName: 'Town of Elsewhere' }, city, '2026-12-14')).toEqual({
      ok: false,
      rule: 'publisher',
    });
  });

  it('a share-alike licence fails', () => {
    const city = candidate();
    for (const licence of [
      '<p>This work is licensed under a <a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons Attribution-ShareAlike 4.0</a> licence.</p>',
      'CC BY-SA 4.0',
      'Open Database License (ODbL)',
      'Users must include the following notice on every map: (c) Fixturecity.',
    ]) {
      expect(acceptLayer(layer({ licence }), city, '2026-12-14')).toEqual({
        ok: false,
        rule: 'licence',
      });
    }
    const attribution = acceptLayer(
      layer({ licence: '<p>Creative Commons Attribution 4.0 &amp; credit the City.</p>' }),
      city,
      '2026-12-14',
    );
    expect(attribution.ok && attribution.entry.licence_text).toBe(
      'Creative Commons Attribution 4.0 & credit the City.',
    );
  });
});

describe('discovery', () => {
  it('searches both catalogs, rejects the superset and registers the city layer', async () => {
    const city = candidate();
    const { result, requests, lines } = await discover(fixtureRoutes(city), [city]);
    expect(result.accepted).toEqual([
      {
        key: 'zz-fixturecity-council-districts',
        place_geoid: '9912345',
        url: geojson(CITY_LAYER),
        publisher: 'Fixturecity city',
        licence_text:
          'Published by the City of Fixturecity. Users of this data bear responsibility for its use.',
        retrieved_on: '2026-12-14',
        label_field: 'DISTRICT',
        label_prefix: 'District ',
        format: 'geojson',
      },
    ]);
    expect(lines).toEqual([
      {
        state: 'ZZ',
        unit_key: 'census:990002',
        kind: 'city',
        geoid: '9912345',
        name: 'Fixturecity city',
        population: 50_000,
        source: 'arcgis',
        layer_url: geojson(`${SERVICE}/0`),
        rule: 'count',
        detail: '7',
      },
    ]);
    expect(result.report).toEqual(lines);
    // The superset is never downloaded; the point layer is never read; every request is `api`.
    expect(requests.map((req) => req.url)).toEqual([
      arcgisSearchUrl(city),
      `${SERVICE}?f=json`,
      socrataSearchUrl(city),
      meta(`${SERVICE}/0`),
      meta(CITY_LAYER),
      geojson(CITY_LAYER),
    ]);
    expect(requests.every((req) => req.class === 'api')).toBe(true);
    expect(arcgisSearchUrl(city)).toBe(
      'https://www.arcgis.com/sharing/rest/search?q=fixturecity+council+districts+type%3A%22Feature+Service%22&f=json',
    );
    expect(socrataSearchUrl(city)).toBe(
      'https://api.us.socrata.com/api/catalog/v1?q=fixturecity+council+districts&only=maps',
    );
  });

  it('reads the owning organization only when the host does not pass', async () => {
    const city = candidate();
    const routes = fixtureRoutes(city);
    // The county layer now counts three wards, so it is downloaded and its organization read.
    routes[meta(`${SERVICE}/0`)] = { body: fixture('zz-wards-meta.json') };
    routes[geojson(`${SERVICE}/0`)] = { body: fixture('zz-wards.geojson') };
    const { result, requests, lines } = await discover(routes, [city]);
    expect(lines.map((line) => [line.layer_url, line.rule])).toEqual([
      [geojson(`${SERVICE}/0`), 'publisher'],
    ]);
    expect(result.accepted.map((entry) => entry.url)).toEqual([geojson(CITY_LAYER)]);
    expect(requests.filter((req) => req.url.includes('/portals/')).map((req) => req.url)).toEqual([
      'https://www.arcgis.com/sharing/rest/portals/zzFixtureOrg1?f=json',
    ]);
  });

  it('a registered place is not searched, and a city with no layer is listed', async () => {
    const city = candidate();
    const other = wardCandidates('ZZ', cityTypes(), [unit('Alpha city', 20_000)])[0];
    if (other === undefined) throw new Error('no candidate');
    const registered: BoundarySource = {
      key: 'zz-fixturecity-council-districts',
      place_geoid: '9912345',
      url: geojson(CITY_LAYER),
      publisher: 'Fixturecity city',
      licence_text: NO_LICENCE_TEXT,
      retrieved_on: '2026-11-28',
      label_field: 'DISTRICT',
      format: 'geojson',
    };
    const empty = JSON.stringify({ results: [] });
    const { result, requests, lines } = await discover(
      {
        [arcgisSearchUrl(other)]: { body: empty },
        [socrataSearchUrl(other)]: { body: empty },
      },
      [city, other],
      [registered],
    );
    expect(result.accepted).toEqual([]);
    expect(lines.map((line) => [line.name, line.rule])).toEqual([
      ['Fixturecity city', 'registered'],
      ['Alpha city', 'no_layer'],
    ]);
    expect(requests).toHaveLength(2);
  });

  it('stops at the daily cap and lists the rest for the next run', async () => {
    const city = candidate();
    const second = wardCandidates('ZZ', cityTypes(), [unit('Alpha city', 20_000)])[0];
    if (second === undefined) throw new Error('no candidate');
    const cap = { kind: 'disallowed', reason: 'daily_cap' } as const;
    const { result, requests, lines } = await discover(
      { [arcgisSearchUrl(city)]: cap, [socrataSearchUrl(city)]: cap },
      [city, second],
    );
    expect(result.accepted).toEqual([]);
    expect(lines.map((line) => [line.name, line.source, line.rule])).toEqual([
      ['Fixturecity city', 'arcgis', 'daily_cap'],
      ['Fixturecity city', 'socrata', 'daily_cap'],
      ['Alpha city', null, 'daily_cap'],
    ]);
    expect(requests).toHaveLength(2);
  });

  it('an accepted county layer is listed, never registered', async () => {
    const [county] = wardCandidates('ZZ', TEMPLATE, [COUNTY], ['county']);
    if (county === undefined) throw new Error('no candidate');
    const layerUrl =
      'https://gis.fixturecounty.gov/arcgis/rest/services/Commission/FeatureServer/0';
    const five = {
      type: 'FeatureCollection',
      features: [1, 2, 3, 4, 5].map((n) => ({
        type: 'Feature',
        properties: { DISTRICT: `District ${String(n)}` },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 0],
            ],
          ],
        },
      })),
    };
    const { result, lines } = await discover(
      {
        [arcgisSearchUrl(county)]: {
          body: JSON.stringify({
            results: [{ id: 'zz1', title: 'Commission', type: 'Feature Service', url: layerUrl }],
          }),
        },
        [socrataSearchUrl(county)]: { body: JSON.stringify({ results: [] }) },
        [meta(layerUrl)]: {
          body: JSON.stringify({
            fields: [{ name: 'DISTRICT' }],
            features: five.features.map((f) => ({ attributes: f.properties })),
          }),
        },
        [geojson(layerUrl)]: { body: JSON.stringify(five) },
      },
      [county],
    );
    expect(result.accepted).toEqual([]);
    expect(lines.map((line) => [line.kind, line.geoid, line.rule])).toEqual([
      ['county', '99001', 'register_key'],
    ]);
  });
});

describe('discovery across runs', () => {
  const TODAY = '2026-12-14';

  function alpha(): WardCandidate {
    const [found] = wardCandidates('ZZ', cityTypes(), [unit('Alpha city', 20_000)]);
    if (found === undefined) throw new Error('no candidate');
    return found;
  }

  /** The routed fetcher, with the clock set to `at` once a request for `url` is answered. */
  function timedFetcher(routes: Record<string, Route>, url: string, at: number) {
    const clock = { now: 0 };
    const { fetcher, requests } = routedFetcher(routes);
    const timed: Fetcher = {
      ...fetcher,
      async stream(req, consume) {
        const result = await fetcher.stream(req, consume);
        if (req.url === url) clock.now = at;
        return result;
      },
    };
    return { fetcher: timed, requests, clock };
  }

  it('the deadline stops the run between candidates, and the next run goes on from there', async () => {
    const city = candidate();
    const other = alpha();
    const empty = JSON.stringify({ results: [] });
    const routes: Record<string, Route> = {
      ...fixtureRoutes(city),
      [arcgisSearchUrl(other)]: { body: empty },
      [socrataSearchUrl(other)]: { body: empty },
    };
    const bucket = createMemoryBucket();
    const ctx = { bucket, log: quietLogger(), today: TODAY };
    // The city's last request reaches the deadline: the city is finished, Alpha is not started.
    const first = timedFetcher(routes, geojson(CITY_LAYER), 100);
    const one = await discoverWards(
      { ...ctx, fetcher: first.fetcher },
      {
        state: 'ZZ',
        candidates: [city, other],
        registered: [],
        deadline: 100,
        clock: () => first.clock.now,
      },
    );
    expect(one.stopped).toBe(true);
    expect(one.searched).toEqual([city.unitKey]);
    expect(one.accepted.map((entry) => entry.place_geoid)).toEqual(['9912345']);
    expect(one.report.map((row) => [row.name, row.rule])).toEqual([['Fixturecity city', 'count']]);
    expect(first.requests.some((req) => req.url === arcgisSearchUrl(other))).toBe(false);
    const journal = nextWardJournal(null, {
      state: 'ZZ',
      today: TODAY,
      candidates: [city, other],
      searched: one.searched,
      accepted: one.accepted,
    });
    expect(journal).toMatchObject({
      state: 'ZZ',
      pass_started: TODAY,
      complete: false,
      searched: [city.unitKey],
    });
    expect(journal.accepted).toEqual(one.accepted);

    // The next run, in a fresh checkout, registers the kept layer and searches only Alpha.
    const second = timedFetcher(routes, '', 0);
    const two = await discoverWards(
      { ...ctx, fetcher: second.fetcher, today: '2026-12-15' },
      {
        state: 'ZZ',
        candidates: [city, other],
        registered: journal.accepted,
        skip: new Set(journal.searched),
        previousReport: await readWardReport(ctx, 'ZZ'),
        deadline: 100,
        clock: () => second.clock.now,
      },
    );
    expect(second.requests.map((req) => req.url)).toEqual([
      arcgisSearchUrl(other),
      socrataSearchUrl(other),
    ]);
    expect(two.stopped).toBe(false);
    expect(two.searched).toEqual([other.unitKey]);
    expect(two.accepted).toEqual([]);
    // The report is the pass's: the city's row from the first run, then Alpha's.
    expect((await readWardReport(ctx, 'ZZ')).map((row) => [row.name, row.rule])).toEqual([
      ['Fixturecity city', 'count'],
      ['Alpha city', 'no_layer'],
    ]);
    const done = nextWardJournal(journal, {
      state: 'ZZ',
      today: '2026-12-15',
      candidates: [city, other],
      searched: two.searched,
      accepted: two.accepted,
    });
    expect(done).toMatchObject({
      pass_started: TODAY,
      complete: true,
      searched: [city.unitKey, other.unitKey],
    });
    expect(done.accepted).toEqual(one.accepted);

    // A complete pass is followed by a new one, which keeps every layer found.
    const fresh = nextWardJournal(done, {
      state: 'ZZ',
      today: '2027-10-20',
      candidates: [city, other],
      searched: [],
      accepted: [],
    });
    expect(fresh).toMatchObject({ pass_started: '2027-10-20', complete: false, searched: [] });
    expect(fresh.accepted).toEqual(one.accepted);
  });

  it('a deadline within a candidate leaves it for the next run and lists none of its layers', async () => {
    const city = candidate();
    const bucket = createMemoryBucket();
    // The superset's metadata reaches the deadline: the city layer is never read.
    const timed = timedFetcher(fixtureRoutes(city), meta(`${SERVICE}/0`), 100);
    const result = await discoverWards(
      { fetcher: timed.fetcher, bucket, log: quietLogger(), today: TODAY },
      {
        state: 'ZZ',
        candidates: [city],
        registered: [],
        deadline: 100,
        clock: () => timed.clock.now,
      },
    );
    expect(result).toMatchObject({ stopped: true, searched: [], accepted: [], report: [] });
    expect(timed.requests.some((req) => req.url === meta(CITY_LAYER))).toBe(false);
  });

  it('a candidate a daily cap cut short is searched again', async () => {
    const city = candidate();
    const cap = { kind: 'disallowed', reason: 'daily_cap' } as const;
    const { result } = await discover(
      { [arcgisSearchUrl(city)]: cap, [socrataSearchUrl(city)]: cap },
      [city],
    );
    expect(result.searched).toEqual([]);
    expect(result.stopped).toBe(false);
  });

  it('a journal of another state, or one that cannot be read, starts a new pass', async () => {
    const bucket = createMemoryBucket();
    const ctx = { bucket, log: quietLogger() };
    expect(await readWardJournal(ctx, 'ZZ')).toBeNull();
    const journal = nextWardJournal(null, {
      state: 'ZY',
      today: TODAY,
      candidates: [],
      searched: [],
      accepted: [],
    });
    await bucket.putBytes(
      wardJournalKey('ZZ'),
      new TextEncoder().encode(JSON.stringify(journal)),
      'application/json',
    );
    expect(await readWardJournal(ctx, 'ZZ')).toBeNull();
    await bucket.putBytes(wardJournalKey('ZZ'), new TextEncoder().encode('{'), 'application/json');
    expect(await readWardJournal(ctx, 'ZZ')).toBeNull();
    await bucket.putBytes(
      wardJournalKey('ZZ'),
      new TextEncoder().encode(JSON.stringify({ ...journal, state: 'ZZ' })),
      'application/json',
    );
    expect(await readWardJournal(ctx, 'ZZ')).toMatchObject({ state: 'ZZ', complete: true });
    expect(wardJournalKey('ZZ')).toBe('reports/wards/ZZ.journal.json');
  });
});

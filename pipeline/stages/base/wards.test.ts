import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BoundarySource } from '../../lib/data-files.ts';
import { scriptedRun } from '../../sources/dataset.fixtures.ts';
import { GEOJSON, buildWardDistricts, kebab } from './wards.ts';
import type { MultiPolygonCoords } from './geometry.ts';

const FIXTURE = join(
  import.meta.dirname,
  '..',
  '..',
  '__fixtures__',
  's01',
  'wards',
  'zz-fixture-wards.geojson',
);

/** A made-up register entry for the made-up layer of place 9999999. */
const ENTRY: BoundarySource = {
  key: 'zz-fixture-wards',
  place_geoid: '9999999',
  url: 'https://gis.example.gov/wards/query?f=geojson',
  publisher: 'City of Fixture',
  licence_text: 'Published by the City of Fixture.',
  retrieved_on: '2026-11-26',
  label_field: 'DISTRICT_NAME',
  format: 'geojson',
};

/** Land covering both made-up squares. */
const MASK: MultiPolygonCoords = [
  [
    [
      [-81, 34],
      [-79, 34],
      [-79, 36],
      [-81, 36],
      [-81, 34],
    ],
  ],
];

async function runWith(layers: Record<string, string>, entries: BoundarySource[]) {
  const { ctx, fetcher } = scriptedRun((url) => {
    const body = layers[url];
    return body === undefined
      ? undefined
      : { kind: 'body', contentType: 'application/geo+json', body };
  });
  const result = await buildWardDistricts(ctx, {
    entries,
    stateFips: '99',
    placeOwners: new Map([['9999999', 'census:999999']]),
    mask: MASK,
  });
  return { result, fetcher };
}

describe('wards', () => {
  it('writes one exact local district per registered ward', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const { result, fetcher } = await runWith({ [ENTRY.url]: geojson }, [ENTRY]);
    expect(result.failures).toEqual([]);
    expect(
      result.districts.map((district) => [district.key, district.name, district.jurisdictionKey]),
    ).toEqual([
      ['ward:9999999:district-1', 'District 1', 'census:999999'],
      ['ward:9999999:district-2', 'District 2', 'census:999999'],
    ]);
    for (const district of result.districts) {
      expect(district.geometry.lookup_wkb).not.toBeNull();
      expect(district.geometry.display_wkb).not.toBeNull();
      expect(district.geometry.label_point).not.toBeNull();
    }
    expect(fetcher.requests).toMatchObject([
      { mode: 'download', url: ENTRY.url, req: { class: 'api' } },
    ]);
    expect(fetcher.requests[0]?.key).toMatch(
      /^datasets\/ward-layers\/2026-11-26\/zz-fixture-wards\.geojson\.part-/,
    );
  });

  it('a layer missing its label field fails that layer only', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const other: BoundarySource = {
      ...ENTRY,
      key: 'zz-fixture-wards-unlabelled',
      url: 'https://gis.example.gov/other/query?f=geojson',
      label_field: 'WARD_LABEL',
    };
    const { result } = await runWith({ [ENTRY.url]: geojson, [other.url]: geojson }, [
      ENTRY,
      other,
    ]);
    expect(result.failures).toEqual([
      { layer: 'zz-fixture-wards-unlabelled', reason: 'a feature has no label' },
    ]);
    expect(result.districts.map((district) => district.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);
  });

  it('a layer with a duplicate label fails', async () => {
    const parsed = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
      features: { properties: Record<string, unknown> }[];
    };
    for (const feature of parsed.features) feature.properties['DISTRICT_NAME'] = 'District 1';
    const { result } = await runWith({ [ENTRY.url]: JSON.stringify(parsed) }, [ENTRY]);
    expect(result.failures).toEqual([
      { layer: 'zz-fixture-wards', reason: 'two features share a label' },
    ]);
    expect(result.districts).toEqual([]);
  });

  it('a label prefix turns a bare number into the template label', async () => {
    const parsed = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
      features: { properties: Record<string, unknown> }[];
    };
    parsed.features.forEach((feature, index) => {
      feature.properties['DISTRICT_NAME'] = String(index + 1);
    });
    const prefixed: BoundarySource = { ...ENTRY, label_prefix: 'District ' };
    const { result } = await runWith({ [ENTRY.url]: JSON.stringify(parsed) }, [prefixed]);
    expect(result.failures).toEqual([]);
    expect(result.districts.map((district) => [district.key, district.name])).toEqual([
      ['ward:9999999:district-1', 'District 1'],
      ['ward:9999999:district-2', 'District 2'],
    ]);
  });

  it('accepts the GeoJSON media types and refuses others', () => {
    for (const type of [
      'application/geo+json',
      'application/vnd.geo+json',
      'application/json; charset=utf-8',
      'text/plain',
    ]) {
      expect(GEOJSON.test(type)).toBe(true);
    }
    for (const type of ['text/html', 'application/zip', 'application/vnd.ms-excel']) {
      expect(GEOJSON.test(type)).toBe(false);
    }
  });

  it('loads every registered layer of the state, with no limit of three a state', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const places = ['9900001', '9900002', '9900003', '9900004', '9900005'];
    const entries = places.map((place) => ({
      ...ENTRY,
      key: `zz-fixture-wards-${place}`,
      place_geoid: place,
      url: `https://gis.example.gov/wards/${place}/query?f=geojson`,
    }));
    const { ctx } = scriptedRun((url) =>
      entries.some((entry) => entry.url === url)
        ? { kind: 'body', contentType: 'application/geo+json', body: geojson }
        : undefined,
    );
    const result = await buildWardDistricts(ctx, {
      entries,
      stateFips: '99',
      placeOwners: new Map(places.map((place, i) => [place, `census:99000${String(i)}`])),
      mask: MASK,
    });
    expect(result.failures).toEqual([]);
    expect(new Set(result.districts.map((district) => district.key.split(':')[1]))).toEqual(
      new Set(places),
    );
    expect(result.districts).toHaveLength(places.length * 2);
  });

  it('reads only the layers of places in the state', async () => {
    const elsewhere: BoundarySource = { ...ENTRY, place_geoid: '9899999' };
    const { result, fetcher } = await runWith({}, [elsewhere]);
    expect(result).toEqual({ districts: [], failures: [] });
    expect(fetcher.requests).toEqual([]);
  });

  it('kebab forms a label', () => {
    expect(kebab('District 1')).toBe('district-1');
    expect(kebab('  Ward  IV (North) ')).toBe('ward-iv-north');
  });

  it('loads single-unit county and school layers with optional dissolve', async () => {
    const splitGeojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { WARD_ID: '1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.6, 34.4],
                [-80.3, 34.4],
                [-80.3, 34.7],
                [-80.6, 34.7],
                [-80.6, 34.4],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { WARD_ID: '1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.3, 34.4],
                [-80.0, 34.4],
                [-80.0, 34.7],
                [-80.3, 34.7],
                [-80.3, 34.4],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { WARD_ID: '2' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.6, 34.7],
                [-80.0, 34.7],
                [-80.0, 35.0],
                [-80.6, 35.0],
                [-80.6, 34.7],
              ],
            ],
          },
        },
      ],
    });
    const countyEntry: BoundarySource = {
      key: 'zz-fixture-county-districts',
      county_geoid: '99001',
      dissolve_field: 'WARD_ID',
      voters: 'district',
      url: 'https://gis.example.gov/county/query?f=geojson',
      publisher: 'Fixture County',
      licence_text: 'Public domain.',
      retrieved_on: '2026-12-24',
      label_field: 'WARD_ID',
      label_prefix: 'District ',
      format: 'geojson',
    };
    const schoolEntry: BoundarySource = {
      key: 'zz-fixture-school-zones',
      school_geoid: '9900010',
      dissolve_field: 'WARD_ID',
      voters: 'whole_unit',
      url: 'https://gis.example.gov/school/query?f=geojson',
      publisher: 'Fixture School District',
      licence_text: 'Public domain.',
      retrieved_on: '2026-12-24',
      label_field: 'WARD_ID',
      label_prefix: 'Zone ',
      format: 'geojson',
    };
    const { ctx } = scriptedRun((url) =>
      url === countyEntry.url || url === schoolEntry.url
        ? { kind: 'body', contentType: 'application/geo+json', body: splitGeojson }
        : undefined,
    );
    const result = await buildWardDistricts(ctx, {
      entries: [countyEntry, schoolEntry],
      stateFips: '99',
      placeOwners: new Map(),
      countyOwners: new Map([['99001', 'census:990001']]),
      schoolOwners: new Map([['9900010', 'census:990010']]),
      mask: MASK,
    });
    expect(result.failures).toEqual([]);
    expect(result.districts.map((d) => [d.key, d.name, d.jurisdictionKey])).toEqual([
      ['ward:99001:district-1', 'District 1', 'census:990001'],
      ['ward:99001:district-2', 'District 2', 'census:990001'],
      ['ward:9900010:zone-1', 'Zone 1', 'census:990010'],
      ['ward:9900010:zone-2', 'Zone 2', 'census:990010'],
    ]);
  });

  it('loads multi-unit state files and Census cousub county districts while respecting exclude_geoids', async () => {
    const multiGeojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { CNTY: '99001', DIST: '1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.6, 34.4],
                [-80.3, 34.4],
                [-80.3, 34.7],
                [-80.6, 34.7],
                [-80.6, 34.4],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { CNTY: '99003', DIST: '1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.3, 34.4],
                [-80.0, 34.4],
                [-80.0, 34.7],
                [-80.3, 34.7],
                [-80.3, 34.4],
              ],
            ],
          },
        },
      ],
    });
    const stateGeoEntry: BoundarySource = {
      key: 'zz-statewide-county-districts',
      state_fips: '99',
      unit_field: 'CNTY',
      exclude_geoids: ['99003'],
      url: 'https://gis.example.gov/statewide/query?f=geojson',
      publisher: 'State GIS',
      licence_text: 'Public domain.',
      retrieved_on: '2026-12-24',
      label_field: 'DIST',
      label_prefix: 'District ',
      format: 'geojson',
    };
    const cousubEntry: BoundarySource = {
      key: 'zz-cousub-districts',
      state_fips: '99',
      exclude_geoids: ['99005'],
      url: 'https://www2.census.gov/geo/tiger/TIGER2025/COUSUB/tl_2025_99_cousub.zip',
      publisher: 'U.S. Census Bureau',
      licence_text: 'Public domain.',
      retrieved_on: '2026-12-24',
      label_field: 'NAME',
      label_prefix: 'District ',
      format: 'tiger_cousub',
    };
    const poly: MultiPolygonCoords = [
      [
        [
          [-80.5, 34.5],
          [-80.1, 34.5],
          [-80.1, 34.9],
          [-80.5, 34.9],
          [-80.5, 34.5],
        ],
      ],
    ];
    const { ctx, fetcher } = scriptedRun((url) =>
      url === stateGeoEntry.url
        ? { kind: 'body', contentType: 'application/geo+json', body: multiGeojson }
        : undefined,
    );
    const result = await buildWardDistricts(ctx, {
      entries: [stateGeoEntry, cousubEntry],
      stateFips: '99',
      placeOwners: new Map(),
      countyOwners: new Map([
        ['99001', 'census:990001'],
        ['99003', 'census:990003'],
        ['99005', 'census:990005'],
        ['99007', 'census:990007'],
      ]),
      cousubFeatures: [
        {
          geoid: '9900700001',
          namelsad: 'District 1',
          properties: { STATEFP: '99', COUNTYFP: '007', LSAD: '27', NAME: '1' },
          coords: poly,
        },
        {
          geoid: '9900700002',
          namelsad: 'District 2',
          properties: { STATEFP: '99', COUNTYFP: '007', LSAD: '28', NAME: 'District 2' },
          coords: poly,
        },
        // Non-district LSAD (e.g. township = 44) must be ignored.
        {
          geoid: '9900700003',
          namelsad: 'Fixture Township',
          properties: { STATEFP: '99', COUNTYFP: '007', LSAD: '44', NAME: 'Fixture' },
          coords: poly,
        },
        // Excluded county must be skipped.
        {
          geoid: '9900500001',
          namelsad: 'District 1',
          properties: { STATEFP: '99', COUNTYFP: '005', LSAD: '27', NAME: '1' },
          coords: poly,
        },
      ],
      mask: MASK,
    });
    expect(result.failures).toEqual([]);
    expect(result.districts.map((d) => [d.key, d.name, d.jurisdictionKey])).toEqual([
      ['ward:99001:district-1', 'District 1', 'census:990001'],
      ['ward:99007:district-1', 'District 1', 'census:990007'],
      ['ward:99007:district-2', 'District 2', 'census:990007'],
    ]);
    // tiger_cousub makes zero network requests; only stateGeoEntry fetched once.
    expect(fetcher.requests).toHaveLength(1);
  });
});

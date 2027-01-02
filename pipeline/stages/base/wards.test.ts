import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBoundarySources } from '../../lib/data-files.ts';
import type { BoundarySource } from '../../lib/data-files.ts';
import { scriptedRun } from '../../sources/dataset.fixtures.ts';
import { targetWardUnitGeoid } from '../expand/offices.ts';
import {
  GEOJSON,
  buildWardDistricts,
  filterBalancedWardDistricts,
  formatWardLabel,
  kebab,
  multiUnitWardLayerDistricts,
  populationDeviationPct,
  settleChangedWardBalance,
  settleInvalidWardShapes,
  wardDistrictsChanged,
} from './wards.ts';
import type { StoredWardDistrict } from './wards.ts';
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

  it('holds back units whose districts fail the 2020 Census population-balance check', async () => {
    expect(populationDeviationPct([10_200, 9_800, 10_000])).toBe(4);
    expect(populationDeviationPct([12_500, 7_500])).toBe(50);
    expect(populationDeviationPct([10_000, 0])).toBeNull();
    expect(populationDeviationPct([5_000])).toBe(0);

    const geojson = await readFile(FIXTURE, 'utf8');
    const balancedEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-balanced',
      place_geoid: '9900001',
      url: 'https://gis.example.gov/balanced/query?f=geojson',
    };
    const staleEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-stale',
      place_geoid: '9900002',
      url: 'https://gis.example.gov/stale/query?f=geojson',
    };
    const { ctx } = scriptedRun((url) =>
      url === balancedEntry.url || url === staleEntry.url
        ? { kind: 'body', contentType: 'application/geo+json', body: geojson }
        : undefined,
    );
    const built = await buildWardDistricts(ctx, {
      entries: [balancedEntry, staleEntry],
      stateFips: '99',
      placeOwners: new Map([
        ['9900001', 'census:990001'],
        ['9900002', 'census:990002'],
      ]),
      mask: MASK,
    });
    expect(built.districts).toHaveLength(4);
    const sums = new Map([
      ['ward:9900001:district-1', { p1: 10_300 }],
      ['ward:9900001:district-2', { p1: 9_700 }], // 6.0% deviation -> pass
      ['ward:9900002:district-1', { p1: 13_000 }],
      ['ward:9900002:district-2', { p1: 7_000 }], // 60.0% deviation -> hold
    ]);
    const filtered = filterBalancedWardDistricts(built.districts, sums);
    expect(filtered.kept.map((d) => d.key)).toEqual([
      'ward:9900001:district-1',
      'ward:9900001:district-2',
    ]);
    expect(filtered.held).toEqual([
      {
        unitGeoid: '9900002',
        districts: 2,
        totalPopulation: 20_000,
        deviationPct: 60,
        maxDeviationPct: 12,
      },
    ]);
  });

  it('preserves last good stored shapes on fetch failure, district loss, or invalid PostGIS geometry', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const initial = await runWith({ [ENTRY.url]: geojson }, [ENTRY]);
    expect(initial.result.districts).toHaveLength(2);
    const stored: readonly StoredWardDistrict[] = initial.result.districts.map((d) => ({
      key: d.key,
      jurisdictionKey: d.jurisdictionKey,
      name: d.name,
      geometry: d.geometry,
    }));
    const previousWards = new Map<string, readonly StoredWardDistrict[]>([['9999999', stored]]);

    // 1. Source fetch failure keeps the last good shapes and records a preservation alarm.
    const failedRun = scriptedRun(() => undefined);
    const afterFetchFail = await buildWardDistricts(failedRun.ctx, {
      entries: [ENTRY],
      stateFips: '99',
      placeOwners: new Map([['9999999', 'census:999999']]),
      previousWards,
      mask: MASK,
    });
    expect(afterFetchFail.failures).toHaveLength(1);
    expect(afterFetchFail.preserved).toEqual([
      {
        layer: ENTRY.key,
        unitGeoid: '9999999',
        reason: 'http_status',
        previousCount: 2,
        fetchedCount: 0,
      },
    ]);
    expect(afterFetchFail.districts.map((d) => d.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);
    expect(afterFetchFail.districts.every((d) => d.preserved === true)).toBe(true);

    // 2. A shrunken response (1 district instead of 2) keeps the last good shapes instead of dropping a district.
    const parsed = JSON.parse(geojson) as { features: unknown[] };
    const shrunkenBody = JSON.stringify({ ...parsed, features: parsed.features.slice(0, 1) });
    const shrunkenRun = scriptedRun((url) =>
      url === ENTRY.url
        ? { kind: 'body', contentType: 'application/geo+json', body: shrunkenBody }
        : undefined,
    );
    const afterShrink = await buildWardDistricts(shrunkenRun.ctx, {
      entries: [ENTRY],
      stateFips: '99',
      placeOwners: new Map([['9999999', 'census:999999']]),
      previousWards,
      mask: MASK,
    });
    expect(afterShrink.preserved).toEqual([
      {
        layer: ENTRY.key,
        unitGeoid: '9999999',
        reason: 'district_count_dropped',
        previousCount: 2,
        fetchedCount: 1,
      },
    ]);
    expect(afterShrink.districts.map((d) => d.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);

    // 3. PostGIS invalid geometry on a ward removes it from remainingInvalid and restores stored shapes.
    const settled = settleInvalidWardShapes(
      initial.result.districts,
      ['ward:9999999:district-1', 'tiger:county:99001'],
      previousWards,
    );
    expect(settled.remainingInvalid).toEqual(['tiger:county:99001']);
    expect(settled.preserved).toEqual([
      {
        layer: ENTRY.key,
        unitGeoid: '9999999',
        reason: 'invalid_geometry',
        previousCount: 2,
        fetchedCount: 2,
      },
    ]);
    expect(settled.districts.map((d) => d.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);

    // 4. Unchanged shapes report changed=false; changed hashes report changed=true.
    expect(wardDistrictsChanged(previousWards, initial.result.districts)).toEqual({
      changed: false,
      changedUnits: [],
    });
    const modified = initial.result.districts.map((d, i) =>
      i === 0 ? { ...d, geometry: { ...d.geometry, geom_hash: 'f'.repeat(64) } } : d,
    );
    expect(wardDistrictsChanged(previousWards, modified)).toEqual({
      changed: true,
      changedUnits: ['9999999'],
    });
  });

  it('supports unit_map, label_extract, label_map, unit_prefix_length, and ArcGIS pagination', async () => {
    const romanEntry: BoundarySource = {
      ...ENTRY,
      label_extract: 'last_integer',
      label_map: { '1': 'I', '2': 'II' },
      label_prefix: 'District ',
    };
    expect(formatWardLabel('Council 01', romanEntry)).toBe('District I');
    expect(formatWardLabel('2', romanEntry)).toBe('District II');

    const page1 = JSON.stringify({
      type: 'FeatureCollection',
      exceededTransferLimit: true,
      features: [
        {
          type: 'Feature',
          properties: { CITY: 'Alpha', WARD: 'Ward 01' },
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
      ],
    });
    const page2 = JSON.stringify({
      type: 'FeatureCollection',
      exceededTransferLimit: false,
      features: [
        {
          type: 'Feature',
          properties: { CITY: 'Alpha', WARD: 'Ward 02' },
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
    const multiEntry: BoundarySource = {
      key: 'zz-paginated-regional',
      state_fips: '99',
      unit_field: 'CITY',
      unit_map: { Alpha: '9910001' },
      label_field: 'WARD',
      label_extract: 'last_integer',
      label_prefix: 'Ward ',
      paginate: true,
      url: 'https://gis.example.gov/regional/FeatureServer/0/query?where=1%3D1&f=geojson',
      publisher: 'Fixture County',
      licence_text: 'Public domain.',
      retrieved_on: '2026-12-25',
      format: 'geojson',
    };
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === multiEntry.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: page1 };
      }
      if (url.includes('resultOffset=1')) {
        return { kind: 'body', contentType: 'application/geo+json', body: page2 };
      }
      return undefined;
    });
    const result = await buildWardDistricts(ctx, {
      entries: [multiEntry],
      stateFips: '99',
      placeOwners: new Map([['9910001', 'census:991001']]),
      mask: MASK,
    });
    expect(result.failures).toEqual([]);
    expect(fetcher.requests).toHaveLength(2);
    expect(result.districts.map((d) => [d.key, d.name])).toEqual([
      ['ward:9910001:ward-1', 'Ward 1'],
      ['ward:9910001:ward-2', 'Ward 2'],
    ]);
  });

  it('holds untested changed ward maps when block sums are missing and keeps last-good shapes on failed balance tests', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const unitA: BoundarySource = {
      ...ENTRY,
      key: 'zz-unit-a',
      place_geoid: '9900001',
      url: 'https://gis.example.gov/unit-a/query?f=geojson',
    };
    const unitB: BoundarySource = {
      ...ENTRY,
      key: 'zz-unit-b',
      place_geoid: '9900002',
      url: 'https://gis.example.gov/unit-b/query?f=geojson',
    };
    const unitC: BoundarySource = {
      ...ENTRY,
      key: 'zz-unit-c',
      place_geoid: '9900003',
      url: 'https://gis.example.gov/unit-c/query?f=geojson',
    };
    const { ctx } = scriptedRun((url) =>
      url === unitA.url || url === unitB.url || url === unitC.url
        ? { kind: 'body', contentType: 'application/geo+json', body: geojson }
        : undefined,
    );
    const built = await buildWardDistricts(ctx, {
      entries: [unitA, unitB, unitC],
      stateFips: '99',
      placeOwners: new Map([
        ['9900001', 'census:990001'],
        ['9900002', 'census:990002'],
        ['9900003', 'census:990003'],
      ]),
      mask: MASK,
    });

    const prevHash = '1'.repeat(64);
    const storedFor = (unitGeoid: string): readonly StoredWardDistrict[] =>
      built.districts
        .filter((d) => d.key.startsWith(`ward:${unitGeoid}:`))
        .map((d) => ({
          key: d.key,
          jurisdictionKey: d.jurisdictionKey,
          name: d.name,
          geometry: { ...d.geometry, geom_hash: prevHash },
        }));
    // Unit A and Unit B have stored good shapes; Unit C is brand new with no prior shape.
    const previousWards = new Map<string, readonly StoredWardDistrict[]>([
      ['9900001', storedFor('9900001')],
      ['9900002', storedFor('9900002')],
    ]);

    // Case 1: Block population file missing (empty sums) holds all untested new maps and keeps stored good shapes.
    const untested = settleChangedWardBalance(built.districts, new Map(), previousWards);
    expect(untested.untestedUnits).toEqual(['9900001', '9900002', '9900003']);
    expect(untested.held).toEqual([]);
    expect(untested.preserved).toEqual([
      {
        layer: 'zz-unit-a',
        unitGeoid: '9900001',
        reason: 'balance_untested',
        previousCount: 2,
        fetchedCount: 2,
      },
      {
        layer: 'zz-unit-b',
        unitGeoid: '9900002',
        reason: 'balance_untested',
        previousCount: 2,
        fetchedCount: 2,
      },
    ]);
    // Unit C (no prior shapes) is held back completely; Units A and B keep their previous shapes.
    expect(untested.kept.map((d) => [d.key, d.preserved, d.geometry.geom_hash])).toEqual([
      ['ward:9900001:district-1', true, prevHash],
      ['ward:9900001:district-2', true, prevHash],
      ['ward:9900002:district-1', true, prevHash],
      ['ward:9900002:district-2', true, prevHash],
    ]);

    // Case 2: Block sums present; Unit A passes, Unit B fails (with prior good shapes), Unit C fails (no prior shapes).
    const sums = new Map([
      ['ward:9900001:district-1', { p1: 10_200 }],
      ['ward:9900001:district-2', { p1: 9_800 }], // 4% -> pass
      ['ward:9900002:district-1', { p1: 14_000 }],
      ['ward:9900002:district-2', { p1: 6_000 }], // 80% -> fail, keep prior good shape
      ['ward:9900003:district-1', { p1: 15_000 }],
      ['ward:9900003:district-2', { p1: 5_000 }], // 100% -> fail, no prior shape -> held
    ]);
    const checked = settleChangedWardBalance(built.districts, sums, previousWards);
    expect(checked.untestedUnits).toEqual([]);
    expect(checked.held.map((h) => h.unitGeoid)).toEqual(['9900002', '9900003']);
    expect(checked.preserved).toEqual([
      {
        layer: 'zz-unit-b',
        unitGeoid: '9900002',
        reason: 'population_unbalanced',
        previousCount: 2,
        fetchedCount: 2,
      },
    ]);
    const keptA = checked.kept.filter((d) => d.key.startsWith('ward:9900001:'));
    const keptB = checked.kept.filter((d) => d.key.startsWith('ward:9900002:'));
    const keptC = checked.kept.filter((d) => d.key.startsWith('ward:9900003:'));
    expect(keptA).toHaveLength(2);
    expect(keptA.every((d) => d.preserved !== true && d.geometry.geom_hash !== prevHash)).toBe(
      true,
    );
    expect(keptB.map((d) => [d.key, d.preserved, d.geometry.geom_hash])).toEqual([
      ['ward:9900002:district-1', true, prevHash],
      ['ward:9900002:district-2', true, prevHash],
    ]);
    expect(keptC).toEqual([]);
  });

  it('keeps two distinct district layers under one unit balanced and settled independently', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const largeWards: BoundarySource = {
      ...ENTRY,
      key: 'zz-place-council',
      place_geoid: '9900001',
      office_types: ['city-council'],
      url: 'https://gis.example.gov/place-council/query?f=geojson',
    };
    const smallZones: BoundarySource = {
      ...ENTRY,
      key: 'zz-place-neighborhood',
      place_geoid: '9900001',
      office_types: ['neighborhood-commission'],
      url: 'https://gis.example.gov/place-neighborhood/query?f=geojson',
    };
    const { ctx } = scriptedRun((url) =>
      url === largeWards.url || url === smallZones.url
        ? { kind: 'body', contentType: 'application/geo+json', body: geojson }
        : undefined,
    );
    const built = await buildWardDistricts(ctx, {
      entries: [largeWards, smallZones],
      stateFips: '99',
      placeOwners: new Map([['9900001', 'census:990001']]),
      mask: MASK,
    });
    expect(built.failures).toEqual([]);
    expect(built.districts.map((d) => d.key)).toEqual([
      'ward:9900001:city-council:district-1',
      'ward:9900001:city-council:district-2',
      'ward:9900001:neighborhood-commission:district-1',
      'ward:9900001:neighborhood-commission:district-2',
    ]);

    // Large council wards (~100k each) and small neighborhood zones (~2k each) both pass their own
    // 12% balance checks even though measuring them together would yield >190% deviation.
    const sums = new Map([
      ['ward:9900001:city-council:district-1', { p1: 102_000 }],
      ['ward:9900001:city-council:district-2', { p1: 98_000 }],
      ['ward:9900001:neighborhood-commission:district-1', { p1: 2_050 }],
      ['ward:9900001:neighborhood-commission:district-2', { p1: 1_950 }],
    ]);
    const filtered = filterBalancedWardDistricts(built.districts, sums);
    expect(filtered.held).toEqual([]);
    expect(filtered.kept).toHaveLength(4);

    // If only the neighborhood layer fails population balance, settling keeps the new council
    // wards and restores only the previous neighborhood layer.
    const prevHash = '2'.repeat(64);
    const previousWards = new Map<string, readonly StoredWardDistrict[]>([
      [
        '9900001',
        built.districts.map((d) => ({
          key: d.key,
          jurisdictionKey: d.jurisdictionKey,
          name: d.name,
          geometry: { ...d.geometry, geom_hash: prevHash },
          ...(d.layerKey === undefined ? {} : { layerKey: d.layerKey }),
        })),
      ],
    ]);
    const mixedSums = new Map([
      ['ward:9900001:city-council:district-1', { p1: 102_000 }],
      ['ward:9900001:city-council:district-2', { p1: 98_000 }],
      ['ward:9900001:neighborhood-commission:district-1', { p1: 3_000 }],
      ['ward:9900001:neighborhood-commission:district-2', { p1: 1_000 }],
    ]);
    const settled = settleChangedWardBalance(built.districts, mixedSums, previousWards);
    expect(settled.held).toHaveLength(1);
    expect(settled.preserved).toEqual([
      {
        layer: 'zz-place-neighborhood',
        unitGeoid: '9900001',
        reason: 'population_unbalanced',
        previousCount: 2,
        fetchedCount: 2,
      },
    ]);
    const councilKept = settled.kept.filter((d) => d.layerKey === 'zz-place-council');
    const neighborhoodKept = settled.kept.filter((d) => d.layerKey === 'zz-place-neighborhood');
    expect(councilKept).toHaveLength(2);
    expect(councilKept.every((d) => d.preserved !== true)).toBe(true);
    expect(neighborhoodKept).toHaveLength(2);
    expect(
      neighborhoodKept.every((d) => d.preserved === true && d.geometry.geom_hash === prevHash),
    ).toBe(true);
  });

  it('matches Deep East Texas regional commissioner precincts with County-suffixed unit_map keys', async () => {
    const sources = await loadBoundarySources();
    const detcog = sources.find((s) => s.key === 'tx-detcog-regional-commissioner-precincts');
    expect(detcog).toBeDefined();
    expect(Object.keys(detcog?.unit_map ?? {})).toHaveLength(11);
    for (const name of Object.keys(detcog?.unit_map ?? {})) {
      expect(name.endsWith(' County')).toBe(true);
    }

    // Every registered entry with a unit_map must have at least one valid unit mapping.
    for (const source of sources) {
      if (source.unit_map === undefined) continue;
      const entries = Object.entries(source.unit_map);
      expect(entries.length, source.key).toBeGreaterThan(0);
      for (const [label, geoid] of entries) {
        expect(label.trim().length, `${source.key}:${label}`).toBeGreaterThan(0);
        expect(geoid, `${source.key}:${label}`).toMatch(/^(?:\d{2}|\d{5,7}|\d{10})$/u);
        if (source.state_fips !== undefined) {
          expect(geoid.startsWith(source.state_fips), `${source.key}:${label}`).toBe(true);
        }
      }
    }

    if (detcog === undefined) return;
    const sampleFeature = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { County: 'Sabine County', PRECINCT: '1' },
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
          properties: { County: 'Sabine County', PRECINCT: '2' },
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
    };
    const result = await multiUnitWardLayerDistricts(sampleFeature, detcog, {
      unitOwners: new Map([['48403', 'census:48403']]),
      stateFips: '48',
      mask: MASK,
    });
    expect('districts' in result).toBe(true);
    if ('districts' in result) {
      expect(result.districts.map((d) => [d.key, d.name])).toEqual([
        ['ward:48403:precinct-1', 'Precinct 1'],
        ['ward:48403:precinct-2', 'Precinct 2'],
      ]);
    }
  });

  it('builds 2-digit state_geoid statewide board layers and 10-digit cousub town layers with skip_invalid_features', async () => {
    const stateGeo = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { DISTRICT: '1' },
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
          properties: { DISTRICT: '2' },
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
          properties: { DISTRICT: ' ' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.8, 34.2],
                [-79.8, 34.2],
                [-79.8, 34.8],
                [-80.8, 34.8],
                [-80.8, 34.2],
              ],
            ],
          },
        },
      ],
    });
    const townGeo = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { TOWN: 'Fixture Town', Ward: '1' },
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
          properties: { TOWN: 'Fixture Town', Ward: '2' },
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

    const boardA: BoundarySource = {
      key: 'zz-state-utility',
      state_geoid: '99',
      office_types: ['utility-commission'],
      url: 'https://gis.example.gov/state-utility/query?f=geojson',
      publisher: 'Fixture State GIS',
      licence_text: 'Public domain.',
      retrieved_on: '2027-01-01',
      label_field: 'DISTRICT',
      label_prefix: 'District ',
      skip_invalid_features: true,
      format: 'geojson',
    };
    const boardB: BoundarySource = {
      ...boardA,
      key: 'zz-state-education',
      office_types: ['state-education-board'],
      url: 'https://gis.example.gov/state-education/query?f=geojson',
    };
    const townEntry: BoundarySource = {
      key: 'zz-town-districts',
      state_fips: '99',
      unit_field: 'TOWN',
      unit_map: { 'Fixture Town': '9900318640' },
      office_types: ['township-board'],
      url: 'https://gis.example.gov/town-districts/query?f=geojson',
      publisher: 'Fixture State GIS',
      licence_text: 'Public domain.',
      retrieved_on: '2027-01-01',
      label_field: 'Ward',
      label_prefix: 'District ',
      format: 'geojson',
    };

    const { ctx } = scriptedRun((url) => {
      if (url === boardA.url || url === boardB.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: stateGeo };
      }
      if (url === townEntry.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: townGeo };
      }
      return undefined;
    });

    const built = await buildWardDistricts(ctx, {
      entries: [boardA, boardB, townEntry],
      stateFips: '99',
      placeOwners: new Map(),
      cousubOwners: new Map([['9900318640', 'census:990318']]),
      stateOwners: new Map([['99', 'state:ZZ']]),
      mask: MASK,
    });

    expect(built.failures).toEqual([]);
    expect(built.districts.map((d) => [d.key, d.jurisdictionKey])).toEqual([
      ['ward:99:utility-commission:district-1', 'state:ZZ'],
      ['ward:99:utility-commission:district-2', 'state:ZZ'],
      ['ward:99:state-education-board:district-1', 'state:ZZ'],
      ['ward:99:state-education-board:district-2', 'state:ZZ'],
      ['ward:9900318640:district-1', 'census:990318'],
      ['ward:9900318640:district-2', 'census:990318'],
    ]);
  });

  it('skips non-GeoJSON and ArcGIS error JSON responses per layer without failing the state', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const errorEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-fixture-arcgis-error',
      place_geoid: '9999998',
      url: 'https://gis.example.gov/error/query?f=geojson',
    };
    const unknownEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-fixture-unknown-json',
      place_geoid: '9999997',
      url: 'https://gis.example.gov/unknown/query?f=geojson',
    };
    const { ctx } = scriptedRun((url) => {
      if (url === ENTRY.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: geojson };
      }
      if (url === errorEntry.url) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 400, message: 'Invalid query', details: [] } }),
        };
      }
      if (url === unknownEntry.url) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({ status: 'maintenance', rows: [] }),
        };
      }
      return undefined;
    });
    const result = await buildWardDistricts(ctx, {
      entries: [errorEntry, unknownEntry, ENTRY],
      stateFips: '99',
      placeOwners: new Map([
        ['9999999', 'census:999999'],
        ['9999998', 'census:999998'],
        ['9999997', 'census:999997'],
      ]),
      mask: MASK,
    });
    expect(result.failures).toEqual([
      { layer: 'zz-fixture-arcgis-error', reason: 'the layer answered an error' },
      { layer: 'zz-fixture-unknown-json', reason: 'the layer is not a GeoJSON object' },
    ]);
    expect(result.districts.map((d) => d.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);
  });

  it('dissolves ward layers whose label_field and dissolve_field are named "name"', async () => {
    const parsed = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
      type: string;
      features: { type: string; properties: Record<string, unknown>; geometry: unknown }[];
    };
    for (const feature of parsed.features) {
      feature.properties = { name: feature.properties['DISTRICT_NAME'] };
    }
    const nameEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-fixture-name-dissolve',
      label_field: 'name',
      dissolve_field: 'name',
    };
    const { result } = await runWith({ [nameEntry.url]: JSON.stringify(parsed) }, [nameEntry]);
    expect(result.failures).toEqual([]);
    expect(result.districts.map((d) => d.key)).toEqual([
      'ward:9999999:district-1',
      'ward:9999999:district-2',
    ]);
  });

  it('deduplicates overlapping district keys across single-unit and multi-unit layers deterministically', async () => {
    const geojson = await readFile(FIXTURE, 'utf8');
    const singleEntry: BoundarySource = {
      ...ENTRY,
      key: 'zz-fixture-county-single',
      place_geoid: undefined,
      county_geoid: '99001',
      office_types: ['county-commission'],
      url: 'https://gis.example.gov/county-single/query?f=geojson',
    };
    const multiGeojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { COUNTY: 'Fixture County', DISTRICT_NAME: 'District 1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.8, 34.2],
                [-80.5, 34.2],
                [-80.5, 34.5],
                [-80.8, 34.5],
                [-80.8, 34.2],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { COUNTY: 'Fixture County', DISTRICT_NAME: 'District 2' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.5, 34.2],
                [-80.2, 34.2],
                [-80.2, 34.5],
                [-80.5, 34.5],
                [-80.5, 34.2],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { COUNTY: 'Other County', DISTRICT_NAME: 'District 1' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-80.2, 34.2],
                [-79.9, 34.2],
                [-79.9, 34.5],
                [-80.2, 34.5],
                [-80.2, 34.2],
              ],
            ],
          },
        },
      ],
    });
    const multiEntry: BoundarySource = {
      key: 'zz-fixture-county-multi',
      state_fips: '99',
      unit_field: 'COUNTY',
      unit_map: { 'Fixture County': '99001', 'Other County': '99003' },
      office_types: ['county-commission'],
      url: 'https://gis.example.gov/county-multi/query?f=geojson',
      publisher: 'State GIS',
      licence_text: 'Published by State GIS.',
      retrieved_on: '2026-11-26',
      label_field: 'DISTRICT_NAME',
      format: 'geojson',
    };
    const { ctx } = scriptedRun((url) => {
      if (url === singleEntry.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: geojson };
      }
      if (url === multiEntry.url) {
        return { kind: 'body', contentType: 'application/geo+json', body: multiGeojson };
      }
      return undefined;
    });
    const result = await buildWardDistricts(ctx, {
      entries: [singleEntry, multiEntry],
      stateFips: '99',
      placeOwners: new Map(),
      countyOwners: new Map([
        ['99001', 'census:990001'],
        ['99003', 'census:990003'],
      ]),
      mask: MASK,
    });
    expect(result.failures).toEqual([]);
    const keys = result.districts.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual([
      'ward:99001:county-commission:district-1',
      'ward:99001:county-commission:district-2',
      'ward:99003:district-1',
    ]);
    // Higher-priority single-unit layer wins for county 99001; multi-unit still fills county 99003.
    expect(
      result.districts
        .filter((d) => d.key.startsWith('ward:99001:'))
        .every((d) => d.layerKey === singleEntry.key),
    ).toBe(true);
    expect(result.districts.find((d) => d.key === 'ward:99003:district-1')?.layerKey).toBe(
      multiEntry.key,
    );
  });

  it('registers SC statewide municipal & school board GIS layers and MS Golden Triangle layers cleanly', async () => {
    const entries = await loadBoundarySources();
    const byKey = new Map(entries.map((e) => [e.key, e]));

    const scMun = byKey.get('sc-municipal-council-districts');
    expect(scMun).toBeDefined();
    expect(scMun?.state_fips).toBe('45');
    expect(Object.keys(scMun?.unit_map ?? {})).toHaveLength(40);
    expect(scMun?.exclude_geoids).toEqual(['4513330', '4550875']);

    const scSchool = byKey.get('sc-school-board-districts');
    expect(scSchool).toBeDefined();
    if (scSchool !== undefined) {
      expect(scSchool.state_fips).toBe('45');
      expect(Object.keys(scSchool.unit_map ?? {})).toHaveLength(54);
      expect(scSchool.label_extract).toBe('last_integer');
      expect(formatWardLabel('Orangeburg School Board District 3', scSchool)).toBe('District 3');
    }

    for (const msKey of [
      'ms-choctaw-county-supervisor-districts',
      'ms-choctaw-county-justice-court-districts',
      'ms-ackerman-wards',
      'ms-clay-county-supervisor-districts',
      'ms-clay-county-justice-court-districts',
      'ms-west-point-wards',
      'ms-lowndes-county-justice-court-districts',
      'ms-columbus-wards',
      'ms-noxubee-county-supervisor-districts',
      'ms-noxubee-county-justice-court-districts',
      'ms-macon-wards',
      'ms-oktibbeha-county-supervisor-districts',
      'ms-oktibbeha-county-justice-court-districts',
      'ms-starkville-wards',
      'ms-webster-county-supervisor-districts',
      'ms-eupora-wards',
      'ms-winston-county-supervisor-districts',
      'ms-winston-county-justice-court-districts',
      'ms-louisville-wards',
    ]) {
      expect(byKey.get(msKey), msKey).toBeDefined();
    }

    const msCousub = byKey.get('ms-county-supervisor-districts');
    for (const geoid of ['28019', '28025', '28087', '28103', '28105', '28155', '28159']) {
      expect(msCousub?.exclude_geoids, geoid).toContain(geoid);
    }
  });

  it('registers WI, NJ, and TN statewide GIS layers and resolves RI 10-digit cousub town wards', async () => {
    const entries = await loadBoundarySources();
    const byKey = new Map(entries.map((e) => [e.key, e]));

    // RI 5 warded towns resolve 10-digit cousub GEOIDs through targetWardUnitGeoid.
    const riDist = byKey.get('ri-district-municipalities-council-districts');
    expect(riDist).toBeDefined();
    expect(riDist?.unit_map).toMatchObject({
      Coventry: '4400318640',
      Cumberland: '4400720080',
      Johnston: '4400737720',
      Lincoln: '4400741500',
      'North Providence': '4400751760',
      Pawtucket: '4454640',
    });
    for (const geoid of ['4400318640', '4400720080', '4400737720', '4400741500', '4400751760']) {
      expect(
        targetWardUnitGeoid({
          jurisdictionKind: 'township',
          countyGeoid: geoid.slice(0, 5),
          placeGeoid: null,
          ownDistrictKey: `tiger:cousub:${geoid}`,
        }),
      ).toBe(geoid);
    }

    // Houston 11 council districts format cleanly to District A..K.
    const houston = byKey.get('tx-houston-council-districts');
    expect(houston).toBeDefined();
    if (houston !== undefined) {
      expect(formatWardLabel('A', houston)).toBe('District A');
      expect(formatWardLabel('K', houston)).toBe('District K');
    }

    // WI statewide county supervisory + municipal aldermanic layers.
    const wiSup = byKey.get('wi-county-supervisory-districts');
    expect(wiSup).toBeDefined();
    if (wiSup !== undefined) {
      expect(wiSup.state_fips).toBe('55');
      expect(wiSup.unit_field).toBe('CNTY_FIPS');
      expect(formatWardLabel('01', wiSup)).toBe('District 1');
      expect(formatWardLabel('18', wiSup)).toBe('District 18');
    }
    const wiAlder = byKey.get('wi-municipal-aldermanic-districts');
    expect(wiAlder).toBeDefined();
    if (wiAlder !== undefined) {
      expect(wiAlder.state_fips).toBe('55');
      expect(wiAlder.dissolve_field).toBe('ALDERID');
      expect(Object.keys(wiAlder.unit_map ?? {})).toHaveLength(165);
      expect(formatWardLabel('05', wiAlder)).toBe('District 5');
    }

    // NJ statewide numbered/lettered and cardinal municipal ward layers.
    const njWards = byKey.get('nj-municipal-wards');
    expect(njWards).toBeDefined();
    if (njWards !== undefined) {
      expect(njWards.state_fips).toBe('34');
      expect(Object.keys(njWards.unit_map ?? {})).toHaveLength(79);
      expect(formatWardLabel('01', njWards)).toBe('Ward 1');
      expect(formatWardLabel('A', njWards)).toBe('Ward A');
    }
    const njCard = byKey.get('nj-municipal-cardinal-wards');
    expect(njCard).toBeDefined();
    if (njCard !== undefined) {
      expect(njCard.state_fips).toBe('34');
      expect(Object.keys(njCard.unit_map ?? {})).toHaveLength(5);
      expect(formatWardLabel('Central', njCard)).toBe('Central Ward');
      expect(formatWardLabel('East', njCard)).toBe('East Ward');
    }

    // TN statewide county commission districts (all 95 counties).
    const tnComm = byKey.get('tn-county-commission-districts');
    expect(tnComm).toBeDefined();
    if (tnComm !== undefined) {
      expect(tnComm.state_fips).toBe('47');
      expect(new Set(Object.values(tnComm.unit_map ?? {})).size).toBe(95);
      expect(formatWardLabel('3', tnComm)).toBe('District 3');
    }
  });

  it('registers WV, VT, ND, AL, AK, and SD GIS boundary layers cleanly', async () => {
    const entries = await loadBoundarySources();
    const byKey = new Map(entries.map((e) => [e.key, e]));

    // WV statewide magisterial districts (Census TIGERweb LSADC 27 & 28, 55 counties).
    const wv = byKey.get('wv-county-magisterial-districts');
    expect(wv).toBeDefined();
    if (wv !== undefined) {
      expect(wv.state_fips).toBe('54');
      expect(wv.unit_prefix_length).toBe(5);
      expect(wv.voters).toBe('whole_unit');
      expect(formatWardLabel('Capon district', wv)).toBe('Capon district');
      expect(formatWardLabel('District A', wv)).toBe('District A');
    }

    // VT statewide VCGI municipal wards + Burlington city council districts.
    const vtWards = byKey.get('vt-municipal-wards');
    expect(vtWards).toBeDefined();
    if (vtWards !== undefined) {
      expect(vtWards.state_fips).toBe('50');
      expect(Object.keys(vtWards.unit_map ?? {})).toHaveLength(5);
      expect(formatWardLabel('Ward 3', vtWards)).toBe('Ward 3');
    }
    const vtBurl = byKey.get('vt-burlington-council-districts');
    expect(vtBurl).toBeDefined();
    if (vtBurl !== undefined) {
      expect(vtBurl.place_geoid).toBe('5010675');
      expect(vtBurl.dissolve_field).toBe('LCLDIST');
      expect(formatWardLabel('North', vtBurl)).toBe('North District');
    }

    // ND statewide voter precincts dissolved to 15 districted counties and 10 warded cities.
    const ndComm = byKey.get('nd-county-commission-districts');
    expect(ndComm).toBeDefined();
    if (ndComm !== undefined) {
      expect(ndComm.state_fips).toBe('38');
      expect(Object.keys(ndComm.unit_map ?? {})).toHaveLength(15);
      expect(ndComm.dissolve_field).toBe('Commissioner1');
      expect(formatWardLabel('District 4', ndComm)).toBe('District 4');
    }
    const ndWards = byKey.get('nd-municipal-wards');
    expect(ndWards).toBeDefined();
    if (ndWards !== undefined) {
      expect(ndWards.state_fips).toBe('38');
      expect(Object.keys(ndWards.unit_map ?? {})).toHaveLength(10);
      expect(ndWards.dissolve_field).toBe('Ward');
      expect(formatWardLabel('Grand Forks Ward 7', ndWards)).toBe('Ward 7');
    }

    // AL Mobile County, Birmingham, Spanish Fort, and State BOE layers.
    for (const key of [
      'al-birmingham-council-districts',
      'al-citronelle-council-districts',
      'al-mobile-council-districts',
      'al-mobile-county-commission-districts',
      'al-mobile-county-school-board-districts',
      'al-prichard-council-districts',
      'al-spanish-fort-council-districts',
      'al-state-board-of-education-mobile-districts',
    ]) {
      expect(byKey.get(key), key).toBeDefined();
    }
    const alSboe = byKey.get('al-state-board-of-education-mobile-districts');
    if (alSboe !== undefined) {
      expect(formatWardLabel('DISTRICT 5', alSboe)).toBe('District 5');
    }

    // AK Matanuska-Susitna Borough Assembly & School Board + SD Sioux Falls Council.
    const akAsm = byKey.get('ak-matanuska-susitna-borough-assembly-districts');
    const akSch = byKey.get('ak-matanuska-susitna-borough-school-board-districts');
    expect(akAsm?.county_geoid).toBe('02170');
    expect(akSch?.school_geoid).toBe('0200510');
    if (akAsm !== undefined) {
      expect(formatWardLabel('7', akAsm)).toBe('District 7');
    }
    const sdSf = byKey.get('sd-sioux-falls-council-districts');
    expect(sdSf?.place_geoid).toBe('4659020');
    if (sdSf !== undefined) {
      expect(formatWardLabel('Central District', sdSf)).toBe('Central District');
    }
  });

  it('covers all 50 US states plus DC and registers CT, ME, and multi-state city, county, and regional GIS layers cleanly', async () => {
    const entries = await loadBoundarySources();
    const byKey = new Map(entries.map((e) => [e.key, e]));

    // Confirm 50/50 US states + DC are represented in data/boundary_sources.yaml.
    const stateFipsSet = new Set<string>();
    for (const entry of entries) {
      const fips = (
        entry.place_geoid ??
        entry.county_geoid ??
        entry.school_geoid ??
        entry.cousub_geoid ??
        entry.state_geoid ??
        entry.state_fips ??
        ''
      ).slice(0, 2);
      if (fips !== '') stateFipsSet.add(fips);
    }
    expect(stateFipsSet.size).toBe(51);
    expect(stateFipsSet.has('09')).toBe(true); // CT
    expect(stateFipsSet.has('23')).toBe(true); // ME

    // CT municipal wards (New Haven 30 wards, Danbury 7 wards).
    const nh = byKey.get('ct-new-haven-wards');
    expect(nh?.place_geoid).toBe('0952000');
    if (nh !== undefined) expect(formatWardLabel('30', nh)).toBe('Ward 30');
    const danbury = byKey.get('ct-danbury-wards');
    expect(danbury?.place_geoid).toBe('0918430');
    if (danbury !== undefined) expect(formatWardLabel('7', danbury)).toBe('Ward 7');

    // ME county commissioners (16 counties; Franklin superseded by 2024 5-district map) + Portland.
    const meCounty = byKey.get('me-county-commissioner-districts');
    expect(meCounty?.state_fips).toBe('23');
    expect(Object.keys(meCounty?.unit_map ?? {})).toHaveLength(16);
    expect(meCounty?.exclude_geoids).toEqual(['23007']);
    const meFranklin = byKey.get('me-franklin-county-commissioner-districts');
    expect(meFranklin?.county_geoid).toBe('23007');
    if (meFranklin !== undefined) expect(formatWardLabel('5', meFranklin)).toBe('District 5');
    const mePortland = byKey.get('me-portland-council-districts');
    expect(mePortland?.place_geoid).toBe('2360545');
    if (mePortland !== undefined) expect(formatWardLabel('5', mePortland)).toBe('District 5');

    // Multi-state city, county, and regional GIS layers.
    for (const [key, expectedGeoid, sampleRaw, expectedLabel] of [
      ['wa-seattle-council-districts', '5363000', '7', 'District 7'],
      ['wa-king-county-council-districts', '53033', '9', 'District 9'],
      ['pa-pittsburgh-council-districts', '4261000', '9', 'District 9'],
      ['pa-allegheny-county-council-districts', '42003', '13', 'District 13'],
      ['ny-buffalo-council-districts', '3611000', 'DELAWARE', 'Delaware District'],
      ['ny-rochester-council-districts', '3663000', 'NW', 'Northwest District'],
      ['mo-kansas-city-council-districts', '2938000', '6', 'District 6'],
      ['mo-st-louis-county-council-districts', '29189', '7', 'District 7'],
      ['mn-saint-paul-wards', '2758000', '7', 'Ward 7'],
      ['co-aurora-wards', '0804000', 'VI', 'Ward VI'],
      ['nc-winston-salem-wards', '3775000', 'Southeast', 'Southeast Ward'],
      ['va-fairfax-county-supervisor-districts', '51059', 'MOUNT VERNON', 'Mount Vernon District'],
      [
        'hi-maui-county-council-districts',
        '15009',
        'West Maui Residency Area',
        'West Maui Residency Area',
      ],
      ['or-metro-council-districts', '41', '6', 'District 6'],
    ] as const) {
      const entry = byKey.get(key);
      expect(entry, key).toBeDefined();
      if (entry !== undefined) {
        const geoid =
          entry.place_geoid ?? entry.county_geoid ?? entry.school_geoid ?? entry.state_geoid;
        expect(geoid, key).toBe(expectedGeoid);
        expect(formatWardLabel(sampleRaw, entry), key).toBe(expectedLabel);
      }
    }
    expect(byKey.get('hi-maui-county-council-districts')?.voters).toBe('whole_unit');
  });
});

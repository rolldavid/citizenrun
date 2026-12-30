import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import mapshaper from 'mapshaper';
import { BGeometrySchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { RegistryBoundary, RegistryEntry } from '../../lib/data-files.ts';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { scriptedRun } from '../../sources/dataset.fixtures.ts';
import { NOTCH_RING, SPLIT_PARTS } from './geometry.fixtures.ts';
import type { ApproxDistrict } from './districts.ts';
import { readGeoJsonLayer } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import {
  CITY_BORDER_LABEL,
  COUNTY_BORDER_LABEL,
  VOTER_ELECTED_CONSERVATION_STATES,
  arcgisPageUrl,
  districtNameKey,
  isConservationDistrictName,
  isExcludedBorderFallbackDistrict,
  isNdCityParkDistrictName,
  layerFeatures,
  matchBorderFallbackUnits,
  matchRegistryFeatures,
  readShapefileArchive,
  registryDistricts,
  registryReportKey,
  registryScratchName,
  registryUnits,
  settleRegistryShapes,
  typeMatches,
} from './registry-boundaries.ts';
import type {
  RegistryDistrict,
  RegistryFeature,
  RegistryUnit,
  ShapeCheck,
} from './registry-boundaries.ts';
import { multiPolygonFromWkbHex } from './zip-centroids.ts';

/** Made-up units of the fixture state ZZ. */
function unit(pid6: string, name: string, countyGeoid = '99001'): RegistryUnit {
  return {
    pid6,
    name,
    countyGeoid,
    districtKey: `county_approx:census:${pid6}`,
    jurisdictionKey: `census:${pid6}`,
  };
}

function feature(rid: string, name: string): RegistryFeature {
  return { rid, name, featureId: rid, layer: 'Fixture Districts' };
}

const everyCounty = () => true;

describe('districtNameKey', () => {
  it('name keys ignore district words and numerals', () => {
    expect(districtNameKey('Fixture Metropolitan District No. 3')).toBe('fixture 3');
    expect(districtNameKey('Fixture Metro Dist III')).toBe('fixture metro dist 3');
    // The two are not the same district by rule: no fuzzy match.
    const result = matchRegistryFeatures(
      [feature('f1', 'Fixture Metro Dist III')],
      [unit('990001', 'FIXTURE METROPOLITAN DISTRICT NO. 3')],
      everyCounty,
    );
    expect(result.matched.size).toBe(0);
    expect(result.unmatched).toBe(1);
    expect(result.problems.map((problem) => problem.detail)).toEqual(['no_unit']);
  });

  it('drops the other district words, the article and punctuation, and writes numerals I to XX as digits', () => {
    expect(districtNameKey('The Fixture Fire Protection District No. XII')).toBe('fixture 12');
    expect(districtNameKey('FIXTURE MUNICIPAL UTILITY DISTRICT NUMBER 20')).toBe('fixture 20');
    expect(districtNameKey('Fixture & Sample Special District')).toBe('fixture and sample');
    expect(districtNameKey('Fixture Water District, Area XX')).toBe('fixture area 20');
    expect(districtNameKey('Fixture  St.Vrain   Sanitation District')).toBe(
      'fixture stvrain sanitation',
    );
    // XXI is past the table and stays a word; a word holding "no" is not the abbreviation.
    expect(districtNameKey('Fixture XXI Techno. Districts')).toBe('fixture xxi techno districts');
    expect(districtNameKey('District')).toBe('');
  });
});

describe('matchRegistryFeatures', () => {
  it('exactly one unit and one feature', () => {
    const units = [
      unit('990001', 'FIXTURE METROPOLITAN DISTRICT NO. 3'),
      unit('990002', 'FIXTURE WATER DISTRICT'),
    ];
    const result = matchRegistryFeatures(
      [
        feature('f1', 'Fixture Metropolitan District No. 3'),
        feature('f2', 'Fixture Water District'),
      ],
      units,
      everyCounty,
    );
    expect([...result.matched].map(([pid6, f]) => [pid6, f.rid])).toEqual([
      ['990001', 'f1'],
      ['990002', 'f2'],
    ]);
    expect(result.unmatched).toBe(0);
    expect(result.ambiguous).toBe(0);
  });

  it('a feature in another county does not match', () => {
    const units = [unit('990001', 'Fixture Fire Protection District No. 2', '99001')];
    const result = matchRegistryFeatures(
      [feature('f1', 'Fixture Fire Protection District II')],
      units,
      (u, f) => !(u.countyGeoid === '99001' && f.rid === 'f1'),
    );
    expect(result.matched.size).toBe(0);
    expect(result.unmatched).toBe(1);
    expect(result.problems).toEqual([
      {
        feature: feature('f1', 'Fixture Fire Protection District II'),
        reason: 'registry_unmatched',
        detail: 'other_county',
      },
    ]);
    // The same feature with the county test passing matches.
    expect(
      matchRegistryFeatures(
        [feature('f1', 'Fixture Fire Protection District II')],
        units,
        everyCounty,
      ).matched.size,
    ).toBe(1);
  });

  it('two features for one unit are ambiguous', () => {
    const result = matchRegistryFeatures(
      [
        feature('f1', 'Fixture Water District'),
        feature('f2', 'FIXTURE WATER DISTRICT'),
        feature('f3', 'Fixture Sample District'),
      ],
      [unit('990002', 'Fixture Water District'), unit('990005', 'Fixture Sample District')],
      everyCounty,
    );
    expect([...result.matched.keys()]).toEqual(['990005']);
    expect(result.ambiguous).toBe(2);
    expect(result.problems.map((problem) => [problem.feature.rid, problem.detail])).toEqual([
      ['f1', 'several_features'],
      ['f2', 'several_features'],
    ]);
  });

  it('a feature that two units of one name key and county claim is ambiguous', () => {
    const result = matchRegistryFeatures(
      [feature('f1', 'Fixture Water District')],
      [unit('990002', 'Fixture Water District'), unit('990006', 'Fixture Metropolitan District')],
      everyCounty,
    );
    expect(result.matched.size).toBe(0);
    expect(result.ambiguous).toBe(1);
    expect(result.problems.map((problem) => problem.detail)).toEqual(['several_units']);
  });

  it('a unit whose name keys to nothing matches no feature', () => {
    const result = matchRegistryFeatures(
      [feature('f1', 'District')],
      [unit('990007', 'District')],
      everyCounty,
    );
    expect(result.matched.size).toBe(0);
    expect(result.unmatched).toBe(1);
  });
});

describe('typeMatches', () => {
  it('compares type values as text or as numbers', () => {
    expect(typeMatches('FPD', ['FPD'])).toBe(true);
    expect(typeMatches('VFD', ['FPD'])).toBe(false);
    expect(typeMatches('6.00000000000e+00', ['6', '7'])).toBe(true);
    expect(typeMatches(7, ['6', '7'])).toBe(true);
    expect(typeMatches(99, ['6', '7'])).toBe(false);
    expect(typeMatches(null, ['6'])).toBe(false);
    expect(typeMatches('', [''])).toBe(false);
  });
});

describe('registryUnits', () => {
  it('takes the special districts standing in through their county only', () => {
    const approx: ApproxDistrict[] = [
      {
        key: 'county_approx:census:990001',
        jurisdictionKey: 'census:990001',
        name: 'Fixture Metropolitan District No. 3',
        level: 'special',
        quality: 'county_approx',
        via: 'tiger:county:99001',
      },
      {
        key: 'county_approx:census:990010',
        jurisdictionKey: 'census:990010',
        name: 'Fixture College District',
        level: 'local',
        quality: 'county_approx',
        via: 'tiger:county:99001',
      },
      {
        key: 'parent_fallback:census:990011:all',
        jurisdictionKey: 'census:990011',
        name: 'Fixture Schools',
        level: 'local',
        quality: 'parent_fallback',
        via: 'tiger:unsd:9900001',
      },
    ];
    expect(registryUnits(approx)).toEqual([unit('990001', 'Fixture Metropolitan District No. 3')]);
  });
});

const BOUNDARY: RegistryBoundary = {
  url: 'https://gis.example.gov/arcgis/rest/services/Districts/FeatureServer/3',
  format: 'geojson',
  name_field: 'NAME',
  id_field: 'ID',
  type_field: 'KIND',
  type_values: ['6'],
  licence_text: 'Published by the Fixture State Agency.',
  retrieved_on: '2026-11-26',
};

const ENTRY: RegistryEntry & { boundary: RegistryBoundary } = {
  state: 'ZZ',
  name: 'Fixture Districts',
  url: 'https://gis.example.gov/districts',
  publisher: 'Fixture State Agency',
  licence_text: 'Published by the Fixture State Agency.',
  retrieved_on: '2026-11-26',
  provides: ['boundaries'],
  boundary: BOUNDARY,
};

function square(x0: number, y0: number, x1: number, y1: number) {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  };
}

describe('arcgisPageUrl', () => {
  it('asks for every feature with only the name, id and type fields, as GeoJSON, from the offset', () => {
    const url = new URL(arcgisPageUrl(BOUNDARY, 400));
    expect(url.pathname).toBe('/arcgis/rest/services/Districts/FeatureServer/3/query');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      where: '1=1',
      outFields: 'NAME,ID,KIND',
      f: 'geojson',
      resultOffset: '400',
    });
    expect(
      new URL(
        arcgisPageUrl({ ...BOUNDARY, type_field: null, type_values: null }, 0),
      ).searchParams.get('outFields'),
    ).toBe('NAME,ID');
  });
});

describe('layerFeatures', () => {
  it('keeps the listed types, reports a feature with no name or no polygon, and keeps overlaps', async () => {
    const raw = [
      {
        properties: { NAME: 'Fixture A District', ID: 'a', KIND: 6 },
        geometry: square(0, 0, 2, 2),
      },
      {
        properties: { NAME: 'Fixture B District', ID: 'b', KIND: '6' },
        geometry: square(1, 1, 3, 3),
      },
      { properties: { NAME: 'Fixture School', ID: 'c', KIND: 99 }, geometry: square(5, 5, 6, 6) },
      { properties: { NAME: ' ', ID: 'd', KIND: 6 }, geometry: square(7, 7, 8, 8) },
      { properties: { NAME: 'Fixture E District', ID: 'e', KIND: 6 }, geometry: null },
    ];
    const read = await layerFeatures(raw, BOUNDARY, 'Fixture Districts', 'l0');
    expect(read.features.map((f) => [f.rid, f.name, f.featureId])).toEqual([
      ['l0f0', 'Fixture A District', 'a'],
      ['l0f1', 'Fixture B District', 'b'],
    ]);
    expect(read.problems.map((p) => [p.feature.rid, p.reason, p.detail])).toEqual([
      ['l0f3', 'registry_unmatched', 'no_name'],
      ['l0f4', 'registry_unmatched', 'invalid_geometry'],
    ]);
    // Overlapping districts keep their own shapes: B still reaches back to (1, 1).
    const xs = (read.features[1]?.coords ?? []).flat(2).map(([x]) => x);
    expect(Math.min(...xs)).toBe(1);
    expect(Math.max(...xs)).toBe(3);
  });
});

describe('layerFeatures on the rounding grid', () => {
  it('rounds a layer as it reads it, so a notch or a gap narrower than the step is cleaned away', async () => {
    const raw = [
      {
        properties: { NAME: 'Fixture Notch District', ID: 'n', KIND: 6 },
        geometry: { type: 'Polygon', coordinates: [NOTCH_RING] },
      },
      {
        properties: { NAME: 'Fixture Split District', ID: 's', KIND: 6 },
        geometry: { type: 'MultiPolygon', coordinates: SPLIT_PARTS },
      },
    ];
    const read = await layerFeatures(raw, BOUNDARY, 'Fixture Districts', 'l0');
    expect(read.problems).toEqual([]);
    const onGrid = (value: number) => Math.round(value * 1e7) / 1e7 === value;
    for (const feature of read.features) {
      const vertices = feature.coords.flat(2);
      expect(vertices.filter(([lng, lat]) => !onGrid(lng) || !onGrid(lat))).toEqual([]);
    }
    // The notch's spike is gone: no vertex of the ring is visited twice.
    const notch = read.features.find((f) => f.featureId === 'n')?.coords[0]?.[0] ?? [];
    const keys = notch.slice(1).map(([lng, lat]) => `${String(lng)} ${String(lat)}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(notch).toContainEqual([-0.78, 0.35]);
    // The parts that meet on the grid are one polygon with one ring.
    const split = read.features.find((f) => f.featureId === 's')?.coords ?? [];
    expect(split).toHaveLength(1);
    expect(split[0]).toHaveLength(1);
  });
});

const temps: string[] = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('readShapefileArchive', () => {
  it('projects the archive from its .prj and keeps only the named fields', async () => {
    const source = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            lgname: 'Fixture Metropolitan District No. 3',
            lgid: '99001',
            lgtypeid: 6,
            contact: 'x',
          },
          geometry: square(-105, 39, -104, 40),
        },
      ],
    };
    const written = await mapshaper.applyCommands(
      '-i in.json -proj EPSG:3857 init=wgs84 -o fixture.shp',
      { 'in.json': source },
    );
    const entries = Object.entries(written).map(([name, data]) => ({
      name,
      data: typeof data === 'string' ? Buffer.from(data) : Buffer.from(data),
    }));
    expect(entries.map((entry) => entry.name).sort()).toContain('fixture.prj');
    const dir = await mkdtemp(join(tmpdir(), 'registry-shapefile-'));
    temps.push(dir);
    const path = join(dir, 'fixture.zip');
    await writeFile(path, storedZip(entries));
    const features = await readShapefileArchive(path, ['lgname', 'lgid', 'lgtypeid']);
    expect(features).toHaveLength(1);
    expect(features[0]?.properties).toEqual({
      lgname: 'Fixture Metropolitan District No. 3',
      lgid: '99001',
      lgtypeid: 6,
    });
    const ring = (features[0]?.geometry as { coordinates: number[][][] }).coordinates[0] ?? [];
    for (const [x, y] of ring) {
      expect(Math.abs((x ?? 0) - Math.round(x ?? 0))).toBeLessThan(1e-6);
      expect(Math.abs((y ?? 0) - Math.round(y ?? 0))).toBeLessThan(1e-6);
    }
    expect(Math.min(...ring.map(([x]) => x ?? 0))).toBeCloseTo(-105, 6);
  });
});

describe('registryDistricts', () => {
  it('reads every page of an ArcGIS layer and reports features no unit holds, with no database', async () => {
    const page = (features: object[], more: boolean) =>
      JSON.stringify({
        type: 'FeatureCollection',
        ...(more ? { properties: { exceededTransferLimit: true } } : {}),
        features,
      });
    const f = (name: string, id: string, kind: number, x: number) => ({
      type: 'Feature',
      properties: { NAME: name, ID: id, KIND: kind },
      geometry: square(x, 0, x + 0.5, 0.5),
    });
    const pages: Record<string, string> = {
      [arcgisPageUrl(BOUNDARY, 0)]: page(
        [f('Fixture North District', 'n', 6, 0), f('Fixture School', 's', 99, 1)],
        true,
      ),
      [arcgisPageUrl(BOUNDARY, 2)]: page([f('Fixture South District', 'o', 6, 2)], false),
    };
    const { ctx, bucket, fetcher } = scriptedRun((url) => {
      const body = pages[url];
      return body === undefined
        ? undefined
        : { kind: 'body', contentType: 'application/geo+json', body };
    });
    const result = await registryDistricts(
      ctx,
      'ZZ',
      [ENTRY, { ...ENTRY, state: 'YY' }],
      [unit('990001', 'Fixture East District')],
      {
        stateFips: '99',
        mask: [],
        counties: new Map(),
      },
    );
    expect(fetcher.requests.map((request) => [request.url, request.req.class])).toEqual([
      [arcgisPageUrl(BOUNDARY, 0), 'dataset'],
      [arcgisPageUrl(BOUNDARY, 2), 'dataset'],
    ]);
    expect(result.districts).toEqual([]);
    expect(result.counters).toEqual({
      registry_matched: 0,
      registry_unmatched: 2,
      registry_ambiguous: 0,
      registry_layer_failed: 0,
    });
    const stored = await bucket.getBytes(registryReportKey('ZZ'));
    const rows = gunzipSync(stored ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(
      rows.map((row) => [row['name'], row['feature_id'], row['reason'], row['detail']]),
    ).toEqual([
      ['Fixture North District', 'n', 'registry_unmatched', 'no_unit'],
      ['Fixture South District', 'o', 'registry_unmatched', 'no_unit'],
    ]);
  });

  it('counts a layer that fails and leaves the state run alone', async () => {
    const { ctx, bucket } = scriptedRun(() => ({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    }));
    const result = await registryDistricts(ctx, 'ZZ', [ENTRY], [], {
      stateFips: '99',
      mask: [],
      counties: new Map(),
    });
    expect(result.failures).toEqual([{ layer: 'Fixture Districts', reason: 'http_status' }]);
    expect(result.counters.registry_layer_failed).toBe(1);
    expect(result.report?.rows).toBe(1);
    expect(await bucket.getBytes(registryReportKey('ZZ'))).not.toBeNull();
  });

  it('writes no report for a state with no boundary layer', async () => {
    const { ctx, bucket, fetcher } = scriptedRun(() => undefined);
    const listOnly: RegistryEntry = {
      state: ENTRY.state,
      name: ENTRY.name,
      url: ENTRY.url,
      publisher: ENTRY.publisher,
      licence_text: ENTRY.licence_text,
      retrieved_on: ENTRY.retrieved_on,
      provides: ['district_list'],
    };
    const result = await registryDistricts(ctx, 'ZZ', [listOnly], [], {
      stateFips: '99',
      mask: [],
      counties: new Map(),
    });
    expect(result.report).toBeNull();
    expect(fetcher.requests).toEqual([]);
    expect(await bucket.getBytes(registryReportKey('ZZ'))).toBeNull();
  });
});

describe('registryScratchName', () => {
  it('names a scratch database for the state and run, hashing a run id too long for it', () => {
    expect(registryScratchName('ZZ', 'run-1')).toBe('pipeline_scratch_gzz_run_1');
    const long = registryScratchName('ZZ', 'r'.repeat(80));
    expect(long).toMatch(/^pipeline_scratch_gzz_[0-9a-f]{16}$/);
    expect(() => registryScratchName('zz', 'run-1')).toThrow(RangeError);
  });
});

describe('settleRegistryShapes', () => {
  /** A ring that crosses itself at one vertex: PostGIS finds it invalid (ring self-intersection). */
  const FIGURE_EIGHT: MultiPolygonCoords = [
    [
      [
        [-105, 39],
        [-104.98, 39],
        [-104.99, 39.01],
        [-104.98, 39.02],
        [-105, 39.02],
        [-104.99, 39.01],
        [-105, 39],
      ],
    ],
  ];
  /** A ring whose edges cross: cleaning it leaves no polygon. */
  const BOW_TIE: MultiPolygonCoords = [
    [
      [
        [-105, 39],
        [-104.99, 39.01],
        [-104.99, 39],
        [-105, 39.01],
        [-105, 39],
      ],
    ],
  ];
  const MASK: MultiPolygonCoords = [
    [
      [
        [-106, 38],
        [-104, 38],
        [-104, 40],
        [-106, 40],
        [-106, 38],
      ],
    ],
  ];
  const GEO = { stateFips: '08', mask: MASK };

  function district(pid6: string, coords: MultiPolygonCoords): RegistryDistrict {
    const key = `county_approx:census:${pid6}`;
    const wkb = multiPolygonToWkb(coords);
    const hex = toHex(wkb);
    return {
      key,
      pid6,
      jurisdictionKey: `census:${pid6}`,
      name: `Fixture District ${pid6}`,
      layer: 'Fixture Districts',
      publisher: 'Fixture State Agency',
      lookupWkbHex: hex,
      display: coords,
      geometry: BGeometrySchema.parse({
        source_key: key,
        lookup_wkb: hex,
        display_wkb: hex,
        label_point: [-104.99, 39.005],
        outline_svg: null,
        outline_bbox: null,
        geom_hash: geomHash(wkb),
      }),
    };
  }

  /** A square already through PIPE-geometry step 2, so cleaning it again changes nothing. */
  async function cleanSquare(): Promise<MultiPolygonCoords> {
    const read = await readGeoJsonLayer(
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { i: 's', n: 's' },
            geometry: square(-104.9, 39.1, -104.89, 39.11),
          },
        ],
      },
      { layer: 'Fixture Districts', fields: { id: 'i', name: 'n' } },
    );
    const coords = read.features[0]?.coords;
    if (coords === undefined) throw new Error('the square did not survive cleaning');
    return coords;
  }

  /** A check that answers from `invalid` and gives every other district the same sum. */
  function scripted(invalid: readonly string[]): {
    check: ShapeCheck;
    calls: { key: string; lookupWkbHex: string }[][];
  } {
    const calls: { key: string; lookupWkbHex: string }[][] = [];
    const check: ShapeCheck = (districts) => {
      calls.push([...districts]);
      const sums = new Map(
        districts
          .filter((d) => !invalid.includes(d.key))
          .map((d) => [d.key, { p1: 40, p3: 30, blocks: 2 }]),
      );
      return Promise.resolve({
        sums,
        invalid: districts.map((d) => d.key).filter((k) => invalid.includes(k)),
      });
    };
    return { check, calls };
  }

  it('cleans an invalid registry district alone, keeps it when the second check passes, and leaves any other invalid key to geometry_valid', async () => {
    const valid = district('990001', await cleanSquare());
    const bad = district('990002', FIGURE_EIGHT);
    const found = {
      sums: new Map([[valid.key, { p1: 10, p3: 8, blocks: 1 }]]),
      invalid: [bad.key, 'tiger:place:9999999'],
    };
    const { check, calls } = scripted([]);
    const settled = await settleRegistryShapes([valid, bad], found, GEO, check);

    // One second check, of the cleaned shape alone.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.map((d) => d.key)).toEqual([bad.key]);
    const cleaned = settled.districts.find((d) => d.key === bad.key);
    expect(cleaned).toBeDefined();
    expect(cleaned?.lookupWkbHex).not.toBe(bad.lookupWkbHex);
    expect(calls[0]?.[0]?.lookupWkbHex).toBe(cleaned?.lookupWkbHex);
    // The figure eight is two triangles that meet at a point, and every product follows the shape.
    expect(multiPolygonFromWkbHex(cleaned?.lookupWkbHex ?? '')).toHaveLength(2);
    expect(cleaned?.geometry.lookup_wkb).toBe(cleaned?.lookupWkbHex);
    expect(cleaned?.geometry.geom_hash).not.toBe(bad.geometry.geom_hash);
    expect(cleaned?.geometry.source_key).toBe(bad.key);
    expect(cleaned?.pid6).toBe('990002');
    expect(settled.districts.map((d) => d.key)).toEqual([valid.key, bad.key]);
    expect(settled.districts[0]).toBe(valid);
    expect(settled.sums.get(valid.key)).toEqual({ p1: 10, p3: 8, blocks: 1 });
    expect(settled.sums.get(bad.key)).toEqual({ p1: 40, p3: 30, blocks: 2 });
    expect(settled.invalid).toEqual(['tiger:place:9999999']);
    expect(settled.held).toEqual([]);
    expect(settled.counters).toEqual({ registry_recleaned: 1, registry_invalid_held: 0 });
  });

  it('holds a registry district the second check still finds invalid: it is left out, with no sum, and counted', async () => {
    const valid = district('990001', await cleanSquare());
    const bad = district('990002', FIGURE_EIGHT);
    const found = {
      sums: new Map([[valid.key, { p1: 10, p3: 8, blocks: 1 }]]),
      invalid: [bad.key],
    };
    const { check, calls } = scripted([bad.key]);
    const settled = await settleRegistryShapes([valid, bad], found, GEO, check);
    expect(calls).toHaveLength(1);
    expect(settled.districts).toEqual([valid]);
    expect(settled.sums.has(bad.key)).toBe(false);
    expect(settled.invalid).toEqual([]);
    expect(settled.held).toEqual([bad.key]);
    expect(settled.counters).toEqual({ registry_recleaned: 0, registry_invalid_held: 1 });
  });

  it('holds with no second check a district the clean leaves with no polygon, or leaves as it was', async () => {
    const unchanged = district('990003', await cleanSquare());
    const empty = district('990004', BOW_TIE);
    const found = { sums: new Map(), invalid: [empty.key, unchanged.key] };
    const { check, calls } = scripted([]);
    const settled = await settleRegistryShapes([unchanged, empty], found, GEO, check);
    expect(calls).toEqual([]);
    expect(settled.districts).toEqual([]);
    expect(settled.held).toEqual([unchanged.key, empty.key]);
    expect(settled.invalid).toEqual([]);
    expect(settled.counters).toEqual({ registry_recleaned: 0, registry_invalid_held: 2 });
  });

  it('changes nothing when no registry district is invalid', async () => {
    const valid = district('990001', await cleanSquare());
    const found = {
      sums: new Map([[valid.key, { p1: 10, p3: 8, blocks: 1 }]]),
      invalid: ['tiger:county:99001'],
    };
    const { check, calls } = scripted([]);
    const settled = await settleRegistryShapes([valid], found, GEO, check);
    expect(calls).toEqual([]);
    expect(settled.districts).toEqual([valid]);
    expect(settled.sums).toEqual(found.sums);
    expect(settled.invalid).toEqual(['tiger:county:99001']);
    expect(settled.held).toEqual([]);
    expect(settled.counters).toEqual({ registry_recleaned: 0, registry_invalid_held: 0 });
  });
});

describe('county and city border fallback for conservation and North Dakota park districts', () => {
  it('covers the exact 20 voter-elected conservation-district states', () => {
    expect([...VOTER_ELECTED_CONSERVATION_STATES].sort()).toEqual([
      'AR',
      'FL',
      'IA',
      'ID',
      'KS',
      'KY',
      'ME',
      'MI',
      'MN',
      'MT',
      'NC',
      'ND',
      'NM',
      'NV',
      'OH',
      'OK',
      'OR',
      'SC',
      'SD',
      'WY',
    ]);
  });

  it('inherits county border for single-county conservation districts and excludes multi-district counties and non-eligible states', () => {
    const units = [
      // Eligible single-county conservation district in SD.
      unit('460001', 'Sample County Conservation District', '46001'),
      // Two conservation districts in the same county (46003) -> both excluded.
      unit('460002', 'Split County Conservation District', '46003'),
      unit('460003', 'East Split Soil Conservation District', '46003'),
      // Fire, ambulance, and hospital districts matching county names -> NEVER inherit.
      unit('460004', 'Sample County Fire Protection District', '46001'),
      unit('460005', 'Sample County Ambulance District', '46001'),
      unit('460006', 'Sample County Hospital District', '46001'),
    ];
    const countyNames = new Map([
      ['46001', 'Sample County'],
      ['46003', 'Split County'],
    ]);

    const sdResult = matchBorderFallbackUnits({
      state: 'SD',
      units,
      countyNames,
    });
    expect(sdResult.matched).toEqual([
      {
        unit: units[0],
        kind: 'county_border',
        targetGeoid: '46001',
        borderLabel: COUNTY_BORDER_LABEL,
        statute: null,
      },
    ]);
    expect(sdResult.skippedMultiDistrictCounty).toEqual(['460002', '460003']);
    expect(sdResult.skippedExcludedKind).toEqual(['460004', '460005', '460006']);

    // Landowner-elected state (e.g., TX) does NOT inherit county border for conservation districts.
    const txResult = matchBorderFallbackUnits({
      state: 'TX',
      units: [unit('480001', 'Sample County Soil and Water Conservation District', '48001')],
      countyNames: new Map([['48001', 'Sample County']]),
    });
    expect(txResult.matched).toEqual([]);
  });

  it('inherits city border for North Dakota city park districts while excluding county park boards and fire/ambulance/hospital districts', async () => {
    expect(isNdCityParkDistrictName('Fargo Park District')).toBe(true);
    expect(isNdCityParkDistrictName('Cass County Park Board')).toBe(false);
    expect(isExcludedBorderFallbackDistrict('Cass County Fire District')).toBe(true);
    expect(isConservationDistrictName('Grand Forks Soil Conservation District')).toBe(true);
    expect(isConservationDistrictName('Grand Forks Fire Protection District')).toBe(false);

    const units = [
      unit('380001', 'Sampleton Park District', '38017'),
      unit('380002', 'Sample County Park Board', '38017'),
      unit('380003', 'Sample County Soil Conservation District', '38017'),
      unit('380004', 'Sampleton Ambulance District', '38017'),
    ];
    const countyNames = new Map([['38017', 'Sample County']]);
    const placeNames = new Map([['3899001', 'Sampleton city']]);

    const ndMatch = matchBorderFallbackUnits({
      state: 'ND',
      units,
      countyNames,
      placeNames,
    });
    expect(
      ndMatch.matched.map((m) => [m.unit.pid6, m.kind, m.targetGeoid, m.borderLabel, m.statute]),
    ).toEqual([
      ['380001', 'city_border', '3899001', CITY_BORDER_LABEL, 'N.D.C.C. 40-49-03'],
      ['380003', 'county_border', '38017', COUNTY_BORDER_LABEL, null],
    ]);
    expect(ndMatch.skippedExcludedKind).toEqual(['380004']);

    // End-to-end registryDistricts produces exact inherited geometry with the border labels.
    const read = await readGeoJsonLayer(
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { i: 's', n: 's' },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-97.1, 46.8],
                  [-97.0, 46.8],
                  [-97.0, 46.9],
                  [-97.1, 46.9],
                  [-97.1, 46.8],
                ],
              ],
            },
          },
        ],
      },
      { layer: 'Fixture Districts', fields: { id: 'i', name: 'n' } },
    );
    const square = read.features[0]?.coords;
    if (square === undefined) throw new Error('expected clean square');
    const { ctx } = scriptedRun(() => undefined);
    const result = await registryDistricts(ctx, 'ND', [], units, {
      stateFips: '38',
      mask: square,
      counties: new Map([['38017', square]]),
      countyNames,
      places: new Map([['3899001', { name: 'Sampleton city', coords: square }]]),
    });
    expect(result.districts.map((d) => [d.pid6, d.layer, d.borderLabel])).toEqual([
      ['380001', 'Border of the city', 'Border of the city'],
      ['380003', 'Border of the county', 'Border of the county'],
    ]);
  });
});

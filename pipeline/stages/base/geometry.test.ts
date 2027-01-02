import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BGeometrySchema } from '@citizenrun/shared';
import mapshaper from 'mapshaper';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import {
  buildLandMask,
  buildGeometryRows,
  countyUnion,
  fallbackGeomHash,
  fallbackGeometry,
  featuresFromGeoJson,
  labelPoint,
  lookupProducts,
  readGeoJsonLayer,
  readLayer,
  shiftForAlaska,
  structureProblem,
  NATION_STATE_FIPS,
  nationGeometryRow,
  nationScratchName,
  nationUnionScript,
  nationUnionSql,
  parseNationUnion,
} from './geometry.ts';
import type { LayerFeature, LayerId, MultiPolygonCoords } from './geometry.ts';
import {
  NOTCH_RING,
  SLIVER_RING,
  SPLIT_PARTS,
  roundedToSevenPlaces,
  roundingLayer,
  sliverLayer,
} from './geometry.fixtures.ts';
import { nationPopulation, nationRows } from '../s01-base.ts';
import type { PopulationPart } from '../s01-base.ts';

const FIXTURES = join(import.meta.dirname, '../../__fixtures__/geometry');
const PATTERN = /^[MLHVZmlhvz0-9 ,.-]+$/;

// The two unit squares of the WKB writer's test, with the hex and digest written there by hand.
const TWO_SQUARES_HEX =
  '0106000000020000000103000000010000000500000000000000000000000000000000000000000000000000f03f0000000000000000000000000000f03f000000000000f03f0000000000000000000000000000f03f00000000000000000000000000000000010300000001000000050000000000000000000040000000000000004000000000000008400000000000000040000000000000084000000000000008400000000000000040000000000000084000000000000000400000000000000040';
const TWO_SQUARES_HASH = '3896df0c170c31fb4e945259e01b0c2bdbc7ed19ffffde76c25150db36ebd7dc';

async function fixtureJson(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(FIXTURES, name), 'utf8')) as unknown;
}

function square(lng: number, lat: number, side: number): [number, number][] {
  return [
    [lng, lat],
    [lng + side, lat],
    [lng + side, lat + side],
    [lng, lat + side],
    [lng, lat],
  ];
}

type Point = readonly [number, number];

/** Which side of the line a to b the point c lies on: 1, -1, or 0 on the line. */
function side(a: Point, b: Point, c: Point): number {
  return Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
}

/** Whether c, on the line through a and b, lies within the segment's box. */
function within(a: Point, b: Point, c: Point): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}

function segmentsMeet(p: Point, q: Point, r: Point, s: Point): boolean {
  const [d1, d2, d3, d4] = [side(p, q, r), side(p, q, s), side(r, s, p), side(r, s, q)];
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (
    (d1 === 0 && within(p, q, r)) ||
    (d2 === 0 && within(p, q, s)) ||
    (d3 === 0 && within(r, s, p)) ||
    (d4 === 0 && within(r, s, q))
  );
}

/** The pairs of segments of one ring that cross or touch, other than neighbours at their shared vertex. */
function crossings(coords: MultiPolygonCoords): number {
  let count = 0;
  for (const ring of coords.flat()) {
    const segments = ring.slice(1).map((end, i): [Point, Point] => [ring[i] ?? end, end]);
    for (const [i, [p, q]] of segments.entries()) {
      for (const [j, [r, s]] of segments.entries()) {
        const neighbours = j === i + 1 || (i === 0 && j === segments.length - 1);
        if (j > i && !neighbours && segmentsMeet(p, q, r, s)) count += 1;
      }
    }
  }
  return count;
}

/** Whether a coordinate lies on the seven-place grid. */
function onGrid(value: number): boolean {
  return Math.round(value * 1e7) / 1e7 === value;
}

function feature(geoid: string, coords: MultiPolygonCoords): LayerFeature {
  return { geoid, namelsad: `Fixture ${geoid}`, properties: { GEOID: geoid }, coords };
}

/** Web Mercator of a longitude and latitude, written out here from EPSG:3857's formula. */
function mercator(lng: number, lat: number): [number, number] {
  const r = 6378137;
  return [(r * lng * Math.PI) / 180, r * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
}

function svgPoints(svg: string): [number, number][] {
  const numbers = svg.replace(/[MLZ]/g, ' ').trim().split(/\s+/).map(Number);
  const points: [number, number][] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    points.push([numbers[i] ?? Number.NaN, numbers[i + 1] ?? Number.NaN]);
  }
  return points;
}

describe('geometry', () => {
  it('the District of Columbia county outline has at most 400 points and matches the pattern', async () => {
    const county = await readGeoJsonLayer((await fixtureJson('dc-county.geojson')) as object, {
      layer: 'county',
      fields: { id: 'GEOID', name: 'NAMELSAD' },
    });
    const mask = featuresFromGeoJson(await fixtureJson('dc-mask.geojson'), {
      layer: 'cb-state',
      fields: { id: 'GEOID', name: 'NAME' },
    });
    expect(county.invalid).toEqual([]);
    expect(county.features.map((f) => [f.geoid, f.namelsad])).toEqual([
      ['11001', 'District of Columbia'],
    ]);
    const result = await buildGeometryRows({
      stateFips: '11',
      layers: new Map<LayerId, readonly LayerFeature[]>([['county', county.features]]),
      mask: mask.features.flatMap((f) => f.coords),
      wanted: new Map([['tiger:county:11001', { layer: 'county', geoid: '11001' }]]),
    });
    expect(result.checks).toEqual([
      { name: 'geometry_valid', passed: true, detail: '1 wanted features valid' },
    ]);
    expect(result.unclippedDisplay).toEqual([]);
    expect(result.droppedOutlines).toEqual([]);
    const row = result.rows.get('tiger:county:11001');
    expect(row).toBeDefined();
    expect(BGeometrySchema.parse(row)).toEqual(row);

    const svg = row?.outline_svg ?? '';
    expect(svg).toMatch(PATTERN);
    const points = svgPoints(svg);
    expect(points.length).toBeGreaterThan(10);
    expect(points.length).toBeLessThanOrEqual(400);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1000);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1000);
    }
    expect(Math.max(...points.flat())).toBe(1000);

    const [minX, minY, maxX, maxY] = row?.outline_bbox ?? [0, 0, 0, 0];
    expect(minX).toBeLessThan(maxX);
    expect(minY).toBeLessThan(maxY);
    const [boxMinX, boxMinY] = mercator(-77.12, 38.79);
    const [boxMaxX, boxMaxY] = mercator(-76.9, 39.0);
    expect(minX).toBeGreaterThanOrEqual(boxMinX);
    expect(minY).toBeGreaterThanOrEqual(boxMinY);
    expect(maxX).toBeLessThanOrEqual(boxMaxX);
    expect(maxY).toBeLessThanOrEqual(boxMaxY);

    const [lng, lat] = row?.label_point ?? [0, 0];
    expect(lng).toBeGreaterThan(-77.12);
    expect(lng).toBeLessThan(-76.9);
    expect(lat).toBeGreaterThan(38.79);
    expect(lat).toBeLessThan(39.0);

    // The lookup shape is the cleaned published shape; the display shape is a different, simpler one.
    expect(row?.lookup_wkb).toBe(lookupProducts(county.features[0] as LayerFeature).lookup_wkb);
    expect(row?.display_wkb).not.toBe(row?.lookup_wkb);
    expect((row?.display_wkb ?? '').length).toBeLessThan((row?.lookup_wkb ?? '').length);
    expect(row?.geom_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a two-polygon MultiPolygon gives the hand-written WKB', async () => {
    const { features, invalid } = featuresFromGeoJson(await fixtureJson('zz-two-squares.geojson'), {
      layer: 'county',
    });
    expect(invalid).toEqual([]);
    const [only] = features;
    expect(only?.geoid).toBe('99999');
    expect(only?.namelsad).toBe('Fixture Two Squares');
    expect(only === undefined ? null : lookupProducts(only)).toEqual({
      lookup_wkb: TWO_SQUARES_HEX,
      geom_hash: TWO_SQUARES_HASH,
    });
  });

  it('the fallback hash of a fixed via list equals its hand-computed digest', () => {
    // printf 'fallback:tiger:county:37063,tiger:county:37183' | shasum -a 256
    const digest = 'ef31957dc1747ede57d7e4371f20e9360edeb082ea26a221e1452a484a644071';
    expect(fallbackGeomHash(['tiger:county:37183', 'tiger:county:37063'])).toBe(digest);
    expect(fallbackGeomHash(['tiger:county:37063', 'tiger:county:37183'])).toBe(digest);
    expect(fallbackGeomHash(['tiger:county:37063'])).not.toBe(digest);
  });

  it('county union dissolves two counties into one exact shape', async () => {
    const west: MultiPolygonCoords = [[square(0, 0, 1)]];
    const east: MultiPolygonCoords = [[square(1, 0, 1)]];
    const row = await countyUnion(
      'county_union:ZZ:fixture-pair',
      [
        { lookup: west, display: west },
        { lookup: east, display: east },
      ],
      '99',
    );
    expect(row.source_key).toBe('county_union:ZZ:fixture-pair');
    // One polygon of one ring, for both the lookup and the display shape.
    expect(row.lookup_wkb?.slice(0, 36)).toBe('010600000001000000010300000001000000');
    expect(row.display_wkb?.slice(0, 36)).toBe('010600000001000000010300000001000000');
    expect(row.outline_svg?.match(/M/g)).toHaveLength(1);
    expect(row.geom_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.geom_hash).not.toBe(lookupProducts(feature('99001', west)).geom_hash);
    expect(row.geom_hash).not.toBe(lookupProducts(feature('99003', east)).geom_hash);
    const [lng, lat] = row.label_point ?? [Number.NaN, Number.NaN];
    expect(lng).toBeGreaterThan(0);
    expect(lng).toBeLessThan(2);
    expect(lat).toBeGreaterThan(0);
    expect(lat).toBeLessThan(1);
  });

  it('a structurally invalid ring is reported', async () => {
    const unclosed: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0.5],
    ];
    expect(structureProblem([[unclosed]])).toBe('an unclosed ring');
    expect(structureProblem([[square(0, 0, 1)]])).toBeNull();
    expect(structureProblem([[square(179.5, 0, 1)]])).toBe('a coordinate out of range');
    expect(structureProblem([])).toBe('no polygon');

    const json = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { GEOID: '99003', NAMELSAD: 'Fixture Open County' },
          geometry: { type: 'Polygon', coordinates: [unclosed] },
        },
        {
          type: 'Feature',
          properties: { GEOID: '99004', NAMELSAD: 'Fixture Closed County' },
          geometry: { type: 'Polygon', coordinates: [square(0, 0, 1)] },
        },
      ],
    };
    const read = featuresFromGeoJson(json, { layer: 'county' });
    expect(read.invalid).toEqual(['99003']);
    expect(read.features.map((f) => f.geoid)).toEqual(['99004']);

    const result = await buildGeometryRows({
      stateFips: '99',
      layers: new Map<LayerId, readonly LayerFeature[]>([
        ['county', [feature('99003', [[unclosed]]), ...read.features]],
      ]),
      mask: [[square(-1, -1, 3)]],
      wanted: new Map([
        ['tiger:county:99003', { layer: 'county', geoid: '99003' }],
        ['tiger:county:99004', { layer: 'county', geoid: '99004' }],
      ]),
    });
    expect(result.checks).toEqual([
      {
        name: 'geometry_valid',
        passed: false,
        detail: '1 wanted features missing or invalid: tiger:county:99003',
      },
    ]);
    expect([...result.rows.keys()]).toEqual(['tiger:county:99004']);
    expect(result.display.get('tiger:county:99003')).toBeNull();
  });

  it('rounding a cleaned layer never makes a sliver narrower than the rounding step cross itself', async () => {
    // The fixture is valid, and rounding alone makes it cross itself.
    expect(crossings([[SLIVER_RING]])).toBe(0);
    expect(crossings(roundedToSevenPlaces([[SLIVER_RING]]))).toBeGreaterThan(0);

    const read = await readGeoJsonLayer(sliverLayer(), {
      layer: 'ward',
      fields: { id: 'GEOID', name: 'NAMELSAD' },
    });
    expect(read.invalid).toEqual([]);
    expect(read.features.map((f) => f.geoid)).toEqual(['99009']);
    const coords = read.features[0]?.coords ?? [];
    expect(structureProblem(coords)).toBeNull();
    expect(crossings(coords)).toBe(0);

    // The layer is rounded as it is read and cleaned on the grid: every vertex written lies on it.
    const vertices = coords.flat(2);
    expect(vertices.filter(([lng, lat]) => !onGrid(lng) || !onGrid(lat))).toEqual([]);
    expect(vertices).toContainEqual([-0.7818806, 0.2620942]);
    expect(vertices).toContainEqual([-0.6, 0.35]);
  });

  it('rounding never leaves a notch narrower than the rounding step as a spike of zero width', async () => {
    // The fixture is valid, and rounding alone sends the notch's two sides onto one grid point.
    expect(crossings([[NOTCH_RING]])).toBe(0);
    const rounded = roundedToSevenPlaces([[NOTCH_RING]])[0]?.[0] ?? [];
    expect(rounded[4]).toEqual([-0.78, 0.3]);
    expect(rounded[6]).toEqual([-0.78, 0.3]);
    expect(crossings([[rounded]])).toBeGreaterThan(0);

    const read = await readGeoJsonLayer(roundingLayer(), {
      layer: 'ward',
      fields: { id: 'GEOID', name: 'NAMELSAD' },
    });
    expect(read.invalid).toEqual([]);
    const notch = read.features.find((f) => f.geoid === '99011')?.coords ?? [];
    expect(structureProblem(notch)).toBeNull();
    expect(crossings(notch)).toBe(0);
    // No vertex is visited twice: the spike's tip and its base are gone, the rest of the ring stays.
    const ring = notch[0]?.[0] ?? [];
    const keys = ring.slice(1).map(([lng, lat]) => `${String(lng)} ${String(lat)}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ring).not.toContainEqual([-0.7799999, 0.2999999]);
    expect(ring).toContainEqual([-0.78, 0.35]);
    expect(ring).toContainEqual([-0.6, 0.2]);
  });

  it('rounding never leaves two parts of a feature sharing an edge', async () => {
    // The fixture's parts lie apart, and rounding alone moves their facing edges onto one line.
    const parts = roundedToSevenPlaces(SPLIT_PARTS);
    expect(SPLIT_PARTS.flat(2).filter(([lng]) => lng === -0.65)).toHaveLength(2);
    expect(parts.flat(2).filter(([lng]) => lng === -0.65)).toHaveLength(5);

    const read = await readGeoJsonLayer(roundingLayer(), {
      layer: 'ward',
      fields: { id: 'GEOID', name: 'NAMELSAD' },
    });
    const split = read.features.find((f) => f.geoid === '99012')?.coords ?? [];
    expect(structureProblem(split)).toBeNull();
    expect(crossings(split)).toBe(0);
    // Cleaned on the grid, the two parts that meet are one polygon with one ring.
    expect(split).toHaveLength(1);
    expect(split[0]).toHaveLength(1);
    const xs = (split[0]?.[0] ?? []).map(([lng]) => lng);
    expect(Math.min(...xs)).toBe(-0.7);
    expect(Math.max(...xs)).toBe(-0.6);
  });

  it('dissolves GeoJSON layers when dissolveFields contains a mapshaper option keyword like name or target', async () => {
    const fc = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'District 1', target: 'County A' },
          geometry: { type: 'Polygon', coordinates: [square(-80.6, 34.4, 0.2)] },
        },
        {
          type: 'Feature',
          properties: { name: 'District 1', target: 'County A' },
          geometry: { type: 'Polygon', coordinates: [square(-80.4, 34.4, 0.2)] },
        },
        {
          type: 'Feature',
          properties: { name: 'District 2', target: 'County A' },
          geometry: { type: 'Polygon', coordinates: [square(-80.6, 34.6, 0.2)] },
        },
      ],
    };
    const single = await readGeoJsonLayer(fc, {
      layer: 'zz-name-dissolve',
      fields: { id: 'name', name: 'name' },
      dissolveFields: ['name'],
    });
    expect(single.invalid).toEqual([]);
    expect(single.features.map((f) => f.namelsad).sort()).toEqual(['District 1', 'District 2']);

    const multi = await readGeoJsonLayer(fc, {
      layer: 'zz-multi-name-dissolve',
      fields: { id: 'target', name: 'name' },
      dissolveFields: ['target', 'name'],
    });
    expect(multi.invalid).toEqual([]);
    expect(multi.features.map((f) => `${f.geoid}|${f.namelsad}`).sort()).toEqual([
      'County A|District 1',
      'County A|District 2',
    ]);
  });

  it('a feature outside the mask keeps an unclipped display geometry', async () => {
    const inside = feature('99001', [[square(0, 0, 1)]]);
    const outside = feature('99002', [[square(50, 50, 1)]]);
    const result = await buildGeometryRows({
      stateFips: '99',
      layers: new Map<LayerId, readonly LayerFeature[]>([['county', [inside, outside]]]),
      mask: [[square(-1, -1, 3)]],
      wanted: new Map([
        ['tiger:county:99001', { layer: 'county', geoid: '99001' }],
        ['tiger:county:99002', { layer: 'county', geoid: '99002' }],
      ]),
    });
    expect(result.unclippedDisplay).toEqual(['tiger:county:99002']);
    expect(result.checks[0]?.passed).toBe(true);
    for (const key of ['tiger:county:99001', 'tiger:county:99002']) {
      const row = result.rows.get(key);
      expect(row?.lookup_wkb).toMatch(/^[0-9a-f]+$/);
      expect(row?.display_wkb).toMatch(/^[0-9a-f]+$/);
      expect(row?.outline_svg).toMatch(PATTERN);
      expect(result.display.get(key)).not.toBeNull();
    }
    const [lng, lat] = result.rows.get('tiger:county:99002')?.label_point ?? [0, 0];
    expect(lng).toBeGreaterThan(50);
    expect(lat).toBeGreaterThan(50);
  });

  it('a label point west of -180 comes back into range', async () => {
    expect(await labelPoint([[square(-190, 50, 2)]])).toEqual([171, 51]);
    expect(await labelPoint([[square(-78.5, 35.5, 1)]])).toEqual([-78, 36]);
  });

  it('shifts only Alaska, and only longitudes east of 0', () => {
    const coords: MultiPolygonCoords = [[square(172, 52, 1)], [square(-170, 52, 1)]];
    expect(shiftForAlaska(coords, '02')).toEqual([[square(-188, 52, 1)], [square(-170, 52, 1)]]);
    expect(shiftForAlaska(coords, '37')).toBe(coords);
  });

  it('a fallback district takes its one via district outline, or the dissolve of several', async () => {
    const west: MultiPolygonCoords = [[square(0, 0, 1)]];
    const east: MultiPolygonCoords = [[square(1, 0, 1)]];
    const viaRow = BGeometrySchema.parse({
      source_key: 'tiger:county:99001',
      lookup_wkb: '00',
      display_wkb: '00',
      label_point: [0.5, 0.5],
      outline_svg: 'M 0 0 L 1 0 L 1 1 Z',
      outline_bbox: [0, 0, 1, 1],
      geom_hash: TWO_SQUARES_HASH,
    });
    expect(await fallbackGeometry([viaRow], [west])).toEqual({
      outline_svg: 'M 0 0 L 1 0 L 1 1 Z',
      outline_bbox: [0, 0, 1, 1],
      label_point: [0.5, 0.5],
    });
    const both = await fallbackGeometry(
      [viaRow, { ...viaRow, source_key: 'tiger:county:99003' }],
      [west, east],
    );
    expect(both.outline_svg?.match(/M/g)).toHaveLength(1);
    expect(both.outline_bbox?.[2]).toBeCloseTo(mercator(2, 0)[0], 1);
    expect(both.label_point?.[0]).toBeGreaterThan(0);
    expect(both.label_point?.[0]).toBeLessThan(2);
  });

  it('reads a zipped layer filtered to the state', async () => {
    const layer = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { STATEFP: '98', GEOID: '98001', NAMELSAD: 'Fixture A County' },
          geometry: { type: 'Polygon', coordinates: [square(0, 0, 1)] },
        },
        {
          type: 'Feature',
          properties: { STATEFP: '99', GEOID: '99001', NAMELSAD: 'Fixture B County' },
          geometry: { type: 'Polygon', coordinates: [square(2, 0, 1)] },
        },
      ],
    };
    const shapefile = await mapshaper.applyCommands(
      '-i layer.json -o tl_fixture.shp format=shapefile',
      { 'layer.json': layer },
    );
    const entries = Object.entries(shapefile).map(([name, data]) => ({
      name,
      data: typeof data === 'string' ? Buffer.from(data, 'utf8') : data,
    }));
    const dir = await mkdtemp(join(tmpdir(), 'geometry-test-'));
    try {
      const zipPath = join(dir, 'tl_fixture.zip');
      await writeFile(
        zipPath,
        storedZip([{ name: 'tl_fixture.shp.iso.xml', data: new Uint8Array() }, ...entries]),
      );
      const filtered = await readLayer(zipPath, 'county', { stateFips: '99' });
      expect(filtered.invalid).toEqual([]);
      expect(filtered.features.map((f) => [f.geoid, f.namelsad, f.properties['STATEFP']])).toEqual([
        ['99001', 'Fixture B County', '99'],
      ]);
      expect(structureProblem(filtered.features[0]?.coords ?? [])).toBeNull();
      const all = await readLayer(zipPath, 'county', { stateFips: null });
      expect(all.features.map((f) => f.geoid)).toEqual(['98001', '99001']);
      // The land mask takes the same filter: the state's own land and no other's.
      const land = (await buildLandMask(zipPath, '99')).flat(2).map(([lng]) => lng);
      expect([Math.min(...land), Math.max(...land)]).toEqual([2, 3]);
      await expect(readLayer(zipPath, 'county', { stateFips: "9' || true" })).rejects.toThrow(
        TypeError,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('every saved fixture other than a made-up one has its sidecar', async () => {
    const names = await readdir(FIXTURES);
    const saved = names.filter((name) => !name.startsWith('zz-') && !name.endsWith('.meta.json'));
    expect(saved.length).toBeGreaterThan(0);
    for (const name of saved) {
      const sidecar = JSON.parse(
        await readFile(join(FIXTURES, `${name}.meta.json`), 'utf8'),
      ) as Record<string, unknown>;
      expect(Object.keys(sidecar).sort()).toEqual(
        ['contentType', 'fetchedAt', 'originalSha256', 'sha256', 'transformations', 'url'].sort(),
      );
      const bytes = await readFile(join(FIXTURES, name));
      expect(sidecar['sha256']).toBe(createHash('sha256').update(bytes).digest('hex'));
    }
  });
});

/** The five inhabited territories' FIPS codes, which the nation never includes. */
const TERRITORY_FIPS = ['60', '66', '69', '72', '78'];

describe('the nation union', () => {
  it("the union helper's SQL names the 51 state GEOIDs and no territory", () => {
    const sql = nationUnionSql();
    const named = [...sql.matchAll(/'(\d{2})'/g)].map((match) => match[1]);
    expect(named).toHaveLength(51);
    expect(new Set(named).size).toBe(51);
    expect(named).toEqual([...NATION_STATE_FIPS]);
    expect(named).toContain('11'); // the District of Columbia
    expect(named).toContain('02');
    expect(named).toContain('15');
    for (const territory of TERRITORY_FIPS) {
      expect(named).not.toContain(territory);
    }
    expect(sql).toMatch(/st_union\(/);
    expect(sql).toMatch(/where geoid in \(/);
  });

  it('the script loads every feature and ends with the union', () => {
    const features: LayerFeature[] = [
      { geoid: '01', namelsad: 'Fixture One', properties: {}, coords: [[square(0, 0, 1)]] },
      { geoid: '72', namelsad: 'Fixture Territory', properties: {}, coords: [[square(5, 5, 1)]] },
    ];
    const script = nationUnionScript(features);
    const lines = script.split('\n');
    const copy = lines.indexOf('\\copy states (geoid, wkb) from stdin with (format csv)');
    expect(copy).toBeGreaterThan(-1);
    expect(lines[copy + 1]).toMatch(/^"01","[0-9a-f]+"$/);
    expect(lines[copy + 2]).toMatch(/^"72","[0-9a-f]+"$/);
    expect(lines[copy + 3]).toBe('\\.');
    expect(script.endsWith(nationUnionSql())).toBe(true);
  });

  it('a feature id that is not a FIPS code is refused', () => {
    expect(() => nationUnionSql(["01'); drop table states; --"])).toThrow(TypeError);
  });

  it('reads the one line psql writes', () => {
    const parsed = parseNationUnion(`51,t,${TWO_SQUARES_HEX}\n`);
    expect(parsed.states).toBe(51);
    expect(parsed.valid).toBe(true);
    expect(parsed.coords).toHaveLength(2);
    expect(parseNationUnion(`50,f,${TWO_SQUARES_HEX}\n`)).toMatchObject({
      states: 50,
      valid: false,
    });
    expect(() => parseNationUnion('')).toThrow(/no union/);
    expect(() => parseNationUnion('51,t,not-hex\n')).toThrow(/no union/);
  });

  it('names its scratch database for the run', () => {
    expect(nationScratchName('2026-12-05T01:02:03Z-abc')).toBe(
      'pipeline_scratch_nus_2026_12_05t01_02_03z_abc',
    );
    expect(() => nationScratchName('x'.repeat(60))).toThrow();
  });

  it('the geometry row of a union keeps it as the lookup and simplifies it for display', async () => {
    const coords: MultiPolygonCoords = [[square(-100, 40, 2)], [square(-160, 20, 1)]];
    const row = await nationGeometryRow('nation:US', coords);
    expect(BGeometrySchema.parse(row)).toEqual(row);
    expect(row.lookup_wkb).toBe(
      lookupProducts({ geoid: 'x', namelsad: 'x', properties: {}, coords }).lookup_wkb,
    );
    expect(row.display_wkb).not.toBeNull();
    expect(row.outline_svg).toMatch(PATTERN);
    expect(row.label_point?.[0]).toBeGreaterThanOrEqual(-180);
  });
});

const ACS_META = {
  source_url: 'https://example.test/fixture/acs.dat',
  quote: 'GEO_ID 0400000US99: B01001',
  confidence: 'medium' as const,
  checked_at: '2026-11-01T00:00:00.000Z',
  population_source: 'acs5' as const,
  population_year: 2024,
};

/** `count` state rows of `value`, the last one checked latest. */
function parts(count: number, value: number | null, meta = ACS_META): PopulationPart[] {
  return Array.from({ length: count }, (_, i) => ({
    value,
    meta: { ...meta, checked_at: i === count - 1 ? '2026-11-30T00:00:00.000Z' : meta.checked_at },
  }));
}

describe("the nation's rows", () => {
  it('the population is the sum of the 51 state rows with their shared source', () => {
    const sum = nationPopulation(parts(51, 1000));
    expect(sum.value).toBe(51_000);
    expect(sum.meta).toMatchObject({
      source_url: ACS_META.source_url,
      confidence: 'medium',
      population_source: 'acs5',
      population_year: 2024,
      checked_at: '2026-11-30T00:00:00.000Z',
    });
  });

  it('block sums of different state files add their blocks under the redistricting directory', () => {
    const blockParts: PopulationPart[] = Array.from({ length: 51 }, (_, i) => ({
      value: 10,
      meta: {
        source_url: `https://example.test/fixture/pl/${String(i)}.zip`,
        quote: 'blocks covered: 3',
        confidence: 'medium',
        checked_at: '2026-11-01T00:00:00.000Z',
        population_source: 'pl94171-block-sum',
        population_year: 2020,
      },
    }));
    const sum = nationPopulation(blockParts);
    expect(sum.value).toBe(510);
    expect(sum.meta?.quote).toBe('blocks covered: 153');
    expect(sum.meta?.population_source).toBe('pl94171-block-sum');
    expect(sum.meta?.source_url).toMatch(/^https:\/\/www2\.census\.gov\//);
  });

  it('a missing or null state leaves the population not known', () => {
    expect(nationPopulation(parts(50, 1000))).toEqual({ value: null, meta: null });
    expect(nationPopulation([...parts(50, 1000), { value: null, meta: undefined }])).toEqual({
      value: null,
      meta: null,
    });
  });

  it('rows of different sources keep the sum with no proof', () => {
    const mixed = [
      ...parts(50, 1000),
      { value: 5, meta: { ...ACS_META, population_source: 'pl94171-block-sum' as const } },
    ];
    expect(nationPopulation(mixed)).toEqual({ value: 50_005, meta: null });
  });

  it('the nation and its district', async () => {
    const coords: MultiPolygonCoords = [[square(-100, 40, 2)]];
    const geometry = await nationGeometryRow('nation:US', coords);
    const { jurisdiction, district } = nationRows(geometry, {
      jurisdictions: parts(51, 1000),
      population: parts(51, 1000),
      population18: parts(51, 800),
    });
    expect(jurisdiction).toMatchObject({
      source_key: 'nation:US',
      kind: 'nation',
      name: 'United States',
      state: 'US',
      census_id: null,
      parent_key: null,
      timezone: null,
      population: 51_000,
      label_lng: geometry.label_point?.[0],
    });
    expect(district).toMatchObject({
      source_key: 'nation:US',
      jurisdiction_key: 'nation:US',
      level: 'federal',
      geometry_quality: 'exact',
      geom_hash: geometry.geom_hash,
      population: 51_000,
      population_18: 40_800,
    });
    expect(Object.keys(district.field_meta).sort()).toEqual(['population', 'population_18']);
  });
});

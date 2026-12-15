// PIPE-registry-boundaries end to end on the pipeline's scratch PostGIS server (PIPELINE_SCRATCH_URL
// when set): a made-up layer of three districts in the fixture state ZZ, served in two pages, is
// matched to the listing's units with the county test in a scratch database this file names from
// testRunId(), and the matched districts' block sums run through the real block-sums.sql.
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { BDistrictSchema, createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { RegistryBoundary, RegistryEntry } from '../../lib/data-files.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { createRunContext } from '../../lib/runner.ts';
import { scratchServerUrl } from '../../lib/scratch-db.ts';
import { geomHash, multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { scriptedFetcher } from '../../sources/dataset.fixtures.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { testRunId, testScratchUrl } from '../../testing/setup.ts';
import { runBlockSums } from './block-sums.ts';
import { NOTCH_RING, SPLIT_PARTS } from './geometry.fixtures.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { blockSumPopulation } from './population.ts';
import {
  arcgisPageUrl,
  layerFeatures,
  registryDistrictRow,
  registryDistricts,
  registryReportKey,
  registryScratchName,
} from './registry-boundaries.ts';
import type { RegistryUnit } from './registry-boundaries.ts';
import { multiPolygonFromWkbHex } from './zip-centroids.ts';

const FIXTURE = join(
  import.meta.dirname,
  '__fixtures__',
  'registry-boundaries',
  'zz-fixture-districts.geojson',
);

function env(runId: string): PipelineEnv {
  return Object.freeze({
    DATA_BUCKET: 'fixture',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture',
    DATA_SECRET_ACCESS_KEY: 'fixture',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'error',
    PIPELINE_RUN_ID: runId,
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: testScratchUrl(),
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
  });
}

const BOUNDARY: RegistryBoundary = {
  url: 'https://gis.example.gov/arcgis/rest/services/Districts/FeatureServer/0',
  format: 'geojson',
  name_field: 'NAME',
  id_field: 'ID',
  type_field: 'KIND',
  type_values: ['6'],
  licence_text: 'Published by the Fixture State Agency.',
  retrieved_on: '2026-11-26',
};

/** A made-up registry row of the fixture state. */
const ENTRY: RegistryEntry = {
  state: 'ZZ',
  name: 'Fixture Special Districts',
  url: 'https://gis.example.gov/districts',
  publisher: 'Fixture State Agency',
  licence_text: 'Published by the Fixture State Agency.',
  retrieved_on: '2026-11-26',
  provides: ['boundaries', 'district_list'],
  boundary: BOUNDARY,
};

function box(x0: number, y0: number, x1: number, y1: number): MultiPolygonCoords {
  return [
    [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  ];
}

/** Two made-up counties side by side, and land covering both. */
const COUNTIES = new Map<string, MultiPolygonCoords>([
  ['99001', box(0, 0, 1, 1)],
  ['99003', box(1, 0, 2, 1)],
]);
const MASK = box(-1, -1, 3, 2);

function unit(pid6: string, name: string, countyGeoid: string): RegistryUnit {
  return {
    pid6,
    name,
    countyGeoid,
    districtKey: `county_approx:census:${pid6}`,
    jurisdictionKey: `census:${pid6}`,
  };
}

/** The made-up listing's special districts: the fire district's unit is in the other county. */
const UNITS: RegistryUnit[] = [
  unit('990001', 'Fixture Metropolitan District No. 3', '99001'),
  unit('990002', 'Fixture Water District', '99001'),
  unit('990003', 'Fixture Fire Protection District No. 2', '99001'),
  unit('990004', 'Fixture Cemetery District', '99003'),
];

function databaseCount(server: string, name: string): string {
  const result = spawnSync('psql', ['-X', '-At', '-d', server, '-v', `name=${name}`], {
    encoding: 'utf8',
    input: "select count(*) from pg_database where datname = :'name';\n",
  });
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

function bbox(coords: MultiPolygonCoords): [number, number, number, number] {
  const points = coords.flat(2);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

describe('registryDistricts', () => {
  it('a layer of three made-up districts gives two exact districts with geometry and one unmatched', async () => {
    const layer = JSON.parse(await readFile(FIXTURE, 'utf8')) as {
      type: string;
      features: object[];
    };
    // The layer in two pages, as an ArcGIS layer whose page holds two features answers.
    const pages: Record<string, string> = {
      [arcgisPageUrl(BOUNDARY, 0)]: JSON.stringify({
        type: 'FeatureCollection',
        properties: { exceededTransferLimit: true },
        features: layer.features.slice(0, 2),
      }),
      [arcgisPageUrl(BOUNDARY, 2)]: JSON.stringify({
        type: 'FeatureCollection',
        features: layer.features.slice(2),
      }),
    };
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, (url) => {
      const body = pages[url];
      return body === undefined
        ? undefined
        : { kind: 'body', contentType: 'application/geo+json', body };
    });
    const runId = testRunId();
    const ctx = createRunContext({
      env: env(runId),
      now: new Date('2026-11-26T12:00:00.000Z'),
      bucket,
      fetcher,
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
    });

    const result = await registryDistricts(ctx, 'ZZ', [ENTRY], UNITS, {
      stateFips: '99',
      mask: MASK,
      counties: COUNTIES,
    });

    expect(fetcher.requests.map((request) => request.url)).toEqual([
      arcgisPageUrl(BOUNDARY, 0),
      arcgisPageUrl(BOUNDARY, 2),
    ]);
    expect(result.failures).toEqual([]);
    expect(result.counters).toEqual({
      registry_matched: 2,
      registry_unmatched: 1,
      registry_ambiguous: 0,
      registry_layer_failed: 0,
    });
    // Each matched unit keeps its district key and name; only the geometry is new.
    expect(result.districts.map((d) => [d.key, d.name, d.publisher])).toEqual([
      [
        'county_approx:census:990001',
        'Fixture Metropolitan District No. 3',
        'Fixture State Agency',
      ],
      ['county_approx:census:990002', 'Fixture Water District', 'Fixture State Agency'],
    ]);
    const [metro, water] = result.districts;
    if (metro === undefined || water === undefined) throw new Error('two districts expected');
    for (const district of result.districts) {
      const row = district.geometry;
      expect(row.source_key).toBe(district.key);
      expect(row.lookup_wkb).toBe(district.lookupWkbHex);
      expect(row.geom_hash).toBe(geomHash(Buffer.from(district.lookupWkbHex, 'hex')));
      expect(row.display_wkb).not.toBeNull();
      expect(row.outline_svg).toMatch(/^M[0-9 LZ]+Z$/);
      expect(row.label_point).not.toBeNull();
    }
    // The two districts overlap, and each keeps its whole published shape.
    expect(bbox(multiPolygonFromWkbHex(metro.lookupWkbHex))).toEqual([0.1, 0.1, 0.4, 0.4]);
    expect(bbox(multiPolygonFromWkbHex(water.lookupWkbHex))).toEqual([0.3, 0.3, 0.8, 0.8]);

    const report = gunzipSync((await bucket.getBytes(registryReportKey('ZZ'))) ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(report).toEqual([
      {
        state: 'ZZ',
        layer: 'Fixture Special Districts',
        feature_id: 'ZZ-3',
        name: 'Fixture Fire Protection District II',
        reason: 'registry_unmatched',
        detail: 'other_county',
      },
    ]);
    const server = scratchServerUrl(ctx.env);
    expect(databaseCount(server, registryScratchName('ZZ', ctx.runId))).toBe('0');

    // Population by block sums over the districts' lookup geometry.
    const blocks = [
      { geoid: '990010001001000', p1: 10, p3: 8, lng: 0.2, lat: 0.2 },
      { geoid: '990010001001001', p1: 20, p3: 15, lng: 0.35, lat: 0.35 },
      { geoid: '990010001001002', p1: 40, p3: 30, lng: 0.6, lat: 0.6 },
      { geoid: '990030001001000', p1: 80, p3: 60, lng: 1.4, lat: 0.4 },
    ];
    const blocksKey = 'datasets/pl94171/2020/blocks-ZZ.ndjson.gz';
    await bucket.putBytes(blocksKey, encodeNdjsonGz(blocks), 'application/gzip');
    const sums = await runBlockSums(
      {
        runId,
        blocksKey,
        districts: result.districts.map((d) => ({ key: d.key, lookupWkbHex: d.lookupWkbHex })),
      },
      ctx,
    );
    expect(sums.invalid).toEqual([]);
    const rows = result.districts.map((district) => {
      const sum = sums.sums.get(district.key) ?? { p1: 0, p3: 0, blocks: 0 };
      return registryDistrictRow(
        district,
        blockSumPopulation(sum, 'https://www2.census.gov/fixture/pl94171', ctx.now.toISOString()),
      );
    });
    expect(rows.map((row) => BDistrictSchema.parse(row))).toHaveLength(2);
    expect(
      rows.map((row) => [
        row.source_key,
        row.geometry_quality,
        row.level,
        row.population,
        row.population_18,
      ]),
    ).toEqual([
      ['county_approx:census:990001', 'exact', 'special', 30, 23],
      ['county_approx:census:990002', 'exact', 'special', 60, 45],
    ]);
    expect(rows[0]?.field_meta['population']?.population_source).toBe('pl94171-block-sum');
  });

  it('a layer whose notch and parts lie closer than the rounding step is read as shapes PostGIS finds valid', async () => {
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
    const read = await layerFeatures(raw, BOUNDARY, 'Fixture Special Districts', 'l0');
    expect(read.problems).toEqual([]);
    expect(read.features).toHaveLength(2);
    const bucket = createMemoryBucket();
    const runId = testRunId();
    const ctx = createRunContext({
      env: env(runId),
      now: new Date('2026-11-26T12:00:00.000Z'),
      bucket,
      fetcher: scriptedFetcher(bucket, () => undefined),
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
    });
    const blocksKey = 'datasets/pl94171/2020/blocks-ZZ.ndjson.gz';
    await bucket.putBytes(
      blocksKey,
      encodeNdjsonGz([
        { geoid: '990010001001000', p1: 6, p3: 4, lng: -0.65, lat: 0.27 },
        { geoid: '990010001001001', p1: 3, p3: 2, lng: -0.62, lat: 0.55 },
      ]),
      'application/gzip',
    );
    const sums = await runBlockSums(
      {
        runId,
        blocksKey,
        districts: read.features.map((feature) => ({
          key: feature.rid,
          lookupWkbHex: toHex(multiPolygonToWkb(feature.coords)),
        })),
      },
      ctx,
    );
    // geometry_valid's test: no district is invalid, and each holds its block.
    expect(sums.invalid).toEqual([]);
    expect([...sums.sums].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual([
      ['l0f0', { p1: 6, p3: 4, blocks: 1 }],
      ['l0f1', { p1: 3, p3: 2, blocks: 1 }],
    ]);
  });
});

// The voting district layer end to end on the pipeline's scratch PostGIS server (PIPELINE_SCRATCH_URL
// when set): the made-up VTD20 and block assignment zips of the fixture state ZZ are read, their
// districts pass BDistrictSchema, PIPE-geometry gives each an exact geometry row, and the block
// assignment join gives the same populations as the block sums of the districts' own shapes.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BDistrictSchema, BGeometrySchema, createLogger } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { createRunContext } from '../../lib/runner.ts';
import {
  FIXTURE_BLOCKS,
  bafZipBytes,
  vtdZipBytes,
  writeFixture,
} from '../../sources/__fixtures__/tiger-vtd/zz-vtd-zips.ts';
import { scriptedFetcher } from '../../sources/dataset.fixtures.ts';
import { readVtd, readVtdBlockAssignment } from '../../sources/tiger-vtd.ts';
import type { VtdFeature } from '../../sources/tiger-vtd.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { testRunId, testScratchUrl } from '../../testing/setup.ts';
import { runBlockSums } from './block-sums.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import { vtdDistricts, vtdGeometryRows } from './vtd.ts';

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

/** Land covering both made-up counties. */
const MASK: MultiPolygonCoords = [
  [
    [
      [-1, -1],
      [3, -1],
      [3, 3],
      [-1, 3],
      [-1, -1],
    ],
  ],
];

const temps: string[] = [];

afterEach(async () => {
  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('the voting district layer', () => {
  it('gives exact districts that pass the schema, an exact geometry row each, and block-sum populations', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vtd-int-'));
    temps.push(dir);
    const vtdPath = await writeFixture(dir, 'tl_2020_99_vtd20.zip', await vtdZipBytes());
    const bafPath = await writeFixture(dir, 'BlockAssign_ST99_ZZ.zip', await bafZipBytes());
    const vtds: VtdFeature[] = [];
    for await (const feature of readVtd(vtdPath)) vtds.push(feature);
    const assignment = await readVtdBlockAssignment(bafPath);

    const runId = testRunId();
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: env(runId),
      now: new Date('2026-12-15T12:00:00.000Z'),
      bucket,
      fetcher: scriptedFetcher(bucket, () => undefined),
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
    });
    const result = await vtdDistricts(ctx, 'ZZ', {
      vtds,
      assignment,
      blocks: FIXTURE_BLOCKS,
      plFileUrl: 'https://www2.census.gov/fixture/pl94171/zz2020.pl.zip',
    });
    expect(result.invalid).toEqual([]);
    expect(result.counters).toEqual({
      'vtd:actual': 3,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 0,
      'vtd:invalid_code_blocks': 0,
      'vtd:counties_with_invalid_codes': 0,
    });
    for (const row of result.districts) {
      expect(BDistrictSchema.parse(row)).toEqual(row);
    }
    expect(
      result.districts.map((row) => [
        row.source_key,
        row.name,
        row.jurisdiction_key,
        row.level,
        row.geometry_quality,
        row.population,
        row.population_18,
      ]),
    ).toEqual([
      [
        'tiger:vtd:99001000001',
        'Precinct Fixture North (2020 map)',
        'state:ZZ',
        'special',
        'exact',
        30,
        23,
      ],
      [
        'tiger:vtd:99001000002',
        'Precinct Fixture 1 (2020 map)',
        'state:ZZ',
        'special',
        'exact',
        40,
        30,
      ],
      [
        'tiger:vtd:99003000001',
        'Precinct Fixture 1 (2020 map)',
        'state:ZZ',
        'special',
        'exact',
        80,
        60,
      ],
    ]);

    // PIPE-geometry steps 3 to 8: one exact row per district, with both WKB values and its hash.
    const geometry = await vtdGeometryRows(result.geometryInputs, { stateFips: '99', mask: MASK });
    expect(geometry.checks).toEqual([
      { name: 'geometry_valid', passed: true, detail: '3 wanted features valid' },
    ]);
    expect(geometry.droppedOutlines).toEqual([]);
    expect(geometry.unclippedDisplay).toEqual([]);
    expect([...geometry.rows.keys()]).toEqual(result.districts.map((row) => row.source_key));
    for (const district of result.districts) {
      const row = geometry.rows.get(district.source_key);
      expect(row).toBeDefined();
      expect(BGeometrySchema.parse(row)).toEqual(row);
      expect(row?.geom_hash).toBe(district.geom_hash);
      expect(row?.lookup_wkb).not.toBeNull();
      expect(row?.display_wkb).not.toBeNull();
      expect(row?.outline_svg).toMatch(/^M/);
      expect(row?.label_point).not.toBeNull();
    }
    const [north] = result.districts;
    const label = geometry.rows.get(north?.source_key ?? '')?.label_point ?? [NaN, NaN];
    expect(label[0]).toBeGreaterThan(0);
    expect(label[0]).toBeLessThan(1);
    expect(label[1]).toBeGreaterThan(0);
    expect(label[1]).toBeLessThan(1);

    // The same populations from the districts' shapes in PostGIS, which also finds each valid.
    const blocksKey = 'datasets/pl94171/2020/blocks-ZZ.ndjson.gz';
    await bucket.putBytes(blocksKey, encodeNdjsonGz([...FIXTURE_BLOCKS]), 'application/gzip');
    const sums = await runBlockSums(
      {
        runId,
        blocksKey,
        districts: result.geometryInputs.map((input) => ({
          key: input.key,
          lookupWkbHex: input.lookupWkbHex,
        })),
      },
      ctx,
    );
    expect(sums.invalid).toEqual([]);
    for (const district of result.districts) {
      const sum = sums.sums.get(district.source_key);
      expect([sum?.p1, sum?.p3]).toEqual([district.population, district.population_18]);
    }
  });
});

// The VEST comparison's SQL on the pipeline's scratch PostGIS server (PIPELINE_SCRATCH_URL when
// set), with invented ZZ squares in degrees: one district equal to its precinct, one split in two,
// one shifted by a tenth of its width, one meeting no precinct, and one tall district far north,
// where shares measured in degrees would be wrong. The databases are named from testRunId().
import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { createRunContext } from '../../lib/runner.ts';
import { SCRATCH_SERVER_URL, withScratchDb } from '../../lib/scratch-db.ts';
import { multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { scriptedFetcher } from '../../sources/dataset.fixtures.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { testRunId, testScratchUrl } from '../../testing/setup.ts';
import { DifferRowSchema, compareStateWithVest, compareVtdWithVest } from './vtd-compare.ts';
import type { VestShape, VtdShape } from './vtd-compare.ts';

const LOG = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
const OPTS = { server: testScratchUrl() ?? SCRATCH_SERVER_URL, log: LOG };

/** A box from (x0, y0) to (x1, y1) in degrees as hex WKB. */
function box(x0: number, y0: number, x1: number, y1: number): string {
  return toHex(
    multiPolygonToWkb([
      [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ],
      ],
    ]),
  );
}

const VTDS: readonly VtdShape[] = [
  { geoid20: '99001000001', wkbHex: box(-100, 40, -99.9, 40.1) },
  { geoid20: '99001000002', wkbHex: box(-99, 40, -98.9, 40.1) },
  { geoid20: '99001000003', wkbHex: box(-98, 40, -97.9, 40.1) },
  { geoid20: '99001000004', wkbHex: box(-96, 40, -95.9, 40.1) },
  { geoid20: '99002000001', wkbHex: box(-150, 60, -149, 62) },
];

const VEST: readonly VestShape[] = [
  // Equal to the first district.
  { pid: 'p000001', wkbHex: box(-100, 40, -99.9, 40.1) },
  // The second district split in two, 60% and 40% of its width.
  { pid: 'p000002', wkbHex: box(-99, 40, -98.94, 40.1) },
  { pid: 'p000003', wkbHex: box(-98.94, 40, -98.9, 40.1) },
  // The third district shifted east by a tenth of its width.
  { pid: 'p000004', wkbHex: box(-97.99, 40, -97.89, 40.1) },
  // Far from every district, and a precinct with no shape.
  { pid: 'p000005', wkbHex: box(-90, 30, -89.9, 30.1) },
  { pid: 'p000006', wkbHex: '' },
  // The tall district's two halves by latitude: equal in degrees, not in area.
  { pid: 'p000007', wkbHex: box(-150, 60, -149, 61) },
  { pid: 'p000008', wkbHex: box(-150, 61, -149, 62) },
];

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

describe('compareVtdWithVest', () => {
  it('agrees on an identical shape and lists a split, a shift and a district with no precinct', async () => {
    const result = await withScratchDb(
      'results',
      'ZZ',
      testRunId(),
      (db) => compareVtdWithVest(db, VTDS, VEST),
      OPTS,
    );
    expect(result.agree).toBe(1);
    expect(result.differ).toBe(4);
    expect(result.rows.map((row) => row.geoid20)).toEqual([
      '99001000002',
      '99001000003',
      '99001000004',
      '99002000001',
    ]);
    for (const row of result.rows) expect(DifferRowSchema.safeParse(row).success).toBe(true);
    const [split, shifted, alone, tall] = result.rows;
    expect(split).toEqual({
      geoid20: '99001000002',
      vest_ids: ['p000002', 'p000003'],
      shares: [
        { vtd: 0.6, vest: 1 },
        { vtd: 0.4, vest: 1 },
      ],
    });
    expect(shifted).toEqual({
      geoid20: '99001000003',
      vest_ids: ['p000004'],
      shares: [{ vtd: 0.9, vest: 0.9 }],
    });
    expect(alone).toEqual({ geoid20: '99001000004', vest_ids: [], shares: [] });
    // Measured in an equal-area projection, the southern half is the larger (about 50.8%); in
    // degrees the two would be equal.
    expect(tall?.vest_ids).toEqual(['p000007', 'p000008']);
    const [south, north] = tall?.shares ?? [];
    expect(south?.vtd).toBeGreaterThan(0.505);
    expect(south?.vtd).toBeLessThan(0.51);
    expect(north?.vtd).toBeGreaterThan(0.49);
    expect(north?.vtd).toBeLessThan(0.495);
    expect(south?.vest).toBe(1);
    expect(north?.vest).toBe(1);
  });
});

function vestRun(runId: string) {
  const bucket = createMemoryBucket();
  const ctx = createRunContext({
    env: env(runId),
    now: new Date('2026-12-15T00:00:00.000Z'),
    bucket,
    fetcher: scriptedFetcher(bucket, () => undefined),
    log: LOG,
  });
  return { bucket, ctx };
}

const LOAD_VEST = {
  loadVest: () =>
    Promise.resolve({
      status: 'ok' as const,
      precincts: VEST.map((shape) => ({ ...shape, dem: 0, rep: 0 })),
      totals: { dem: 0, rep: 0 },
      edition: '2021-01-01',
    }),
};

describe('compareStateWithVest', () => {
  it("a hand run's run id names a scratch database within the limit", async () => {
    // A run on the owner's machine has the run id `local-` and a 36-character id.
    const { ctx } = vestRun(`local-${randomUUID()}`);
    const result = await compareStateWithVest(ctx, 'ZZ', VTDS, LOAD_VEST);
    expect(result.status).toBe('compared');
  });

  it('compares in its own scratch database and writes the counted report', async () => {
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: env(testRunId()),
      now: new Date('2026-12-15T00:00:00.000Z'),
      bucket,
      fetcher: scriptedFetcher(bucket, () => undefined),
      log: LOG,
    });
    const result = await compareStateWithVest(ctx, 'ZZ', VTDS, {
      loadVest: () =>
        Promise.resolve({
          status: 'ok',
          precincts: VEST.map((shape) => ({ ...shape, dem: 0, rep: 0 })),
          totals: { dem: 0, rep: 0 },
          edition: '2021-01-01',
        }),
    });
    expect(result).toEqual({
      status: 'compared',
      counters: { 'vtd:vest_agree': 1, 'vtd:vest_differ': 4 },
      report: { key: 'reports/precincts/ZZ.ndjson.gz', rows: 4 },
      edition: '2021-01-01',
    });
    const bytes = await bucket.getBytes('reports/precincts/ZZ.ndjson.gz');
    const lines = gunzipSync(bytes ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => DifferRowSchema.parse(JSON.parse(line)));
    expect(lines.map((row) => row.geoid20)).toEqual([
      '99001000002',
      '99001000003',
      '99001000004',
      '99002000001',
    ]);
  });
});

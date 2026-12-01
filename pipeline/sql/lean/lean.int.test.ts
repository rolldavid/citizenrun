// The real blocks.sql and districts.sql through withScratchDb on the scratch PostGIS server, as
// stage 11 runs them, on the hand-made ZZ fixture of lean.fixtures.ts. Each case names its database
// from testRunId() and the last case checks only those names.
import { spawnSync } from 'node:child_process';
import { combineLean, createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SCRATCH_SERVER_URL, scratchName, withScratchDb } from '../../lib/scratch-db.ts';
import type { VestPrecinct } from '../../sources/vest.ts';
import type { BlockInput } from '../../stages/s11-lean-inputs.ts';
import { runBlocksSql, runDistrictsSql } from '../../stages/s11-lean-sql.ts';
import type { BlockRow, DistrictSums, LeanTotals, SqlDistrict } from '../../stages/s11-lean-sql.ts';
import { stateTotalsCheck } from '../../stages/s11-lean.ts';
import { testRunId, testScratchUrl } from '../../testing/setup.ts';
import {
  FIXTURE_BLOCKS,
  FIXTURE_DISTRICTS,
  FIXTURE_EMPTY_BLOCK,
  FIXTURE_MARGINS,
  FIXTURE_PRECINCTS,
  FIXTURE_PRECINCT_PX,
  FIXTURE_PRECINCT_PZ,
  square,
} from './lean.fixtures.ts';

const SERVER = testScratchUrl() ?? SCRATCH_SERVER_URL;
const OPTS = {
  server: SERVER,
  log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
};
const used: string[] = [];

/** blocks.sql, then districts.sql on its block table, each in a scratch database as the stage runs them. */
async function rollUp(
  precincts: readonly VestPrecinct[],
  blocks: readonly BlockInput[],
  districts: readonly SqlDistrict[],
): Promise<{ totals: LeanTotals; blocks: BlockRow[]; districts: DistrictSums }> {
  const runId = testRunId();
  used.push(scratchName('lean', 'ZZ', runId));
  const built = await withScratchDb(
    'lean',
    'ZZ',
    runId,
    (db) => runBlocksSql(db, precincts, blocks),
    OPTS,
  );
  const summed = await withScratchDb(
    'lean',
    'ZZ',
    runId,
    (db) => runDistrictsSql(db, built.blocks, districts),
    OPTS,
  );
  return { ...built, districts: summed };
}

/** The district's lean as the stage computes an exact one: its sums and its counties' P1 shares. */
function leanOf(sums: DistrictSums, key: string): number | null {
  const district = sums.sums.get(key);
  const weights = sums.weights.get(key) ?? [];
  const total = weights.reduce((sum, row) => sum + row.p1, 0);
  if (district === undefined) throw new Error(`no sums for ${key}`);
  return combineLean(
    district.dem,
    district.rep,
    weights.map((row) => {
      const margins = FIXTURE_MARGINS.get(row.county);
      if (margins === undefined) throw new Error(`no margins for ${row.county}`);
      return { weight: row.p1 / total, margin2020: margins.m2020, margin2024: margins.m2024 };
    }),
  );
}

function blockOf(rows: readonly BlockRow[], geoid: string): BlockRow {
  const found = rows.find((row) => row.geoid === geoid);
  if (found === undefined) throw new Error(`no block ${geoid}`);
  return found;
}

describe('lean.sql', () => {
  it("the four-block fixture gives 05's rows L1 and L2", async () => {
    const { districts } = await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, FIXTURE_DISTRICTS);
    expect(districts.sums.get('tiger:sldu:99001')?.dem).toBeCloseTo(6000, 9);
    expect(districts.sums.get('tiger:sldu:99001')?.rep).toBeCloseTo(4000, 9);
    expect(districts.sums.get('tiger:sldu:99002')?.dem).toBeCloseTo(4500, 9);
    expect(districts.sums.get('tiger:sldu:99002')?.rep).toBeCloseTo(5500, 9);
    expect(districts.weights.get('tiger:sldu:99001')).toEqual([{ county: '99001', p1: 1000 }]);
    // Weights 99003 300 / 400 = 0.75 and 99005 100 / 400 = 0.25.
    expect(districts.weights.get('tiger:sldu:99002')).toEqual([
      { county: '99003', p1: 300 },
      { county: '99005', p1: 100 },
    ]);
    expect(leanOf(districts, 'tiger:sldu:99001')).toBe(17);
    expect(leanOf(districts, 'tiger:sldu:99002')).toBe(-12.75);
  });

  it('the state totals equal the precinct totals within half a vote', async () => {
    const { totals, blocks } = await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, FIXTURE_DISTRICTS);
    expect(totals.vestDem).toBe(10500);
    expect(totals.vestRep).toBe(9500);
    expect(Math.abs(totals.blockDem - 10500)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(totals.blockRep - 9500)).toBeLessThanOrEqual(0.5);
    expect(totals.spreadByCounty).toBe(0);
    expect(stateTotalsCheck(totals)).toEqual({
      name: 'lean_state_totals',
      passed: true,
      detail:
        'vest_dem=10500.0;vest_rep=9500.0;block_dem=10500.0;block_rep=9500.0;spread_by_county=0',
    });
    // The block table comes back in GEOID order.
    expect(blocks.map((row) => row.geoid)).toEqual(FIXTURE_BLOCKS.map((row) => row.geoid).sort());
    expect(blockOf(blocks, '990010001001001')).toMatchObject({
      county: '99001',
      p1: 1000,
      p3: 800,
    });
  });

  it('a block goes to the precinct with the largest overlap', async () => {
    // The second block overlaps PA by 0.2 and PB by 0.8: it takes PB's votes by its share of PB's P3.
    const { blocks } = await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, FIXTURE_DISTRICTS);
    const second = blockOf(blocks, '990030001001002');
    expect(second.dem).toBeCloseTo((4500 * 150) / 300, 9);
    expect(second.rep).toBeCloseTo((5500 * 150) / 300, 9);
    expect(blockOf(blocks, '990010001001001').dem).toBeCloseTo(6000, 9);
  });

  it('votes split by voting-age population, not area', async () => {
    // The third and fourth blocks have equal areas and P3 of 50 and 100.
    const { blocks } = await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, FIXTURE_DISTRICTS);
    expect(blockOf(blocks, '990030001001004').dem).toBeCloseTo(1500, 9);
    expect(blockOf(blocks, '990050001001003').dem).toBeCloseTo(750, 9);
  });

  it('a precinct with no voting-age population spreads its votes over its county', async () => {
    const districts: SqlDistrict[] = [
      FIXTURE_DISTRICTS[0] as SqlDistrict,
      { key: 'tiger:sldu:99002', method: 'point', code: '', wkbHex: square(1.1, 5) },
    ];
    const rolled = await rollUp(
      [...FIXTURE_PRECINCTS, FIXTURE_PRECINCT_PZ],
      [...FIXTURE_BLOCKS, FIXTURE_EMPTY_BLOCK],
      districts,
    );
    expect(rolled.totals.spreadByCounty).toBe(1);
    expect(stateTotalsCheck(rolled.totals).passed).toBe(true);
    expect(rolled.districts.sums.get('tiger:sldu:99002')?.dem).toBeCloseTo(4800, 9);
    expect(rolled.districts.sums.get('tiger:sldu:99002')?.rep).toBeCloseTo(5600, 9);
    // County 99003's P3 is 150 + 100 + 0: PZ's votes split 0.6 and 0.4.
    expect(blockOf(rolled.blocks, '990030001001002').dem).toBeCloseTo(2250 + 300 * 0.6, 9);
    expect(blockOf(rolled.blocks, '990030001001004').dem).toBeCloseTo(1500 + 300 * 0.4, 9);
    expect(blockOf(rolled.blocks, '990030001001005').dem).toBe(0);
  });

  it("the state check fails when a precinct's votes reach no block", async () => {
    const rolled = await rollUp(
      [...FIXTURE_PRECINCTS, FIXTURE_PRECINCT_PX],
      FIXTURE_BLOCKS,
      FIXTURE_DISTRICTS,
    );
    expect(rolled.totals.vestDem - rolled.totals.blockDem).toBeCloseTo(7, 9);
    expect(rolled.totals.vestRep - rolled.totals.blockRep).toBeCloseTo(3, 9);
    expect(stateTotalsCheck(rolled.totals)).toEqual({
      name: 'lean_state_totals',
      passed: false,
      detail:
        'vest_dem=10507.0;vest_rep=9503.0;block_dem=10500.0;block_rep=9500.0;spread_by_county=1',
    });
  });

  it('a county join and a state join need no geometry', async () => {
    const { districts } = await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, [
      { key: 'tiger:county:99003', method: 'county', code: '99003', wkbHex: '' },
      { key: 'tiger:state:99', method: 'state', code: '99', wkbHex: '' },
    ]);
    expect(districts.sums.get('tiger:county:99003')?.dem).toBeCloseTo(2250 + 1500, 9);
    expect(districts.sums.get('tiger:county:99003')?.rep).toBeCloseTo((5500 * 250) / 300, 9);
    expect(districts.weights.get('tiger:county:99003')).toEqual([{ county: '99003', p1: 300 }]);
    expect(districts.sums.get('tiger:state:99')?.dem).toBeCloseTo(10500, 9);
    expect(districts.weights.get('tiger:state:99')).toEqual([
      { county: '99001', p1: 1000 },
      { county: '99003', p1: 300 },
      { county: '99005', p1: 100 },
    ]);
  });

  it("the cases' scratch databases are dropped", async () => {
    // Its own roll-up first, so the check holds in any order; run last, it also covers the others'.
    await rollUp(FIXTURE_PRECINCTS, FIXTURE_BLOCKS, FIXTURE_DISTRICTS);
    expect(used.length).toBeGreaterThanOrEqual(1);
    const result = spawnSync('psql', ['-X', '-At', '-d', SERVER], {
      encoding: 'utf8',
      input: `select count(*) from pg_database where datname in (${used.map((name) => `'${name}'`).join(', ')});\n`,
    });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('0');
  });
});

// Stage 11 on in-memory inputs: the fixture state ZZ, its sources replaced, and a scratch database
// that answers with the block table and district sums the two SQL files give for the fixture of
// lean.fixtures.ts (lean.int.test.ts runs the SQL itself).
import { combineLean } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../extract/queue.fixtures.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import type { ScratchDb, withScratchDb } from '../lib/scratch-db.ts';
import { bucketKeys } from '../lib/bucket.ts';
import {
  FIXTURE_BLOCKS,
  FIXTURE_MARGINS,
  FIXTURE_PRECINCTS,
  square,
} from '../sql/lean/lean.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from '../sources/dataset.ts';
import type { CountyMarginsResult, Margins } from '../sources/medsl-county.ts';
import type { VestState } from '../sources/vest.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { countyBasisLean, viaCounties } from './s11-lean-county.ts';
import type { LeanDistrict } from './s11-lean-inputs.ts';
import {
  BLOCK_CACHE_MAX_AGE_DAYS,
  CoverageRowSchema,
  LEAN_BASIS_COUNTY,
  LEAN_BASIS_EXACT,
  blockCacheKey,
  blockCacheMetaKey,
  countyValue,
  makeS11Lean,
} from './s11-lean.ts';
import type { LeanSources } from './s11-lean.ts';

const NOW = new Date('2026-11-29T12:00:00.000Z');
const VEST_URL = 'https://doi.org/10.7910/DVN/K7760H';
const COUNTY_URL = 'https://doi.org/10.7910/DVN/VOQCHQ';
const VEST_EDITION = '2026-10-03';
const COUNTY_EDITION = '2026-02-25';

const PLACE = 'tiger:place:9900100';
const DISTRICTS: readonly LeanDistrict[] = [
  { key: 'tiger:state:99', quality: 'exact', lookupWkbHex: square(0, 4), via: [] },
  { key: 'tiger:sldu:99001', quality: 'exact', lookupWkbHex: square(0, 1.1), via: [] },
  { key: 'tiger:sldu:99002', quality: 'exact', lookupWkbHex: square(1.1, 4), via: [] },
  { key: PLACE, quality: 'exact', lookupWkbHex: square(1.1, 4), via: [] },
  {
    key: 'parent_fallback:fixture:1',
    quality: 'parent_fallback',
    lookupWkbHex: null,
    via: [PLACE],
  },
  {
    key: 'county_approx:fixture:2',
    quality: 'county_approx',
    lookupWkbHex: null,
    via: ['tiger:county:99001', 'tiger:county:99005'],
  },
  // A county of another state whose block table is not cached.
  {
    key: 'county_approx:fixture:3',
    quality: 'county_approx',
    lookupWkbHex: null,
    via: ['tiger:county:37063'],
  },
];

/** The block table blocks.sql gives for the fixture (lean.int.test.ts checks these numbers). */
const BLOCKS_OUTPUT = [
  'TOTALS,10500,9500,10500,9500,0',
  'BLOCK,990010001001001,1000,800,99001,6000,4000,-99.995,40.005',
  'BLOCK,990030001001002,200,150,99003,2250,2750,-99.985,40.005',
  `BLOCK,990030001001004,100,100,99003,1500,${String((5500 * 100) / 300)},-99.965,40.005`,
  `BLOCK,990050001001003,100,50,99005,750,${String((5500 * 50) / 300)},-99.975,40.005`,
].join('\n');

/** What districts.sql gives for each fixture district. */
const DISTRICT_ROWS: Readonly<Record<string, readonly string[]>> = {
  [PLACE]: [
    `DISTRICT,${PLACE},4500,5500`,
    `WEIGHT,${PLACE},99003,300`,
    `WEIGHT,${PLACE},99005,100`,
  ],
  'tiger:sldu:99001': ['DISTRICT,tiger:sldu:99001,6000,4000', 'WEIGHT,tiger:sldu:99001,99001,1000'],
  'tiger:sldu:99002': [
    'DISTRICT,tiger:sldu:99002,4500,5500',
    'WEIGHT,tiger:sldu:99002,99003,300',
    'WEIGHT,tiger:sldu:99002,99005,100',
  ],
  'tiger:state:99': [
    'DISTRICT,tiger:state:99,10500,9500',
    'WEIGHT,tiger:state:99,99001,1000',
    'WEIGHT,tiger:state:99,99003,300',
    'WEIGHT,tiger:state:99,99005,100',
  ],
};

async function text(input: NodeJS.ReadableStream | null): Promise<string> {
  if (input === null) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of input as AsyncIterable<Buffer | string>) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type World = {
  sqlRuns: { file: string; districts: string[] }[];
  blockLoads: number;
  blocksOutput: string;
};

/** A scratch database that answers each SQL file from the fixture's numbers. */
function fakeScratch(world: World): typeof withScratchDb {
  return async <T>(
    _purpose: string,
    _state: string,
    _runId: string,
    fn: (db: ScratchDb) => Promise<T>,
  ): Promise<T> =>
    fn({
      name: 'pipeline_scratch_lzz_fixture',
      async run(file, input) {
        const body = await text(input);
        if (file.endsWith('blocks.sql')) {
          world.sqlRuns.push({ file: 'blocks.sql', districts: [] });
          return `${world.blocksOutput}\n`;
        }
        // The districts block is the second block of the input.
        const districts = (body.split('\\.\n')[1] ?? '')
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => /^"([^"]*)"/.exec(line)?.[1] ?? '');
        world.sqlRuns.push({ file: 'districts.sql', districts });
        return `${districts.flatMap((key) => DISTRICT_ROWS[key] ?? []).join('\n')}\n`;
      },
    });
}

async function seedRecord(ctx: RunContext, dataset: string, edition: string): Promise<void> {
  await ctx.bucket.putJson(
    bucketKeys.dataset(dataset, edition, EDITION_RECORD_FILE),
    {
      dataset,
      edition,
      downloaded_on: '2026-11-29',
      source_url: dataset === 'vest' ? VEST_URL : COUNTY_URL,
      seeded: false,
      files: [],
    },
    EditionRecordSchema,
  );
  await readEditionRecord(ctx, dataset, edition);
}

function margins(byCounty: ReadonlyMap<string, Margins> = FIXTURE_MARGINS): CountyMarginsResult {
  return {
    status: 'ok',
    margins: { byCounty, byState: new Map([['ZZ', { m2020: 0.2, m2024: 0.1 }]]), skipped: 0 },
    edition: COUNTY_EDITION,
  };
}

function sources(
  world: World,
  over: { vest?: VestState; county?: CountyMarginsResult; vestEdition?: string } = {},
): Partial<LeanSources> {
  return {
    loadLeanDistricts: () =>
      Promise.resolve({ districts: DISTRICTS, geometryVersion: '20261128T013452Z-geometry' }),
    async loadCountyMargins(ctx) {
      const result = over.county ?? margins();
      if (result.status === 'ok') await seedRecord(ctx, 'medsl-county-president', result.edition);
      return result;
    },
    async loadVestState(ctx) {
      const edition = over.vestEdition ?? VEST_EDITION;
      const result: VestState = over.vest ?? {
        status: 'ok',
        precincts: FIXTURE_PRECINCTS,
        totals: { dem: 10500, rep: 9500 },
        edition,
      };
      if (result.status === 'ok') await seedRecord(ctx, 'vest', result.edition);
      return result;
    },
    loadBlocks() {
      world.blockLoads += 1;
      return Promise.resolve({
        blocks: FIXTURE_BLOCKS,
        tigerEdition: '2026',
        plEdition: '2020',
        unjoined: 2,
      });
    },
  };
}

function newWorld(): World {
  return { sqlRuns: [], blockLoads: 0, blocksOutput: BLOCKS_OUTPUT };
}

async function run(
  bucket: MemoryBucket,
  world: World,
  over: Parameters<typeof sources>[1] = {},
  ctxOver: { now?: Date; runId?: string } = {},
) {
  const ctx = fixtureContext(bucket, { now: ctxOver.now ?? NOW, runId: ctxOver.runId ?? 'run-1' });
  const module = makeS11Lean({ withScratchDb: fakeScratch(world), sources: sources(world, over) });
  return runStage(module, ctx, ['ZZ'], { dryRun: false });
}

async function facts(bucket: MemoryBucket): Promise<Fact[]> {
  const rows: Fact[] = [];
  for await (const row of readStageRows(bucket, 's11-lean', 'ZZ', 'facts', FactSchema)) {
    rows.push(row);
  }
  return rows;
}

async function coverage(bucket: MemoryBucket): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for await (const row of readStageRows(bucket, 's11-lean', 'ZZ', 'coverage', CoverageRowSchema)) {
    out[row.name] = row.value;
  }
  return out;
}

function leans(rows: readonly Fact[]): Record<string, unknown> {
  return Object.fromEntries(
    rows.filter((fact) => fact.field === 'lean').map((fact) => [fact.key, fact.value]),
  );
}

describe('countyValue', () => {
  it('countyValue weights by 2020 population and rounds to two decimals', () => {
    // (0.30 + 0.22) / 2 x 100 = 26 and (-0.10 - 0.08) / 2 x 100 = -9: (300 x 26 + 100 x -9) / 400.
    expect(
      countyValue([
        { p1: 300, m2020: 0.3, m2024: 0.22 },
        { p1: 100, m2020: -0.1, m2024: -0.08 },
      ]),
    ).toBe(17.25);
    expect(countyValue([{ p1: 0, m2020: 0.3, m2024: 0.22 }])).toBeNull();
    expect(countyValue([])).toBeNull();
    // Half a hundredth rounds away from zero: (0.0025 + 0) / 2 x 100 = 0.125 gives 0.13.
    expect(countyValue([{ p1: 1, m2020: 0.0025, m2024: 0 }])).toBe(0.13);
    expect(countyValue([{ p1: 1, m2020: -0.0025, m2024: 0 }])).toBe(-0.13);
  });
});

describe('viaCounties', () => {
  const weights = new Map([
    [
      PLACE,
      [
        { county: '99003', p1: 300 },
        { county: '99005', p1: 100 },
      ],
    ],
  ]);
  const p1 = (county: string) =>
    ({ '99001': 1000, '99003': 300, '99005': 100 })[county] ??
    (county.startsWith('37') ? 'missing' : null);

  it("a parent_fallback district takes its via district's counties", () => {
    const found = viaCounties([PLACE], { countyP1: p1, weights });
    expect(found).toEqual({
      counties: [
        { county: '99003', p1: 300 },
        { county: '99005', p1: 100 },
      ],
    });
    if ('missing' in found) throw new Error('no counties');
    expect(countyBasisLean(found.counties, (county) => FIXTURE_MARGINS.get(county) ?? null)).toBe(
      17.25,
    );
  });

  it('a county_approx district takes its via counties', () => {
    // A county reached through two vias counts once.
    expect(
      viaCounties(['tiger:county:99001', 'tiger:county:99005', PLACE], { countyP1: p1, weights }),
    ).toEqual({
      counties: [
        { county: '99001', p1: 1000 },
        { county: '99005', p1: 100 },
        { county: '99003', p1: 300 },
      ],
    });
    expect(viaCounties(['tiger:county:37063'], { countyP1: p1, weights })).toEqual({
      missing: 'via_cache',
    });
    expect(viaCounties(['tiger:county:99009'], { countyP1: p1, weights })).toEqual({
      missing: 'via_unknown',
    });
    expect(viaCounties([], { countyP1: p1, weights })).toEqual({ missing: 'via_unknown' });
  });
});

describe('the stage', () => {
  it('an exact lean cites VEST and a county lean cites the MEDSL county dataset, both at Low', async () => {
    const bucket = createMemoryBucket();
    const world = newWorld();
    expect((await run(bucket, world)).exitCode).toBe(0);
    const rows = await facts(bucket);
    // The state: lean 2020 0.05 and swing (1000 x -0.06 + 300 x -0.08 + 100 x 0.02) / 1400.
    const stateLean = combineLean(10500, 9500, [
      { weight: 1000 / 1400, margin2020: 0.1, margin2024: 0.04 },
      { weight: 300 / 1400, margin2020: 0.3, margin2024: 0.22 },
      { weight: 100 / 1400, margin2020: -0.1, margin2024: -0.08 },
    ]);
    expect(stateLean).toBe(2.07);
    expect(leans(rows)).toEqual({
      'county_approx:fixture:2': 5.55,
      'parent_fallback:fixture:1': 17.25,
      [PLACE]: -12.75,
      'tiger:sldu:99001': 17,
      'tiger:sldu:99002': -12.75,
      'tiger:state:99': 2.07,
    });
    const exact = rows.filter((fact) => fact.key === 'tiger:sldu:99001');
    expect(exact.map((fact) => [fact.field, fact.value])).toEqual([
      ['lean', 17],
      ['lean_basis', LEAN_BASIS_EXACT],
    ]);
    const county = rows.filter((fact) => fact.key === 'county_approx:fixture:2');
    expect(county.map((fact) => [fact.field, fact.value])).toEqual([
      ['lean', 5.55],
      ['lean_basis', LEAN_BASIS_COUNTY],
    ]);
    for (const fact of rows) {
      expect(fact.table).toBe('districts');
      expect(fact.origin).toBe('s11-lean');
      expect(fact.evidence).toEqual({
        kind: 'estimate',
        value: fact.value,
        source_url: fact.key.startsWith('tiger:') ? VEST_URL : COUNTY_URL,
        quote: null,
        rule_citation: null,
        checked_at: NOW.toISOString(),
      });
    }
    // Sorted by key, then field.
    const keys = rows.map((fact) => `${fact.key}|${fact.field}`);
    expect(keys).toEqual([...keys].sort());
    expect(await coverage(bucket)).toEqual({
      blocks: 4,
      blocks_unjoined: 2,
      cache_reused: 0,
      county_basis: 2,
      exact_districts: 4,
      exact_with_lean: 4,
      lean_via_missing: 1,
      no_lean: 1,
      precincts: 2,
      precincts_spread_by_county: 0,
      statewide_swing: 0,
    });
    const meta = await readStageMeta(bucket, 's11-lean', 'ZZ');
    expect(Object.keys(meta?.datasets ?? {}).sort()).toEqual(['medsl-county-president', 'vest']);
    expect(meta?.checks.find((check) => check.name === 'lean_state_totals')?.passed).toBe(true);
  });

  it('a via county of another state without a cached table gives no fact and counts lean_via_missing', async () => {
    const bucket = createMemoryBucket();
    await run(bucket, newWorld());
    expect(leans(await facts(bucket))).not.toHaveProperty('county_approx:fixture:3');
    expect((await coverage(bucket)).lean_via_missing).toBe(1);
  });

  it('the statewide swing replaces county margins when one block county has none', async () => {
    const bucket = createMemoryBucket();
    const partial = new Map([...FIXTURE_MARGINS].filter(([county]) => county !== '99005'));
    await run(bucket, newWorld(), { county: margins(partial) });
    const rows = leans(await facts(bucket));
    // Every exact district takes ZZ's margins (0.2, 0.1): district 1 is 0.2 + (-0.1) / 2.
    expect(rows['tiger:sldu:99001']).toBe(15);
    expect(rows['tiger:sldu:99001']).toBe(
      combineLean(6000, 4000, [{ weight: 1, margin2020: 0.2, margin2024: 0.1 }]),
    );
    expect(rows['tiger:sldu:99002']).toBe(
      combineLean(4500, 5500, [{ weight: 1, margin2020: 0.2, margin2024: 0.1 }]),
    );
    expect((await coverage(bucket)).statewide_swing).toBe(1);
    const check = (await readStageMeta(bucket, 's11-lean', 'ZZ'))?.checks.find(
      (entry) => entry.name === 'lean_statewide_swing',
    );
    expect(check).toEqual({
      name: 'lean_statewide_swing',
      passed: false,
      detail: 'counties_without_margins=1',
    });
  });

  it('a missing VEST file leaves exact districts without lean and still writes county values', async () => {
    const bucket = createMemoryBucket();
    const world = newWorld();
    await run(bucket, world, {
      vest: { status: 'needs_seed', detail: 'not_the_file;file=zz_2020.zip' },
    });
    expect(leans(await facts(bucket))).toEqual({
      'county_approx:fixture:2': 5.55,
      'parent_fallback:fixture:1': 17.25,
    });
    // blocks.sql never ran; districts.sql ran for the exact via only.
    expect(world.sqlRuns).toEqual([{ file: 'districts.sql', districts: [PLACE] }]);
    const cover = await coverage(bucket);
    expect(cover.exact_with_lean).toBe(0);
    expect(cover.precincts).toBe(0);
    expect(bucket.keys().some((key) => key.startsWith('datasets/lean/'))).toBe(false);
    const check = (await readStageMeta(bucket, 's11-lean', 'ZZ'))?.checks.find(
      (entry) => entry.name === 'dataset:vest',
    );
    expect(check).toEqual({
      name: 'dataset:vest',
      passed: false,
      detail: 'needs_seed:not_the_file;file=zz_2020.zip',
    });
  });

  it('falls back to the stored block edition on a failed VEST fetch, passes without exact lean when none exists, and still blocks on bad columns or votes', async () => {
    const bucket = createMemoryBucket();
    await run(bucket, newWorld());
    const firstFacts = await facts(bucket);
    const before = await readStageMeta(bucket, 's11-lean', 'ZZ');

    // Stored block cache exists: VEST fetch failure falls back cleanly and keeps lean facts.
    const fallback = await run(
      bucket,
      newWorld(),
      { vest: { status: 'failed', detail: 'http_status;file=zz_2020.zip' } },
      { runId: 'run-2' },
    );
    expect(fallback.exitCode).toBe(0);
    expect(leans(await facts(bucket))).toEqual(leans(firstFacts));
    expect((await coverage(bucket)).cache_reused).toBe(1);
    const fallbackMeta = await readStageMeta(bucket, 's11-lean', 'ZZ');
    expect(fallbackMeta?.checks.find((c) => c.name === 'dataset:vest')).toMatchObject({
      passed: true,
      detail: expect.stringContaining('fallback;edition='),
    });

    // No stored edition or cache at all: VEST failure leaves exact lean out and keeps the state passing.
    const emptyBucket = createMemoryBucket();
    const noStored = await run(
      emptyBucket,
      newWorld(),
      { vest: { status: 'failed', detail: 'metadata:challenge' } },
      { runId: 'run-empty' },
    );
    expect(noStored.exitCode).toBe(0);
    const noStoredFacts = await facts(emptyBucket);
    expect(
      noStoredFacts.some((f) => f.field === 'lean_basis' && f.value === LEAN_BASIS_EXACT),
    ).toBe(false);
    const noStoredMeta = await readStageMeta(emptyBucket, 's11-lean', 'ZZ');
    expect(noStoredMeta?.checks.find((c) => c.name === 'dataset:vest')).toEqual({
      name: 'dataset:vest',
      passed: false,
      detail: 'failed:metadata:challenge',
    });

    // Fields that are not one of each, and bad vote values, still block and keep the last output.
    const latestMeta = await readStageMeta(bucket, 's11-lean', 'ZZ');
    expect(latestMeta).not.toBeNull();
    expect(before).not.toBeNull();
    for (const [vest, name] of [
      [{ status: 'columns', detail: 'dem_count:' }, 'lean_columns'],
      [{ status: 'votes', detail: 'precincts=1' }, 'lean_votes'],
    ] as const) {
      const result = await run(
        bucket,
        newWorld(),
        { vest },
        { runId: `run-${String(name.length)}` },
      );
      expect(result.exitCode, name).toBe(1);
      expect(await readStageMeta(bucket, 's11-lean', 'ZZ')).toEqual(latestMeta);
    }
  });

  it('a failed state check writes no cache and keeps the last output', async () => {
    const bucket = createMemoryBucket();
    const world = newWorld();
    world.blocksOutput = BLOCKS_OUTPUT.replace(
      'TOTALS,10500,9500,10500,9500,0',
      'TOTALS,10507,9503,10500,9500,1',
    );
    expect((await run(bucket, world)).exitCode).toBe(1);
    expect(await readStageMeta(bucket, 's11-lean', 'ZZ')).toBeNull();
    expect(bucket.keys().some((key) => key.startsWith('datasets/lean/'))).toBe(false);
  });

  it('the block cache is reused when its editions match and it is under 365 days old, and rebuilt otherwise', async () => {
    const bucket = createMemoryBucket();
    const world = newWorld();
    await run(bucket, world);
    expect(world.blockLoads).toBe(1);
    expect(bucket.keys()).toEqual(
      expect.arrayContaining([blockCacheKey('ZZ'), blockCacheMetaKey('ZZ')]),
    );
    const firstFacts = await facts(bucket);

    // The same editions, 365 days later: reused, and the same facts.
    const later = new Date(NOW.getTime() + BLOCK_CACHE_MAX_AGE_DAYS * 86_400_000);
    await run(bucket, world, {}, { now: later, runId: 'run-2' });
    expect(world.blockLoads).toBe(1);
    expect(world.sqlRuns.filter((entry) => entry.file === 'blocks.sql')).toHaveLength(1);
    expect((await coverage(bucket)).cache_reused).toBe(1);
    expect(leans(await facts(bucket))).toEqual(leans(firstFacts));

    // One day older: rebuilt.
    const older = new Date(later.getTime() + 86_400_000);
    await run(bucket, world, {}, { now: older, runId: 'run-3' });
    expect(world.blockLoads).toBe(2);
    expect((await coverage(bucket)).cache_reused).toBe(0);

    // A new VEST edition: rebuilt.
    await run(bucket, world, { vestEdition: '2027-01-15' }, { now: older, runId: 'run-4' });
    expect(world.blockLoads).toBe(3);

    // A cache whose file differs from its sidecar is absent.
    await bucket.putBytes(blockCacheKey('ZZ'), new Uint8Array([1, 2, 3]), 'application/gzip');
    await run(bucket, world, { vestEdition: '2027-01-15' }, { now: older, runId: 'run-5' });
    expect(world.blockLoads).toBe(4);
  });

  it('without the county returns no district gets a lean, and the block table is still checked and cached', async () => {
    const bucket = createMemoryBucket();
    const world = newWorld();
    const result = await run(bucket, world, {
      county: { status: 'needs_seed', detail: 'guestbook;file=countypres_2000-2024.csv' },
    });
    expect(result.exitCode).toBe(0);
    expect(await facts(bucket)).toEqual([]);
    const meta = await readStageMeta(bucket, 's11-lean', 'ZZ');
    expect(meta?.checks.find((check) => check.name === 'dataset:medsl-county-president')).toEqual({
      name: 'dataset:medsl-county-president',
      passed: false,
      detail: 'needs_seed:guestbook;file=countypres_2000-2024.csv',
    });
    expect(meta?.checks.find((check) => check.name === 'lean_state_totals')?.passed).toBe(true);
    expect(world.sqlRuns.map((entry) => entry.file)).toEqual(['blocks.sql']);
    expect(bucket.keys()).toContain(blockCacheKey('ZZ'));
    const cover = await coverage(bucket);
    expect(cover.no_lean).toBe(DISTRICTS.length);
    expect([cover.exact_with_lean, cover.county_basis]).toEqual([0, 0]);
  });

  it('no published bundle fails lean_no_bundle and writes nothing', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const world = newWorld();
    const module = makeS11Lean({
      withScratchDb: fakeScratch(world),
      sources: {
        ...sources(world),
        loadLeanDistricts: () => Promise.resolve({ missing: 'pointer' }),
      },
    });
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(await readStageMeta(bucket, 's11-lean', 'ZZ')).toBeNull();
  });
});

// Stage 11, district lean (PIPE-lean; D-323; D-500): VEST 2020 precinct votes split to 2020 blocks
// by voting-age population, checked against the state totals, rolled up to every exact district,
// moved by the 2020-to-2024 MEDSL county swing through combineLean; every district that is not
// exact takes the 2020-population-weighted county value. Written as `lean` and `lean_basis` facts
// at Low; the block table is cached. The roll-up runs in a scratch PostGIS database.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { Hex64Schema, IsoDateSchema, combineLean } from '@citizenrun/shared';
import type { CountySwing } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { scratchServerUrl, withScratchDb } from '../lib/scratch-db.ts';
import { stateByCode, stateByFips } from '../lib/states.ts';
import { datasetEntry, readEditionRecord, writeDatasetRows } from '../sources/dataset.ts';
import {
  COUNTY_PRESIDENT_DATASET,
  COUNTY_PRESIDENT_SOURCE_URL,
  loadCountyMargins,
} from '../sources/medsl-county.ts';
import type { CountyMargins, Margins } from '../sources/medsl-county.ts';
import { PL_DATASET } from '../sources/pl94171.ts';
import { TIGER_DATASET } from '../sources/tiger.ts';
import { VEST_DATASET, VEST_SOURCE_URL, loadVestState } from '../sources/vest.ts';
import { countyBasisLean, viaCounties } from './s11-lean-county.ts';
import type { CountyP1 } from './s11-lean-county.ts';
import {
  LEAN_PL_EDITION,
  LEAN_TIGER_EDITION,
  loadBlocks,
  loadLeanDistricts,
} from './s11-lean-inputs.ts';
import type { BlockInput, LeanDistrict } from './s11-lean-inputs.ts';
import { BlockRowSchema, districtMethod, runBlocksSql, runDistrictsSql } from './s11-lean-sql.ts';
import type { BlockRow, DistrictSums, LeanTotals, SqlDistrict } from './s11-lean-sql.ts';
import { listStageStates } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

export { countyValue } from './s11-lean-county.ts';

export const LEAN_BASIS_EXACT = 'precinct_2020_county_swing'; // D-323
export const LEAN_BASIS_COUNTY = 'county'; // D-323
export const BLOCK_CACHE_MAX_AGE_DAYS = 365; // recomputed yearly (D-323)

/** The files this stage writes, by their `writeRows` names. */
export const S11_LEAN_FILES = Object.freeze({ facts: 'facts', coverage: 'coverage' });

export const LEAN_CHECKS = Object.freeze({
  noBundle: 'lean_no_bundle',
  countyFile: `dataset:${COUNTY_PRESIDENT_DATASET}`,
  statewideSwing: 'lean_statewide_swing',
  vest: `dataset:${VEST_DATASET}`,
  columns: 'lean_columns',
  votes: 'lean_votes',
  vestUnavailable: `dataset_unavailable:${VEST_DATASET}`,
  stateTotals: 'lean_state_totals',
});

/** The state's block table, the stage's own derived dataset (D-323). */
export const BLOCK_CACHE_DATASET = 'lean';
export const BLOCK_CACHE_EDITION = 'blocks-2020';

/** `datasets/lean/blocks-2020/<ST>.meta.json`, the block table's sidecar. */
export const BlockCacheMetaSchema = z.strictObject({
  vest_edition: z.string().min(1).max(100),
  tiger_edition: z.string().min(1).max(100),
  pl_edition: z.string().min(1).max(100),
  built_on: IsoDateSchema,
  rows: z.int().min(0),
  sha256: Hex64Schema,
});
export type BlockCacheMeta = z.infer<typeof BlockCacheMetaSchema>;

export const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const COVERAGE_NAMES = [
  'exact_districts',
  'exact_with_lean',
  'county_basis',
  'no_lean',
  'lean_via_missing',
  'blocks',
  'blocks_unjoined',
  'precincts',
  'precincts_spread_by_county',
  'statewide_swing',
  'cache_reused',
] as const;
type CoverageName = (typeof COVERAGE_NAMES)[number];

/** The sources stage 11 reads; tests replace any of them. */
export type LeanSources = {
  readonly loadLeanDistricts: typeof loadLeanDistricts;
  readonly loadCountyMargins: typeof loadCountyMargins;
  readonly loadVestState: typeof loadVestState;
  readonly loadBlocks: typeof loadBlocks;
};

export type S11LeanDeps = {
  readonly withScratchDb: typeof withScratchDb;
  readonly sources?: Partial<LeanSources>;
};

const DEFAULT_SOURCES: LeanSources = {
  loadLeanDistricts,
  loadCountyMargins,
  loadVestState,
  loadBlocks,
};

const STATE_DISTRICT = /^tiger:state:(\d{2})$/;
const TOTALS_TOLERANCE = 0.5; // D-323: state totals within half a vote
const MS_PER_DAY = 86_400_000;
const DETAIL_CHARS = 2000;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The state check: the blocks' D and R each equal the precincts' within half a vote (blocking). */
export function stateTotalsCheck(totals: LeanTotals): {
  name: string;
  passed: boolean;
  detail: string;
} {
  const passed =
    Math.abs(totals.blockDem - totals.vestDem) <= TOTALS_TOLERANCE &&
    Math.abs(totals.blockRep - totals.vestRep) <= TOTALS_TOLERANCE;
  return {
    name: LEAN_CHECKS.stateTotals,
    passed,
    detail: [
      `vest_dem=${totals.vestDem.toFixed(1)}`,
      `vest_rep=${totals.vestRep.toFixed(1)}`,
      `block_dem=${totals.blockDem.toFixed(1)}`,
      `block_rep=${totals.blockRep.toFixed(1)}`,
      `spread_by_county=${String(totals.spreadByCounty)}`,
    ].join(';'),
  };
}

// --- the block table cache ---

export function blockCacheKey(state: string): string {
  return bucketKeys.dataset(BLOCK_CACHE_DATASET, BLOCK_CACHE_EDITION, `${state}.ndjson.gz`);
}

export function blockCacheMetaKey(state: string): string {
  return bucketKeys.dataset(BLOCK_CACHE_DATASET, BLOCK_CACHE_EDITION, `${state}.meta.json`);
}

type CacheEditions = Pick<BlockCacheMeta, 'vest_edition' | 'tiger_edition' | 'pl_edition'>;

/** True when the cache was built from these editions within BLOCK_CACHE_MAX_AGE_DAYS of `today`. */
export function cacheIsFresh(
  meta: BlockCacheMeta,
  editions: CacheEditions,
  today: string,
): boolean {
  const age =
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${meta.built_on}T00:00:00Z`)) / MS_PER_DAY;
  return (
    meta.vest_edition === editions.vest_edition &&
    meta.tiger_edition === editions.tiger_edition &&
    meta.pl_edition === editions.pl_edition &&
    age >= 0 &&
    age <= BLOCK_CACHE_MAX_AGE_DAYS
  );
}

async function readCacheMeta(ctx: RunContext, state: string): Promise<BlockCacheMeta | null> {
  try {
    return await ctx.bucket.getJson(blockCacheMetaKey(state), BlockCacheMetaSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

/** The cached block table, or null when its file is absent or differs from its sidecar. */
async function readCacheRows(
  ctx: RunContext,
  state: string,
  meta: BlockCacheMeta,
): Promise<BlockRow[] | null> {
  const bytes = await ctx.bucket.getBytes(blockCacheKey(state));
  if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== meta.sha256) {
    return null;
  }
  const rows: BlockRow[] = [];
  try {
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), BlockRowSchema)) {
      rows.push(row);
    }
  } catch {
    return null;
  }
  return rows.length === meta.rows ? rows : null;
}

async function writeCache(
  ctx: RunContext,
  state: string,
  rows: readonly BlockRow[],
  editions: CacheEditions,
): Promise<void> {
  const written = await writeDatasetRows(
    ctx,
    { dataset: BLOCK_CACHE_DATASET, edition: BLOCK_CACHE_EDITION, file: `${state}.ndjson.gz` },
    rows.map((row) => BlockRowSchema.parse(row)),
  );
  await ctx.bucket.putJson(
    blockCacheMetaKey(state),
    { ...editions, built_on: ctx.today, rows: written.rows, sha256: written.sha256 },
    BlockCacheMetaSchema,
  );
}

const otherStates = new WeakMap<
  RunContext,
  Map<string, Promise<ReadonlyMap<string, number> | null>>
>();

/** Another state's P1 per county from its cached block table, read once per run; null when there is none. */
function cachedCountyP1(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, number> | null> {
  let perRun = otherStates.get(ctx);
  if (perRun === undefined) {
    perRun = new Map();
    otherStates.set(ctx, perRun);
  }
  const known = perRun.get(state);
  if (known !== undefined) {
    return known;
  }
  const found = (async () => {
    const meta = await readCacheMeta(ctx, state);
    const rows = meta === null ? null : await readCacheRows(ctx, state, meta);
    return rows === null ? null : countyP1Of(rows);
  })();
  perRun.set(state, found);
  return found;
}

/** P1 summed per county code. */
export function countyP1Of(
  rows: readonly Pick<BlockRow, 'geoid' | 'p1'>[],
): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const row of rows) {
    const county = row.geoid.slice(0, 5);
    out.set(county, (out.get(county) ?? 0) + row.p1);
  }
  return out;
}

// --- facts ---

export type DistrictLean = {
  readonly key: string;
  readonly lean: number;
  readonly basis: typeof LEAN_BASIS_EXACT | typeof LEAN_BASIS_COUNTY;
};

/** Two facts per district, `lean` and `lean_basis`, each an estimate (Low), sorted by key, then field. */
export function leanFacts(leans: readonly DistrictLean[], checkedAt: string): Fact[] {
  const facts: Fact[] = [];
  for (const { key, lean, basis } of leans) {
    const sourceUrl = basis === LEAN_BASIS_EXACT ? VEST_SOURCE_URL : COUNTY_PRESIDENT_SOURCE_URL;
    for (const [field, value] of [
      ['lean', lean],
      ['lean_basis', basis],
    ] as const) {
      facts.push(
        FactSchema.parse({
          table: 'districts',
          key,
          field,
          value,
          evidence: {
            kind: 'estimate',
            value,
            source_url: sourceUrl,
            quote: null,
            rule_citation: null,
            checked_at: checkedAt,
          },
          origin: 's11-lean',
        }),
      );
    }
  }
  return facts.sort((a, b) => byteOrder(a.key, b.key) || byteOrder(a.field, b.field));
}

// --- the stage ---

/** The exact leans (combineLean on each district's sums and county weights). */
function exactLeans(
  exact: readonly LeanDistrict[],
  sql: DistrictSums,
  swing: (county: string) => Margins | null,
  statewide: Margins | null | undefined,
): DistrictLean[] {
  const out: DistrictLean[] = [];
  for (const district of exact) {
    const sums = sql.sums.get(district.key);
    const weights = sql.weights.get(district.key);
    if (sums === undefined || weights === undefined) {
      continue;
    }
    const total = weights.reduce((sum, row) => sum + row.p1, 0);
    if (total <= 0) {
      continue;
    }
    let counties: CountySwing[] | null;
    if (statewide !== undefined) {
      counties =
        statewide === null
          ? null
          : [{ weight: 1, margin2020: statewide.m2020, margin2024: statewide.m2024 }];
    } else {
      counties = [];
      for (const row of weights) {
        const margins = swing(row.county);
        if (margins === null) {
          counties = null;
          break;
        }
        counties.push({
          weight: row.p1 / total,
          margin2020: margins.m2020,
          margin2024: margins.m2024,
        });
      }
    }
    if (counties === null) {
      continue;
    }
    const lean = combineLean(sums.dem, sums.rep, counties);
    if (lean !== null) {
      out.push({ key: district.key, lean, basis: LEAN_BASIS_EXACT });
    }
  }
  return out;
}

/** Stage 11 with the scratch database `deps.withScratchDb` gives. */
export function makeS11Lean(deps: S11LeanDeps): StageModule {
  const sources: LeanSources = { ...DEFAULT_SOURCES, ...deps.sources };
  return {
    id: 's11-lean',
    milestone: 3,
    blockingChecks: [
      LEAN_CHECKS.noBundle,
      LEAN_CHECKS.columns,
      LEAN_CHECKS.votes,
      'dataset_unavailable',
      LEAN_CHECKS.stateTotals,
    ],
    async states(ctx) {
      return (await listStageStates(ctx, 's01-base')).filter((state) => state !== 'US');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      return runState(ctx, state, opts, deps, sources);
    },
  };
}

async function runState(
  ctx: RunContext,
  state: string,
  opts: Parameters<StageModule['run']>[2],
  deps: S11LeanDeps,
  sources: LeanSources,
): Promise<StageResult> {
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  const counts = new Map<CoverageName, number>(COVERAGE_NAMES.map((name) => [name, 0]));
  const scratch = { server: scratchServerUrl(ctx.env), log: ctx.log };

  // The published districts.
  const loaded = await sources.loadLeanDistricts(ctx, state);
  if ('missing' in loaded) {
    checks.push({ name: LEAN_CHECKS.noBundle, passed: false, detail: loaded.missing });
    return { files: [], checks, datasets };
  }
  checks.push({ name: LEAN_CHECKS.noBundle, passed: true, detail: loaded.geometryVersion });
  const districts = loaded.districts;
  // The state's FIPS code, from its state district (the fixture state ZZ has one too).
  const stateFips =
    districts
      .map((district) => STATE_DISTRICT.exec(district.key)?.[1])
      .find((fips) => fips !== undefined) ?? stateByCode(state).fips;
  const exact = districts.filter((district) => district.quality === 'exact');
  const notExact = districts.filter((district) => district.quality !== 'exact');
  counts.set('exact_districts', exact.length);

  // The county returns: without them no district gets a lean this run.
  const county = await sources.loadCountyMargins(ctx);
  checks.push({
    name: LEAN_CHECKS.countyFile,
    passed: county.status === 'ok',
    detail: (county.status === 'ok'
      ? `ok;skipped=${String(county.margins.skipped)}`
      : `${county.status}:${county.detail}`
    ).slice(0, DETAIL_CHARS),
  });
  let margins: CountyMargins | null = null;
  if (county.status === 'ok') {
    margins = county.margins;
    datasets[COUNTY_PRESIDENT_DATASET] = datasetEntry(
      ctx,
      COUNTY_PRESIDENT_DATASET,
      county.edition,
    );
  }

  // VEST.
  const vest = await sources.loadVestState(ctx, state);
  let fallbackCache: { meta: BlockCacheMeta; rows: BlockRow[] } | null = null;
  if (vest.status === 'failed') {
    const meta = await readCacheMeta(ctx, state);
    if (
      meta !== null &&
      meta.tiger_edition === LEAN_TIGER_EDITION &&
      meta.pl_edition === LEAN_PL_EDITION
    ) {
      const cached = await readCacheRows(ctx, state, meta);
      if (cached !== null) {
        fallbackCache = { meta, rows: cached };
      }
    }
  }
  checks.push({
    name: LEAN_CHECKS.vest,
    passed: vest.status === 'ok' || fallbackCache !== null,
    detail: (vest.status === 'ok'
      ? `ok;edition=${vest.edition}`
      : fallbackCache !== null
        ? `fallback;edition=${fallbackCache.meta.vest_edition};reason=${vest.detail}`
        : `${vest.status}:${vest.detail}`
    ).slice(0, DETAIL_CHARS),
  });
  switch (vest.status) {
    case 'columns':
      checks.push({ name: LEAN_CHECKS.columns, passed: false, detail: vest.detail });
      return { files: [], checks, datasets };
    case 'votes':
      checks.push({ name: LEAN_CHECKS.votes, passed: false, detail: vest.detail });
      return { files: [], checks, datasets };
    case 'failed':
      if (fallbackCache !== null) {
        ctx.log.warn('vest.stored_edition_fallback', {
          dataset: VEST_DATASET,
          edition: fallbackCache.meta.vest_edition,
          state,
          reason: vest.detail,
        });
        if (
          (await readEditionRecord(ctx, VEST_DATASET, fallbackCache.meta.vest_edition)) !== null
        ) {
          datasets[VEST_DATASET] = datasetEntry(ctx, VEST_DATASET, fallbackCache.meta.vest_edition);
        }
      } else {
        ctx.log.warn('lean.vest_unavailable_skipped', {
          state,
          detail: vest.detail,
        });
      }
      break;
    case 'ok':
      datasets[VEST_DATASET] = datasetEntry(ctx, VEST_DATASET, vest.edition);
      counts.set('precincts', vest.precincts.length);
      break;
    case 'needs_seed':
    case 'not_found':
      break;
  }

  // The block table: cached, or built and checked against the state totals.
  let table: BlockRow[] | null = null;
  let blocks: readonly BlockInput[] | null = null;
  if (fallbackCache !== null) {
    table = fallbackCache.rows;
    counts.set('cache_reused', 1);
    checks.push({
      name: LEAN_CHECKS.stateTotals,
      passed: true,
      detail: `cache;fallback;built_on=${fallbackCache.meta.built_on}`,
    });
    counts.set('blocks', table.length);
  } else if (vest.status === 'ok') {
    const editions = {
      vest_edition: vest.edition,
      tiger_edition: LEAN_TIGER_EDITION,
      pl_edition: LEAN_PL_EDITION,
    };
    const meta = await readCacheMeta(ctx, state);
    const cached =
      meta !== null && cacheIsFresh(meta, editions, ctx.today)
        ? await readCacheRows(ctx, state, meta)
        : null;
    if (cached !== null && meta !== null) {
      table = cached;
      counts.set('cache_reused', 1);
      checks.push({
        name: LEAN_CHECKS.stateTotals,
        passed: true,
        detail: `cache;built_on=${meta.built_on}`,
      });
    } else {
      const input = await sources.loadBlocks(ctx, state);
      counts.set('blocks_unjoined', input.unjoined);
      const built = await deps.withScratchDb(
        'lean',
        state,
        ctx.runId,
        (db) => runBlocksSql(db, vest.precincts, input.blocks),
        scratch,
      );
      const check = stateTotalsCheck(built.totals);
      checks.push(check);
      counts.set('precincts_spread_by_county', built.totals.spreadByCounty);
      if (!check.passed) {
        // Never repaired: the state keeps its last good output, and no cache is written.
        return { files: [], checks, datasets };
      }
      table = built.blocks;
      await writeCache(ctx, state, table, editions);
    }
    counts.set('blocks', table.length);
  } else if (margins !== null) {
    // No VEST file: the county values still need the blocks' P1.
    const input = await sources.loadBlocks(ctx, state);
    counts.set('blocks_unjoined', input.unjoined);
    counts.set('blocks', input.blocks.length);
    blocks = input.blocks;
  }
  if (table !== null || blocks !== null) {
    for (const [dataset, edition] of [
      [TIGER_DATASET, LEAN_TIGER_EDITION],
      [PL_DATASET, LEAN_PL_EDITION],
    ] as const) {
      if ((await readEditionRecord(ctx, dataset, edition)) !== null) {
        datasets[dataset] = datasetEntry(ctx, dataset, edition);
      }
    }
  }

  const leans: DistrictLean[] = [];
  if (margins !== null) {
    const known = margins;
    const blockRows: readonly Pick<BlockRow, 'geoid' | 'p1'>[] = table ?? blocks ?? [];
    const countyP1 = countyP1Of(blockRows);

    // The statewide swing, when a block county has no county margins (Alaska reports by district).
    const without = [...countyP1.keys()].filter((code) => !known.byCounty.has(code)).length;
    const statewide = without > 0 ? (known.byState.get(state) ?? null) : undefined;
    counts.set('statewide_swing', without > 0 ? 1 : 0);
    checks.push({
      name: LEAN_CHECKS.statewideSwing,
      passed: without === 0,
      detail: `counties_without_margins=${String(without)}`,
    });

    // The exact districts, and the exact vias of districts that are not exact.
    const viaKeys = new Set(notExact.flatMap((district) => district.via));
    const wanted = table !== null ? exact : exact.filter((district) => viaKeys.has(district.key));
    const sqlDistricts = wanted
      .map((district) => districtMethod(district.key, district.lookupWkbHex))
      .filter((district): district is SqlDistrict => district !== null);
    const sqlBlocks: readonly BlockRow[] =
      table ??
      (blocks ?? []).map((block) => ({
        geoid: block.geoid,
        p1: block.p1,
        p3: block.p3,
        county: block.geoid.slice(0, 5),
        dem: 0,
        rep: 0,
        lng: block.lng,
        lat: block.lat,
      }));
    const sql: DistrictSums =
      sqlDistricts.length === 0 || sqlBlocks.length === 0
        ? { sums: new Map(), weights: new Map() }
        : await deps.withScratchDb(
            'lean',
            state,
            ctx.runId,
            (db) => runDistrictsSql(db, sqlBlocks, sqlDistricts),
            scratch,
          );
    if (table !== null) {
      appendAll(
        leans,
        exactLeans(exact, sql, (code) => known.byCounty.get(code) ?? null, statewide),
      );
    }

    // Districts that are not exact: the county value of their vias' counties.
    const others = new Map<string, ReadonlyMap<string, number> | null>();
    for (const district of notExact) {
      for (const via of district.via) {
        const fips = /^tiger:county:(\d{2})\d{3}$/.exec(via)?.[1];
        const other = fips === undefined || fips === stateFips ? null : stateByFips(fips);
        if (other !== null && !others.has(other.code)) {
          others.set(other.code, await cachedCountyP1(ctx, other.code));
        }
      }
    }
    const p1Of: CountyP1 = (code) => {
      if (code.slice(0, 2) === stateFips) {
        return countyP1.get(code) ?? null;
      }
      const other = stateByFips(code.slice(0, 2));
      const table2 = other === null ? undefined : others.get(other.code);
      if (table2 === undefined || table2 === null) {
        return 'missing';
      }
      return table2.get(code) ?? null;
    };
    const marginsOf = (code: string): Margins | null => {
      const own = known.byCounty.get(code);
      if (own !== undefined) {
        return own;
      }
      const ofState = stateByFips(code.slice(0, 2));
      return ofState === null ? null : (known.byState.get(ofState.code) ?? null);
    };
    for (const district of notExact) {
      const found = viaCounties(district.via, { countyP1: p1Of, weights: sql.weights });
      if ('missing' in found) {
        if (found.missing === 'via_cache') {
          counts.set('lean_via_missing', (counts.get('lean_via_missing') ?? 0) + 1);
        }
        continue;
      }
      const lean = countyBasisLean(found.counties, marginsOf);
      if (lean !== null) {
        leans.push({ key: district.key, lean, basis: LEAN_BASIS_COUNTY });
      }
    }
  }

  // Writing.
  const exactWithLean = leans.filter((lean) => lean.basis === LEAN_BASIS_EXACT).length;
  const countyBasis = leans.length - exactWithLean;
  counts.set('exact_with_lean', exactWithLean);
  counts.set('county_basis', countyBasis);
  counts.set('no_lean', districts.length - leans.length);
  const facts = leanFacts(leans, ctx.now.toISOString());
  const coverage = COVERAGE_NAMES.map((name) =>
    CoverageRowSchema.parse({ name, value: counts.get(name) ?? 0 }),
  ).sort((a, b) => byteOrder(a.name, b.name));
  ctx.log.info('s11_lean.counts', { state, ...Object.fromEntries(counts) });
  const files = [
    await opts.out.writeRows(S11_LEAN_FILES.facts, facts),
    await opts.out.writeRows(S11_LEAN_FILES.coverage, coverage),
  ];
  return { files, checks, datasets };
}

/** Stage 11 with the scratch PostGIS database. */
export const s11Lean: StageModule = makeS11Lean({ withScratchDb });

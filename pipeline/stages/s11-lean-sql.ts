// Stage 11's two SQL files (PIPE-lean; D-323) and their inputs and outputs: the block table built
// from the precincts and blocks, and the block table summed per exact district.
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { repoRoot } from '../lib/paths.ts';
import type { ScratchDb } from '../lib/scratch-db.ts';
import type { VestPrecinct } from '../sources/vest.ts';
import type { BlockInput } from './s11-lean-inputs.ts';

export const BLOCKS_SQL = 'pipeline/sql/lean/blocks.sql';
export const DISTRICTS_SQL = 'pipeline/sql/lean/districts.sql';

/** One row of the block table: a 2020 block with its P1, P3, county and allocated votes. */
export const BlockRowSchema = z.strictObject({
  geoid: z.string().regex(/^\d{15}$/),
  p1: z.int().min(0),
  p3: z.int().min(0),
  county: z.string().regex(/^\d{5}$/),
  dem: z.number().min(0),
  rep: z.number().min(0),
  lng: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
});
export type BlockRow = z.infer<typeof BlockRowSchema>;

/** The precincts' totals, the blocks' totals and the count of precincts spread over their county. */
export type LeanTotals = {
  readonly vestDem: number;
  readonly vestRep: number;
  readonly blockDem: number;
  readonly blockRep: number;
  readonly spreadByCounty: number;
};

/** How an exact district takes its blocks. */
export type DistrictMethod = 'state' | 'county' | 'baf' | 'point';
export type SqlDistrict = {
  readonly key: string;
  readonly method: DistrictMethod;
  readonly code: string;
  readonly wkbHex: string;
};

export type DistrictSums = {
  readonly sums: ReadonlyMap<string, { dem: number; rep: number }>;
  /** Per district, its P1 per county, by county code. */
  readonly weights: ReadonlyMap<string, readonly { county: string; p1: number }[]>;
};

/** Output of a lean SQL file the stage cannot use. */
export class LeanSqlOutputError extends Error {
  override readonly name = 'LeanSqlOutputError';
}

function csvText(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function hexOnly(value: string): string {
  if (!/^[0-9a-f]*$/.test(value)) {
    throw new TypeError('a shape is lower-case hex WKB');
  }
  return value;
}

function finite(value: number): string {
  if (!Number.isFinite(value)) {
    throw new TypeError('a lean SQL input number is finite');
  }
  return String(value);
}

/** blocks.sql's standard input: the precincts, `\.`, the blocks, `\.`. */
export function blocksInput(
  precincts: readonly VestPrecinct[],
  blocks: readonly BlockInput[],
): Readable {
  function* lines(): Iterable<string> {
    for (const p of precincts) {
      yield `${csvText(p.pid)},${finite(p.dem)},${finite(p.rep)},${hexOnly(p.wkbHex)}\n`;
    }
    yield '\\.\n';
    for (const b of blocks) {
      yield `${b.geoid},${finite(b.p1)},${finite(b.p3)},${finite(b.lng)},${finite(b.lat)},${hexOnly(b.wkbHex)}\n`;
    }
    yield '\\.\n';
  }
  return Readable.from(lines());
}

function number(value: string | undefined): number {
  const parsed = value === undefined || value === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new LeanSqlOutputError('a lean SQL output number is not finite');
  }
  return parsed;
}

/** blocks.sql's output: the `TOTALS` row and the `BLOCK` rows in GEOID order. */
export function parseBlocksOutput(stdout: string): { totals: LeanTotals; blocks: BlockRow[] } {
  const records: string[][] = parse(stdout, { relax_column_count: true });
  let totals: LeanTotals | null = null;
  const blocks: BlockRow[] = [];
  for (const record of records) {
    const [kind, ...rest] = record;
    if (kind === 'TOTALS' && rest.length === 5 && totals === null) {
      totals = {
        vestDem: number(rest[0]),
        vestRep: number(rest[1]),
        blockDem: number(rest[2]),
        blockRep: number(rest[3]),
        spreadByCounty: number(rest[4]),
      };
    } else if (kind === 'BLOCK' && rest.length === 8) {
      const parsed = BlockRowSchema.safeParse({
        geoid: rest[0],
        p1: number(rest[1]),
        p3: number(rest[2]),
        county: rest[3],
        dem: number(rest[4]),
        rep: number(rest[5]),
        lng: number(rest[6]),
        lat: number(rest[7]),
      });
      if (!parsed.success) {
        throw new LeanSqlOutputError('blocks.sql wrote a block row that is not of its form');
      }
      blocks.push(parsed.data);
    } else {
      throw new LeanSqlOutputError('blocks.sql wrote a line it does not define');
    }
  }
  if (totals === null) {
    throw new LeanSqlOutputError('blocks.sql wrote no TOTALS row');
  }
  return { totals, blocks };
}

/** Runs blocks.sql in the scratch database. */
export async function runBlocksSql(
  db: ScratchDb,
  precincts: readonly VestPrecinct[],
  blocks: readonly BlockInput[],
): Promise<{ totals: LeanTotals; blocks: BlockRow[] }> {
  const stdout = await db.run(join(repoRoot(), BLOCKS_SQL), blocksInput(precincts, blocks));
  return parseBlocksOutput(stdout);
}

const STATE_KEY = /^tiger:state:(\d{2})$/;
const COUNTY_KEY = /^tiger:county:(\d{5})$/;

/**
 * How an exact district takes its blocks: `state` and `county` by the block's GEOID, `baf` for a
 * layer with a Census block assignment file (`bafLayers`), `point` for every other district with a
 * lookup geometry; null for one without.
 */
export function districtMethod(
  key: string,
  lookupWkbHex: string | null,
  bafLayers: ReadonlySet<string> = new Set(),
): SqlDistrict | null {
  const state = STATE_KEY.exec(key)?.[1];
  if (state !== undefined) {
    return { key, method: 'state', code: state, wkbHex: '' };
  }
  const county = COUNTY_KEY.exec(key)?.[1];
  if (county !== undefined) {
    return { key, method: 'county', code: county, wkbHex: '' };
  }
  const layer = /^tiger:(cd|sldu|sldl):/.exec(key)?.[1];
  if (layer !== undefined && bafLayers.has(layer)) {
    return { key, method: 'baf', code: '', wkbHex: '' };
  }
  return lookupWkbHex === null ? null : { key, method: 'point', code: '', wkbHex: lookupWkbHex };
}

/** districts.sql's standard input: the block table, `\.`, the districts, `\.`, the assignment rows, `\.`. */
export function districtsInput(
  blocks: readonly BlockRow[],
  districts: readonly SqlDistrict[],
  baf: readonly { geoid: string; key: string }[],
): Readable {
  function* lines(): Iterable<string> {
    for (const b of blocks) {
      yield `${b.geoid},${finite(b.p1)},${finite(b.p3)},${b.county},${finite(b.dem)},${finite(b.rep)},${finite(b.lng)},${finite(b.lat)}\n`;
    }
    yield '\\.\n';
    for (const d of districts) {
      yield `${csvText(d.key)},${d.method},${csvText(d.code)},${hexOnly(d.wkbHex)}\n`;
    }
    yield '\\.\n';
    for (const row of baf) {
      yield `${row.geoid},${csvText(row.key)}\n`;
    }
    yield '\\.\n';
  }
  return Readable.from(lines());
}

/** districts.sql's output: per district its sums, and its P1 per county. */
export function parseDistrictsOutput(stdout: string): DistrictSums {
  const records: string[][] = parse(stdout, { relax_column_count: true });
  const sums = new Map<string, { dem: number; rep: number }>();
  const weights = new Map<string, { county: string; p1: number }[]>();
  for (const record of records) {
    const [kind, key, a, b] = record;
    if (record.length !== 4 || key === undefined || key === '') {
      throw new LeanSqlOutputError('districts.sql wrote a line it does not define');
    }
    if (kind === 'DISTRICT') {
      sums.set(key, { dem: number(a), rep: number(b) });
    } else if (kind === 'WEIGHT' && a !== undefined && /^\d{5}$/.test(a)) {
      const list = weights.get(key) ?? [];
      list.push({ county: a, p1: number(b) });
      weights.set(key, list);
    } else {
      throw new LeanSqlOutputError('districts.sql wrote a line it does not define');
    }
  }
  return { sums, weights };
}

/** Runs districts.sql in the scratch database. */
export async function runDistrictsSql(
  db: ScratchDb,
  blocks: readonly BlockRow[],
  districts: readonly SqlDistrict[],
  baf: readonly { geoid: string; key: string }[] = [],
): Promise<DistrictSums> {
  const stdout = await db.run(
    join(repoRoot(), DISTRICTS_SQL),
    districtsInput(blocks, districts, baf),
  );
  return parseDistrictsOutput(stdout);
}

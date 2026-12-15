// The comparison of a state's kept 2020 voting districts with its VEST 2020 precincts
// (PIPE-precincts, D-323). In a throwaway PostGIS database, every district is measured against
// each VEST precinct it meets: the area of their intersection over each one's own area, both shapes
// transformed to one equal-area projection first. A district agrees when one VEST precinct and the
// district each cover at least 95% of the other's area; every other district is a row of the
// state's precinct report. The comparison writes no district and changes no geometry.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { scratchServerUrl, withScratchDb } from '../../lib/scratch-db.ts';
import type { ScratchDb } from '../../lib/scratch-db.ts';
import { loadVestState } from '../../sources/vest.ts';
import type { VestPrecinct, VestState } from '../../sources/vest.ts';

/** Each of the district and one VEST precinct covers at least this share of the other's area. */
export const AGREE_SHARE = 0.95;
/** A report row names at most this many VEST precincts, the largest overlaps first. */
export const MAX_VEST_IDS = 3;
/** WGS 84 / NSIDC EASE-Grid 2.0 Global: equal-area for every state, Alaska and Hawaii included. */
export const EQUAL_AREA_SRID = 6933;
export const PRECINCT_REPORTS_PREFIX = 'reports/precincts/';
/** Shares in the report are rounded to this many decimals; the rule uses the unrounded value. */
const SHARE_DECIMALS = 4;
/** Intersections are computed on a 1 cm grid of the equal-area projection, which never fails. */
const GRID_METERS = 0.01;
const GEOID_MAX = 20;
const PID_MAX = 40;

export type VtdShape = {
  /** The voting district's GEOID20. */
  readonly geoid20: string;
  /** Hex WKB of its shape in WGS84 longitude and latitude; '' when it has none. */
  readonly wkbHex: string;
};
export type VestShape = Pick<VestPrecinct, 'pid' | 'wkbHex'>;

/** One VEST precinct a district meets: the intersection's area and its share of each shape. */
export type PairShare = {
  readonly pid: string;
  /** Square metres in the equal-area projection. */
  readonly area: number;
  /** The intersection over the district's area. */
  readonly ofVtd: number;
  /** The intersection over the VEST precinct's area. */
  readonly ofVest: number;
};

export const DifferRowSchema = z
  .strictObject({
    geoid20: z.string().min(1).max(GEOID_MAX),
    vest_ids: z.array(z.string().min(1).max(PID_MAX)).max(MAX_VEST_IDS),
    shares: z
      .array(z.strictObject({ vtd: z.number().min(0).max(1), vest: z.number().min(0).max(1) }))
      .max(MAX_VEST_IDS),
  })
  .refine((row) => row.vest_ids.length === row.shares.length, {
    message: 'one share pair per VEST id',
  });
/** A district that does not agree: its largest overlaps, each with the share of both shapes. */
export type DifferRow = z.infer<typeof DifferRowSchema>;

export type VtdComparison = {
  readonly agree: number;
  readonly differ: number;
  /** In GEOID20 byte order. */
  readonly rows: readonly DifferRow[];
};

/** Output of the comparison SQL the stage cannot use. */
export class VtdCompareOutputError extends Error {
  override readonly name = 'VtdCompareOutputError';
}

// ---------------------------------------------------------------------------------------------
// The rule

/** The 95% rule of PIPE-precincts, both ways: each of the two covers 95% of the other's area. */
export function agrees(share: Pick<PairShare, 'ofVtd' | 'ofVest'>): boolean {
  return share.ofVtd >= AGREE_SHARE && share.ofVest >= AGREE_SHARE;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function rounded(share: number): number {
  const clamped = Math.min(1, Math.max(0, share));
  const scale = 10 ** SHARE_DECIMALS;
  return Math.round(clamped * scale) / scale;
}

/**
 * Null when one of the district's overlaps passes the rule both ways; else its report row with the
 * up to three largest overlaps (ties in VEST id order). A district that meets no precinct is a row
 * with no ids.
 */
export function classifyDistrict(geoid20: string, pairs: readonly PairShare[]): DifferRow | null {
  if (pairs.some(agrees)) {
    return null;
  }
  const largest = [...pairs]
    .sort((a, b) => b.area - a.area || byteOrder(a.pid, b.pid))
    .slice(0, MAX_VEST_IDS);
  return {
    geoid20,
    vest_ids: largest.map((pair) => pair.pid),
    shares: largest.map((pair) => ({ vtd: rounded(pair.ofVtd), vest: rounded(pair.ofVest) })),
  };
}

// ---------------------------------------------------------------------------------------------
// The SQL

const GEOM = `st_multi(st_collectionextract(st_makevalid(st_transform(st_setsrid(st_geomfromwkb(decode(wkb, 'hex')), 4326), ${String(EQUAL_AREA_SRID)})), 3))`;

/**
 * The comparison, run by psql in the scratch database. The districts and then the precincts arrive
 * on standard input, each block ended by a line holding `\.`; every `\copy` stays on one line. The
 * last statement writes one CSV line per (district, precinct) pair with a positive intersection:
 * GEOID20, VEST id, intersection area, share of the district, share of the precinct.
 */
export const COMPARE_SQL = [
  '-- Voting districts against VEST precincts by area in an equal-area projection (PIPE-precincts).',
  'create temp table vtd (geoid text primary key, wkb text not null);',
  'create temp table vest (pid text primary key, wkb text not null);',
  '\\copy vtd (geoid, wkb) from pstdin with (format csv)',
  '\\copy vest (pid, wkb) from pstdin with (format csv)',
  `alter table vtd add column geom geometry(MultiPolygon, ${String(EQUAL_AREA_SRID)}), add column area float8;`,
  `alter table vest add column geom geometry(MultiPolygon, ${String(EQUAL_AREA_SRID)}), add column area float8;`,
  `update vtd set geom = ${GEOM};`,
  `update vest set geom = ${GEOM};`,
  'update vtd set area = st_area(geom);',
  'update vest set area = st_area(geom);',
  'create index on vtd using gist (geom);',
  'create index on vest using gist (geom);',
  'analyze vtd;',
  'analyze vest;',
  `\\copy (select v.geoid, p.pid, i.a, i.a / v.area, i.a / p.area from vtd v join vest p on v.geom && p.geom cross join lateral (select st_area(st_intersection(v.geom, p.geom, ${String(GRID_METERS)})) as a) i where v.area > 0 and p.area > 0 and i.a > 0 order by 1, 2) to pstdout with (format csv)`,
  '',
].join('\n');

function csvText(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function hexOnly(value: string): string {
  const lower = value.toLowerCase();
  if (!/^[0-9a-f]+$/.test(lower) || lower.length % 2 !== 0) {
    throw new TypeError('a shape is hex WKB');
  }
  return lower;
}

/** The SQL's standard input: the districts with a shape, `\.`, the precincts with a shape, `\.`. */
export function compareInput(
  vtds: readonly VtdShape[],
  vestPrecincts: readonly VestShape[],
): Readable {
  const shaped = (wkbHex: string): boolean => wkbHex !== '';
  const lines: string[] = [];
  for (const vtd of vtds) {
    if (shaped(vtd.wkbHex)) lines.push(`${csvText(vtd.geoid20)},${hexOnly(vtd.wkbHex)}\n`);
  }
  lines.push('\\.\n');
  for (const precinct of vestPrecincts) {
    if (shaped(precinct.wkbHex)) {
      lines.push(`${csvText(precinct.pid)},${hexOnly(precinct.wkbHex)}\n`);
    }
  }
  lines.push('\\.\n');
  return Readable.from(lines);
}

function share(value: string | undefined): number {
  const number = value === undefined || value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new VtdCompareOutputError('the comparison SQL wrote a number it does not define');
  }
  return number;
}

/** The SQL's CSV output as GEOID20 -> its overlaps; a line naming an unknown shape throws. */
export function parseCompareOutput(
  stdout: string,
  geoids: ReadonlySet<string>,
  pids: ReadonlySet<string>,
): Map<string, PairShare[]> {
  const records: string[][] = parse(stdout, { relax_column_count: true });
  const out = new Map<string, PairShare[]>();
  for (const record of records) {
    const [geoid, pid, area, ofVtd, ofVest] = record;
    if (
      record.length !== 5 ||
      geoid === undefined ||
      pid === undefined ||
      !geoids.has(geoid) ||
      !pids.has(pid)
    ) {
      throw new VtdCompareOutputError('the comparison SQL wrote a line it does not define');
    }
    const pairs = out.get(geoid) ?? [];
    pairs.push({ pid, area: share(area), ofVtd: share(ofVtd), ofVest: share(ofVest) });
    out.set(geoid, pairs);
  }
  return out;
}

function uniqueIds(ids: readonly string[], what: string): Set<string> {
  const set = new Set(ids);
  if (set.size !== ids.length) {
    throw new TypeError(`${what} ids are unique`);
  }
  return set;
}

/**
 * Compares every district with the VEST precincts in the scratch database `db` (one SQL run) and
 * applies the 95% rule to each. Every district is counted once: as agreeing, or as a report row (a
 * district with no shape, or meeting no precinct, is a row with no ids).
 */
export async function compareVtdWithVest(
  db: ScratchDb,
  vtds: readonly VtdShape[],
  vestPrecincts: readonly VestShape[],
): Promise<VtdComparison> {
  const geoids = uniqueIds(
    vtds.map((vtd) => vtd.geoid20),
    'district',
  );
  const pids = uniqueIds(
    vestPrecincts.map((precinct) => precinct.pid),
    'VEST precinct',
  );
  let overlaps = new Map<string, PairShare[]>();
  if (vtds.some((vtd) => vtd.wkbHex !== '') && vestPrecincts.some((p) => p.wkbHex !== '')) {
    const dir = await mkdtemp(join(tmpdir(), 'vtd-compare-'));
    try {
      const file = join(dir, 'compare.sql');
      await writeFile(file, COMPARE_SQL, 'utf8');
      const stdout = await db.run(file, compareInput(vtds, vestPrecincts));
      overlaps = parseCompareOutput(stdout, geoids, pids);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  let agree = 0;
  const rows: DifferRow[] = [];
  for (const geoid20 of [...geoids].sort(byteOrder)) {
    const row = classifyDistrict(geoid20, overlaps.get(geoid20) ?? []);
    if (row === null) {
      agree += 1;
    } else {
      rows.push(row);
    }
  }
  return { agree, differ: rows.length, rows };
}

// ---------------------------------------------------------------------------------------------
// The report

/** `reports/precincts/<ST>.ndjson.gz`. */
export function precinctReportKey(state: string): string {
  if (!/^[A-Z]{2}$/.test(state)) {
    throw new RangeError('a state is a two-letter code');
  }
  return `${PRECINCT_REPORTS_PREFIX}${state}.ndjson.gz`;
}

/**
 * Writes the state's report, every row checked against DifferRowSchema, in GEOID20 byte order. A
 * state with no disagreement gets an empty report, so an earlier run's rows never outlive it.
 */
export async function writePrecinctReport(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  rows: readonly DifferRow[],
): Promise<{ key: string; rows: number }> {
  const key = precinctReportKey(state);
  const checked = rows
    .map((row) => DifferRowSchema.parse(row))
    .sort((a, b) => byteOrder(a.geoid20, b.geoid20));
  await ctx.bucket.putBytes(key, encodeNdjsonGz(checked), 'application/gzip');
  return { key, rows: checked.length };
}

// ---------------------------------------------------------------------------------------------
// One state

export type VestCounters = {
  readonly 'vtd:vest_agree': number;
  readonly 'vtd:vest_differ': number;
};

export type StateVestComparison =
  | {
      readonly status: 'compared';
      readonly counters: VestCounters;
      readonly report: { key: string; rows: number };
      /** The VEST release date the districts were compared with. */
      readonly edition: string;
    }
  | {
      /** VEST could not be read for the state (VestState's status and detail); nothing is written. */
      readonly status: 'no_vest';
      readonly reason: string;
    };

export type StateVestOptions = {
  /** The state's VEST precincts; loadVestState by default. */
  readonly loadVest?: (ctx: RunContext, state: string) => Promise<VestState>;
};

/**
 * The comparison for one state: reads the state's VEST precincts, compares them with `vtds` in a
 * scratch database this call creates and drops (named for the run, apart from the lean stage's by
 * its `vest` suffix), and writes the report. When VEST cannot be read nothing is compared or
 * written, and the reason is returned for the stage's warnings.
 */
export async function compareStateWithVest(
  ctx: RunContext,
  state: string,
  vtds: readonly VtdShape[],
  opts: StateVestOptions = {},
): Promise<StateVestComparison> {
  const vest = await (opts.loadVest ?? loadVestState)(ctx, state);
  if (vest.status !== 'ok') {
    ctx.log.warn('precincts.vest_missing', { state, status: vest.status });
    return { status: 'no_vest', reason: `${vest.status}:${vest.detail}`.slice(0, 200) };
  }
  const started = Date.now();
  const result = await withScratchDb(
    'lean',
    state,
    `${ctx.runId}_vest`,
    (db) => compareVtdWithVest(db, vtds, vest.precincts),
    { server: scratchServerUrl(ctx.env), log: ctx.log },
  );
  const report = await writePrecinctReport(ctx, state, result.rows);
  ctx.log.info('precincts.vest_compared', {
    state,
    districts: vtds.length,
    precincts: vest.precincts.length,
    agree: result.agree,
    differ: result.differ,
    durationMs: Date.now() - started,
  });
  return {
    status: 'compared',
    counters: { 'vtd:vest_agree': result.agree, 'vtd:vest_differ': result.differ },
    report,
    edition: vest.edition,
  };
}

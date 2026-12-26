// The plans of the slowest tile statements, by EXPLAIN (ANALYZE, BUFFERS) (D-100):
//   pnpm exec tsx scripts/perf/tiles-explain.ts --record <json> --out <file> --database-url <url>
//   pnpm exec tsx scripts/perf/tiles-explain.ts --record <json> --out <file> --print-sql
// With --database-url (the stand-in's only) it runs each target's statement read-only and writes a
// Markdown file with one plan per target; with --print-sql it writes the prepared statements for
// psql on a host this machine cannot reach. Importing this file runs nothing.
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDb,
  createPool,
  districtBandForZoom,
  districtTileSql,
  maskBandForZoom,
  maskTileSql,
  officeTileSql,
  selectCoveredStates,
  selectTileIssueIds,
} from '@citizenrun/db';
import type { DistrictLevel, TileLayer } from '@citizenrun/db';
import { ISSUE_IDS, MAP_LEGEND, coverageAreas, maskStatesFor, tileOf } from '@citizenrun/shared';
import type { LngLat, MapLegend } from '@citizenrun/shared';
import {
  TILE_PERF_POINTS,
  TilesArgsError,
  assertStandInDatabaseUrl,
  parseTileRecord,
} from './tiles.ts';
import type { TileRecord } from './tiles.ts';

export type ExplainTarget = { layer: TileLayer; z: number; x: number; y: number; reason: string };
export type TileQuery = { sql: string; params: readonly unknown[] };
export type TileInputs = {
  version: string;
  issues: readonly string[];
  /** The moment an open seat is judged at. */
  now: Date;
  legend: MapLegend;
  maskStates: readonly string[];
};

export type ExplainArgs = {
  record: string;
  out: string;
  databaseUrl: string | null;
  printSql: boolean;
};

const DISTRICT_LEVEL_OF: Readonly<Partial<Record<TileLayer, DistrictLevel>>> = {
  'districts-federal': 'federal',
  'districts-state': 'state',
  'districts-county': 'county',
  'districts-local': 'local',
};

// A statement's own wait, so one slow plan cannot hold the run (2 minutes).
const EXPLAIN_TIMEOUT_MS = 120_000;

/** Parses --record and --out (required) and exactly one of --database-url and --print-sql. */
export function parseExplainArgs(argv: readonly string[]): ExplainArgs {
  const values = new Map<string, string>();
  let printSql = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--print-sql') {
      printSql = true;
      continue;
    }
    if (arg !== '--record' && arg !== '--out' && arg !== '--database-url') {
      throw new TilesArgsError(
        `unknown argument: ${arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag'}`,
      );
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new TilesArgsError(`${arg} needs a value`);
    }
    values.set(arg, value);
    i += 1;
  }
  const record = values.get('--record');
  const out = values.get('--out');
  if (record === undefined || out === undefined) {
    throw new TilesArgsError('--record and --out are required');
  }
  const databaseUrl = values.get('--database-url') ?? null;
  if ((databaseUrl === null) === !printSql) {
    throw new TilesArgsError('give exactly one of --database-url and --print-sql');
  }
  if (databaseUrl !== null) {
    assertStandInDatabaseUrl(databaseUrl);
  }
  return { record, out, databaseUrl, printSql };
}

/** The slowest HTTP sample of each group, and for each layer of the pre-warm the zoom with the largest p95 on the tile holding the first PERF point. */
export function explainTargets(record: TileRecord, firstPoint: LngLat): ExplainTarget[] {
  const targets: ExplainTarget[] = [];
  for (const group of record.http.groups) {
    let slowest = group.samples[0];
    for (const sample of group.samples) {
      if (slowest === undefined || sample.serverMs > slowest.serverMs) slowest = sample;
    }
    if (slowest === undefined) continue;
    targets.push({
      layer: group.layer,
      z: slowest.z,
      x: slowest.x,
      y: slowest.y,
      reason: `slowest HTTP tile of ${group.layer} band ${String(group.band)}: ${String(slowest.serverMs)} ms`,
    });
  }
  for (const [layer, perZoom] of Object.entries(record.prewarm?.p95Ms ?? {})) {
    let worst: { z: number; ms: number } | null = null;
    for (const [zoom, ms] of Object.entries(perZoom)) {
      const z = Number(zoom);
      if (worst === null || ms > worst.ms || (ms === worst.ms && z < worst.z)) worst = { z, ms };
    }
    if (worst === null || !isTileLayer(layer)) continue;
    const tile = tileOf(firstPoint, worst.z);
    targets.push({
      layer,
      z: worst.z,
      x: tile.x,
      y: tile.y,
      reason: `largest pre-warm p95 of ${layer}: zoom ${String(worst.z)}, ${String(worst.ms)} ms (the tile of the first measurement point)`,
    });
  }
  return targets;
}

function isTileLayer(layer: string): layer is TileLayer {
  return layer === 'offices' || layer === 'mask' || layer in DISTRICT_LEVEL_OF;
}

/** The statement the tile routes and the pre-warm build the target's tile with. */
export function targetStatement(
  target: ExplainTarget,
  inputs: TileInputs,
): ReturnType<typeof officeTileSql> {
  const { z, x, y } = target;
  if (target.layer === 'offices') {
    return officeTileSql({
      z,
      x,
      y,
      issues: inputs.issues,
      now: inputs.now,
      legend: inputs.legend,
    });
  }
  if (target.layer === 'mask') {
    const band = maskBandForZoom(z);
    if (band === null) throw new RangeError('The mask has no band at this zoom.');
    return maskTileSql({ z, x, y, band, version: inputs.version, states: inputs.maskStates });
  }
  const level = DISTRICT_LEVEL_OF[target.layer];
  const band = districtBandForZoom(z, level);
  if (level === undefined || band === null) {
    throw new RangeError('A district layer has no band at this zoom.');
  }
  return districtTileSql({
    z,
    x,
    y,
    level,
    band,
    issues: inputs.issues,
    now: inputs.now,
    legend: inputs.legend,
  });
}

/** The target's statement as text with $1..$k and its parameters, as the pg driver receives it. */
export function targetQuery(target: ExplainTarget, inputs: TileInputs): TileQuery {
  const query = targetStatement(target, inputs).toQuery({
    escapeName: (name) => `"${name.replaceAll('"', '""')}"`,
    escapeParam: (index) => `$${String(index + 1)}`,
    escapeString: (text) => `'${text.replaceAll("'", "''")}'`,
  });
  return { sql: query.sql, params: query.params };
}

/** A parameter as a PostgreSQL literal: numbers as written, strings quoted, a string array as ARRAY[...]::text[]. */
export function sqlLiteral(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('A parameter is not a finite number.');
    return String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return `ARRAY[${value.map((item) => sqlLiteral(item)).join(',')}]::text[]`;
  }
  throw new RangeError('A parameter has a type the explain text cannot write.');
}

/** PREPARE t<n> AS <the builder's SQL with $1..$k>; EXPLAIN (ANALYZE, BUFFERS) EXECUTE t<n>(<literals>); DEALLOCATE t<n>; */
export function preparedExplainText(n: number, query: TileQuery): string {
  const name = `t${String(n)}`;
  const args = query.params.map((param) => sqlLiteral(param)).join(', ');
  return [
    `PREPARE ${name} AS ${query.sql};`,
    `EXPLAIN (ANALYZE, BUFFERS) EXECUTE ${name}(${args});`,
    `DEALLOCATE ${name};`,
  ].join('\n');
}

/** The --print-sql inputs: ISSUE_IDS in issues.sort order and the mask states of the record's areas. */
export function printSqlInputs(record: TileRecord): TileInputs {
  return {
    version: record.tileVersion,
    issues: ISSUE_IDS,
    now: new Date(),
    legend: MAP_LEGEND,
    maskStates: maskStatesFor(record.areas),
  };
}

function label(n: number, target: ExplainTarget): string {
  return `t${String(n)} ${target.layer} ${String(target.z)}/${String(target.x)}/${String(target.y)}`;
}

/** The --print-sql file: each target's prepared EXPLAIN, labelled, inside one read-only transaction. */
export function printSqlText(record: TileRecord, firstPoint: LngLat): string {
  const inputs = printSqlInputs(record);
  const parts = ['begin read only;'];
  explainTargets(record, firstPoint).forEach((target, i) => {
    const n = i + 1;
    // \echo labels each plan in psql's output; the text holds no quote.
    parts.push(`\\echo '${label(n, target)}: ${target.reason.replaceAll("'", '')}'`);
    parts.push(preparedExplainText(n, targetQuery(target, inputs)));
  });
  parts.push('rollback;');
  return `${parts.join('\n')}\n`;
}

async function explainOnDatabase(
  record: TileRecord,
  databaseUrl: string,
  print: (line: string) => void,
): Promise<string> {
  const pool = createPool(databaseUrl, { max: 1, applicationName: 'perf-tiles' });
  try {
    const db = createDb(pool);
    const issues = await selectTileIssueIds(db);
    const maskStates = maskStatesFor(coverageAreas(await selectCoveredStates(db)));
    const inputs: TileInputs = {
      version: record.tileVersion,
      issues,
      now: new Date(),
      legend: MAP_LEGEND,
      maskStates,
    };
    const firstPoint = TILE_PERF_POINTS[0];
    if (firstPoint === undefined) throw new RangeError('No measurement point.');
    const sections = [
      '# Tile statements: EXPLAIN (ANALYZE, BUFFERS)',
      '',
      `Tile version ${record.tileVersion}, record of ${record.date}, environment ${record.environment}, device ${record.device}. Each statement ran once with \`explain (analyze, buffers, format text)\` inside \`begin read only\` and \`rollback\`, after the HTTP run, so its buffers may be warm.`,
    ];
    const client = await pool.connect();
    try {
      for (const [i, target] of explainTargets(record, firstPoint).entries()) {
        const query = targetQuery(target, inputs);
        await client.query('begin read only');
        let plan: string[];
        try {
          await client.query(`set local statement_timeout = ${String(EXPLAIN_TIMEOUT_MS)}`);
          const result = await client.query<{ 'QUERY PLAN': string }>(
            `explain (analyze, buffers, format text) ${query.sql}`,
            [...query.params],
          );
          plan = result.rows.map((row) => row['QUERY PLAN']);
        } finally {
          await client.query('rollback');
        }
        print(`tiles-explain: ${label(i + 1, target)} explained`);
        sections.push(
          '',
          `## ${String(i + 1)}. ${target.layer}, zoom ${String(target.z)}, tile ${String(target.x)}/${String(target.y)}`,
          '',
          `Layer \`${target.layer}\`, zoom ${String(target.z)}, tile ${String(target.x)}/${String(target.y)}. Reason: ${target.reason}.`,
          '',
          '```text',
          ...plan,
          '```',
        );
      }
    } finally {
      client.release();
    }
    return `${sections.join('\n')}\n`;
  } finally {
    await pool.end();
  }
}

/** Writes the plans or the prepared statements; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const print = (line: string): void => {
    console.log(line);
  };
  let args: ExplainArgs;
  try {
    args = parseExplainArgs(argv);
  } catch (error) {
    if (error instanceof TilesArgsError) {
      print(`tiles-explain: ${error.message}`);
      return 2;
    }
    throw error;
  }
  let record: TileRecord;
  try {
    record = parseTileRecord(await readFile(args.record, 'utf8'));
  } catch {
    print('tiles-explain: --record is not a tile record');
    return 2;
  }
  const firstPoint = TILE_PERF_POINTS[0];
  if (firstPoint === undefined) return 2;
  const text =
    args.databaseUrl === null
      ? printSqlText(record, firstPoint)
      : await explainOnDatabase(record, args.databaseUrl, print);
  await mkdir(dirname(args.out), { recursive: true });
  await writeFile(args.out, text);
  print(`tiles-explain: wrote ${String(explainTargets(record, firstPoint).length)} targets`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}

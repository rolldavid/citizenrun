// Stage 7's district overlap (P8-23): the past districts of each election year that match a current
// district, each covering the other by at least 99% of its area, computed by
// pipeline/sql/results/overlap.sql in a scratch database. A redrawn district gets no history.
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse/sync';
import { repoRoot } from '../lib/paths.ts';
import type { ScratchDb } from '../lib/scratch-db.ts';
import type { PastLayer } from '../sources/tiger-past.ts';

export const OVERLAP_SQL = 'pipeline/sql/results/overlap.sql';

export type PastShape = {
  readonly year: number;
  readonly layer: PastLayer;
  readonly geoid: string;
  readonly wkbHex: string;
};
export type CurrentShape = {
  readonly layer: PastLayer;
  readonly key: string;
  readonly wkbHex: string;
};

/** Output of the overlap SQL the stage cannot use: a bad line, or a past district matched twice. */
export class OverlapOutputError extends Error {
  override readonly name = 'OverlapOutputError';
}

function csvText(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function hexOnly(value: string): string {
  if (!/^[0-9a-f]+$/.test(value)) {
    throw new TypeError('a shape is lower-case hex WKB');
  }
  return value;
}

/** The SQL file's standard input: the past rows, `\.`, the current rows, `\.`. */
export function overlapInput(
  past: readonly PastShape[],
  current: readonly CurrentShape[],
): Readable {
  function* lines(): Iterable<string> {
    for (const shape of past) {
      yield `${String(shape.year)},${shape.layer},${csvText(shape.geoid)},${hexOnly(shape.wkbHex)}\n`;
    }
    yield '\\.\n';
    for (const shape of current) {
      yield `${shape.layer},${csvText(shape.key)},${hexOnly(shape.wkbHex)}\n`;
    }
    yield '\\.\n';
  }
  return Readable.from(lines());
}

/**
 * The SQL's CSV output as `${year}|${layer}|${pastGeoid}` -> current district key. A past district
 * matched to two current districts cannot happen under the two-way 99% rule, and throws.
 */
export function parseOverlapOutput(stdout: string): Map<string, string> {
  const records: string[][] = parse(stdout, { relax_column_count: true });
  const out = new Map<string, string>();
  for (const record of records) {
    const [year, layer, past, current] = record;
    if (
      record.length !== 4 ||
      year === undefined ||
      !/^\d{4}$/.test(year) ||
      (layer !== 'cd' && layer !== 'sldu' && layer !== 'sldl') ||
      past === undefined ||
      current === undefined
    ) {
      throw new OverlapOutputError('the overlap SQL wrote a line it does not define');
    }
    const key = `${year}|${layer}|${past}`;
    const known = out.get(key);
    if (known !== undefined && known !== current) {
      throw new OverlapOutputError('a past district matched two current districts');
    }
    out.set(key, current);
  }
  return out;
}

/** Runs the overlap SQL in the scratch database with the given shapes. */
export async function computeOverlap(
  db: ScratchDb,
  past: readonly PastShape[],
  current: readonly CurrentShape[],
): Promise<Map<string, string>> {
  const stdout = await db.run(join(repoRoot(), OVERLAP_SQL), overlapInput(past, current));
  return parseOverlapOutput(stdout);
}

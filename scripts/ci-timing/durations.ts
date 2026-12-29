// The committed per-file durations the shards are balanced by (D-1038), and the merge that
// refreshes them from the result records of a green run.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DurationTable } from './partition.ts';
import type { ResultRecord } from './records.ts';

export const DURATIONS_FILE = join(import.meta.dirname, 'durations.json');

/** The `files` table of a durations file; an unreadable or missing file gives an empty table. */
export function readDurationTable(file: string = DURATIONS_FILE): DurationTable {
  if (!existsSync(file)) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  const files =
    typeof parsed === 'object' && parsed !== null && 'files' in parsed ? parsed.files : null;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    return {};
  }
  const table: Record<string, number> = {};
  for (const [id, ms] of Object.entries(files)) {
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
      table[id] = ms;
    }
  }
  return table;
}

/**
 * The table after a run: every module of the results takes its measured duration, and the least of
 * them when several runs are given, since a slow runner adds to a file's time; a file the
 * suites no longer discover is dropped when `discovered` is given; other entries are kept.
 */
export function mergeDurations(
  table: DurationTable,
  results: readonly ResultRecord[],
  discovered: ReadonlySet<string> | null,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [id, ms] of Object.entries(table)) {
    if (discovered === null || discovered.has(id)) {
      merged[id] = ms;
    }
  }
  const measured = new Map<string, number>();
  for (const result of results) {
    for (const module of result.modules) {
      const ms = Math.max(0, Math.round(module.durationMs));
      measured.set(module.id, Math.min(ms, measured.get(module.id) ?? ms));
    }
  }
  for (const [id, ms] of measured) {
    merged[id] = ms;
  }
  return Object.fromEntries(
    Object.entries(merged).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** The text of a durations file: one entry per line, so a refresh reads as a plain diff. */
export function durationsText(files: Readonly<Record<string, number>>): string {
  const lines = Object.entries(files).map(([id, ms]) => `    ${JSON.stringify(id)}: ${String(ms)}`);
  return `{\n  "files": {\n${lines.join(',\n')}\n  }\n}\n`;
}

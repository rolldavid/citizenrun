// Prepares verified Ohio, Illinois, and Minnesota local officeholder tables into contact-free
// JSON projections inside the private owner-saves folder (NEVER inside the repository).
//
// Usage:
//   pnpm exec tsx pipeline/owner-saves/midwest-held-seats.ts --to "$OWNER_SAVES_DIR" --table /private/table.csv
//
// Guardrails:
// - Both `--to` and `--table` MUST reside strictly outside the repository root.
// - Reads only rows marked `load = yes`; strips all PII/contact columns in memory.
// - Prints aggregate counts only — never a person's name or file path.
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CsvFormatError } from '../lib/csv.ts';
import { repoRoot } from '../lib/paths.ts';
import {
  HELD_EMPTY_SEATS_CONFIG,
  HELD_EMPTY_SEATS_MAX_BYTES,
  parseHeldEmptySeatsCsv,
  projectHeldEmptySeats,
} from '../sources/state-local-rosters/midwest-held-seats-save.ts';
import type {
  HeldEmptySeatEntry,
  HeldEmptySeatsState,
} from '../sources/state-local-rosters/midwest-held-seats-save.ts';

class InputError extends Error {
  override readonly name = 'InputError';
}

const inside = (path: string, root: string) => path === root || path.startsWith(root + sep);

export type MidwestHeldSeatsReport = {
  readonly states: readonly HeldEmptySeatsState[];
  readonly offered: number;
  readonly skipped_load_no: number;
  readonly skipped_invalid: number;
  readonly by_state: Readonly<Record<HeldEmptySeatsState, number>>;
};

/** Validates a private CSV outside the repo and writes per-state contact-free JSON projections. */
export async function prepareMidwestHeldSeats(
  csvPath: string,
  dir: string,
  now: Date,
): Promise<MidwestHeldSeatsReport> {
  if (!isAbsolute(dir) || !isAbsolute(csvPath)) {
    throw new InputError('usage');
  }
  const root = await realpath(dir);
  const repo = await realpath(repoRoot());
  const file = await realpath(csvPath);
  const info = await lstat(csvPath);
  if (
    inside(root, repo) ||
    inside(repo, root) ||
    inside(file, repo) ||
    inside(file, root) ||
    !info.isFile() ||
    info.size > HELD_EMPTY_SEATS_MAX_BYTES ||
    !(await lstat(root)).isDirectory()
  ) {
    throw new InputError('input');
  }

  const bytes = await readFile(file);
  const parsed = await parseHeldEmptySeatsCsv(bytes, {
    today: now.toISOString().slice(0, 10),
  });
  if (parsed.entries.length === 0) {
    throw new InputError('no valid load=yes rows');
  }

  const grouped: Record<HeldEmptySeatsState, HeldEmptySeatEntry[]> = {
    OH: [],
    IL: [],
    MN: [],
  };
  for (const entry of parsed.entries) {
    grouped[entry.state].push(entry);
  }

  const writtenStates: HeldEmptySeatsState[] = [];
  for (const state of ['OH', 'IL', 'MN'] as const) {
    const stateEntries = grouped[state];
    if (stateEntries.length === 0) continue;
    const projected = projectHeldEmptySeats(state, stateEntries, now);
    if (projected === null) throw new InputError(`projection ${state}`);
    const outDir = join(root, HELD_EMPTY_SEATS_CONFIG[state].folder);
    await mkdir(outDir, { recursive: true, mode: 0o700 });
    if ((await realpath(outDir)) !== outDir) throw new InputError('folder');
    const existing = new Set(await readdir(outDir));
    if (existing.has(projected.name)) {
      throw new InputError(`${projected.name} already exists`);
    }
    await writeFile(join(outDir, projected.name), projected.body, { flag: 'wx', mode: 0o600 });
    writtenStates.push(state);
  }

  return {
    states: writtenStates,
    offered: parsed.entries.length,
    skipped_load_no: parsed.skippedLoadNo,
    skipped_invalid: parsed.skippedInvalid,
    by_state: {
      OH: grouped.OH.length,
      IL: grouped.IL.length,
      MN: grouped.MN.length,
    },
  };
}

const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  const [to, dir, flag, tablePath, ...rest] = process.argv.slice(2);
  if (to !== '--to' || !dir || flag !== '--table' || !tablePath || rest.length > 0) {
    process.stderr.write(
      'Use --to "$OWNER_SAVES_DIR" --table /private/local-names.csv (both paths must lie outside the repository).\n',
    );
    process.exitCode = 1;
  } else {
    try {
      const report = await prepareMidwestHeldSeats(tablePath, dir, new Date());
      process.stdout.write(`${JSON.stringify(report)}\n`);
    } catch (error) {
      const known = error instanceof InputError || error instanceof CsvFormatError;
      process.stderr.write(
        `Could not prepare held empty-seat projections. Stopped at: ${known ? error.message : 'input'}\n`,
      );
      process.exitCode = 1;
    }
  }
}

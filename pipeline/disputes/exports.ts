// PIPE-dispute-loop step 1: the worker's exports of open reports and active overrides, read from
// the pipeline's home and, when the workflow passes one, from a local folder laid out as the
// bucket's `record-reports/` and `record-overrides/` prefixes (`--exports-dir`). A line that fails
// its schema is counted and skipped, never logged: it carries a cited link.
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  RecordOverrideExportRowSchema,
  RecordReportExportRowSchema,
} from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow, RecordReportExportRow } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { MONEY_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

/** The overrides export's one file. */
export const OVERRIDES_FILE = 'current.ndjson.gz';
const REPORT_FILE = /^record-reports\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9-]{1,64}\.ndjson\.gz$/;

export function overridesExportKey(): string {
  return `${MONEY_PREFIXES.recordOverrides}${OVERRIDES_FILE}`;
}

/** The rows of one gzipped NDJSON export that parse; `skipped` counts the rest. */
function parseExport<T>(bytes: Uint8Array, schema: z.ZodType<T>): { rows: T[]; skipped: number } {
  let text: string;
  try {
    text = gunzipSync(bytes).toString('utf8');
  } catch {
    return { rows: [], skipped: 1 };
  }
  const rows: T[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      rows.push(parsed.data);
    } else {
      skipped += 1;
    }
  }
  return { rows, skipped };
}

/** Every file under `dir`, as `/`-separated paths relative to it; [] when `dir` does not exist. */
async function localFiles(dir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(dir, { recursive: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return entries.map((entry) => relative(dir, join(dir, entry)).split(sep).join('/')).sort();
}

function skippedLines(ctx: RunContext, source: 'reports' | 'overrides', skipped: number): void {
  if (skipped > 0) {
    ctx.log.warn('disputes.export_lines_skipped', { source, lines: skipped });
  }
}

/**
 * Every open report in every `record-reports/` file still kept (90 days), from the home and from
 * `exportsDir`; a report id seen twice is kept once (the newest file's row wins).
 */
export async function readReportExports(
  ctx: RunContext,
  exportsDir: string | null,
): Promise<RecordReportExportRow[]> {
  return (await readReportExportsCounted(ctx, exportsDir)).rows;
}

/** As readReportExports, with the number of lines skipped because they failed their schema. */
export async function readReportExportsCounted(
  ctx: RunContext,
  exportsDir: string | null,
): Promise<{ rows: RecordReportExportRow[]; skipped: number }> {
  const files: { key: string; bytes: () => Promise<Uint8Array | null> }[] = [];
  for await (const info of ctx.bucket.list(MONEY_PREFIXES.recordReports)) {
    if (REPORT_FILE.test(info.key)) {
      files.push({ key: info.key, bytes: () => ctx.bucket.getBytes(info.key) });
    }
  }
  if (exportsDir !== null) {
    for (const path of await localFiles(exportsDir)) {
      if (REPORT_FILE.test(path)) {
        files.push({ key: path, bytes: () => readFile(join(exportsDir, path)) });
      }
    }
  }
  files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byId = new Map<string, RecordReportExportRow>();
  let skipped = 0;
  for (const file of files) {
    const bytes = await file.bytes();
    if (bytes === null) {
      continue;
    }
    const parsed = parseExport(bytes, RecordReportExportRowSchema);
    skipped += parsed.skipped;
    for (const row of parsed.rows) {
      byId.set(row.report_id, row);
    }
  }
  skippedLines(ctx, 'reports', skipped);
  const rows = [...byId.values()].sort((a, b) =>
    a.report_id < b.report_id ? -1 : a.report_id > b.report_id ? 1 : 0,
  );
  return { rows, skipped };
}

/** `record-overrides/current.ndjson.gz`: the folder's copy wins when both exist; [] when absent. */
export async function readOverrideExport(
  ctx: RunContext,
  exportsDir: string | null,
): Promise<RecordOverrideExportRow[]> {
  return (await readOverrideExportCounted(ctx, exportsDir)).rows;
}

/** As readOverrideExport, with the number of lines skipped because they failed their schema. */
export async function readOverrideExportCounted(
  ctx: RunContext,
  exportsDir: string | null,
): Promise<{ rows: RecordOverrideExportRow[]; skipped: number }> {
  let bytes: Uint8Array | null = null;
  if (exportsDir !== null) {
    try {
      bytes = await readFile(join(exportsDir, overridesExportKey()));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
  }
  bytes ??= await ctx.bucket.getBytes(overridesExportKey());
  if (bytes === null) {
    return { rows: [], skipped: 0 };
  }
  const parsed = parseExport(bytes, RecordOverrideExportRowSchema);
  skippedLines(ctx, 'overrides', parsed.skipped);
  const byId = new Map(parsed.rows.map((row) => [row.override_id, row]));
  const rows = [...byId.values()].sort((a, b) =>
    a.override_id < b.override_id ? -1 : a.override_id > b.override_id ? 1 : 0,
  );
  return { rows, skipped: parsed.skipped };
}

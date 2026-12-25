// `money-exports pull` / `push` / `fetch`: copies the worker's exports out of a deployed
// environment's `DATA_*` bucket (production's in `reports-pull`) into a temporary folder, pushes
// them into the pipeline's home bucket under `pipeline-state/pulled-exports/money-exports/`, and
// fetches them back into a temporary folder for `money-bundle --exports-dir` and
// `records-bundle --exports-dir`. Covers every object under `record-reports/` (90 days) and
// `record-overrides/current.ndjson.gz`. Each line is parsed only to count it: a line that fails
// its schema is counted, never logged, because it carries a cited link.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  RecordOverrideExportRowSchema,
  RecordReportExportRowSchema,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { MONEY_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

const OVERRIDES_KEY = `${MONEY_PREFIXES.recordOverrides}current.ndjson.gz`;
// The worker's export file names; any other key is skipped and counted.
const REPORT_FILE = /^record-reports\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9-]{1,64}\.ndjson\.gz$/;
/** Where pulled production money/records exports are stored inside the pipeline's home bucket. */
export const PULLED_MONEY_EXPORTS_PREFIX = 'pipeline-state/pulled-exports/money-exports/';

export type ExportsPullReport = {
  readonly reportFiles: number;
  readonly reportRows: number;
  readonly reportInvalid: number;
  readonly overrideFiles: number;
  readonly overrideRows: number;
  readonly overrideInvalid: number;
  /** Keys under `record-reports/` that are not export files: neither copied nor read. */
  readonly skippedKeys: number;
};

/** The lines of one gzipped NDJSON file that parse with `schema`, and the rest. */
function countLines(bytes: Uint8Array, schema: z.ZodType): { rows: number; invalid: number } {
  let text: string;
  try {
    text = gunzipSync(bytes).toString('utf8');
  } catch {
    return { rows: 0, invalid: 1 };
  }
  let rows = 0;
  let invalid = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      invalid += 1;
      continue;
    }
    if (schema.safeParse(value).success) {
      rows += 1;
    } else {
      invalid += 1;
    }
  }
  return { rows, invalid };
}

async function writeOut(dir: string, key: string, bytes: Uint8Array): Promise<void> {
  const target = join(dir, key);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

/** Copies the exports to `<dir>/<key>` unchanged; logs counts only. Nothing to copy is not an error. */
export async function pullMoneyExports(
  ctx: RunContext,
  opts: { readonly out: string },
): Promise<ExportsPullReport> {
  let reportFiles = 0;
  let reportRows = 0;
  let reportInvalid = 0;
  let skippedKeys = 0;
  const reportKeys: string[] = [];
  for await (const info of ctx.bucket.list(MONEY_PREFIXES.recordReports)) {
    if (REPORT_FILE.test(info.key)) {
      reportKeys.push(info.key);
    } else {
      skippedKeys += 1;
    }
  }
  for (const key of reportKeys.sort()) {
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) {
      continue;
    }
    await writeOut(opts.out, key, bytes);
    const counted = countLines(bytes, RecordReportExportRowSchema);
    reportFiles += 1;
    reportRows += counted.rows;
    reportInvalid += counted.invalid;
  }

  let overrideFiles = 0;
  let overrideRows = 0;
  let overrideInvalid = 0;
  const overrides = await ctx.bucket.getBytes(OVERRIDES_KEY);
  if (overrides !== null) {
    await writeOut(opts.out, OVERRIDES_KEY, overrides);
    const counted = countLines(overrides, RecordOverrideExportRowSchema);
    overrideFiles = 1;
    overrideRows = counted.rows;
    overrideInvalid = counted.invalid;
  }

  const report: ExportsPullReport = {
    reportFiles,
    reportRows,
    reportInvalid,
    overrideFiles,
    overrideRows,
    overrideInvalid,
    skippedKeys,
  };
  ctx.log.info('money.exports_pulled', { ...report });
  return report;
}

export type ExportsPushReport = {
  readonly reportFiles: number;
  readonly overrideFiles: number;
  readonly deletedKeys: number;
  readonly skippedKeys: number;
};

export type ExportsFetchReport = {
  readonly reportFiles: number;
  readonly overrideFiles: number;
};

async function localFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/**
 * Uploads pulled exports from `from` into the home bucket under `PULLED_MONEY_EXPORTS_PREFIX`,
 * pruning stale keys from earlier pulls. An empty or absent folder clears stale exports and exits
 * cleanly.
 */
export async function pushMoneyExports(
  ctx: RunContext,
  opts: { readonly from: string },
): Promise<ExportsPushReport> {
  let reportFiles = 0;
  let overrideFiles = 0;
  let skippedKeys = 0;
  const kept = new Set<string>();

  for (const rel of await localFiles(opts.from)) {
    const isReport = REPORT_FILE.test(rel);
    const isOverride = rel === OVERRIDES_KEY;
    if (!isReport && !isOverride) {
      skippedKeys += 1;
      continue;
    }
    const bytes = await readFile(join(opts.from, rel));
    const destKey = `${PULLED_MONEY_EXPORTS_PREFIX}${rel}`;
    await ctx.bucket.putBytes(destKey, bytes, 'application/gzip');
    kept.add(destKey);
    if (isReport) {
      reportFiles += 1;
    } else {
      overrideFiles += 1;
    }
  }

  const stale: string[] = [];
  for await (const info of ctx.bucket.list(PULLED_MONEY_EXPORTS_PREFIX)) {
    if (!kept.has(info.key)) {
      stale.push(info.key);
    }
  }
  if (stale.length > 0) {
    await ctx.bucket.delete(stale);
  }

  const report: ExportsPushReport = {
    reportFiles,
    overrideFiles,
    deletedKeys: stale.length,
    skippedKeys,
  };
  ctx.log.info('money.exports_pushed', { ...report });
  return report;
}

/**
 * Fetches pushed exports from the home bucket (`PULLED_MONEY_EXPORTS_PREFIX`) into `<out>/<key>`
 * for `money-bundle --exports-dir` and `records-bundle --exports-dir`. Nothing stored is not an
 * error.
 */
export async function fetchMoneyExports(
  ctx: RunContext,
  opts: { readonly out: string },
): Promise<ExportsFetchReport> {
  let reportFiles = 0;
  let overrideFiles = 0;
  const items: { readonly bucketKey: string; readonly rel: string; readonly isReport: boolean }[] =
    [];

  for await (const info of ctx.bucket.list(PULLED_MONEY_EXPORTS_PREFIX)) {
    const rel = info.key.slice(PULLED_MONEY_EXPORTS_PREFIX.length);
    if (REPORT_FILE.test(rel)) {
      items.push({ bucketKey: info.key, rel, isReport: true });
    } else if (rel === OVERRIDES_KEY) {
      items.push({ bucketKey: info.key, rel, isReport: false });
    }
  }

  items.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const item of items) {
    const bytes = await ctx.bucket.getBytes(item.bucketKey);
    if (bytes === null) {
      continue;
    }
    await writeOut(opts.out, item.rel, bytes);
    if (item.isReport) {
      reportFiles += 1;
    } else {
      overrideFiles += 1;
    }
  }

  const report: ExportsFetchReport = { reportFiles, overrideFiles };
  ctx.log.info('money.exports_fetched', { ...report });
  return report;
}

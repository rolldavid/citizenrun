// `field-reports pull` / `push` / `fetch`: copies a deployed environment's field-report exports
// out of its `DATA_*` bucket (production's in `field-reports-pull`) into a temporary folder,
// pushes them into the pipeline's home bucket under `pipeline-state/pulled-exports/field-reports/`,
// and fetches them back into a temporary folder for `field-reports --from`. Only rows that parse
// with FieldReportExportRowSchema are copied: a line that fails is dropped and counted, never
// written and never logged.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { bucketKeys, loggedKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  FieldReportsFromError,
  PULL_FILE,
  PULL_FORMAT,
  exportDate,
  parseExport,
} from './field-reports.ts';

// Only the pipeline's home holds this prefix.
const HOME_PREFIX = 'pipeline-state/';
/** Where pulled production field-report exports are stored inside the pipeline's home bucket. */
export const PULLED_FIELD_REPORTS_PREFIX = 'pipeline-state/pulled-exports/field-reports/';
const PullMetaSchema = z.object({ format: z.literal(PULL_FORMAT) });
const MS_PER_DAY = 86_400_000;

export type PullResult = {
  readonly exports: number;
  readonly rows: number;
  readonly invalidRows: number;
  /** The first UTC date pulled, `YYYY-MM-DD`. */
  readonly since: string;
};

/** The bucket is the pipeline's home; a pull reads a deployed environment's exports only. */
export class PullSourceError extends Error {
  override readonly name = 'PullSourceError';

  constructor() {
    super("the bucket is the pipeline's home, whose exports are read without a pull");
  }
}

async function holdsKey(bucket: DataBucket, prefix: string): Promise<boolean> {
  for await (const info of bucket.list(prefix)) {
    if (info.key.startsWith(prefix)) return true;
  }
  return false;
}

function utcDate(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * Writes the valid rows of every export of the last `sinceDays` UTC dates, today included, to
 * `<out>/field-reports/<date>/<file>`, then `<out>/pull.json`, always and last. A dry run counts
 * and writes nothing. Throws PullSourceError when the bucket holds the pipeline's state.
 */
export async function pullFieldReports(
  ctx: RunContext,
  opts: { readonly sinceDays: number; readonly out: string; readonly dryRun: boolean },
): Promise<PullResult> {
  if (await holdsKey(ctx.bucket, HOME_PREFIX)) throw new PullSourceError();
  const since = utcDate(ctx.now.getTime() - (opts.sinceDays - 1) * MS_PER_DAY);
  const keys: string[] = [];
  for await (const info of ctx.bucket.list(bucketKeys.fieldReportsPrefix())) {
    const date = exportDate(info.key);
    if (date !== null && date >= since) keys.push(info.key);
  }
  let exports = 0;
  let rows = 0;
  let invalidRows = 0;
  for (const key of keys.sort()) {
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) continue;
    const parsed = parseExport(bytes);
    if (parsed === null) {
      ctx.log.warn('field_reports.export_unreadable', { objectKey: loggedKey(key) });
      continue;
    }
    exports += 1;
    rows += parsed.rows.length;
    invalidRows += parsed.invalidLines.length;
    if (!opts.dryRun) {
      // The key's form is checked above, so it names a file inside the folder.
      const target = join(opts.out, key);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, encodeNdjsonGz(parsed.rows));
    }
  }
  const result: PullResult = { exports, rows, invalidRows, since };
  if (!opts.dryRun) {
    await mkdir(opts.out, { recursive: true });
    await writeFile(
      join(opts.out, PULL_FILE),
      `${JSON.stringify({ format: PULL_FORMAT, since, exports, rows, invalidRows })}\n`,
    );
  }
  ctx.log.info('field_reports.pull.done', { ...result });
  return result;
}

export type PushFieldReportsResult = {
  readonly exports: number;
  readonly rows: number;
  readonly invalidRows: number;
  readonly deleted: number;
};

export type FetchFieldReportsResult = {
  readonly present: boolean;
  readonly exports: number;
};

async function localExportKeys(dir: string): Promise<string[]> {
  try {
    const root = join(dir, bucketKeys.fieldReportsPrefix());
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
      .filter((key) => exportDate(key) !== null)
      .sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * Uploads a folder written by `field-reports pull` into the home bucket under
 * `PULLED_FIELD_REPORTS_PREFIX`, writing `pull.json` last and pruning stale files from prior runs.
 * Throws FieldReportsFromError when `from` holds no valid `pull.json`.
 */
export async function pushFieldReports(
  ctx: RunContext,
  opts: { readonly from: string; readonly dryRun: boolean },
): Promise<PushFieldReportsResult> {
  let metaBytes: Buffer;
  try {
    metaBytes = await readFile(join(opts.from, PULL_FILE));
  } catch {
    throw new FieldReportsFromError();
  }
  let metaValue: unknown;
  try {
    metaValue = JSON.parse(metaBytes.toString('utf8'));
  } catch {
    throw new FieldReportsFromError();
  }
  if (!PullMetaSchema.safeParse(metaValue).success) {
    throw new FieldReportsFromError();
  }

  const keys = await localExportKeys(opts.from);
  const kept = new Set<string>();
  let exports = 0;
  let rows = 0;
  let invalidRows = 0;

  for (const key of keys) {
    const bytes = await readFile(join(opts.from, key));
    const parsed = parseExport(bytes);
    if (parsed === null) {
      ctx.log.warn('field_reports.export_unreadable', { objectKey: loggedKey(key) });
      continue;
    }
    const suffix = key.slice(bucketKeys.fieldReportsPrefix().length);
    const destKey = `${PULLED_FIELD_REPORTS_PREFIX}${suffix}`;
    kept.add(destKey);
    exports += 1;
    rows += parsed.rows.length;
    invalidRows += parsed.invalidLines.length;
    if (!opts.dryRun) {
      await ctx.bucket.putBytes(destKey, encodeNdjsonGz(parsed.rows), 'application/gzip');
    }
  }

  const metaKey = `${PULLED_FIELD_REPORTS_PREFIX}${PULL_FILE}`;
  kept.add(metaKey);
  if (!opts.dryRun) {
    await ctx.bucket.putBytes(metaKey, metaBytes, 'application/json');
  }

  const stale: string[] = [];
  for await (const info of ctx.bucket.list(PULLED_FIELD_REPORTS_PREFIX)) {
    if (!kept.has(info.key)) {
      stale.push(info.key);
    }
  }
  if (!opts.dryRun && stale.length > 0) {
    await ctx.bucket.delete(stale);
  }

  const result: PushFieldReportsResult = { exports, rows, invalidRows, deleted: stale.length };
  ctx.log.info('field_reports.push.done', { ...result });
  return result;
}

/**
 * Fetches pushed field-report exports from the home bucket into `out` in the layout
 * `field-reports --from` expects (`field-reports/<date>/<file>.ndjson.gz` and `pull.json` last).
 * When no `pull.json` exists in the home bucket, writes nothing and returns `present: false`.
 */
export async function fetchFieldReports(
  ctx: RunContext,
  opts: { readonly out: string; readonly dryRun: boolean },
): Promise<FetchFieldReportsResult> {
  const metaKey = `${PULLED_FIELD_REPORTS_PREFIX}${PULL_FILE}`;
  const metaBytes = await ctx.bucket.getBytes(metaKey);
  if (metaBytes === null) {
    const result: FetchFieldReportsResult = { present: false, exports: 0 };
    ctx.log.info('field_reports.fetch.done', { ...result });
    return result;
  }
  let metaValue: unknown;
  try {
    metaValue = JSON.parse(Buffer.from(metaBytes).toString('utf8'));
  } catch {
    ctx.log.warn('field_reports.pull_meta_invalid', { objectKey: metaKey });
    return { present: false, exports: 0 };
  }
  if (!PullMetaSchema.safeParse(metaValue).success) {
    ctx.log.warn('field_reports.pull_meta_invalid', { objectKey: metaKey });
    return { present: false, exports: 0 };
  }

  const keys: { readonly bucketKey: string; readonly relKey: string }[] = [];
  for await (const info of ctx.bucket.list(PULLED_FIELD_REPORTS_PREFIX)) {
    if (info.key === metaKey) continue;
    const suffix = info.key.slice(PULLED_FIELD_REPORTS_PREFIX.length);
    const relKey = `${bucketKeys.fieldReportsPrefix()}${suffix}`;
    if (exportDate(relKey) !== null) {
      keys.push({ bucketKey: info.key, relKey });
    }
  }
  keys.sort((a, b) => (a.relKey < b.relKey ? -1 : a.relKey > b.relKey ? 1 : 0));

  let exports = 0;
  for (const { bucketKey, relKey } of keys) {
    const bytes = await ctx.bucket.getBytes(bucketKey);
    if (bytes === null) continue;
    exports += 1;
    if (!opts.dryRun) {
      const target = join(opts.out, relKey);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
  }

  if (!opts.dryRun) {
    await mkdir(opts.out, { recursive: true });
    await writeFile(join(opts.out, PULL_FILE), metaBytes);
  }

  const result: FetchFieldReportsResult = { present: true, exports };
  ctx.log.info('field_reports.fetch.done', { ...result });
  return result;
}

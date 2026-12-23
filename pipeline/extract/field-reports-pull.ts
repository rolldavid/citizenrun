// `field-reports pull --since-days <n> --out <dir>` (PIPE-promote): the `field-reports-pull` job's
// copy of a deployed environment's field-report exports out of the `DATA_*` bucket (production's in
// that job) into `<dir>`, which the job uploads as an artifact kept one day and
// `field-reports --from <dir>` reads. A public repository's artifacts can be downloaded while they
// exist, so only rows that parse with FieldReportExportRowSchema leave the bucket (D-116): a line
// that fails is dropped and counted, never written and never logged.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bucketKeys, loggedKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { PULL_FILE, PULL_FORMAT, exportDate, parseExport } from './field-reports.ts';

// Only the pipeline's home holds this prefix (PIPE-bucket-layout).
const HOME_PREFIX = 'pipeline-state/';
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

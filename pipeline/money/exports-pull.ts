// `money-exports pull --out <dir>` (PIPE-dispute-loop): the `reports-pull` job's copy of the
// worker's exports out of the `DATA_*` bucket (production's in that job) into `<dir>/<key>`, which
// the job uploads as an artifact kept one day and `money-bundle --exports-dir` reads. Every object
// under `record-reports/` (the worker keeps 90 days) and `record-overrides/current.ndjson.gz`.
// Each line is parsed only to count it: a line that fails its schema is counted, never logged,
// because it carries a cited link.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  RecordOverrideExportRowSchema,
  RecordReportExportRowSchema,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { MONEY_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

const OVERRIDES_KEY = `${MONEY_PREFIXES.recordOverrides}current.ndjson.gz`;
// The worker's export file names (J-record-reports.export); any other key is skipped and counted.
const REPORT_FILE = /^record-reports\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9-]{1,64}\.ndjson\.gz$/;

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

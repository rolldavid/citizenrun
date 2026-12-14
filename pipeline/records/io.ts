// Stage 13's ingest output and state I/O: thin wrappers over PIPE-runner's stage-output writer and
// reader, and the one writer of `pipeline-state/records/`. No storage rule of its own.
import { createHash } from 'node:crypto';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext, StageOutput } from '../lib/runner.ts';
import { RecordsIngestReportSchema } from './rows.ts';
import type { RecordsIngestFile, RecordsIngestReport } from './rows.ts';

export type RecordsIngestStage =
  's13-records-congress' | 's13-records-openstates' | 's13-records-local';

/** The report's file name beside the NDJSON files. */
export const INGEST_REPORT_FILE = 'report.json';

const STATE_PREFIX = 'pipeline-state/records/';
const STATE_KEY = /^pipeline-state\/records\/[a-z0-9][a-z0-9._/-]*\.(ndjson\.gz|json)$/;

/** A stage writer without `writeJson`: only a test's stub writer lacks it. */
export class StageOutputJsonError extends Error {
  override readonly name = 'StageOutputJsonError';

  constructor() {
    super('the stage writer cannot write a JSON file');
  }
}

/** A `pipeline-state/records/` key that is not one, or a JSON state given other than one value. */
export class RecordsStateKeyError extends RangeError {
  override readonly name = 'RecordsStateKeyError';
}

/** Validates every row with `schema`, then writes `<file>.ndjson.gz` through the runner's writer. */
export async function writeRecordsRows<T>(
  out: StageOutput,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
  rows: Iterable<T> | AsyncIterable<T>,
): Promise<{ rows: number; sha256: string }> {
  async function* checked(): AsyncIterable<Readonly<Record<string, unknown>>> {
    for await (const row of rows as AsyncIterable<T>) {
      yield schema.parse(row) as Readonly<Record<string, unknown>>;
    }
  }
  const written = await out.writeRows(file, checked());
  return { rows: written.rows, sha256: written.sha256 };
}

/**
 * The rows of one file of the newest complete output of `stage` for `scope` (PIPE-runner rule 1),
 * checked against its `_meta.json` hash. Nothing when the scope has no complete output or the
 * output does not list the file.
 */
export async function* readRecordsRows<T>(
  ctx: RunContext,
  stage: RecordsIngestStage,
  scope: string,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
): AsyncIterable<T> {
  const meta = await readStageMeta(ctx.bucket, stage, scope);
  if (meta === null || !meta.files.some((entry) => entry.name === file)) {
    return;
  }
  yield* readStageRows(ctx.bucket, stage, scope, file, schema);
}

/** Writes `report.json` through the runner's writer, validated first. */
export async function writeIngestReport(
  out: StageOutput,
  report: RecordsIngestReport,
): Promise<void> {
  if (out.writeJson === undefined) {
    throw new StageOutputJsonError();
  }
  await out.writeJson(INGEST_REPORT_FILE, report, RecordsIngestReportSchema);
}

/** The report of the newest complete output of `stage` for `scope`; null when there is none. */
export async function readPreviousReport(
  ctx: RunContext,
  stage: RecordsIngestStage,
  scope: string,
): Promise<RecordsIngestReport | null> {
  const meta = await readStageMeta(ctx.bucket, stage, scope);
  const entry = meta?.files.find((file) => file.name === INGEST_REPORT_FILE);
  if (entry === undefined) {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(bucketKeys.stageOut(stage, scope, INGEST_REPORT_FILE));
  if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
    ctx.log.warn('records.report_unreadable', { stage, scope });
    return null;
  }
  const parsed = RecordsIngestReportSchema.safeParse(
    JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
  );
  if (!parsed.success) {
    ctx.log.warn('records.report_unreadable', { stage, scope });
    return null;
  }
  return parsed.data;
}

/**
 * Writes one `pipeline-state/records/` object, validating every row first: gzip NDJSON for a
 * `.ndjson.gz` key, or the one value of `rows` as JSON for a `.json` key (`dump-cursor.json`). The
 * stages call it only from `afterCommit`, after the state's `_meta.json` is written, so a failed
 * run never leaves a version map or a selection newer than the output it describes.
 */
export async function writeRecordsState(
  ctx: RunContext,
  key: string,
  rows: readonly unknown[],
  schema: z.ZodType,
): Promise<void> {
  if (!key.startsWith(STATE_PREFIX) || !STATE_KEY.test(key) || key.includes('..')) {
    throw new RecordsStateKeyError('not a pipeline-state/records/ key');
  }
  const parsed: unknown[] = rows.map((row) => schema.parse(row));
  if (key.endsWith('.json')) {
    if (parsed.length !== 1) {
      throw new RecordsStateKeyError('a JSON state object holds one value');
    }
    await ctx.bucket.putJson(key, parsed[0], schema);
  } else {
    await ctx.bucket.putBytes(
      key,
      encodeNdjsonGz(parsed as readonly Readonly<Record<string, unknown>>[]),
      'application/gzip',
    );
  }
  ctx.log.info('records.state_written', { objectKey: key, rows: parsed.length });
}

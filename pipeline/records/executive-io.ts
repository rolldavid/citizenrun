// PIPE-records-executive's output (DL-S17 A3): one scope's rows, its two queues and its report,
// written through PIPE-runner's stage writer under `stage-out/s13-records-executive/<scope>/`
// (the runner writes `_meta.json` after them), and read back whole for `records-build`.
import { createHash } from 'node:crypto';
import { BExecutiveActionSchema } from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageOutput, StageResult } from '../lib/runner.ts';
import type {
  AgenciesUnmatchedFile,
  ExecutiveOutput,
  ExecutiveQueues,
  ExecutiveReport,
  ExecutiveRow,
  HolderConflictsFile,
} from './executive-types.ts';
import {
  AgenciesUnmatchedFileSchema,
  ExecutiveReportSchema,
  ExecutiveScopeSchema,
  HolderConflictsFileSchema,
} from './executive-types.ts';
import { StageOutputJsonError } from './io.ts';

export const EXECUTIVE_STAGE = 's13-records-executive' as const;

/** The files of one scope's output, in the order they are written. */
export const EXECUTIVE_FILES = {
  actions: 'actions',
  holderConflicts: 'holder-conflicts.json',
  agenciesUnmatched: 'agencies-unmatched.json',
  report: 'report-executive.json',
} as const;

/** Rows, queues or a report that do not belong to the scope written, or two rows with one key. */
export class ExecutiveOutputError extends Error {
  override readonly name = 'ExecutiveOutputError';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Writes one scope's output through the runner's writer: `actions.ndjson.gz` (every row checked
 * with B-executive_actions, sorted by key), `holder-conflicts.json`, `agencies-unmatched.json` and
 * `report-executive.json`. The same inputs give the same bytes, whatever their order. The runner
 * copies the parts to their names and writes `_meta.json` last (PIPE-runner rule 1).
 */
export async function writeExecutiveOutput(
  out: StageOutput,
  scope: string,
  rows: readonly ExecutiveRow[],
  queues: ExecutiveQueues,
  report: ExecutiveReport,
): Promise<StageResult['files']> {
  const writeJson = out.writeJson?.bind(out);
  if (writeJson === undefined) {
    throw new StageOutputJsonError();
  }
  const scopeCode = ExecutiveScopeSchema.parse(scope);
  if (report.scope !== scopeCode) {
    throw new ExecutiveOutputError('the report is of another scope');
  }
  const sorted = rows.map((row) => BExecutiveActionSchema.parse(row));
  sorted.sort((a, b) => byteOrder(a.key, b.key));
  for (let i = 0; i < sorted.length; i += 1) {
    const row = sorted[i];
    if (row === undefined) continue;
    if (row.scope !== scopeCode) {
      throw new ExecutiveOutputError('a row of another scope');
    }
    if (i > 0 && sorted[i - 1]?.key === row.key) {
      throw new ExecutiveOutputError('two rows share an executive action key');
    }
  }
  const conflicts: HolderConflictsFile = {
    scope: scopeCode,
    entries: [...queues.holderConflicts].sort((a, b) => byteOrder(a.key, b.key)),
  };
  const agencies: AgenciesUnmatchedFile = {
    scope: scopeCode,
    entries: [...queues.agenciesUnmatched].sort(
      (a, b) =>
        byteOrder(a.state, b.state) ||
        byteOrder(a.agency, b.agency) ||
        byteOrder(a.reason, b.reason),
    ),
  };
  const files: { name: string; rows: number; sha256: string }[] = [];
  files.push(await out.writeRows(EXECUTIVE_FILES.actions, sorted));
  files.push(
    await writeJson(EXECUTIVE_FILES.holderConflicts, conflicts, HolderConflictsFileSchema),
  );
  files.push(
    await writeJson(EXECUTIVE_FILES.agenciesUnmatched, agencies, AgenciesUnmatchedFileSchema),
  );
  files.push(await writeJson(EXECUTIVE_FILES.report, report, ExecutiveReportSchema));
  return files;
}

/** One scope's newest complete output, as `records-build` copies it. */
export type LatestExecutiveOutput = ExecutiveOutput & {
  readonly scope: string;
  readonly meta: StageMeta;
};

async function readJsonFile<T>(
  ctx: RunContext,
  meta: StageMeta,
  scope: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T> {
  const entry = meta.files.find((file) => file.name === name);
  const bytes =
    entry === undefined
      ? null
      : await ctx.bucket.getBytes(bucketKeys.stageOut(EXECUTIVE_STAGE, scope, name));
  if (
    entry === undefined ||
    bytes === null ||
    createHash('sha256').update(bytes).digest('hex') !== entry.sha256
  ) {
    throw new StageOutputMismatchError(EXECUTIVE_STAGE, scope, name);
  }
  return schema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown);
}

/**
 * The scope's newest complete executive output (PIPE-runner rule 1): every file `_meta.json` lists,
 * each checked against its hash. Null when the scope has no `_meta.json`;
 * StageOutputMismatchError when a listed file is absent or differs from its entry.
 */
export async function latestExecutiveOutput(
  ctx: RunContext,
  scope: string,
): Promise<LatestExecutiveOutput | null> {
  const scopeCode = ExecutiveScopeSchema.parse(scope);
  const meta = await readStageMeta(ctx.bucket, EXECUTIVE_STAGE, scopeCode);
  if (meta === null) {
    return null;
  }
  const rows: ExecutiveRow[] = [];
  for await (const row of readStageRows(
    ctx.bucket,
    EXECUTIVE_STAGE,
    scopeCode,
    EXECUTIVE_FILES.actions,
    BExecutiveActionSchema,
  )) {
    rows.push(row);
  }
  const conflicts = await readJsonFile(
    ctx,
    meta,
    scopeCode,
    EXECUTIVE_FILES.holderConflicts,
    HolderConflictsFileSchema,
  );
  const agencies = await readJsonFile(
    ctx,
    meta,
    scopeCode,
    EXECUTIVE_FILES.agenciesUnmatched,
    AgenciesUnmatchedFileSchema,
  );
  const report = await readJsonFile(
    ctx,
    meta,
    scopeCode,
    EXECUTIVE_FILES.report,
    ExecutiveReportSchema,
  );
  return {
    scope: scopeCode,
    meta,
    rows,
    queues: { holderConflicts: conflicts.entries, agenciesUnmatched: agencies.entries },
    report,
  };
}

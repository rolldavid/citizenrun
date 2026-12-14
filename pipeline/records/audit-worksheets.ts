// The audit worksheets (PIPE-records-audit): the CSV sheets the owner or an agent fills, the
// batch file promotion reads, and the run folder under `reports/records/audit/`, `run.json` last.
// What these files hold (D-414 plan choice 7): keys, blank verdict columns, quotes from bill text,
// public officials' names and their recorded votes. No note is written here.
import { z } from 'zod';
import { RECORDS_PREFIXES, recordsAuditKey } from '../lib/bucket.ts';
import type { RecordsAuditsFile } from '../lib/data-files.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { computeRunResult, monthlyResult } from './audit-check.ts';
import type { BMeasureLabel, BPositionClaim } from '@citizenrun/shared/kinds';
import { byteOrder, evidenceText, renderClaimLine } from './audit-draws.ts';
import type { FairnessLine, LinesContext, PoolLabel, RecallPoolRow } from './audit-draws.ts';
import type { AuditBatch } from './audit-promote.ts';

type AuditsFile = RecordsAuditsFile;

export const AuditRunMetaSchema = z.strictObject({
  run_id: z.string().min(1).max(80),
  body: z.string().min(1).max(80),
  draw: z.enum(['golive', 'recall', 'monthly', 'fairness']),
  drawn_on: z.iso.date(),
  rubric_version: z.string().regex(/^\d{4}\.\d+$/),
  recall_by: z.enum(['agent', 'owner']).nullable(),
  seed: z.string().min(1).max(200),
  sizes: z.record(z.string(), z.int().min(0)),
  continuation_seed: z.string().min(1).max(200).nullable(),
});
export type AuditRunMeta = z.infer<typeof AuditRunMetaSchema>;

/** One row of `labels.csv` (draw 1); the `verdict` and `rule` columns are written blank. */
export type LabelSheetRow = {
  label_key: string;
  measure_key: string;
  version_key: string;
  text_basis: string;
  quote: string;
  family_id: string;
  country: string | null;
  yes_means: string;
  clean: string | null;
  member_rows: number;
};

/** One row of `lines.csv` (draw 2); the `verdict` column is written blank. */
export type LineSheetRow = {
  claim_key: string;
  person_key: string;
  person_name: string;
  family_id: string;
  line: string;
  evidence: string;
};

/** A drawn label's sheet row: `member_rows` is its weight, the counted rows it touches. */
export function labelSheetRow(
  drawn: PoolLabel,
  label: BMeasureLabel,
  textBasis: string,
): LabelSheetRow {
  if (label.source_key !== drawn.labelKey) {
    throw new RangeError('the label row is not the drawn label');
  }
  return {
    label_key: drawn.labelKey,
    measure_key: drawn.measureKey,
    version_key: drawn.versionKey,
    text_basis: textBasis,
    quote: label.quote,
    family_id: drawn.familyId,
    country: label.country,
    yes_means: drawn.yesMeans,
    clean: label.clean,
    member_rows: drawn.weight,
  };
}

/** A drawn claim's sheet row: its rendered line and its evidence. */
export function lineSheetRow(
  claim: BPositionClaim,
  ctx: LinesContext,
  personName: string,
): LineSheetRow {
  return {
    claim_key: claim.source_key,
    person_key: claim.person_key,
    person_name: personName,
    family_id: claim.family_id,
    line: renderClaimLine(claim, ctx),
    evidence: evidenceText(claim),
  };
}

const RUN_FILE = 'run.json';
const BATCH_FILE = 'batch.ndjson.gz';
const FILE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+)+$/;

const LABEL_HEADER = [
  'label_key',
  'measure_key',
  'version_key',
  'text_basis',
  'quote',
  'family_id',
  'country',
  'yes_means',
  'clean',
  'member_rows',
  'verdict',
  'rule',
] as const;
const LINE_HEADER = [
  'claim_key',
  'person_key',
  'person_name',
  'family_id',
  'line',
  'evidence',
  'verdict',
] as const;
const RECALL_HEADER = [
  'measure_key',
  'identifier',
  'title',
  'version_key',
  'reason',
  'source_url',
  'belongs_under',
] as const;
const FAIRNESS_HEADER = [
  'family_id',
  'body_key',
  'line',
  'members',
  'example_person_key',
  'example_evidence',
  'signed_on',
] as const;

const BatchLineSchema = z.strictObject({
  label_key: z.string().min(1).max(600),
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
});

/** `reports/records/audit/<body|fairness>/<run id>/`; a monthly draw's run id is `monthly-<YYYY-MM-DD>`. */
export function auditRunPrefix(bodyOrFairness: string, runId: string): string {
  const key = recordsAuditKey(bodyOrFairness, runId, RUN_FILE);
  return key.slice(0, key.length - RUN_FILE.length);
}

function csvField(value: string | number | null): string {
  if (value === null) {
    return '';
  }
  const text = typeof value === 'number' ? String(value) : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** UTF-8 CSV with a header row and `\n` line ends; a field holding `,`, `"` or a line break is quoted, `"` doubled. */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | number | null)[])[],
): Uint8Array {
  const lines = [header, ...rows].map((row) => {
    if (row.length !== header.length) {
      throw new RangeError('a CSV row has as many fields as the header');
    }
    return row.map(csvField).join(',');
  });
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}

export function labelsCsv(rows: readonly LabelSheetRow[]): Uint8Array {
  return toCsv(
    LABEL_HEADER,
    rows.map((row) => [
      row.label_key,
      row.measure_key,
      row.version_key,
      row.text_basis,
      row.quote,
      row.family_id,
      row.country,
      row.yes_means,
      row.clean,
      row.member_rows,
      null,
      null,
    ]),
  );
}

export function linesCsv(rows: readonly LineSheetRow[]): Uint8Array {
  return toCsv(
    LINE_HEADER,
    rows.map((row) => [
      row.claim_key,
      row.person_key,
      row.person_name,
      row.family_id,
      row.line,
      row.evidence,
      null,
    ]),
  );
}

export function recallCsv(rows: readonly RecallPoolRow[]): Uint8Array {
  return toCsv(
    RECALL_HEADER,
    rows.map((row) => [
      row.measure_key,
      row.identifier,
      row.title,
      row.version_key,
      row.reason,
      row.source_url,
      null,
    ]),
  );
}

export function fairnessCsv(rows: readonly FairnessLine[]): Uint8Array {
  return toCsv(
    FAIRNESS_HEADER,
    rows.map((row) => [
      row.familyId,
      row.bodyKey,
      row.text,
      row.members,
      row.examplePersonKey,
      row.exampleEvidence,
      null,
    ]),
  );
}

/** NDJSON gz of `{ label_key, fingerprint }`, sorted by key. */
export function batchFile(batch: ReadonlyMap<string, string>): Uint8Array {
  const rows = [...batch.entries()]
    .sort((a, b) => byteOrder(a[0], b[0]))
    .map(([labelKey, fingerprint]) => BatchLineSchema.parse({ label_key: labelKey, fingerprint }));
  return encodeNdjsonGz(rows);
}

function contentTypeOf(name: string): string {
  if (name.endsWith('.csv')) return 'text/csv; charset=utf-8';
  if (name.endsWith('.json')) return 'application/json';
  if (name.endsWith('.gz')) return 'application/gzip';
  throw new RangeError('a worksheet file is .csv, .json or .gz');
}

/** Writes each file under `prefix` in name order, then `run.json` last. */
export async function writeAuditRun(
  ctx: RunContext,
  prefix: string,
  files: Readonly<Record<string, Uint8Array>>,
  meta: AuditRunMeta,
): Promise<void> {
  if (!prefix.startsWith(RECORDS_PREFIXES.audit) || !prefix.endsWith('/')) {
    throw new RangeError('an audit run prefix is a folder under reports/records/audit/');
  }
  const names = Object.keys(files).sort(byteOrder);
  for (const name of names) {
    if (!FILE_NAME.test(name) || name === RUN_FILE) {
      throw new RangeError('a worksheet file name is a plain name inside the run folder');
    }
    contentTypeOf(name);
  }
  for (const name of names) {
    const body = files[name];
    if (body !== undefined) {
      await ctx.bucket.putBytes(`${prefix}${name}`, body, contentTypeOf(name));
    }
  }
  await ctx.bucket.putJson(`${prefix}${RUN_FILE}`, meta, AuditRunMetaSchema);
  ctx.log.info('records.audit_run_written', { draw: meta.draw, files: names.length + 1 });
}

/** A batch file's lines, or null when it is absent. */
async function readBatch(ctx: RunContext, key: string): Promise<Map<string, string> | null> {
  const object = await ctx.bucket.getStream(key);
  if (object === null) {
    return null;
  }
  const labels = new Map<string, string>();
  for await (const line of readNdjsonGz(object.body, BatchLineSchema)) {
    labels.set(line.label_key, line.fingerprint);
  }
  return labels;
}

function errorKeys(
  labels: readonly { label: string; verdict: 'correct' | 'error' }[],
): Set<string> {
  return new Set(labels.filter((entry) => entry.verdict === 'error').map((entry) => entry.label));
}

/**
 * The batches promotion reads: each owner run with computed `passed` (dated by its
 * `composition_signed_on`) and each monthly entry (dated by its `drawn_on`, passed by
 * `monthlyResult`). A missing batch file is listed in `missing` and gives no batch.
 */
export async function readAuditBatches(
  ctx: RunContext,
  bodyKey: string,
  file: AuditsFile,
): Promise<{ batches: AuditBatch[]; missing: string[] }> {
  const batches: AuditBatch[] = [];
  const missing: string[] = [];
  for (const run of file.runs) {
    if (run.recall_by !== 'owner') {
      continue;
    }
    if (computeRunResult(run) === 'passed' && run.composition_signed_on !== null) {
      const key = `${auditRunPrefix(bodyKey, run.run_id)}${BATCH_FILE}`;
      const labels = await readBatch(ctx, key);
      if (labels === null) {
        missing.push(key);
      } else {
        batches.push({
          runId: run.run_id,
          kind: 'golive',
          promotedOn: run.composition_signed_on,
          passed: true,
          labels,
          errors: errorKeys(run.labels),
        });
      }
    }
    for (const entry of run.monthly) {
      const runId = `monthly-${entry.drawn_on}`;
      const key = `${auditRunPrefix(bodyKey, runId)}${BATCH_FILE}`;
      const labels = await readBatch(ctx, key);
      if (labels === null) {
        missing.push(key);
        continue;
      }
      batches.push({
        runId,
        kind: 'monthly',
        promotedOn: entry.drawn_on,
        passed: monthlyResult(entry.labels.map((label) => label.verdict)) === 'passed',
        labels,
        errors: errorKeys(entry.labels),
      });
    }
  }
  return { batches, missing };
}

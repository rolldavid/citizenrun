// The `s13-records` stage output: one scope's rows, its recall pool and its reports, written by
// `records-build` and read by `records-bundle` and the audit command. Parts first, then the final
// names, `_meta.json` last (PIPE-runner). The rows keep their directions here: the bundle nulls
// them, the audit draws read them (INV-79).
import { createHash } from 'node:crypto';
import { BodyKeySchema, BRollCallSchema, RECORDS_ROW_SCHEMAS } from '@citizenrun/shared/kinds';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BPositionClaim,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { checkoutGitSha } from '../bundle/publish.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import {
  StageFailedSchema,
  StageMetaSchema,
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
  verifyStageOutput,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageResult } from '../lib/runner.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import {
  AgenciesUnmatchedFileSchema,
  ExecutiveReportSchema,
  HolderConflictsFileSchema,
} from './executive-types.ts';
import type {
  AgenciesUnmatchedFile,
  ExecutiveReport,
  ExecutiveRow,
  HolderConflictsFile,
} from './executive-types.ts';
import { PriorOfficeQueueSchema } from './prior-office.ts';
import { PersonMatchProposalRowSchema } from './rows.ts';
import type {
  CoalitionPair,
  CompositionReport,
  MotionClassReport,
  RecallPoolReport,
  UnlabelledReport,
} from './reports.ts';
import type { StabilityReport } from './reports-stability.ts';

export const RECORDS_STAGE: StageId = 's13-records';

/** The nine row files of a scope, in the bundle's file order. */
export const SCOPE_ROW_FILES = [
  'record_bodies',
  'measures',
  'measure_versions',
  'measure_labels',
  'measure_sponsors',
  'roll_calls',
  'member_votes',
  'record_body_members',
  'position_claims',
] as const;
export type ScopeRowFile = (typeof SCOPE_ROW_FILES)[number];

export const RECALL_POOL_FILE = 'recall_pool';

/** One scope's rows, each sorted by `source_key` when written; the recall pool by body, then measure. */
export type ScopeRows = {
  readonly record_bodies: readonly BRecordBody[];
  readonly measures: readonly BMeasure[];
  readonly measure_versions: readonly BMeasureVersion[];
  readonly measure_labels: readonly BMeasureLabel[];
  readonly measure_sponsors: readonly BMeasureSponsor[];
  readonly roll_calls: readonly BRollCall[];
  readonly member_votes: readonly BMemberVote[];
  readonly record_body_members: readonly BRecordBodyMember[];
  readonly position_claims: readonly BPositionClaim[];
  readonly recallPool: readonly RecallPoolRow[];
};

/** One local body's person-match queue: the unlinked names of its members with their candidates. */
export const PersonMatchQueueSchema = z.strictObject({
  body_key: BodyKeySchema,
  proposals: z.array(PersonMatchProposalRowSchema),
});
export type PersonMatchQueue = z.infer<typeof PersonMatchQueueSchema>;
export type PriorOfficeQueue = z.infer<typeof PriorOfficeQueueSchema>;

/**
 * The review queues of a scope (PIPE-records-reports "Review queues"): reports, never bundle rows.
 * `readScopeOutput` always sets them; an output written before them reads as none.
 */
export type ScopeQueues = {
  readonly personMatches: readonly PersonMatchQueue[];
  readonly priorOffice: PriorOfficeQueue | null;
};

/** The report objects for the scope's bodies, each written as one `report-<name>.json`. */
export type ScopeReports = {
  readonly composition: { bodies: { body_key: string; report: CompositionReport }[] };
  readonly unlabelled: UnlabelledReport;
  readonly coalition: { pairs: CoalitionPair[] };
  readonly motionClasses: { bodies: MotionClassReport[] };
  readonly recallPool: RecallPoolReport;
  readonly stability: StabilityReport | null;
  readonly queues?: ScopeQueues;
};

/**
 * The scope's executive actions as `records-build` copied them from the newest complete
 * `s13-records-executive` output (DL-S17 A3): the rows, the two queues and the report.
 */
export type ScopeExecutive = {
  readonly rows: readonly ExecutiveRow[];
  readonly holderConflicts: HolderConflictsFile;
  readonly agenciesUnmatched: AgenciesUnmatchedFile;
  readonly report: ExecutiveReport;
};

/** The executive files of a scope output: the rows file's name, then the three JSON files. */
export const EXECUTIVE_ACTIONS_FILE = 'executive_actions';
export const SCOPE_EXECUTIVE_FILES = {
  holderConflicts: 'executive-holder-conflicts.json',
  agenciesUnmatched: 'executive-agencies-unmatched.json',
  report: 'report-executive.json',
} as const;

const ExecutiveJsonSchemas = {
  holderConflicts: HolderConflictsFileSchema,
  agenciesUnmatched: AgenciesUnmatchedFileSchema,
  report: ExecutiveReportSchema,
} as const;

/** The members of ScopeReports written as `report-<name>.json` (the queues have their own files). */
export type ScopeReportMember = Exclude<keyof ScopeReports, 'queues'>;

export type CheckLine = StageResult['checks'][number];
export type DatasetsBlock = StageResult['datasets'];

/** The report files of a scope output, by their member of ScopeReports. */
export const SCOPE_REPORT_FILES = {
  composition: 'report-composition.json',
  unlabelled: 'report-unlabelled.json',
  coalition: 'report-coalition.json',
  motionClasses: 'report-motion-classes.json',
  recallPool: 'report-recall-pool.json',
  stability: 'report-stability.json',
} as const satisfies Record<ScopeReportMember, string>;

/** The file of the scope's earlier-office queue. */
export const PRIOR_OFFICE_QUEUE_FILE = 'queue-prior-office.json';

const PERSON_MATCH_QUEUE_PREFIX = 'queue-person-matches-';

/** `queue-person-matches-<body key with : as _>.json`: one local body's person-match queue. */
export function personMatchQueueFile(bodyKey: string): string {
  return `${PERSON_MATCH_QUEUE_PREFIX}${bodyKey.replaceAll(':', '_')}.json`;
}

const Count = z.int().min(0);
const Key = z.string().min(1).max(600);

export const RecallPoolRowSchema: z.ZodType<RecallPoolRow> = z.strictObject({
  body_key: BodyKeySchema,
  measure_key: Key,
  identifier: z.string().max(200),
  title: z.string().max(4000),
  version_key: Key.nullable(),
  reason: z.enum(['no_label', 'screened_out']),
  source_url: z.string().max(2000),
});

const CompositionReportSchema = z.strictObject({
  since_year: z.int().min(2000).max(2100),
  measures_counted: Count,
  r_for_d_against: Count,
  d_for_r_against: Count,
  both_majorities: Count,
  procedural_only: Count,
  signed_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  procedural_split: z.record(z.string(), Count),
});

const ReportSchemas = {
  composition: z.strictObject({
    bodies: z.array(z.strictObject({ body_key: BodyKeySchema, report: CompositionReportSchema })),
  }),
  unlabelled: z.strictObject({
    bodies: z.array(
      z.strictObject({
        body_key: BodyKeySchema,
        measures: Count,
        by_party: z.array(
          z.strictObject({
            party: z.string().max(80),
            measures: Count,
            measure_keys: z.array(Key),
          }),
        ),
      }),
    ),
  }),
  coalition: z.strictObject({
    pairs: z.array(
      z.strictObject({
        body_key: BodyKeySchema,
        family_id: Key,
        label_a: Key,
        label_b: Key,
        overlap_bp: Count,
      }),
    ),
  }),
  motionClasses: z.strictObject({
    bodies: z.array(
      z.strictObject({
        body_key: BodyKeySchema,
        roll_calls: Count,
        by_kind: z.array(z.strictObject({ kind: BRollCallSchema.shape.kind, roll_calls: Count })),
        unknown_bp: Count.nullable(),
      }),
    ),
  }),
  recallPool: z.strictObject({
    bodies: z.array(
      z.strictObject({
        body_key: BodyKeySchema,
        no_label: Count,
        screened_out: Count,
        total: Count,
      }),
    ),
  }),
  stability: z
    .strictObject({
      sample_size: Count,
      fingerprint: z.string().max(200),
      last_run_fingerprint: z.string().max(200).nullable(),
      due: z.boolean(),
      status: z.literal('not_run'),
    })
    .nullable(),
} as const satisfies Record<ScopeReportMember, z.ZodType>;

/** A row of the scope that fails its schema: a defect of the build. Names the file and key only. */
export class ScopeRowInvalid extends Error {
  override readonly name = 'ScopeRowInvalid';

  constructor(file: string, key: string) {
    super(`a ${file} row of the scope output fails its schema: ${key}`);
  }
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function keyOf(row: unknown): string {
  const key = (row as { source_key?: unknown }).source_key;
  return typeof key === 'string' ? key : '(no key)';
}

/** Each row parsed with its schema (keys come back in schema order), sorted by `source_key`. */
function encodeRows(
  file: ScopeRowFile,
  rows: readonly unknown[],
): { bytes: Uint8Array; rows: number } {
  const schema = RECORDS_ROW_SCHEMAS[file];
  const parsed = rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      throw new ScopeRowInvalid(file, keyOf(row));
    }
    return result.data as Record<string, unknown> & { source_key: string };
  });
  parsed.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { bytes: encodeNdjsonGz(parsed), rows: parsed.length };
}

function encodePool(rows: readonly RecallPoolRow[]): { bytes: Uint8Array; rows: number } {
  const parsed = rows.map((row) => {
    const result = RecallPoolRowSchema.safeParse(row);
    if (!result.success) {
      throw new ScopeRowInvalid(RECALL_POOL_FILE, row.measure_key);
    }
    return result.data;
  });
  parsed.sort(
    (a, b) =>
      byteOrder(a.body_key, b.body_key) ||
      byteOrder(a.measure_key, b.measure_key) ||
      byteOrder(a.version_key ?? '', b.version_key ?? ''),
  );
  return {
    bytes: encodeNdjsonGz(parsed),
    rows: parsed.length,
  };
}

/** The executive rows parsed with B-executive_actions, sorted by key. */
function encodeExecutive(rows: readonly ExecutiveRow[]): { bytes: Uint8Array; rows: number } {
  const schema = RECORDS_ROW_SCHEMAS.executive_actions;
  const parsed = rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      throw new ScopeRowInvalid(EXECUTIVE_ACTIONS_FILE, row.key);
    }
    return result.data as ExecutiveRow;
  });
  parsed.sort((a, b) => byteOrder(a.key, b.key));
  return { bytes: encodeNdjsonGz(parsed), rows: parsed.length };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

type Prepared = {
  /** The name `_meta.json` lists: an NDJSON file's name without `.ndjson.gz`, a JSON file's whole name. */
  name: string;
  object: string;
  bytes: Uint8Array;
  rows: number;
  contentType: string;
};

/**
 * Writes one scope's output: the nine row files and the recall pool (each row parsed with its
 * schema first), the six reports and the review queues, with `executive` the executive actions
 * and their three JSON files, then `_meta.json` last with the checks and datasets. A failed
 * check is a blocking one (`audit_file:<body>`): nothing is written but `_failed-<run id>.json`,
 * and the scope's last good output stays.
 */
export async function writeScopeOutput(
  ctx: RunContext,
  scope: string,
  rows: ScopeRows,
  reports: ScopeReports,
  checks: readonly CheckLine[],
  datasets: DatasetsBlock,
  executive: ScopeExecutive | null = null,
): Promise<StageResult> {
  const startedAt = ctx.now.toISOString();
  if (checks.some((check) => !check.passed)) {
    if (!ctx.bucket.dryRun) {
      await ctx.bucket.putJson(
        bucketKeys.stageFailed(RECORDS_STAGE, scope, ctx.runId),
        {
          stage: RECORDS_STAGE,
          state: scope,
          run_id: ctx.runId,
          started_at: startedAt,
          finished_at: new Date().toISOString(),
          error: null,
          checks: [...checks],
        },
        StageFailedSchema,
      );
    }
    ctx.log.warn('records.scope_output_refused', {
      scope,
      failedChecks: checks.filter((check) => !check.passed).map((check) => check.name),
    });
    return { files: [], checks, datasets };
  }
  const prepared: Prepared[] = [];
  for (const file of SCOPE_ROW_FILES) {
    const encoded = encodeRows(file, rows[file]);
    prepared.push({
      name: file,
      object: `${file}.ndjson.gz`,
      bytes: encoded.bytes,
      rows: encoded.rows,
      contentType: 'application/gzip',
    });
  }
  const pool = encodePool(rows.recallPool);
  prepared.push({
    name: RECALL_POOL_FILE,
    object: `${RECALL_POOL_FILE}.ndjson.gz`,
    bytes: pool.bytes,
    rows: pool.rows,
    contentType: 'application/gzip',
  });
  for (const [member, file] of Object.entries(SCOPE_REPORT_FILES) as [
    ScopeReportMember,
    string,
  ][]) {
    const value: unknown = ReportSchemas[member].parse(reports[member]);
    prepared.push({
      name: file,
      object: file,
      bytes: Buffer.from(JSON.stringify(value), 'utf8'),
      rows: 1,
      contentType: 'application/json',
    });
  }
  // The review queues: reports beside the others, each validated; never bundle rows.
  const queues = reports.queues ?? { personMatches: [], priorOffice: null };
  const queueFiles = new Set<string>();
  for (const queue of queues.personMatches) {
    const file = personMatchQueueFile(queue.body_key);
    if (queueFiles.has(file)) {
      throw new ScopeRowInvalid('queue', queue.body_key);
    }
    queueFiles.add(file);
    prepared.push({
      name: file,
      object: file,
      bytes: Buffer.from(JSON.stringify(PersonMatchQueueSchema.parse(queue)), 'utf8'),
      rows: queue.proposals.length,
      contentType: 'application/json',
    });
  }
  if (queues.priorOffice !== null) {
    const queue = PriorOfficeQueueSchema.parse(queues.priorOffice);
    prepared.push({
      name: PRIOR_OFFICE_QUEUE_FILE,
      object: PRIOR_OFFICE_QUEUE_FILE,
      bytes: Buffer.from(JSON.stringify(queue), 'utf8'),
      rows: queue.proposals.length,
      contentType: 'application/json',
    });
  }
  if (executive !== null) {
    const encoded = encodeExecutive(executive.rows);
    prepared.push({
      name: EXECUTIVE_ACTIONS_FILE,
      object: `${EXECUTIVE_ACTIONS_FILE}.ndjson.gz`,
      bytes: encoded.bytes,
      rows: encoded.rows,
      contentType: 'application/gzip',
    });
    for (const [member, file] of Object.entries(SCOPE_EXECUTIVE_FILES) as [
      keyof typeof SCOPE_EXECUTIVE_FILES,
      string,
    ][]) {
      const value: unknown = ExecutiveJsonSchemas[member].parse(executive[member]);
      prepared.push({
        name: file,
        object: file,
        bytes: Buffer.from(JSON.stringify(value), 'utf8'),
        rows: 1,
        contentType: 'application/json',
      });
    }
  }
  const partKey = (object: string) => bucketKeys.stagePart(RECORDS_STAGE, scope, object, ctx.runId);
  try {
    for (const file of prepared) {
      await ctx.bucket.putBytes(partKey(file.object), file.bytes, file.contentType);
    }
    for (const file of prepared) {
      await ctx.bucket.putBytes(
        bucketKeys.stageOut(RECORDS_STAGE, scope, file.object),
        file.bytes,
        file.contentType,
      );
    }
  } finally {
    await ctx.bucket.delete(prepared.map((file) => partKey(file.object)));
  }
  const files = prepared.map((file) => ({
    name: file.name,
    rows: file.rows,
    sha256: sha256(file.bytes),
  }));
  const meta: StageMeta = {
    stage: RECORDS_STAGE,
    state: scope,
    run_id: ctx.runId,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    git_sha: checkoutGitSha(),
    files,
    checks: [...checks],
    datasets: { ...datasets },
  };
  await ctx.bucket.putJson(bucketKeys.stageMeta(RECORDS_STAGE, scope), meta, StageMetaSchema);
  return { files, checks, datasets };
}

const LooseRowSchema = z.record(z.string(), z.unknown());

/** One JSON file of the scope output parsed with `schema`; undefined when it is absent. */
async function readJsonFile<T>(
  ctx: RunContext,
  scope: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.stageOut(RECORDS_STAGE, scope, file));
  if (bytes === null) {
    return undefined;
  }
  return schema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown);
}

async function allRows(ctx: RunContext, scope: string, name: string): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const row of readStageRows(ctx.bucket, RECORDS_STAGE, scope, name, LooseRowSchema)) {
    out.push(row);
  }
  return out;
}

/**
 * The newest complete output of one scope, or null when it has none: no `_meta.json`, a file it
 * lists that is missing or whose SHA-256 differs, or a file of the layout it does not list. Rows
 * are read as they were written; the bundle parses each with its schema before its gates. The
 * review queues are the queue files the meta lists (none for an output written before them). An
 * output written before the executive actions (no `executive_actions` listed) has `executive`
 * null; one that lists the rows without their three JSON files is incomplete.
 */
export async function readScopeOutput(
  ctx: RunContext,
  scope: string,
): Promise<{
  rows: ScopeRows;
  reports: ScopeReports;
  meta: StageMeta;
  fileSha: Readonly<Record<string, string>>;
  executive: ScopeExecutive | null;
} | null> {
  const meta = await readStageMeta(ctx.bucket, RECORDS_STAGE, scope);
  if (meta === null) {
    return null;
  }
  const listed = new Set(meta.files.map((file) => file.name));
  const expected = [...SCOPE_ROW_FILES, RECALL_POOL_FILE, ...Object.values(SCOPE_REPORT_FILES)];
  if (expected.some((name) => !listed.has(name))) {
    return null;
  }
  const hasExecutive = listed.has(EXECUTIVE_ACTIONS_FILE);
  if (hasExecutive && Object.values(SCOPE_EXECUTIVE_FILES).some((name) => !listed.has(name))) {
    return null;
  }
  if (!(await verifyStageOutput(ctx.bucket, RECORDS_STAGE, scope))) {
    return null;
  }
  try {
    const read: Record<string, unknown[]> = {};
    for (const file of [...SCOPE_ROW_FILES, RECALL_POOL_FILE]) {
      read[file] = await allRows(ctx, scope, file);
    }
    const reports: Record<string, unknown> = {};
    for (const [member, file] of Object.entries(SCOPE_REPORT_FILES) as [
      ScopeReportMember,
      string,
    ][]) {
      const schema: z.ZodType = ReportSchemas[member];
      const parsed = await readJsonFile(ctx, scope, file, schema);
      if (parsed === undefined) {
        return null;
      }
      reports[member] = parsed;
    }
    const personMatches: PersonMatchQueue[] = [];
    let priorOffice: PriorOfficeQueue | null = null;
    for (const name of [...listed].sort(byteOrder)) {
      if (name.startsWith(PERSON_MATCH_QUEUE_PREFIX)) {
        const queue = await readJsonFile(ctx, scope, name, PersonMatchQueueSchema);
        if (queue === undefined) return null;
        personMatches.push(queue);
      } else if (name === PRIOR_OFFICE_QUEUE_FILE) {
        const queue = await readJsonFile(ctx, scope, name, PriorOfficeQueueSchema);
        if (queue === undefined) return null;
        priorOffice = queue;
      }
    }
    reports.queues = { personMatches, priorOffice } satisfies ScopeQueues;
    const { [RECALL_POOL_FILE]: recallPool, ...tables } = read;
    const rows = { ...tables, recallPool: recallPool ?? [] } as unknown as ScopeRows;
    let executive: ScopeExecutive | null = null;
    if (hasExecutive) {
      const json: Record<string, unknown> = {};
      for (const [member, file] of Object.entries(SCOPE_EXECUTIVE_FILES) as [
        keyof typeof SCOPE_EXECUTIVE_FILES,
        string,
      ][]) {
        const bytes = await ctx.bucket.getBytes(bucketKeys.stageOut(RECORDS_STAGE, scope, file));
        if (bytes === null) {
          return null;
        }
        json[member] = ExecutiveJsonSchemas[member].parse(
          JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
        );
      }
      executive = {
        rows: (await allRows(ctx, scope, EXECUTIVE_ACTIONS_FILE)) as unknown as ExecutiveRow[],
        holderConflicts: json.holderConflicts as HolderConflictsFile,
        agenciesUnmatched: json.agenciesUnmatched as AgenciesUnmatchedFile,
        report: json.report as ExecutiveReport,
      };
    }
    return {
      rows,
      reports: reports as unknown as ScopeReports,
      meta,
      fileSha: Object.fromEntries(meta.files.map((file) => [file.name, file.sha256])),
      executive,
    };
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return null;
    }
    throw error;
  }
}

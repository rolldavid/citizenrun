// The `s13-records` stage output: one scope's rows, its recall pool and its reports, written by
// `records-build` and read by `records-bundle` and the audit command. Parts first, then the final
// names, `_meta.json` last (PIPE-runner). The rows keep their directions here: the bundle nulls
// them, the audit draws read them (INV-79).
import { createHash } from 'node:crypto';
import { BCommitteeSeatSchema, BMemberAttendanceSchema } from '@citizenrun/shared';
import type { BCommitteeSeat, BExecutiveActionLabel, BMemberAttendance } from '@citizenrun/shared';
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
import { STATE_HISTORY_FILE } from './state-history.ts';
import type { StateHistory } from './state-history.ts';
import { checkoutGitSha } from '../bundle/publish.ts';
import { bucketKeys, recordsReportKey } from '../lib/bucket.ts';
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

/** The committee and attendance files of a scope output (PIPE-records "Outputs"); absent from an output written before them. */
export const RECORD_COMMITTEES_FILE = 'record_committees';
export const COMMITTEE_SEATS_FILE = 'committee_seats';
export const MEMBER_ATTENDANCE_FILE = 'member_attendance';
/** The committees output's two queues, copied with its rows. */
export const COMMITTEE_CONFLICTS_FILE = 'committee-conflicts.json';
export const COMMITTEE_UNLINKED_FILE = 'committee-members-unlinked.json';

/** A file of another stage's output copied into the scope output with its bytes unchanged. */
export type CopiedFile = {
  /** The name `_meta.json` lists. */
  readonly name: string;
  readonly object: string;
  readonly bytes: Uint8Array;
  readonly rows: number;
  readonly contentType: string;
};

/** The newest complete committees output of a scope, copied: its files, datasets and SHA-256s. */
export type CommitteesCopy = {
  /** Each file under the name the `s13-records` output gives it. */
  readonly files: readonly CopiedFile[];
  /** The datasets block of the committees output's `_meta.json`. */
  readonly datasets: DatasetsBlock;
  /** Each file's SHA-256 by the committees output's own file name, for the nothing-new rule. */
  readonly fileSha: Readonly<Record<string, string>>;
};

/** The committees copied from the scope's committees output (null: it has none) and the attendance rows. */
export type ScopeService = {
  readonly committees: CommitteesCopy | null;
  readonly attendance: readonly BMemberAttendance[];
};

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
  // Write-only private evidence. The national reader verifies its checksum but
  // never materializes this file as bundle data or as an issues report.
  readonly stateHistory?: StateHistory['calls'];
};

/**
 * The scope's executive actions as `records-build` copied them from the newest complete
 * `s13-records-executive` output: the rows, the two queues and the report; and the labels the
 * build assembled for them, absent in an output written before them.
 */
export type ScopeExecutive = {
  readonly rows: readonly ExecutiveRow[];
  readonly holderConflicts: HolderConflictsFile;
  readonly agenciesUnmatched: AgenciesUnmatchedFile;
  readonly report: ExecutiveReport;
  readonly labels?: readonly BExecutiveActionLabel[];
};

/** The executive files of a scope output: the rows file's name, then the three JSON files. */
export const EXECUTIVE_ACTIONS_FILE = 'executive_actions';
/** The executive action labels of a scope output, written with the actions. */
export const EXECUTIVE_LABELS_FILE = 'executive_action_labels';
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
export type ScopeReportMember = Exclude<keyof ScopeReports, 'queues' | 'stateHistory'>;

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

function encodeAttendance(rows: readonly BMemberAttendance[]): { bytes: Uint8Array; rows: number } {
  const parsed = rows.map((row) => {
    const result = BMemberAttendanceSchema.safeParse(row);
    if (!result.success) {
      throw new ScopeRowInvalid(MEMBER_ATTENDANCE_FILE, row.source_key);
    }
    return result.data;
  });
  parsed.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { bytes: encodeNdjsonGz(parsed), rows: parsed.length };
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

/** The executive action labels parsed with B-executive_action_labels, sorted by source key. */
function encodeExecutiveLabels(rows: readonly BExecutiveActionLabel[]): {
  bytes: Uint8Array;
  rows: number;
} {
  const schema = RECORDS_ROW_SCHEMAS.executive_action_labels;
  const parsed = rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      throw new ScopeRowInvalid(EXECUTIVE_LABELS_FILE, row.source_key);
    }
    return result.data as BExecutiveActionLabel;
  });
  parsed.sort((a, b) => byteOrder(a.source_key, b.source_key));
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
 * schema first), with `service` the attendance and committee files, the six reports and the review
 * queues, with `executive` the executive actions, their labels and their three JSON files, then
 * `_meta.json` last with the checks and datasets. A failed check is a blocking one
 * (`audit_file:<body>`): nothing is written but `_failed-<run id>.json`, and the scope's last good
 * output stays.
 */
export async function writeScopeOutput(
  ctx: RunContext,
  scope: string,
  rows: ScopeRows,
  reports: ScopeReports,
  checks: readonly CheckLine[],
  datasets: DatasetsBlock,
  executive: ScopeExecutive | null = null,
  service: ScopeService | null = null,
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
  // The committee rows' sources are datasets of the output too (the bundle's attribution).
  const allDatasets: DatasetsBlock = { ...service?.committees?.datasets, ...datasets };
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
  if (reports.stateHistory?.length) {
    const history = [...reports.stateHistory].sort((a, b) => byteOrder(a.source_key, b.source_key));
    prepared.push({
      name: STATE_HISTORY_FILE,
      object: STATE_HISTORY_FILE + '.ndjson.gz',
      bytes: encodeNdjsonGz(history),
      rows: history.length,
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
  if (service !== null) {
    const attendance = encodeAttendance(service.attendance);
    prepared.push({
      name: MEMBER_ATTENDANCE_FILE,
      object: `${MEMBER_ATTENDANCE_FILE}.ndjson.gz`,
      bytes: attendance.bytes,
      rows: attendance.rows,
      contentType: 'application/gzip',
    });
    for (const file of service.committees?.files ?? []) {
      prepared.push({ ...file });
    }
  }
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
    const labels = encodeExecutiveLabels(executive.labels ?? []);
    prepared.push({
      name: EXECUTIVE_LABELS_FILE,
      object: `${EXECUTIVE_LABELS_FILE}.ndjson.gz`,
      bytes: labels.bytes,
      rows: labels.rows,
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
    datasets: allDatasets,
  };
  await ctx.bucket.putJson(bucketKeys.stageMeta(RECORDS_STAGE, scope), meta, StageMetaSchema);
  return { files, checks, datasets: allDatasets };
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
  service: ScopeServiceRows;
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
    const service: ScopeServiceRows = {
      record_committees: listed.has(RECORD_COMMITTEES_FILE)
        ? await allRows(ctx, scope, RECORD_COMMITTEES_FILE)
        : [],
      committee_seats: listed.has(COMMITTEE_SEATS_FILE)
        ? await allRows(ctx, scope, COMMITTEE_SEATS_FILE)
        : [],
      member_attendance: listed.has(MEMBER_ATTENDANCE_FILE)
        ? await allRows(ctx, scope, MEMBER_ATTENDANCE_FILE)
        : [],
      committees_listed: listed.has(RECORD_COMMITTEES_FILE) && listed.has(COMMITTEE_SEATS_FILE),
      attendance_listed: listed.has(MEMBER_ATTENDANCE_FILE),
    };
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
        ...(listed.has(EXECUTIVE_LABELS_FILE)
          ? {
              labels: (await allRows(
                ctx,
                scope,
                EXECUTIVE_LABELS_FILE,
              )) as unknown as BExecutiveActionLabel[],
            }
          : {}),
      };
    }
    return {
      rows,
      reports: reports as unknown as ScopeReports,
      meta,
      fileSha: Object.fromEntries(meta.files.map((file) => [file.name, file.sha256])),
      executive,
      service,
    };
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return null;
    }
    throw error;
  }
}

// ---- The committee and attendance files of PIPE-records-bundle ---------------------------------

/** A scope output's committee and attendance rows as written (each parsed again before its gate). */
export type ScopeServiceRows = {
  readonly record_committees: readonly unknown[];
  readonly committee_seats: readonly unknown[];
  readonly member_attendance: readonly unknown[];
  /** Whether the output carries the committee files (a committees output was copied). */
  readonly committees_listed: boolean;
  readonly attendance_listed: boolean;
};

/** The two committee queues a records bundle copies. */
export type CommitteeQueueFile = typeof COMMITTEE_CONFLICTS_FILE | typeof COMMITTEE_UNLINKED_FILE;

/**
 * One scope's committee and attendance rows for the bundle, and how to read its two queues: from
 * its `s13-records` output, or, for a scope with no records output or one written before the
 * committee files, from its newest complete committees output.
 */
export type ServiceScope = {
  readonly scope: string;
  readonly service: ScopeServiceRows;
  readonly queue: (file: CommitteeQueueFile) => Promise<Uint8Array | null>;
};

/** The queues of a scope's `s13-records` output: a file its `_meta.json` lists, else none. */
export function recordsQueue(
  ctx: RunContext,
  scope: string,
  meta: StageMeta,
): ServiceScope['queue'] {
  return async (file) =>
    meta.files.some((f) => f.name === file)
      ? ctx.bucket.getBytes(bucketKeys.stageOut(RECORDS_STAGE, scope, file))
      : null;
}

/** The committee and attendance rows of every scope, with the part each row belongs to. */
export type ServiceRows = {
  /** Scope part, by the scope whose output carried the row. */
  readonly record_committees: readonly { scope: string; row: unknown }[];
  readonly committee_seats: readonly { scope: string; row: unknown }[];
  /** Body part. */
  readonly member_attendance: readonly unknown[];
  /** The scopes whose outputs carry the committee files, each written as a whole part. */
  readonly committeeScopes: readonly string[];
};

/** Every scope's committee and attendance rows, in scope order. */
export function mergeService(
  outputs: readonly { scope: string; service: ScopeServiceRows }[],
): ServiceRows {
  return {
    record_committees: outputs.flatMap((o) =>
      o.service.record_committees.map((row) => ({ scope: o.scope, row })),
    ),
    committee_seats: outputs.flatMap((o) =>
      o.service.committee_seats.map((row) => ({ scope: o.scope, row })),
    ),
    member_attendance: outputs.flatMap((o) => o.service.member_attendance),
    committeeScopes: outputs.filter((o) => o.service.committees_listed).map((o) => o.scope),
  };
}

const CommitteeRowShape = z.looseObject({
  source_key: z.string(),
  scope: z.string(),
  parent_key: z.string().nullable(),
  classification: z.enum(['committee', 'subcommittee']),
});

/** The pipeline side of the committees and attendance gate (A1 7.10's gate, blocking). */
export const SERVICE_GATE = 'records_gate_13';

/**
 * The pipeline side of the committees and attendance gate: every committee row is of its scope
 * part and a subcommittee's parent is in the same part; every seat parses, its committee is in its
 * part and its person is a person of the full bundle; every attendance row parses (its counts keep
 * T-member_attendance's checks), its body is a body of the bundle and its person has a
 * record_body_members row for that body. No key is repeated.
 */
export function serviceGate(
  rows: ServiceRows,
  i: {
    readonly knownPerson: (key: string) => boolean;
    /** Static categories only. Gate detail contains row identifiers and must stay out of logs. */
    readonly onFailure?: (scope: string, reason: string) => void;
    readonly bodies: ReadonlySet<string>;
    /** `<body key>|<person key>` of every record_body_members row of the bundle. */
    readonly members: ReadonlySet<string>;
  },
): { name: string; passed: boolean; detail: string } {
  const failures: string[] = [];
  function fail(scope: string, reason: string, detail: string): void {
    i.onFailure?.(scope, reason);
    failures.push(detail);
  }
  const committees = new Map<string, string>();
  for (const { scope, row } of rows.record_committees) {
    const parsed = CommitteeRowShape.safeParse(row);
    if (!parsed.success || parsed.data.scope !== scope) {
      fail(scope, 'committee_invalid', `${RECORD_COMMITTEES_FILE} ${keyOf(row)}`);
      continue;
    }
    if (committees.has(parsed.data.source_key)) {
      fail(
        scope,
        'committee_repeated',
        `${RECORD_COMMITTEES_FILE} ${parsed.data.source_key} repeated`,
      );
    }
    committees.set(parsed.data.source_key, scope);
  }
  for (const { scope, row } of rows.record_committees) {
    const parsed = CommitteeRowShape.safeParse(row);
    if (!parsed.success || parsed.data.parent_key === null) continue;
    if (committees.get(parsed.data.parent_key) !== scope) {
      fail(scope, 'parent_missing', `${RECORD_COMMITTEES_FILE} ${parsed.data.source_key} parent`);
    }
  }
  const seats = new Set<string>();
  for (const { scope, row } of rows.committee_seats) {
    const parsed = BCommitteeSeatSchema.safeParse(row);
    if (!parsed.success) {
      fail(scope, 'seat_invalid', `committee_seats ${keyOf(row)}`);
      continue;
    }
    const seat: BCommitteeSeat = parsed.data;
    if (seats.has(seat.source_key))
      fail(scope, 'seat_repeated', `committee_seats ${seat.source_key} repeated`);
    seats.add(seat.source_key);
    if (committees.get(seat.committee_key) !== scope) {
      fail(scope, 'committee_missing', `committee_seats ${seat.source_key} committee`);
    }
    if (!i.knownPerson(seat.person_key))
      fail(scope, 'person_missing', `committee_seats ${seat.source_key} person`);
  }
  const attendance = new Set<string>();
  for (const row of rows.member_attendance) {
    const parsed = BMemberAttendanceSchema.safeParse(row);
    if (!parsed.success) {
      fail('attendance', 'attendance_invalid', `member_attendance ${keyOf(row)}`);
      continue;
    }
    const a = parsed.data;
    if (attendance.has(a.source_key))
      fail('attendance', 'attendance_repeated', `member_attendance ${a.source_key} repeated`);
    attendance.add(a.source_key);
    if (!i.bodies.has(a.body_key))
      fail('attendance', 'body_missing', `member_attendance ${a.source_key} body`);
    if (!i.members.has(`${a.body_key}|${a.person_key}`)) {
      fail('attendance', 'member_missing', `member_attendance ${a.source_key} member`);
    }
  }
  return {
    name: SERVICE_GATE,
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? `committees=${String(rows.record_committees.length)}; seats=${String(rows.committee_seats.length)}; attendance=${String(rows.member_attendance.length)}`
        : `failed ${String(failures.length)}: ${failures.slice(0, 20).join(', ')}`.slice(0, 2000),
  };
}

const QueueFileSchema = z.looseObject({ scope: z.string(), entries: z.array(z.unknown()) });

/**
 * Every scope's two committee queues, merged into
 * `reports/records/<version>/queues/committee-conflicts.json` and `committee-members-unlinked.json`
 * (each entry with its scope). Only scopes that carry the queue contribute; each file is written
 * whenever any does. Returns the number written.
 */
export async function copyCommitteeQueues(
  ctx: RunContext,
  version: string,
  scopes: readonly Pick<ServiceScope, 'scope' | 'queue'>[],
): Promise<number> {
  let written = 0;
  for (const file of [COMMITTEE_CONFLICTS_FILE, COMMITTEE_UNLINKED_FILE] as const) {
    const entries: unknown[] = [];
    const from: string[] = [];
    for (const { scope, queue } of scopes) {
      const bytes = await queue(file);
      if (bytes === null) continue;
      const parsed = QueueFileSchema.parse(
        JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
      );
      from.push(scope);
      for (const entry of parsed.entries) {
        entries.push({ scope, ...(entry as Record<string, unknown>) });
      }
    }
    if (from.length === 0) continue;
    await ctx.bucket.putBytes(
      recordsReportKey(version, `queues/${file}`),
      Buffer.from(`${JSON.stringify({ scopes: from, entries }, null, 2)}\n`, 'utf8'),
      'application/json',
    );
    written += 1;
  }
  return written;
}

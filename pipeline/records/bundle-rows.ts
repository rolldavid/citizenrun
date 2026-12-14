// The `s13-records` stage output: one scope's rows, its recall pool and its reports, written by
// `records-build` and read by `records-bundle` and the audit command. Parts first, then the final
// names, `_meta.json` last (PIPE-runner). The rows keep their directions here: the bundle nulls
// them, the audit draws read them (INV-79).
import { createHash } from 'node:crypto';
import { BCommitteeSeatSchema, BMemberAttendanceSchema } from '@citizenrun/shared';
import type { BCommitteeSeat, BMemberAttendance } from '@citizenrun/shared';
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
export const LEGISLATIVE_COMMITTEES_FILE = 'legislative_committees';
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

/** The committee files copied from the scope's committees output (null: it has none) and the attendance rows. */
export type ScopeService = {
  readonly committees: readonly CopiedFile[] | null;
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

/** The report objects for the scope's bodies, each written as one `report-<name>.json`. */
export type ScopeReports = {
  readonly composition: { bodies: { body_key: string; report: CompositionReport }[] };
  readonly unlabelled: UnlabelledReport;
  readonly coalition: { pairs: CoalitionPair[] };
  readonly motionClasses: { bodies: MotionClassReport[] };
  readonly recallPool: RecallPoolReport;
  readonly stability: StabilityReport | null;
};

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
} as const satisfies Record<keyof ScopeReports, string>;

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
} as const satisfies Record<keyof ScopeReports, z.ZodType>;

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
 * schema first), the six reports, then `_meta.json` last with the checks and datasets. A failed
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
  if (service !== null) {
    const attendance = encodeAttendance(service.attendance);
    prepared.push({
      name: MEMBER_ATTENDANCE_FILE,
      object: `${MEMBER_ATTENDANCE_FILE}.ndjson.gz`,
      bytes: attendance.bytes,
      rows: attendance.rows,
      contentType: 'application/gzip',
    });
    for (const file of service.committees ?? []) {
      prepared.push({ ...file });
    }
  }
  for (const [member, file] of Object.entries(SCOPE_REPORT_FILES) as [
    keyof ScopeReports,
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
 * are read as they were written; the bundle parses each with its schema before its gates.
 */
export async function readScopeOutput(
  ctx: RunContext,
  scope: string,
): Promise<{
  rows: ScopeRows;
  reports: ScopeReports;
  meta: StageMeta;
  fileSha: Readonly<Record<string, string>>;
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
      keyof ScopeReports,
      string,
    ][]) {
      const bytes = await ctx.bucket.getBytes(bucketKeys.stageOut(RECORDS_STAGE, scope, file));
      if (bytes === null) {
        return null;
      }
      reports[member] = ReportSchemas[member].parse(
        JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
      );
    }
    const { [RECALL_POOL_FILE]: recallPool, ...tables } = read;
    const rows = { ...tables, recallPool: recallPool ?? [] } as unknown as ScopeRows;
    const service: ScopeServiceRows = {
      legislative_committees: listed.has(LEGISLATIVE_COMMITTEES_FILE)
        ? await allRows(ctx, scope, LEGISLATIVE_COMMITTEES_FILE)
        : [],
      committee_seats: listed.has(COMMITTEE_SEATS_FILE)
        ? await allRows(ctx, scope, COMMITTEE_SEATS_FILE)
        : [],
      member_attendance: listed.has(MEMBER_ATTENDANCE_FILE)
        ? await allRows(ctx, scope, MEMBER_ATTENDANCE_FILE)
        : [],
      committees_listed: listed.has(LEGISLATIVE_COMMITTEES_FILE),
      attendance_listed: listed.has(MEMBER_ATTENDANCE_FILE),
    };
    return {
      rows,
      reports: reports as unknown as ScopeReports,
      meta,
      fileSha: Object.fromEntries(meta.files.map((file) => [file.name, file.sha256])),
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
  readonly legislative_committees: readonly unknown[];
  readonly committee_seats: readonly unknown[];
  readonly member_attendance: readonly unknown[];
  /** Whether the output carries the committee files (a committees output was copied). */
  readonly committees_listed: boolean;
  readonly attendance_listed: boolean;
};

/** The committee and attendance rows of every scope, with the part each row belongs to. */
export type ServiceRows = {
  /** Scope part, by the scope whose output carried the row. */
  readonly legislative_committees: readonly { scope: string; row: unknown }[];
  readonly committee_seats: readonly { scope: string; row: unknown }[];
  /** Body part. */
  readonly member_attendance: readonly unknown[];
  /** The scopes whose outputs carry the committee files. */
  readonly committeeScopes: readonly string[];
};

/** Every scope output's committee and attendance rows, in scope order. */
export function mergeService(
  outputs: readonly { scope: string; service: ScopeServiceRows }[],
): ServiceRows {
  return {
    legislative_committees: outputs.flatMap((o) =>
      o.service.legislative_committees.map((row) => ({ scope: o.scope, row })),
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
export const SERVICE_GATE = 'records_gate_12';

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
    readonly bodies: ReadonlySet<string>;
    /** `<body key>|<person key>` of every record_body_members row of the bundle. */
    readonly members: ReadonlySet<string>;
  },
): { name: string; passed: boolean; detail: string } {
  const failures: string[] = [];
  const committees = new Map<string, string>();
  for (const { scope, row } of rows.legislative_committees) {
    const parsed = CommitteeRowShape.safeParse(row);
    if (!parsed.success || parsed.data.scope !== scope) {
      failures.push(`legislative_committees ${keyOf(row)}`);
      continue;
    }
    if (committees.has(parsed.data.source_key)) {
      failures.push(`legislative_committees ${parsed.data.source_key} repeated`);
    }
    committees.set(parsed.data.source_key, scope);
  }
  for (const { scope, row } of rows.legislative_committees) {
    const parsed = CommitteeRowShape.safeParse(row);
    if (!parsed.success || parsed.data.parent_key === null) continue;
    if (committees.get(parsed.data.parent_key) !== scope) {
      failures.push(`legislative_committees ${parsed.data.source_key} parent`);
    }
  }
  const seats = new Set<string>();
  for (const { scope, row } of rows.committee_seats) {
    const parsed = BCommitteeSeatSchema.safeParse(row);
    if (!parsed.success) {
      failures.push(`committee_seats ${keyOf(row)}`);
      continue;
    }
    const seat: BCommitteeSeat = parsed.data;
    if (seats.has(seat.source_key)) failures.push(`committee_seats ${seat.source_key} repeated`);
    seats.add(seat.source_key);
    if (committees.get(seat.committee_key) !== scope) {
      failures.push(`committee_seats ${seat.source_key} committee`);
    }
    if (!i.knownPerson(seat.person_key)) failures.push(`committee_seats ${seat.source_key} person`);
  }
  const attendance = new Set<string>();
  for (const row of rows.member_attendance) {
    const parsed = BMemberAttendanceSchema.safeParse(row);
    if (!parsed.success) {
      failures.push(`member_attendance ${keyOf(row)}`);
      continue;
    }
    const a = parsed.data;
    if (attendance.has(a.source_key)) failures.push(`member_attendance ${a.source_key} repeated`);
    attendance.add(a.source_key);
    if (!i.bodies.has(a.body_key)) failures.push(`member_attendance ${a.source_key} body`);
    if (!i.members.has(`${a.body_key}|${a.person_key}`)) {
      failures.push(`member_attendance ${a.source_key} member`);
    }
  }
  return {
    name: SERVICE_GATE,
    passed: failures.length === 0,
    detail:
      failures.length === 0
        ? `committees=${String(rows.legislative_committees.length)}; seats=${String(rows.committee_seats.length)}; attendance=${String(rows.member_attendance.length)}`
        : `failed ${String(failures.length)}: ${failures.slice(0, 20).join(', ')}`.slice(0, 2000),
  };
}

/** One byte-stable committee or attendance file of the bundle and its part. */
export type EncodedServiceFile = {
  readonly name:
    | typeof LEGISLATIVE_COMMITTEES_FILE
    | typeof COMMITTEE_SEATS_FILE
    | typeof MEMBER_ATTENDANCE_FILE;
  readonly part: string;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly rows: number;
};

function encodePart(rows: readonly unknown[]): { bytes: Uint8Array; sha256: string; rows: number } {
  const sorted = [...rows].sort((a, b) => byteOrder(keyOf(a), keyOf(b)));
  const bytes = encodeNdjsonGz(sorted as Record<string, unknown>[]);
  return { bytes, sha256: sha256(bytes), rows: sorted.length };
}

/**
 * The bundle's committee and attendance files (12a 7.1): `legislative_committees/<scope>` and
 * `committee_seats/<scope>` for every scope whose output carries the committee files, and
 * `member_attendance/<body>` for every body, each part whole every time and empty when it has no
 * row, each sorted by `source_key` so an unchanged part keeps its SHA-256.
 */
export function encodeServiceFiles(
  rows: ServiceRows,
  bodies: readonly string[],
): EncodedServiceFile[] {
  const out: EncodedServiceFile[] = [];
  const path = (name: string, part: string): string =>
    `${name}/${part.replaceAll(':', '_')}.ndjson.gz`;
  for (const [name, list] of [
    [LEGISLATIVE_COMMITTEES_FILE, rows.legislative_committees],
    [COMMITTEE_SEATS_FILE, rows.committee_seats],
  ] as const) {
    for (const scope of rows.committeeScopes) {
      const part = encodePart(list.filter((entry) => entry.scope === scope).map((e) => e.row));
      out.push({ name, part: scope, path: path(name, scope), ...part });
    }
  }
  for (const body of bodies) {
    const part = encodePart(
      rows.member_attendance.filter((row) => (row as { body_key?: unknown }).body_key === body),
    );
    out.push({
      name: MEMBER_ATTENDANCE_FILE,
      part: body,
      path: path(MEMBER_ATTENDANCE_FILE, body),
      ...part,
    });
  }
  return out;
}

const QueueFileSchema = z.looseObject({ scope: z.string(), entries: z.array(z.unknown()) });

/**
 * Every scope output's two committee queues, merged into
 * `reports/records/<version>/queues/committee-conflicts.json` and `committee-members-unlinked.json`
 * (each entry with its scope). Only outputs that carry the committee files contribute; both files
 * are written whenever any does. Returns the number written.
 */
export async function copyCommitteeQueues(
  ctx: RunContext,
  version: string,
  scopes: readonly { scope: string; meta: StageMeta }[],
): Promise<number> {
  let written = 0;
  for (const file of [COMMITTEE_CONFLICTS_FILE, COMMITTEE_UNLINKED_FILE]) {
    const entries: unknown[] = [];
    const from: string[] = [];
    for (const { scope, meta } of scopes) {
      if (!meta.files.some((f) => f.name === file)) continue;
      const bytes = await ctx.bucket.getBytes(bucketKeys.stageOut(RECORDS_STAGE, scope, file));
      if (bytes === null) continue;
      const queue = QueueFileSchema.parse(
        JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown,
      );
      from.push(scope);
      for (const entry of queue.entries) {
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

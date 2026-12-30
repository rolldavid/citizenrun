// The data operations shapes the pipeline writes and the worker and the admin read: run records,
// the ops snapshot, blockers and the owner-saves sidecar and index (D-986; PIPE-run-records,
// PIPE-ops-snapshot, PIPE-owner-saves).
import { z } from 'zod';
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema } from '../bundle/common.ts';

/** The blocker kinds, in display order (owner files first). */
export const BLOCKER_KINDS = [
  'owner_file',
  'policy',
  'technical',
  'missing_reader',
  'unreachable',
] as const;
export type BlockerKind = (typeof BLOCKER_KINDS)[number];

/** A blocker's statuses, in display order. */
export const BLOCKER_STATUSES = ['open', 'emailed', 'received', 'loaded', 'closed'] as const;
export type BlockerStatus = (typeof BLOCKER_STATUSES)[number];

/** What the owner or the system does about a blocker (E-ADM-63). */
export const BLOCKER_ACTIONS = [
  'owner_save',
  'permission_email',
  'terms_decision',
  'agency_email_or_save',
  'auto_retry',
  'follow_up_package',
] as const;
export type BlockerAction = (typeof BLOCKER_ACTIONS)[number];

/** The input a blocker was found in. */
export const BLOCKER_EVIDENCE_SOURCES = [
  'sources',
  'terms_decisions',
  'crawl_report',
  'crawl_index',
  'host_registry',
  'fetch_queue',
  'coverage',
  'snapshot_sources',
  'owner_saves',
] as const;
export type BlockerEvidenceSource = (typeof BLOCKER_EVIDENCE_SOURCES)[number];

/** A folder of saved files: a state code, optionally a topic (`tn`, `tn-courts`). */
export const OWNER_SAVE_FOLDER = /^[a-z]{2}(-[a-z0-9]+){0,3}$/;
/** The largest file the owner may upload (E-ADM-66). */
export const OWNER_UPLOAD_MAX_BYTES = 2_000_000_000;
/** The content types an owner upload may declare (E-ADM-66). */
export const OWNER_UPLOAD_CONTENT_TYPES = [
  'application/pdf',
  'text/html',
  'text/csv',
  'text/plain',
  'application/json',
  'application/xml',
  'text/xml',
  'application/zip',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
] as const;
export type OwnerUploadContentType = (typeof OWNER_UPLOAD_CONTENT_TYPES)[number];
/** The largest ops snapshot, as JSON, that is written or read. */
export const OPS_SNAPSHOT_MAX_BYTES = 24 * 1024 * 1024;
/** The newest workflow job-alarm report written by ops-snapshot and read by data-ops.ingest. */
export const OPS_JOB_ALARMS_KEY = 'reports/ops/job-alarms.json';
/** The largest job-alarm report, as JSON, that is written or read. */
export const OPS_JOB_ALARMS_MAX_BYTES = 262_144;
/** A blocker's stable key: its kind, a colon and the host, source id or item id it is about. */
export const BLOCKER_KEY =
  /^(policy|technical|unreachable|missing_reader|owner_file):[a-z0-9][a-z0-9._:-]{0,199}$/;
/** The largest number of blockers one snapshot holds. */
export const OPS_SNAPSHOT_MAX_BLOCKERS = 25_000;
/** The largest number of count keys one run record holds. */
export const RUN_RECORD_MAX_COUNTS = 30;

/** A count key of a run record: lower snake case. */
export const RUN_COUNT_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** A workflow file name, as taken from GITHUB_WORKFLOW_REF. */
export const WORKFLOW_FILE = /^[a-z0-9-]{1,80}\.yml$/;
const RUN_ID = /^[A-Za-z0-9-]{1,64}$/;
const COMMAND = /^[a-z][a-z0-9 -]{0,59}$/;
const GIT_SHA = /^[0-9a-f]{40}$/;
const STATE = /^[A-Z]{2}$/;

const count = z.int().min(0);
const WorkflowSchema = z.string().regex(WORKFLOW_FILE);
const JobSchema = z.string().min(1).max(100);

export const RunTriggerSchema = z.enum(['schedule', 'dispatch', 'hand']);
export type RunTrigger = z.infer<typeof RunTriggerSchema>;
export const RunOutcomeSchema = z.enum(['success', 'partial', 'failure']);
export type RunOutcome = z.infer<typeof RunOutcomeSchema>;

/** One `pnpm pipeline` command's run (PIPE-run-records). It holds no URL, path, host or free argument. */
export const RunRecordSchema = z.strictObject({
  version: z.literal(1),
  record_id: z.uuid(),
  run_id: z.string().regex(RUN_ID),
  workflow: WorkflowSchema.nullable(),
  job: JobSchema.nullable(),
  trigger: RunTriggerSchema,
  command: z.string().regex(COMMAND),
  scope: z.string().min(1).max(120).nullable(),
  started_at: IsoInstantSchema,
  finished_at: IsoInstantSchema,
  exit_code: z.int(),
  outcome: RunOutcomeSchema,
  error_class: z.string().min(1).max(100).nullable(),
  counts: z
    .record(z.string().regex(RUN_COUNT_KEY), count)
    .refine(
      (counts) => Object.keys(counts).length <= RUN_RECORD_MAX_COUNTS,
      `at most ${String(RUN_RECORD_MAX_COUNTS)} counts`,
    ),
  git_sha: z.string().regex(GIT_SHA).nullable(),
});
export type RunRecord = z.infer<typeof RunRecordSchema>;

/** One scheduled job of a `pipeline-*.yml` workflow. */
export const ScheduleEntrySchema = z.strictObject({
  workflow: WorkflowSchema,
  job: JobSchema,
  title: z.string().min(1).max(120),
  crons: z.array(z.string().min(9).max(100)).max(20),
  gate: z.literal('staging').nullable(),
  timeout_minutes: z.int().min(1).nullable(),
  /** The first word after `pnpm run pipeline` of each step that runs the pipeline. */
  commands: z.array(z.string().regex(COMMAND)).max(50),
  works_every: z.enum(['week', 'month', 'year']).nullable(),
});
export type ScheduleEntry = z.infer<typeof ScheduleEntrySchema>;

export const BlockerKindSchema = z.enum(BLOCKER_KINDS);
export const BlockerStatusSchema = z.enum(BLOCKER_STATUSES);
export const BlockerActionSchema = z.enum(BLOCKER_ACTIONS);
export const BlockerEvidenceSourceSchema = z.enum(BLOCKER_EVIDENCE_SOURCES);

/** The workflow and job of the run that reads an owner's seeded file. */
export const ConsumerSchema = z.strictObject({ workflow: WorkflowSchema, job: JobSchema });
export type Consumer = z.infer<typeof ConsumerSchema>;

/** One thing the pipeline cannot collect on its own (ruling R1), keyed so its status survives. */
export const BlockerSchema = z
  .strictObject({
    key: z.string().regex(BLOCKER_KEY),
    kind: BlockerKindSchema,
    state: z.string().regex(STATE).nullable(),
    source_id: z.string().min(1).max(100).nullable(),
    host: z.string().min(1).max(253).nullable(),
    item_id: z.string().min(1).max(100).nullable(),
    title: z.string().min(1).max(160),
    reason: z.string().min(1).max(80),
    evidence: z.strictObject({
      from: BlockerEvidenceSourceSchema,
      since: IsoInstantSchema.nullable(),
      count: count.nullable(),
    }),
    action: BlockerActionSchema,
    next_retry_at: IsoInstantSchema.nullable(),
    url: SafeUrlSchema.nullable(),
    save: z
      .strictObject({
        folder: z.string().regex(OWNER_SAVE_FOLDER),
        save_as: z.string().min(1).max(200),
        also_named: z.array(z.string().min(1).max(200)).max(50),
      })
      .nullable(),
    auto_status: z.enum(['received', 'loaded', 'closed']).nullable(),
    consumer: ConsumerSchema.nullable(),
  })
  .refine((blocker) => blocker.key.startsWith(`${blocker.kind}:`), {
    message: "the key's prefix is the blocker's kind",
    path: ['key'],
  });
export type Blocker = z.infer<typeof BlockerSchema>;

const nullableCount = count.nullable();

/** One state's coverage figures, from the newest coverage report; null is "not known yet". */
export const CoverageRowSchema = z.strictObject({
  state: z.string().regex(STATE),
  offices: nullableCount,
  holders: nullableCount,
  deadlines_known: nullableCount,
  results: nullableCount,
  money: nullableCount,
  past_target: nullableCount,
});
export type CoverageRow = z.infer<typeof CoverageRowSchema>;

/** A source of the newest freshness report that is not fresh. */
export const SourceFreshnessRowSchema = z.strictObject({
  id: z.string().min(1).max(100),
  status: z.enum(['stale', 'never_fetched', 'schedule_below_target']),
  last_fetch: IsoInstantSchema.nullable(),
  /** `<workflow>#<job>` of the scheduled job that fetches it, when one does. */
  schedule_key: z.string().min(1).max(200).nullable(),
});
export type SourceFreshnessRow = z.infer<typeof SourceFreshnessRowSchema>;

/** Classification of a non-cron or filtered source register row (never counted as a failed fetch). */
export const SOURCE_DISPOSITION_CATEGORIES = [
  'missing_route',
  'restricted',
  'manual',
  'delegated_to_parent',
  'applicable_unassigned',
  'filtered',
] as const;
export type SourceDispositionCategory = (typeof SOURCE_DISPOSITION_CATEGORIES)[number];

export const SourceDispositionRowSchema = z.strictObject({
  id: z.string().min(1).max(100),
  cadence: z.string().min(1).max(40).nullable(),
  category: z.enum(SOURCE_DISPOSITION_CATEGORIES),
  reason: z.string().min(1).max(300),
  filter_reason: z
    .enum(['forbidden', 'link_only', 'adapter_none', 'missing_cadence', 'missing_schedule'])
    .nullable(),
  restricted: z.boolean(),
  automated_fetch_allowed: z.boolean(),
  parent_source_id: z.string().min(1).max(100).nullable(),
  owner_item: z.string().min(1).max(100).nullable(),
  last_fetch: IsoInstantSchema.nullable(),
});
export type SourceDispositionRow = z.infer<typeof SourceDispositionRowSchema>;

const sidecarShape = {
  version: z.literal(1),
  save_id: z.string().regex(/^(u-[0-9a-f-]{36}|f-[0-9a-f]{24})$/),
  folder: z.string().regex(OWNER_SAVE_FOLDER),
  name: z.string().min(1).max(200),
  sha256: Hex64Schema,
  bytes: z.int().min(1),
  content_type: z.string().min(1).max(100),
  saved_at: IsoInstantSchema,
  via: z.enum(['folder', 'upload']),
};

/** The sidecar stored beside an owner-saved file. */
export const OwnerSaveSidecarSchema = z.strictObject(sidecarShape);
export type OwnerSaveSidecar = z.infer<typeof OwnerSaveSidecarSchema>;

/** A stored save, matched to its item and seeded where the item says so. */
export const OwnerSaveEntrySchema = z.strictObject({
  ...sidecarShape,
  item_id: z.string().min(1).max(100).nullable(),
  seeded: z.strictObject({ key: z.string().min(1).max(500), at: IsoInstantSchema }).nullable(),
  seed_error: z.enum(['seed_conflict', 'seed_refused']).nullable(),
});
export type OwnerSaveEntry = z.infer<typeof OwnerSaveEntrySchema>;

/** `pipeline-state/owner-saves/index.json`. */
export const OwnerSavesIndexSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  previous_generated_at: IsoInstantSchema.nullable(),
  new_since_previous: count,
  saves: z.array(OwnerSaveEntrySchema),
  unmatched_local: z.array(
    z.strictObject({
      folder: z.string().regex(OWNER_SAVE_FOLDER),
      name: z.string().min(1).max(400),
      bytes: count,
    }),
  ),
});
export type OwnerSavesIndex = z.infer<typeof OwnerSavesIndexSchema>;

/** `reports/ops/<stamp>.json` and `reports/ops/latest.json` (PIPE-ops-snapshot). */
export const OpsSnapshotSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  git_sha: z.string().regex(GIT_SHA).nullable(),
  schedules: z.array(ScheduleEntrySchema),
  sources: z.array(SourceFreshnessRowSchema).nullable(),
  source_dispositions: z.array(SourceDispositionRowSchema).optional(),
  blockers: z
    .array(BlockerSchema)
    .max(OPS_SNAPSHOT_MAX_BLOCKERS)
    .refine(
      (blockers) => new Set(blockers.map((blocker) => blocker.key)).size === blockers.length,
      'blocker keys are unique',
    ),
  coverage: z
    .strictObject({
      version: z.string().min(1).max(64),
      generated_at: IsoInstantSchema,
      states: z.array(CoverageRowSchema),
    })
    .nullable(),
  owner_saves: OwnerSavesIndexSchema.nullable(),
});
export type OpsSnapshot = z.infer<typeof OpsSnapshotSchema>;

export const WorkflowJobAlarmReasonSchema = z.enum([
  'never_succeeded',
  'stale',
  'cancelled',
  'timed_out',
  'failed',
]);
export type WorkflowJobAlarmReason = z.infer<typeof WorkflowJobAlarmReasonSchema>;

/** One firing workflow job alarm reported by ops-snapshot for operator alerting. */
export const WorkflowJobAlarmItemSchema = z.strictObject({
  workflow: WorkflowSchema,
  job_name: z.string().min(1).max(120),
  reason: WorkflowJobAlarmReasonSchema,
  last_success_at: IsoInstantSchema.nullable(),
  last_attempt_at: IsoInstantSchema.nullable(),
  last_conclusion: z.string().min(1).max(40).nullable(),
  age_hours: z.number().min(0).nullable(),
  threshold_hours: z.number().min(0).nullable(),
});
export type WorkflowJobAlarmItem = z.infer<typeof WorkflowJobAlarmItemSchema>;

/** Stale full-edition report measured from when the newest full edition was written (`published_at`). */
export const FullEditionAgeAlarmSchema = z.strictObject({
  version: z.string().min(1).max(64),
  published_at: IsoInstantSchema,
  age_hours: z.number().min(0),
  threshold_hours: z.number().min(1),
});
export type FullEditionAgeAlarm = z.infer<typeof FullEditionAgeAlarmSchema>;

/** `reports/ops/job-alarms.json`: workflow job alarms and full-edition age watch for `ops.alert`. */
export const WorkflowJobAlarmsReportSchema = z.strictObject({
  version: z.literal(1),
  generated_at: IsoInstantSchema,
  status: z.enum(['checked', 'not_checked', 'skipped']),
  not_checked_reason: z.string().min(1).max(80).nullable(),
  alarms: z.array(WorkflowJobAlarmItemSchema).max(500),
  full_edition_alarm: FullEditionAgeAlarmSchema.nullable().optional(),
});
export type WorkflowJobAlarmsReport = z.infer<typeof WorkflowJobAlarmsReportSchema>;

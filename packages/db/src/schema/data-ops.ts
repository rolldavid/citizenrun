import type { Blocker, EngineLookFile, EngineReport, OpsSnapshot } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';

// The data operations tables (D-986): the pipeline's run records and ops snapshots, copied from
// the `data` bucket by J-data-ops.ingest, the blockers with the status the owner sets, and the
// files the owner uploads for the pipeline. Read by the admin service and J-data-ops.digest.

/** One `pnpm pipeline` command's run record (PIPE-run-records). */
export const dataOpsRuns = pgTable(
  'data_ops_runs',
  {
    id: uuid('id').primaryKey(),
    recordId: uuid('record_id').notNull().unique('data_ops_runs_record_key'),
    runId: text('run_id').notNull(),
    workflow: text('workflow'),
    job: text('job'),
    trigger: text('trigger').notNull(),
    command: text('command').notNull(),
    scope: text('scope'),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }).notNull(),
    outcome: text('outcome').notNull(),
    exitCode: integer('exit_code').notNull(),
    errorClass: text('error_class'),
    counts: jsonb('counts').$type<Record<string, number>>().notNull().default({}),
    ingestedAt: timestamp('ingested_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check('data_ops_runs_run_id_check', sql`run_id ~ '^[A-Za-z0-9-]{1,64}$'`),
    check('data_ops_runs_workflow_check', sql`workflow ~ '^[a-z0-9-]{1,80}\\.yml$'`),
    check('data_ops_runs_job_check', sql`char_length(job) <= 100`),
    check('data_ops_runs_trigger_check', sql`trigger in ('schedule', 'dispatch', 'hand')`),
    check('data_ops_runs_command_check', sql`char_length(command) <= 60`),
    check('data_ops_runs_scope_check', sql`char_length(scope) <= 120`),
    check('data_ops_runs_outcome_check', sql`outcome in ('success', 'partial', 'failure')`),
    check('data_ops_runs_error_class_check', sql`char_length(error_class) <= 100`),
    index('data_ops_runs_job').on(table.workflow, table.job, table.startedAt.desc().nullsFirst()),
    index('data_ops_runs_started').on(table.startedAt),
  ],
);

/** One ops snapshot (PIPE-ops-snapshot), as `reports/ops/latest.json` held it. */
export const dataOpsSnapshots = pgTable('data_ops_snapshots', {
  id: uuid('id').primaryKey(),
  generatedAt: timestamp('generated_at', { withTimezone: true, mode: 'date' })
    .notNull()
    .unique('data_ops_snapshots_generated_key'),
  body: jsonb('body').$type<OpsSnapshot>().notNull(),
  ingestedAt: timestamp('ingested_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

/**
 * What the valve of the data engine last said, copied from the `data` bucket; one row. The switch
 * itself is the `data_engine_on` row of app_flags. A null was never known.
 */
export const dataEngineState = pgTable(
  'data_engine_state',
  {
    id: smallint('id').primaryKey().default(1),
    /** When the switch last reached the bucket. */
    writtenAt: timestamp('written_at', { withTimezone: true, mode: 'date' }),
    lookedAt: timestamp('looked_at', { withTimezone: true, mode: 'date' }),
    problem: text('problem').$type<EngineLookFile['problem']>(),
    report: jsonb('report').$type<EngineReport>(),
  },
  () => [check('data_engine_state_id_check', sql`id = 1`)],
);

/** One thing the pipeline cannot collect on its own, keyed so its status survives every snapshot. */
export const dataBlockers = pgTable(
  'data_blockers',
  {
    key: text('key').primaryKey(),
    kind: text('kind').notNull(),
    state: text('state'),
    sourceId: text('source_id'),
    host: text('host'),
    itemId: text('item_id'),
    title: text('title').notNull(),
    detail: jsonb('detail').$type<Blocker>().notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true, mode: 'date' }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' }).notNull(),
    clearedAt: timestamp('cleared_at', { withTimezone: true, mode: 'date' }),
    status: text('status').notNull().default('open'),
    emailedOn: date('emailed_on', { mode: 'string' }),
    statusNote: text('status_note'),
    statusSetAt: timestamp('status_set_at', { withTimezone: true, mode: 'date' }),
    statusSetBy: uuid('status_set_by'),
  },
  (table) => [
    foreignKey({
      name: 'data_blockers_status_set_by_fkey',
      columns: [table.statusSetBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'data_blockers_key_check',
      sql`key ~ '^(policy|technical|unreachable|missing_reader|owner_file):[a-z0-9][a-z0-9._:-]{0,199}$'`,
    ),
    check(
      'data_blockers_kind_check',
      sql`kind in ('policy', 'technical', 'unreachable', 'missing_reader', 'owner_file')`,
    ),
    check('data_blockers_state_check', sql`state ~ '^[A-Z]{2}$'`),
    check('data_blockers_title_check', sql`char_length(title) between 1 and 160`),
    check(
      'data_blockers_status_check',
      sql`status in ('open', 'emailed', 'received', 'loaded', 'closed')`,
    ),
    check('data_blockers_status_note_check', sql`char_length(status_note) <= 500`),
    check('data_blockers_emailed_check', sql`status <> 'emailed' or emailed_on is not null`),
    index('data_blockers_open')
      .on(table.kind, table.state)
      .where(sql`cleared_at is null and status <> 'closed'`),
  ],
);

/** A file the owner uploaded on a blocker's page, until the worker copies it to `data`. */
export const dataOwnerUploads = pgTable(
  'data_owner_uploads',
  {
    id: uuid('id').primaryKey(),
    blockerKey: text('blocker_key'),
    folder: text('folder').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull(),
    declaredBytes: bigint('declared_bytes', { mode: 'number' }).notNull(),
    mediaKey: text('media_key').notNull().unique('data_owner_uploads_media_key'),
    uploadedBy: uuid('uploaded_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'date' }),
    copiedAt: timestamp('copied_at', { withTimezone: true, mode: 'date' }),
    dataKey: text('data_key'),
    sha256: text('sha256'),
    bytes: bigint('bytes', { mode: 'number' }),
    failedReason: text('failed_reason'),
  },
  (table) => [
    foreignKey({
      name: 'data_owner_uploads_blocker_key_fkey',
      columns: [table.blockerKey],
      foreignColumns: [dataBlockers.key],
    }).onDelete('set null'),
    foreignKey({
      name: 'data_owner_uploads_uploaded_by_fkey',
      columns: [table.uploadedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('data_owner_uploads_folder_check', sql`folder ~ '^[a-z]{2}(-[a-z0-9]+){0,3}$'`),
    check('data_owner_uploads_file_name_check', sql`char_length(file_name) between 1 and 200`),
    check('data_owner_uploads_declared_bytes_check', sql`declared_bytes between 1 and 2000000000`),
    check('data_owner_uploads_sha256_check', sql`sha256 ~ '^[0-9a-f]{64}$'`),
    check(
      'data_owner_uploads_failed_reason_check',
      sql`failed_reason in ('missing', 'too_large', 'copy_failed', 'abandoned')`,
    ),
    index('data_owner_uploads_pending')
      .on(table.createdAt)
      .where(sql`copied_at is null and failed_reason is null`),
  ],
);

export type DataOpsRunRow = typeof dataOpsRuns.$inferSelect;
export type DataOpsSnapshotRow = typeof dataOpsSnapshots.$inferSelect;
export type DataBlockerRow = typeof dataBlockers.$inferSelect;
export type DataOwnerUploadRow = typeof dataOwnerUploads.$inferSelect;
export type DataEngineStateRow = typeof dataEngineState.$inferSelect;

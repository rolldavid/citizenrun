import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';

/** One stack frame of a client error report: the file, line and column, nothing else. */
export type ClientErrorFrame = { file: string; line: number; column: number };

/**
 * Client error reports with a fixed schema and no user id (T-client_errors). No free-text
 * message, state, input or URL is stored.
 */
export const clientErrors = pgTable(
  'client_errors',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    route: text('route'),
    component: text('component'),
    appVersion: text('app_version').notNull(),
    platform: text('platform').notNull(),
    frames: jsonb('frames').$type<readonly ClientErrorFrame[]>().notNull().default([]),
    requestId: uuid('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('client_errors_platform_check', sql`platform in ('ios', 'android', 'web')`),
    index('client_errors_created').on(table.createdAt),
  ],
);

/** Days a client error report is kept; the cleanup deletes older rows. */
export const CLIENT_ERRORS_RETENTION_DAYS = 14; // INV-32, T-client_errors

export type ClientErrorRow = typeof clientErrors.$inferSelect;
export type ClientErrorInsert = typeof clientErrors.$inferInsert;

/** The worker's heartbeat, one row updated in place, read by `/readyz` (T-worker_heartbeats, D-145). */
export const workerHeartbeats = pgTable('worker_heartbeats', {
  worker: text('worker').primaryKey(),
  beatAt: timestamp('beat_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  version: text('version'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export type WorkerHeartbeatRow = typeof workerHeartbeats.$inferSelect;
export type WorkerHeartbeatInsert = typeof workerHeartbeats.$inferInsert;

/**
 * One row: how far the worker has counted, here and beside the backups, and in which start of the database
 * it last compared the two. So a database that came back from a backup is known as one.
 */
export const restoreMark = pgTable(
  'restore_mark',
  {
    id: smallint('id').primaryKey(),
    mark: bigint('mark', { mode: 'number' }).notNull(),
    databaseStart: text('database_start').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [check('restore_mark_one_check', sql`${table.id} = 1 and ${table.mark} >= 0`)],
);

export type RestoreMarkRow = typeof restoreMark.$inferSelect;
export type NewRestoreMarkRow = typeof restoreMark.$inferInsert;

/**
 * Fixed-window rate-limit counters per user and per client address (T-rate_limits, D-240). The
 * table is unlogged with fillfactor 70 and `key` sorts in byte order (collate "C"); those three
 * properties are written only in the SQL migration.
 */
export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true, mode: 'date' }).notNull(),
    count: integer('count').notNull(),
  },
  (table) => [
    primaryKey({ name: 'rate_limits_pkey', columns: [table.key, table.windowStart] }),
    index('rate_limits_window').on(table.windowStart),
  ],
);

export type RateLimitRow = typeof rateLimits.$inferSelect;
export type NewRateLimitRow = typeof rateLimits.$inferInsert;

/**
 * Counters for caps on outside services and the daily spend projection (T-usage_counters).
 * `period` is the first day of the month for a monthly counter and the day itself for a daily one,
 * both in UTC.
 */
export const usageCounters = pgTable(
  'usage_counters',
  {
    name: text('name').notNull(),
    period: date('period', { mode: 'string' }).notNull(),
    count: bigint('count', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ name: 'usage_counters_pkey', columns: [table.name, table.period] })],
);

export type UsageCounterRow = typeof usageCounters.$inferSelect;
export type NewUsageCounterRow = typeof usageCounters.$inferInsert;

/**
 * The worker's reserve-then-settle ledger for AI screening (T-ai_spend). Amounts are millionths
 * of a US dollar; `month` is the first day of the month in UTC. A bio screen is stored with
 * `target_type = 'user'` and a null `target_id`, so the table holds no user id.
 */
export const aiSpend = pgTable(
  'ai_spend',
  {
    id: uuid('id').primaryKey(),
    month: date('month', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    model: text('model').notNull(),
    reservedMicroUsd: bigint('reserved_micro_usd', { mode: 'number' }).notNull(),
    costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    settledAt: timestamp('settled_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('ai_spend_kind_check', sql`${table.kind} in ('text_screen', 'photo_screen')`),
    check(
      'ai_spend_target_type_check',
      sql`${table.targetType} in ('post', 'post_media', 'comment', 'user')`,
    ),
    check(
      'ai_spend_no_user_id_check',
      sql`${table.targetType} is distinct from 'user' or ${table.targetId} is null`,
    ),
    index('ai_spend_month').on(table.month, table.kind),
  ],
);

export type AiSpendRow = typeof aiSpend.$inferSelect;
export type NewAiSpendRow = typeof aiSpend.$inferInsert;

/**
 * Per-state rules that change without a release: sign-up, its age method and the candidate-facing
 * tools (T-state_rules). The migration inserts the 56 state-level codes with the column defaults.
 */
export const stateRules = pgTable(
  'state_rules',
  {
    state: char('state', { length: 2 }).primaryKey(),
    signup: text('signup').notNull().default('allow'),
    // Stored under its earlier name, which reads as `store_signal_or_none` (D-897): the previous
    // code version knows only that name, and a later migration renames the stored value.
    ageMethod: text('age_method').notNull().default('store_signal_or_dob'),
    candidateTools: boolean('candidate_tools').notNull().default(true),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'state_rules_updated_by_fkey',
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('state_rules_state_check', sql`${table.state} ~ '^[A-Z]{2}$'`),
    check('state_rules_signup_check', sql`${table.signup} in ('allow', 'withhold')`),
    check(
      'state_rules_age_method_check',
      sql`${table.ageMethod} in ('store_signal_required', 'store_signal_or_dob', 'store_signal_or_none')`,
    ),
  ],
);

export type StateRuleRow = typeof stateRules.$inferSelect;
export type NewStateRuleRow = typeof stateRules.$inferInsert;

/**
 * Switches an admin turns without a deploy, the two logging switches and the two rows behind the
 * admin home's safety-registrations notice (T-app_flags). The migration inserts every row; a
 * missing row is an error, never a default.
 */
export const appFlags = pgTable(
  'app_flags',
  {
    key: text('key').primaryKey(),
    enabled: boolean('enabled').notNull().default(true),
    message: text('message'),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'app_flags_updated_by_fkey',
      columns: [table.updatedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'app_flags_key_check',
      sql`${table.key} in (
    'signups_open', 'posting_open', 'uploads_open', 'web_video_open', 'dms_open', 'ai_screening_on',
    'feed_events_on', 'feed_features_on', 'safety_registrations_done', 'outside_media_seen',
    'funding_on', 'records_on', 'topic_lines_on', 'disclosures_on', 'lobbying_on',
    'shares_open', 'room_joins_open', 'room_sends_open', 'room_files_open', 'activity_reader_on',
    'data_engine_on', 'protected_chats', 'protected_files', 'protected_key_log',
    'protected_groups', 'protected_linking', 'protected_recovery')`,
    ),
  ],
);

export type AppFlagRow = typeof appFlags.$inferSelect;
export type NewAppFlagRow = typeof appFlags.$inferInsert;

/**
 * Anonymous monthly tallies of the one opt-in question (T-survey_counts). `month` is the first
 * day of the UTC month; no column ties an answer to a user.
 */
export const surveyCounts = pgTable(
  'survey_counts',
  {
    month: date('month', { mode: 'string' }).notNull(),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    n: integer('n').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'survey_counts_pkey',
      columns: [table.month, table.question, table.answer],
    }),
    check('survey_counts_question_check', sql`${table.question} in ('filed_using_app')`),
    check('survey_counts_answer_check', sql`${table.answer} in ('yes', 'no')`),
  ],
);

export type SurveyCountRow = typeof surveyCounts.$inferSelect;
export type NewSurveyCountRow = typeof surveyCounts.$inferInsert;

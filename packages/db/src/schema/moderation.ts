import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';

/**
 * The audit log of every admin write (T-admin_actions). `admin_id` has no foreign key, so an
 * admin's deleted account does not erase the log; the nil id marks a row with no admin request
 * behind it.
 */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: uuid('id').primaryKey(),
    adminId: uuid('admin_id').notNull(),
    action: text('action').notNull(),
    target: jsonb('target').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    index('admin_actions_admin').on(table.adminId, table.id.desc().nullsFirst()),
    index('admin_actions_target').on(
      sql`(${table.target} ->> 'type')`,
      sql`(${table.target} ->> 'id')`,
    ),
  ],
);

export type AdminActionRow = typeof adminActions.$inferSelect;
export type NewAdminActionRow = typeof adminActions.$inferInsert;

/**
 * Reports on posts, comments, profiles, messages, conversations, people, declarations and
 * candidacies (T-reports). The unique key keeps one report per reporter and target; a deleted
 * reporter's rows have a null reporter and no longer collide. `context` is written only through
 * the message-body module.
 */
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey(),
    reporterId: uuid('reporter_id'),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    context: jsonb('context').$type<Record<string, unknown>>(),
    reporterAddrHash: text('reporter_addr_hash'),
    countsTowardHide: boolean('counts_toward_hide').notNull().default(false),
    status: text('status').notNull().default('open'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    contextClearedAt: timestamp('context_cleared_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'reports_reporter_id_fkey',
      columns: [table.reporterId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'reports_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    unique('reports_reporter_target_key').on(table.reporterId, table.targetType, table.targetId),
    check(
      'reports_target_type_check',
      sql`${table.targetType} in (
    'post', 'comment', 'user', 'message', 'person',
    'conversation', 'declaration', 'candidacy', 'room_message', 'room')`,
    ),
    check(
      'reports_reason_check',
      sql`${table.reason} in (
    'harassment', 'threat', 'doxxing', 'impersonation', 'sexual', 'violence', 'voting_misinfo',
    'spam', 'copyright', 'intimate_image', 'under_18', 'child_safety', 'manipulated_media', 'other')`,
    ),
    check('reports_status_check', sql`${table.status} in ('open', 'actioned', 'dismissed')`),
    index('reports_target').on(table.targetType, table.targetId, table.status),
    index('reports_queue')
      .on(table.id)
      .where(sql`${table.status} = 'open'`),
    index('reports_decided')
      .on(table.decidedAt)
      .where(sql`${table.decidedAt} is not null`),
  ],
);

export type ReportRow = typeof reports.$inferSelect;
export type NewReportRow = typeof reports.$inferInsert;

/**
 * Why an item was held, and every automatic verdict (T-moderation_flags). The verdict is kept,
 * never the text sent for screening.
 */
export const moderationFlags = pgTable(
  'moderation_flags',
  {
    id: uuid('id').primaryKey(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    field: text('field'),
    source: text('source').notNull(),
    label: text('label'),
    verdict: text('verdict').notNull(),
    reason: text('reason'),
    blurred: boolean('blurred').notNull().default(false),
    resolvedAt: timestamp('resolved_at', { withTimezone: true, mode: 'date' }),
    resolvedBy: uuid('resolved_by'),
    resolution: text('resolution'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'moderation_flags_resolved_by_fkey',
      columns: [table.resolvedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'moderation_flags_target_type_check',
      sql`${table.targetType} in (
    'post', 'post_media', 'comment', 'user', 'person', 'room_message', 'room')`,
    ),
    check(
      'moderation_flags_field_check',
      sql`${table.field} in (
    'caption', 'bio', 'name', 'handle', 'avatar', 'photo')`,
    ),
    check(
      'moderation_flags_source_check',
      sql`${table.source} in ('keyword', 'image', 'ai', 'reports', 'hash')`,
    ),
    check('moderation_flags_verdict_check', sql`${table.verdict} in ('hold', 'allow')`),
    check('moderation_flags_resolution_check', sql`${table.resolution} in ('released', 'removed')`),
    index('moderation_flags_target').on(table.targetType, table.targetId),
    index('moderation_flags_open')
      .on(table.id)
      .where(sql`${table.resolvedAt} is null and ${table.verdict} = 'hold'`),
    index('moderation_flags_resolved')
      .on(table.resolvedAt)
      .where(sql`${table.resolvedAt} is not null`),
  ],
);

export type ModerationFlagRow = typeof moderationFlags.$inferSelect;
export type NewModerationFlagRow = typeof moderationFlags.$inferInsert;

/**
 * Material preserved under a legal duty (T-legal_holds). `user_id` and `created_by` are plain
 * uuids with no foreign key, so deleting the account never touches the row; the row itself is
 * permanent. `object_keys` are keys in the `legal` bucket.
 */
export const legalHolds = pgTable(
  'legal_holds',
  {
    id: uuid('id').primaryKey(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('active'),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    userId: uuid('user_id'),
    userSnapshot: jsonb('user_snapshot').$type<Record<string, unknown>>(),
    objectKeys: text('object_keys')
      .array()
      .notNull()
      .default(sql`'{}'`),
    reportRef: text('report_ref'),
    reportedAt: timestamp('reported_at', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdBy: uuid('created_by'),
    destroyedAt: timestamp('destroyed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'legal_holds_reason_check',
      sql`${table.reason} in ('ncmec_report', 'preservation_request')`,
    ),
    check('legal_holds_status_check', sql`${table.status} in ('active', 'destroyed')`),
    check(
      'legal_holds_target_type_check',
      sql`${table.targetType} in (
    'post', 'post_media', 'comment', 'message', 'user', 'room_message', 'room')`,
    ),
    index('legal_holds_user')
      .on(table.userId)
      .where(sql`${table.status} = 'active'`),
    index('legal_holds_target').on(table.targetType, table.targetId),
    index('legal_holds_expires')
      .on(table.expiresAt)
      .where(sql`${table.status} = 'active'`),
  ],
);

export type LegalHoldRow = typeof legalHolds.$inferSelect;
export type NewLegalHoldRow = typeof legalHolds.$inferInsert;

/**
 * Requests made through the public removal and correction forms, or entered by an admin from an
 * email (T-removal_requests). The requester's name and contact are needed until the decision.
 */
export const removalRequests = pgTable(
  'removal_requests',
  {
    id: uuid('id').primaryKey(),
    number: bigint('number', { mode: 'number' }).generatedAlwaysAsIdentity(),
    kind: text('kind').notNull(),
    requesterName: text('requester_name'),
    requesterContact: text('requester_contact'),
    targetUrl: text('target_url'),
    description: text('description'),
    statement: text('statement'),
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    status: text('status').notNull().default('open'),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true, mode: 'date' }).notNull(),
    hiddenAt: timestamp('hidden_at', { withTimezone: true, mode: 'date' }),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    decidedBy: uuid('decided_by'),
    outcomeSentAt: timestamp('outcome_sent_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'removal_requests_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    unique('removal_requests_number_key').on(table.number),
    check(
      'removal_requests_kind_check',
      sql`${table.kind} in (
    'intimate_image', 'photo', 'address', 'wrong_match', 'correction', 'record', 'money')`,
    ),
    check('removal_requests_status_check', sql`${table.status} in ('open', 'upheld', 'rejected')`),
    check(
      'removal_requests_requester_check',
      sql`${table.decidedAt} is not null or (${table.requesterName} is not null and ${table.requesterContact} is not null)`,
    ),
    check(
      'removal_requests_target_type_check',
      sql`${table.targetType} in (
    'post', 'post_media', 'message', 'person', 'office', 'candidacy', 'record_report')`,
    ),
    index('removal_requests_queue')
      .on(table.dueAt)
      .where(sql`${table.status} = 'open'`),
  ],
);

export type RemovalRequestRow = typeof removalRequests.$inferSelect;
export type NewRemovalRequestRow = typeof removalRequests.$inferInsert;

/**
 * Content hashes of removed intimate images, so copies cannot be uploaded again
 * (T-media_hash_blocklist). `dhash` is the 64-bit difference hash as a signed integer, read as a
 * JavaScript bigint.
 */
export const mediaHashBlocklist = pgTable(
  'media_hash_blocklist',
  {
    id: uuid('id').primaryKey(),
    sha256: text('sha256'),
    dhash: bigint('dhash', { mode: 'bigint' }),
    reason: text('reason').notNull().default('intimate_image'),
    requestId: uuid('request_id'),
    addedBy: uuid('added_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'media_hash_blocklist_request_id_fkey',
      columns: [table.requestId],
      foreignColumns: [removalRequests.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'media_hash_blocklist_added_by_fkey',
      columns: [table.addedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check(
      'media_hash_blocklist_hash_check',
      sql`${table.sha256} is not null or ${table.dhash} is not null`,
    ),
    check('media_hash_blocklist_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check('media_hash_blocklist_reason_check', sql`${table.reason} in ('intimate_image')`),
    uniqueIndex('media_hash_blocklist_one_sha256')
      .on(table.sha256)
      .where(sql`${table.sha256} is not null`),
    index('media_hash_blocklist_dhash')
      .on(table.dhash)
      .where(sql`${table.dhash} is not null`),
  ],
);

export type MediaHashBlockRow = typeof mediaHashBlocklist.$inferSelect;
export type NewMediaHashBlockRow = typeof mediaHashBlocklist.$inferInsert;

/**
 * The suppression list every bundle load respects, keyed by the row's natural key so it also
 * holds for a row that does not exist yet (T-suppressions). `field = '*'` suppresses the row. The
 * key of a contact point is contactTakedownKey: its unit, its kind and the hash of its value. The key
 * of a past holder is pastHolderKey: the office and the name, whatever day the name was last listed.
 */
export const suppressions = pgTable(
  'suppressions',
  {
    id: uuid('id').primaryKey(),
    targetTable: text('target_table').notNull(),
    targetKey: text('target_key').notNull(),
    field: text('field').notNull().default('*'),
    reason: text('reason').notNull(),
    requestId: uuid('request_id'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'suppressions_request_id_fkey',
      columns: [table.requestId],
      foreignColumns: [removalRequests.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'suppressions_created_by_fkey',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    unique('suppressions_target_key').on(table.targetTable, table.targetKey, table.field),
    check(
      'suppressions_target_table_check',
      sql`${table.targetTable} in (
    'people', 'offices', 'candidacies', 'officeholders', 'contact_points', 'office_past_terms')`,
    ),
    check(
      'suppressions_reason_check',
      sql`${table.reason} in (
    'photo_removal', 'address_removal', 'wrong_match', 'legal', 'other')`,
    ),
  ],
);

export type SuppressionRow = typeof suppressions.$inferSelect;
export type NewSuppressionRow = typeof suppressions.$inferInsert;

/**
 * Upheld copyright notices against an account, the repeat-infringer counter
 * (T-copyright_strikes). `post_id` has no foreign key: the post is removed.
 */
export const copyrightStrikes = pgTable(
  'copyright_strikes',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    postId: uuid('post_id'),
    noticeRef: text('notice_ref').notNull(),
    upheldAt: timestamp('upheld_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true, mode: 'date' }),
    decidedBy: uuid('decided_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'copyright_strikes_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'copyright_strikes_decided_by_fkey',
      columns: [table.decidedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    index('copyright_strikes_user').on(table.userId, table.upheldAt),
  ],
);

export type CopyrightStrikeRow = typeof copyrightStrikes.$inferSelect;
export type NewCopyrightStrikeRow = typeof copyrightStrikes.$inferInsert;

/**
 * Keyed hashes of the sign-in identities and email of suspended accounts that were deleted, so
 * they cannot sign up again (T-banned_identities).
 */
export const bannedIdentities = pgTable(
  'banned_identities',
  {
    identityHash: text('identity_hash').primaryKey(),
    kind: text('kind').notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('banned_identities_kind_check', sql`${table.kind} in ('subject', 'email')`),
    check(
      'banned_identities_reason_check',
      sql`${table.reason} in (
    'content_policy', 'spam', 'impersonation', 'copyright', 'under_18', 'legal', 'other')`,
    ),
  ],
);

export type BannedIdentityRow = typeof bannedIdentities.$inferSelect;
export type NewBannedIdentityRow = typeof bannedIdentities.$inferInsert;

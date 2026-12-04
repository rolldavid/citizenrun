import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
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
 * The suppression list every bundle load respects, keyed by the row's natural key so it also
 * holds for a row that does not exist yet (T-suppressions). `field = '*'` suppresses the row.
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
    'people', 'offices', 'candidacies', 'officeholders')`,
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

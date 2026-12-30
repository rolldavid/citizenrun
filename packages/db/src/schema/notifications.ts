import { sql } from 'drizzle-orm';
import {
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
import { pushTokens, users } from './accounts.ts';

/**
 * One row per event shown in Activity (T-notifications). `target` holds ids and small scalars
 * only, never text, and is validated with zod when written (A15). Rows the user caused as the
 * actor go with the actor's account.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    type: text('type').notNull(),
    actorId: uuid('actor_id'),
    target: jsonb('target').$type<Record<string, unknown>>(),
    groupKey: text('group_key'),
    dedupeKey: text('dedupe_key'),
    pinned: boolean('pinned').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true, mode: 'date' }),
    pushedAt: timestamp('pushed_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'notifications_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'notifications_actor_id_fkey',
      columns: [table.actorId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'notifications_type_check',
      sql`${table.type} in ('like', 'comment', 'reply', 'repost', 'follow', 'tag', 'help_offer', 'new_filing', 'public_declaration', 'claim_prompt', 'deadline_reminder', 'deadline_changed', 'claim_decision', 'report_outcome', 'account_notice', 'admin_alert', 'new_registration', 'new_vote', 'new_money', 'government_ends', 'result_certified', 'holder_changed', 'candidacy_changed', 'new_chat', 'group_invited', 'discussion_added', 'room_reply')`,
    ),
    index('notifications_user').on(table.userId, table.id.desc().nullsFirst()),
    index('notifications_unread')
      .on(table.userId, table.id.desc().nullsFirst())
      .where(sql`${table.readAt} is null`),
    uniqueIndex('notifications_one_dedupe')
      .on(table.userId, table.dedupeKey)
      .where(sql`${table.dedupeKey} is not null`),
    index('notifications_actor')
      .on(table.actorId)
      .where(sql`${table.actorId} is not null`),
  ],
);

export type NotificationRow = typeof notifications.$inferSelect;
export type NewNotificationRow = typeof notifications.$inferInsert;

/**
 * The push service's tickets still waiting for their receipts, so no job payload holds a push
 * token (T-push_tickets, D-401). Kept 48 hours at most.
 */
export const pushTickets = pgTable(
  'push_tickets',
  {
    id: uuid('id').primaryKey(),
    ticketId: text('ticket_id').notNull(),
    token: text('token').notNull(),
    notificationId: uuid('notification_id'),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'push_tickets_token_fkey',
      columns: [table.token],
      foreignColumns: [pushTokens.token],
    }).onDelete('cascade'),
    foreignKey({
      name: 'push_tickets_notification_id_fkey',
      columns: [table.notificationId],
      foreignColumns: [notifications.id],
    }).onDelete('set null'),
    unique('push_tickets_ticket_id_key').on(table.ticketId),
    index('push_tickets_token').on(table.token),
    index('push_tickets_notification')
      .on(table.notificationId)
      .where(sql`${table.notificationId} is not null`),
  ],
);

export type PushTicketRow = typeof pushTickets.$inferSelect;
export type NewPushTicketRow = typeof pushTickets.$inferInsert;

import type { MessageMediaJson } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';
import { uploads } from './social.ts';

/**
 * One row per pair of users who message (T-conversations). `user_a < user_b` by uuid order.
 * `last_preview` is read and written only through the message-body module.
 */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey(),
    userA: uuid('user_a').notNull(),
    userB: uuid('user_b').notNull(),
    status: text('status').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    declinedAt: timestamp('declined_at', { withTimezone: true, mode: 'date' }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true, mode: 'date' }),
    lastMessageId: uuid('last_message_id'),
    lastSenderId: uuid('last_sender_id'),
    lastPreview: text('last_preview'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'conversations_user_a_fkey',
      columns: [table.userA],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'conversations_user_b_fkey',
      columns: [table.userB],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'conversations_requested_by_fkey',
      columns: [table.requestedBy],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('conversations_pair_key').on(table.userA, table.userB),
    check('conversations_pair_order_check', sql`${table.userA} < ${table.userB}`),
    check('conversations_status_check', sql`${table.status} in ('request', 'active', 'declined')`),
    check(
      'conversations_requested_by_check',
      sql`${table.requestedBy} in (${table.userA}, ${table.userB})`,
    ),
    index('conversations_user_a').on(table.userA, table.lastMessageAt.desc().nullsLast(), table.id),
    index('conversations_user_b').on(table.userB, table.lastMessageAt.desc().nullsLast(), table.id),
    index('conversations_requested_by').on(table.requestedBy, table.id),
  ],
);

export type ConversationRow = typeof conversations.$inferSelect;
export type NewConversationRow = typeof conversations.$inferInsert;

/** Each member's read marker, mute and "delete conversation" time (T-conversation_members). */
export const conversationMembers = pgTable(
  'conversation_members',
  {
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastReadId: uuid('last_read_id'),
    muted: boolean('muted').notNull().default(false),
    clearedAt: timestamp('cleared_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'conversation_members_pkey',
      columns: [table.conversationId, table.userId],
    }),
    foreignKey({
      name: 'conversation_members_conversation_id_fkey',
      columns: [table.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'conversation_members_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('conversation_members_user').on(table.userId),
  ],
);

export type ConversationMemberRow = typeof conversationMembers.$inferSelect;
export type NewConversationMemberRow = typeof conversationMembers.$inferInsert;

/**
 * Direct messages: text, one photo, or a shared item (T-messages). `body` is read and written only
 * through the message-body module.
 */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id').notNull(),
    senderId: uuid('sender_id').notNull(),
    body: text('body'),
    uploadId: uuid('upload_id'),
    mediaKey: text('media_key'),
    media: jsonb('media').$type<MessageMediaJson>(),
    sharedType: text('shared_type'),
    sharedId: uuid('shared_id'),
    status: text('status').notNull().default('sent'),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'messages_conversation_id_fkey',
      columns: [table.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'messages_sender_id_fkey',
      columns: [table.senderId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'messages_upload_id_fkey',
      columns: [table.uploadId],
      foreignColumns: [uploads.id],
    }).onDelete('set null'),
    check(
      'messages_shared_type_check',
      sql`${table.sharedType} in ('post', 'office', 'person', 'user')`,
    ),
    check(
      'messages_shared_pair_check',
      sql`(${table.sharedType} is null) = (${table.sharedId} is null)`,
    ),
    check(
      'messages_status_check',
      sql`${table.status} in ('processing', 'sent', 'hidden', 'blocked')`,
    ),
    index('messages_thread').on(table.conversationId, table.id),
    index('messages_purge')
      .on(table.deletedAt)
      .where(
        sql`${table.deletedAt} is not null and (${table.body} is not null or ${table.mediaKey} is not null)`,
      ),
    index('messages_sender').on(table.senderId, table.id),
    index('messages_upload')
      .on(table.uploadId)
      .where(sql`${table.uploadId} is not null`),
    index('messages_media_unsettled')
      .on(table.id)
      .where(sql`${table.status} in ('processing', 'blocked') and ${table.mediaKey} is not null`),
    index('messages_shared_user')
      .on(table.sharedId)
      .where(sql`${table.sharedType} = 'user'`),
  ],
);

export type MessageTableRow = typeof messages.$inferSelect;
export type NewMessageTableRow = typeof messages.$inferInsert;

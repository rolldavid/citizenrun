import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './accounts.ts';
import { messages } from './messages.ts';
import { uploads } from './social.ts';

/**
 * A chat of many: one discussion for each office or public person, or a private group (T-rooms). A
 * discussion's id is random: an id that carries its time would tell when somebody first joined.
 * `subject_id` has no foreign key, so a load never fails on a room. `name` is a group's, read and
 * written only through the room-body module. `last_*` describe the newest message that is sent and
 * not removed.
 */
export const rooms = pgTable(
  'rooms',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    subjectKind: text('subject_kind'),
    subjectId: uuid('subject_id'),
    name: text('name'),
    state: text('state').notNull().default('open'),
    slowModeSeconds: integer('slow_mode_seconds').notNull().default(0),
    headPosition: bigint('head_position', { mode: 'number' }).notNull().default(0),
    revision: bigint('revision', { mode: 'number' }).notNull().default(0),
    /**
     * Whoever asks for the changes since an earlier revision reads the newest page again. `revision` is
     * raised first and stored here then, so that who has read up to the last one is earlier too.
     */
    resetRevision: bigint('reset_revision', { mode: 'number' }).notNull().default(0),
    lastMessageId: uuid('last_message_id'),
    lastPosition: bigint('last_position', { mode: 'number' }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true, mode: 'date' }),
    lastSenderId: uuid('last_sender_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('rooms_kind_check', sql`${table.kind} in ('discussion', 'group')`),
    check('rooms_subject_kind_check', sql`${table.subjectKind} in ('office', 'person')`),
    check(
      'rooms_shape_check',
      sql`case when ${table.kind} = 'discussion'
      then ${table.subjectKind} is not null and ${table.subjectId} is not null and ${table.name} is null
      else ${table.subjectKind} is null and ${table.subjectId} is null and ${table.name} is not null end`,
    ),
    check('rooms_name_check', sql`char_length(${table.name}) between 1 and 320`),
    check('rooms_reset_check', sql`${table.resetRevision} between 0 and ${table.revision}`),
    check('rooms_state_check', sql`${table.state} in ('open', 'read_only', 'archived', 'hidden')`),
    check('rooms_slow_check', sql`${table.slowModeSeconds} between 0 and 3600`),
    check(
      'rooms_numbers_check',
      sql`${table.headPosition} >= 0 and ${table.revision} >= ${table.headPosition}`,
    ),
    uniqueIndex('rooms_subject')
      .on(table.subjectKind, table.subjectId)
      .where(sql`${table.subjectId} is not null`),
  ],
);

export type RoomRow = typeof rooms.$inferSelect;
export type NewRoomRow = typeof rooms.$inferInsert;

/**
 * How many a room holds and how many are in it (T-room_seats). Apart from `rooms`, so that a rush of
 * joins never waits for a message. Every change of a membership holds this row.
 */
export const roomSeats = pgTable(
  'room_seats',
  {
    roomId: uuid('room_id').primaryKey(),
    memberLimit: integer('member_limit').notNull(),
    activeCount: integer('active_count').notNull().default(0),
  },
  (table) => [
    foreignKey({
      name: 'room_seats_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    check('room_seats_count_check', sql`${table.activeCount} >= 0 and ${table.memberLimit} >= 0`),
  ],
);

export type RoomSeatsRow = typeof roomSeats.$inferSelect;

/**
 * Who is, or was, in a room (T-room_members). Nothing here points at a follow or reads one. `epoch`
 * counts the entries of one person. `ref` is the only name of a member in a request.
 * `via_subject_id` is the record the person came for. `entry` is shown to nobody.
 */
export const roomMembers = pgTable(
  'room_members',
  {
    roomId: uuid('room_id').notNull(),
    userId: uuid('user_id').notNull(),
    ref: uuid('ref')
      .notNull()
      .default(sql`gen_random_uuid()`),
    role: text('role').notNull().default('member'),
    roleSince: timestamp('role_since', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    status: text('status').notNull().default('active'),
    epoch: integer('epoch').notNull().default(1),
    entry: text('entry').notNull(),
    viaSubjectId: uuid('via_subject_id'),
    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'date' }),
    historyFloor: bigint('history_floor', { mode: 'number' }).notNull().default(0),
    lastReadPosition: bigint('last_read_position', { mode: 'number' }).notNull().default(0),
    muted: boolean('muted').notNull().default(false),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true, mode: 'date' }),
    lastVisibleAt: timestamp('last_visible_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    primaryKey({ name: 'room_members_pkey', columns: [table.roomId, table.userId] }),
    foreignKey({
      name: 'room_members_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_members_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    unique('room_members_ref_key').on(table.ref),
    check('room_members_role_check', sql`${table.role} in ('owner', 'admin', 'member')`),
    check('room_members_status_check', sql`${table.status} in ('active', 'left', 'removed')`),
    check(
      'room_members_entry_check',
      sql`${table.entry} in ('follow', 'discuss', 'fill_in', 'invite', 'created')`,
    ),
    check('room_members_epoch_check', sql`${table.epoch} >= 1`),
    check(
      'room_members_ended_check',
      sql`(${table.status} = 'active') = (${table.endedAt} is null)`,
    ),
    index('room_members_user')
      .on(table.userId, table.roomId)
      .where(sql`${table.status} = 'active'`),
    index('room_members_room')
      .on(table.roomId, table.roleSince, table.userId)
      .where(sql`${table.status} = 'active'`),
    index('room_members_ended')
      .on(table.userId)
      .where(sql`${table.status} <> 'active'`),
    uniqueIndex('room_members_owner')
      .on(table.roomId)
      .where(sql`${table.role} = 'owner' and ${table.status} = 'active'`),
  ],
);

export type RoomMemberRow = typeof roomMembers.$inferSelect;
export type NewRoomMemberRow = typeof roomMembers.$inferInsert;

/** What the platform decided about one person in one room (T-room_sanctions): lifted, never edited. */
export const roomSanctions = pgTable(
  'room_sanctions',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id').notNull(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    until: timestamp('until', { withTimezone: true, mode: 'date' }),
    reason: text('reason').notNull(),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    liftedAt: timestamp('lifted_at', { withTimezone: true, mode: 'date' }),
    liftedBy: uuid('lifted_by'),
  },
  (table) => [
    foreignKey({
      name: 'room_sanctions_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_sanctions_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_sanctions_created_by_fkey',
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'room_sanctions_lifted_by_fkey',
      columns: [table.liftedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('room_sanctions_kind_check', sql`${table.kind} in ('ban', 'read_only')`),
    check('room_sanctions_reason_check', sql`${table.reason} ~ '^[a-z_]{1,40}$'`),
    uniqueIndex('room_sanctions_one')
      .on(table.roomId, table.userId, table.kind)
      .where(sql`${table.liftedAt} is null`),
    index('room_sanctions_user')
      .on(table.userId)
      .where(sql`${table.liftedAt} is null`),
    index('room_sanctions_lifted')
      .on(table.liftedAt)
      .where(sql`${table.liftedAt} is not null`),
  ],
);

export type RoomSanctionRow = typeof roomSanctions.$inferSelect;

/**
 * An invitation into a group (T-room_invitations). `group_name` is the name when it was sent, read and
 * written only through the room-body module. `silent` ones make no notice.
 */
export const roomInvitations = pgTable(
  'room_invitations',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id').notNull(),
    inviterId: uuid('inviter_id').notNull(),
    inviteeId: uuid('invitee_id').notNull(),
    groupName: text('group_name').notNull(),
    status: text('status').notNull().default('pending'),
    silent: boolean('silent').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'room_invitations_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_invitations_inviter_id_fkey',
      columns: [table.inviterId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_invitations_invitee_id_fkey',
      columns: [table.inviteeId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('room_invitations_pair_check', sql`${table.inviterId} <> ${table.inviteeId}`),
    check(
      'room_invitations_status_check',
      sql`${table.status} in ('pending', 'accepted', 'declined', 'revoked', 'expired')`,
    ),
    check('room_invitations_name_check', sql`char_length(${table.groupName}) between 1 and 320`),
    uniqueIndex('room_invitations_pending')
      .on(table.roomId, table.inviteeId)
      .where(sql`${table.status} = 'pending'`),
    index('room_invitations_invitee')
      .on(table.inviteeId, table.createdAt.desc().nullsFirst())
      .where(sql`${table.status} = 'pending'`),
    // Every one of a person: the wait after a decline, and the end of an account.
    index('room_invitations_invitee_all').on(table.inviteeId, table.roomId),
    index('room_invitations_inviter').on(table.inviterId, table.createdAt),
    index('room_invitations_room').on(table.roomId, table.status),
    index('room_invitations_expires').on(table.expiresAt),
  ],
);

export type RoomInvitationRow = typeof roomInvitations.$inferSelect;

/**
 * A person who followed a record and is still to be added to its discussion (T-room_join_intents).
 * Only waiting rows exist: the row goes with the transaction that joins or finds a final answer.
 */
export const roomJoinIntents = pgTable(
  'room_join_intents',
  {
    userId: uuid('user_id').notNull(),
    subjectKind: text('subject_kind').notNull(),
    subjectId: uuid('subject_id').notNull(),
    source: text('source').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAt: timestamp('next_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'room_join_intents_pkey',
      columns: [table.userId, table.subjectKind, table.subjectId],
    }),
    foreignKey({
      name: 'room_join_intents_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('room_join_intents_kind_check', sql`${table.subjectKind} in ('office', 'person')`),
    check('room_join_intents_source_check', sql`${table.source} in ('follow', 'fill_in')`),
    index('room_join_intents_next').on(table.nextAt),
  ],
);

export type RoomJoinIntentRow = typeof roomJoinIntents.$inferSelect;

/**
 * A message of a room (T-room_messages). `position` numbers what the room shows and is null while a
 * file is checked or refused; `revision` is the room's when this row last changed. `sender_id` is null
 * once the account is gone. `body` is read and written only through the room-body module.
 */
export const roomMessages = pgTable(
  'room_messages',
  {
    id: uuid('id').primaryKey(),
    roomId: uuid('room_id').notNull(),
    position: bigint('position', { mode: 'number' }),
    revision: bigint('revision', { mode: 'number' }).notNull(),
    /** The revision at which it could first be read by others; null while it never was. */
    sentRevision: bigint('sent_revision', { mode: 'number' }),
    senderId: uuid('sender_id'),
    sendKey: uuid('send_key').notNull(),
    body: text('body'),
    replyToId: uuid('reply_to_id'),
    sharedType: text('shared_type'),
    sharedId: uuid('shared_id'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    postedAt: timestamp('posted_at', { withTimezone: true, mode: 'date' }),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
    removedBy: text('removed_by'),
    purgedAt: timestamp('purged_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'room_messages_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'room_messages_sender_id_fkey',
      columns: [table.senderId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'room_messages_reply_to_id_fkey',
      columns: [table.replyToId],
      foreignColumns: [table.id],
    }).onDelete('set null'),
    check('room_messages_body_check', sql`char_length(${table.body}) between 1 and 2000`),
    check('room_messages_shared_type_check', sql`${table.sharedType} in ('office', 'person')`),
    check(
      'room_messages_shared_pair_check',
      sql`(${table.sharedType} is null) = (${table.sharedId} is null)`,
    ),
    check(
      'room_messages_status_check',
      sql`${table.status} in ('processing', 'sent', 'held', 'blocked')`,
    ),
    check(
      'room_messages_position_check',
      sql`(${table.position} is null) = (${table.status} in ('processing', 'blocked')) and (${table.position} is null) = (${table.postedAt} is null)`,
    ),
    check(
      'room_messages_removed_check',
      sql`${table.removedBy} in ('author', 'group_admin', 'platform') and (${table.removedBy} is null) = (${table.deletedAt} is null)`,
    ),
    check(
      'room_messages_sent_check',
      sql`${table.status} <> 'sent' or ${table.sentRevision} is not null`,
    ),
    uniqueIndex('room_messages_send').on(table.roomId, table.senderId, table.sendKey),
    uniqueIndex('room_messages_position').on(table.roomId, table.position),
    index('room_messages_revision').on(table.roomId, table.revision),
    index('room_messages_sender').on(table.senderId, table.roomId, table.id),
    index('room_messages_held')
      .on(table.roomId, table.id)
      .where(sql`${table.status} = 'held'`),
    index('room_messages_purge')
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null and ${table.purgedAt} is null`),
    index('room_messages_reply')
      .on(table.replyToId)
      .where(sql`${table.replyToId} is not null`),
  ],
);

export type RoomMessageRow = typeof roomMessages.$inferSelect;
export type NewRoomMessageRow = typeof roomMessages.$inferInsert;

/**
 * The one photo, video or file of a message, in a room or between two people (T-chat_attachments).
 * `name` is a file's, read and written only through the room-body module.
 */
export const chatAttachments = pgTable(
  'chat_attachments',
  {
    id: uuid('id').primaryKey(),
    roomMessageId: uuid('room_message_id'),
    messageId: uuid('message_id'),
    uploadId: uuid('upload_id'),
    kind: text('kind').notNull(),
    state: text('state').notNull().default('processing'),
    objectKey: text('object_key').notNull(),
    thumbKey: text('thumb_key'),
    posterKey: text('poster_key'),
    name: text('name'),
    contentType: text('content_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationMs: integer('duration_ms'),
    blurhash: text('blurhash'),
    sha256: text('sha256'),
    dhash: bigint('dhash', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    objectDeletedAt: timestamp('object_deleted_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_attachments_room_message_id_fkey',
      columns: [table.roomMessageId],
      foreignColumns: [roomMessages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_attachments_message_id_fkey',
      columns: [table.messageId],
      foreignColumns: [messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_attachments_upload_id_fkey',
      columns: [table.uploadId],
      foreignColumns: [uploads.id],
    }).onDelete('set null'),
    unique('chat_attachments_room_message_id_key').on(table.roomMessageId),
    unique('chat_attachments_message_id_key').on(table.messageId),
    unique('chat_attachments_upload_id_key').on(table.uploadId),
    check(
      'chat_attachments_target_check',
      sql`num_nonnulls(${table.roomMessageId}, ${table.messageId}) = 1`,
    ),
    check('chat_attachments_kind_check', sql`${table.kind} in ('photo', 'video', 'file')`),
    check(
      'chat_attachments_state_check',
      sql`${table.state} in ('processing', 'ready', 'blocked')`,
    ),
    check('chat_attachments_name_check', sql`char_length(${table.name}) between 1 and 160`),
    check('chat_attachments_size_check', sql`${table.sizeBytes} > 0`),
    check('chat_attachments_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    // What still waits or was refused, until its objects are gone.
    index('chat_attachments_unsettled')
      .on(table.createdAt)
      .where(sql`${table.state} <> 'ready' and ${table.objectDeletedAt} is null`),
  ],
);

export type ChatAttachmentRow = typeof chatAttachments.$inferSelect;
export type NewChatAttachmentRow = typeof chatAttachments.$inferInsert;

/**
 * One run that adds older follows to their discussions (T-room_backfills), started by an admin. A
 * `dry` run only counts. `cursor` and `counters` are written with each batch.
 */
export const roomBackfills = pgTable(
  'room_backfills',
  {
    id: uuid('id').primaryKey(),
    mode: text('mode').notNull(),
    status: text('status').notNull().default('running'),
    cursor: jsonb('cursor').$type<Record<string, unknown>>(),
    counters: jsonb('counters').$type<Record<string, number>>().notNull().default({}),
    startedBy: uuid('started_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'room_backfills_started_by_fkey',
      columns: [table.startedBy],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    check('room_backfills_mode_check', sql`${table.mode} in ('dry', 'run')`),
    check(
      'room_backfills_status_check',
      sql`${table.status} in ('running', 'paused', 'done', 'failed')`,
    ),
    // One at a time, a paused one included.
    uniqueIndex('room_backfills_one')
      .on(sql`(true)`)
      .where(sql`${table.status} in ('running', 'paused')`),
  ],
);

export type RoomBackfillRow = typeof roomBackfills.$inferSelect;

import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  bytea,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sessions, users } from './accounts.ts';
import { conversations } from './messages.ts';
import { rooms } from './rooms.ts';

// Protected chats: what only the devices of the people in them can read. No column here holds a text, a
// name of a file or a key that opens one. The statements on these tables are those of
// `@citizenrun/messaging`, which compares them with what it needs when a service starts.

const places = customType<{ data: string }>({ dataType: () => 'int8multirange' });
const byteaList = customType<{ data: Uint8Array[] }>({ dataType: () => 'bytea[]' });

/**
 * A device of an account that can read protected chats (T-chat_devices). The recovery key stands on the
 * signed list alone and has no row. `last_seen_on` is a day and no time.
 */
export const chatDevices = pgTable(
  'chat_devices',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    deviceClass: text('device_class').notNull(),
    signatureKey: bytea('signature_key').notNull(),
    status: text('status').notNull().default('active'),
    sessionId: uuid('session_id'),
    lastSeenOn: date('last_seen_on', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_devices_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // As the answers carry an id: with a version and a variant, or one of the two of the standard.
    check(
      'chat_devices_id_check',
      sql`${table.id}::text ~ '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$'`,
    ),
    check('chat_devices_class_check', sql`${table.deviceClass} in ('ios', 'android', 'web')`),
    check('chat_devices_status_check', sql`${table.status} in ('active', 'removed')`),
    check(
      'chat_devices_removed_check',
      sql`(${table.status} = 'removed') = (${table.removedAt} is not null)`,
    ),
    check(
      'chat_devices_session_check',
      sql`${table.status} = 'active' or ${table.sessionId} is null`,
    ),
    index('chat_devices_account')
      .on(table.accountId)
      .where(sql`${table.status} = 'active'`),
    index('chat_devices_account_all').on(table.accountId),
    uniqueIndex('chat_devices_session')
      .on(table.sessionId)
      .where(sql`${table.sessionId} is not null`),
  ],
);

/** Which signed list of devices of an account counts (T-chat_identities): one is current. */
export const chatIdentities = pgTable(
  'chat_identities',
  {
    accountId: uuid('account_id').notNull(),
    identity: bytea('identity').notNull(),
    state: text('state').notNull().default('current'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    listNumber: integer('list_number').notNull(),
    listHash: bytea('list_hash').notNull(),
    /** What the next entry of the list is checked against. It is given to nobody. */
    listState: bytea('list_state'),
    /** Whether a recovery key stands on the list. Only the account itself is told. */
    hasRecoveryKey: boolean('has_recovery_key').notNull().default(false),
    /** The newest device that came back with a passkey, and when: for an hour it alone changes the list. */
    returnedId: uuid('returned_id'),
    returnedAt: timestamp('returned_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_identities_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_identities_pkey', columns: [table.accountId, table.identity] }),
    check('chat_identities_state_check', sql`${table.state} in ('current', 'replaced')`),
    check('chat_identities_number_check', sql`${table.listNumber} >= 1`),
    check(
      'chat_identities_returned_check',
      sql`(${table.returnedId} is null) = (${table.returnedAt} is null)`,
    ),
    uniqueIndex('chat_identities_current')
      .on(table.accountId)
      .where(sql`${table.state} = 'current'`),
  ],
);

/** The signed entries of the lists, which are only ever added (T-chat_device_lists). */
export const chatDeviceLists = pgTable(
  'chat_device_lists',
  {
    accountId: uuid('account_id').notNull(),
    identity: bytea('identity').notNull(),
    number: integer('number').notNull(),
    hash: bytea('hash').notNull(),
    entry: bytea('entry').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'chat_device_lists_identity_fkey',
      columns: [table.accountId, table.identity],
      foreignColumns: [chatIdentities.accountId, chatIdentities.identity],
    }).onDelete('cascade'),
    primaryKey({
      name: 'chat_device_lists_pkey',
      columns: [table.accountId, table.identity, table.number],
    }),
    check('chat_device_lists_number_check', sql`${table.number} >= 1`),
  ],
);

/**
 * What others need to bring a device into a chat (T-chat_key_packages). One goes with its use; the last
 * resort one stays.
 */
export const chatKeyPackages = pgTable(
  'chat_key_packages',
  {
    id: uuid('id').primaryKey(),
    deviceId: uuid('device_id').notNull(),
    package: bytea('package').notNull(),
    lastResort: boolean('last_resort').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_key_packages_device_id_fkey',
      columns: [table.deviceId],
      foreignColumns: [chatDevices.id],
    }).onDelete('cascade'),
    check(
      'chat_key_packages_claimed_check',
      sql`${table.lastResort} or ${table.claimedAt} is null`,
    ),
    index('chat_key_packages_next').on(table.deviceId, table.expiresAt, table.id),
    uniqueIndex('chat_key_packages_last')
      .on(table.deviceId)
      .where(sql`${table.lastResort}`),
    index('chat_key_packages_expires').on(table.expiresAt),
  ],
);

/**
 * Answers to requests for packages, for some minutes, in case one is lost and asked for again
 * (T-chat_key_claims). `mark` names nobody, and `answer` is locked with an id that is not kept.
 */
export const chatKeyClaims = pgTable(
  'chat_key_claims',
  {
    mark: text('mark').primaryKey(),
    answer: bytea('answer').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [index('chat_key_claims_age').on(table.createdAt)],
);

/**
 * A device that asks to be let in, for some minutes (T-chat_pairings). `session_id` is its own session.
 */
export const chatPairings = pgTable(
  'chat_pairings',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    offer: bytea('offer').notNull(),
    answer: bytea('answer'),
    place: bigint('place', { mode: 'number' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_pairings_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'chat_pairings_used_check',
      sql`(${table.answer} is null) = (${table.usedAt} is null) and (${table.place} is null) = (${table.usedAt} is null)`,
    ),
    index('chat_pairings_account').on(table.accountId),
    uniqueIndex('chat_pairings_session').on(table.sessionId),
    index('chat_pairings_expires').on(table.expiresAt),
  ],
);

/**
 * What a device signs once after a new sign-in, to be the device of that session (T-chat_device_proofs).
 */
export const chatDeviceProofs = pgTable(
  'chat_device_proofs',
  {
    sessionId: uuid('session_id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    value: bytea('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'chat_device_proofs_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('chat_device_proofs_size_check', sql`octet_length(${table.value}) = 32`),
    index('chat_device_proofs_account').on(table.accountId),
    index('chat_device_proofs_expires').on(table.expiresAt),
  ],
);

/**
 * One for each protected chat (T-chat_queues): of two people, of a group, or of the devices of one account.
 * `lists` and `change_due` only save a sender a useless text; who can read is decided by the encryption.
 */
export const chatQueues = pgTable(
  'chat_queues',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    conversationId: uuid('conversation_id'),
    roomId: uuid('room_id'),
    accountId: uuid('account_id'),
    period: integer('period').notNull().default(1),
    /** The lowest number of the next period where that is not simply one more: after a restore. */
    nextPeriod: integer('next_period'),
    epoch: bigint('epoch', { mode: 'number' }).notNull().default(0),
    headPlace: bigint('head_place', { mode: 'number' }).notNull().default(0),
    /** The place of the newest text; 0 while there is none. */
    lastText: bigint('last_text', { mode: 'number' }).notNull().default(0),
    /** Of a group: when it came, for its place in the list of chats. Not on the room, whose row others hold. */
    lastTextAt: timestamp('last_text_at', { withTimezone: true, mode: 'date' }),
    endedPlace: bigint('ended_place', { mode: 'number' }).notNull().default(0),
    endedChange: bigint('ended_change', { mode: 'number' }).notNull().default(0),
    lists: bigint('lists', { mode: 'number' }).notNull().default(1),
    changeDue: text('change_due').notNull().default('all'),
    renewalsFirst: integer('renewals_first').notNull().default(0),
    renewalsOn: date('renewals_on', { mode: 'string' }),
    renewals: integer('renewals').notNull().default(0),
    changesHour: timestamp('changes_hour', { withTimezone: true, mode: 'date' }),
    changes: integer('changes').notNull().default(0),
    /** Of a group: until a new period has begun, and for two minutes, this device alone writes there. */
    heldFor: uuid('held_for'),
    heldSince: timestamp('held_since', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'chat_queues_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_queues_room_id_fkey',
      columns: [table.roomId],
      foreignColumns: [rooms.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_queues_conversation_id_fkey',
      columns: [table.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    check('chat_queues_kind_check', sql`${table.kind} in ('dm', 'group', 'own')`),
    check('chat_queues_due_check', sql`${table.changeDue} in ('no', 'led', 'all')`),
    check(
      'chat_queues_of_check',
      sql`case ${table.kind} when 'dm' then ${table.conversationId} is not null and ${table.roomId} is null and ${table.accountId} is null when 'group' then ${table.conversationId} is null and ${table.roomId} is not null and ${table.accountId} is null else ${table.conversationId} is null and ${table.roomId} is null and ${table.accountId} is not null end`,
    ),
    check(
      'chat_queues_places_check',
      sql`${table.period} >= 1 and ${table.epoch} >= 0 and ${table.endedChange} between 0 and ${table.endedPlace} and ${table.endedPlace} <= ${table.headPlace}`,
    ),
    check('chat_queues_epoch_check', sql`${table.epoch} <= 2147483647`),
    uniqueIndex('chat_queues_conversation')
      .on(table.conversationId)
      .where(sql`${table.conversationId} is not null`),
    uniqueIndex('chat_queues_room')
      .on(table.roomId)
      .where(sql`${table.roomId} is not null`),
    uniqueIndex('chat_queues_account')
      .on(table.accountId)
      .where(sql`${table.accountId} is not null`),
    index('chat_queues_unswept')
      .on(table.id)
      .where(sql`${table.endedPlace} < ${table.headPlace}`),
    index('chat_queues_age')
      .on(table.createdAt)
      .where(sql`${table.conversationId} is not null`),
  ],
);

/**
 * Encrypted texts and changes in their one order, until every device has fetched them
 * (T-chat_envelopes). Nothing says who sent one.
 */
export const chatEnvelopes = pgTable(
  'chat_envelopes',
  {
    queueId: uuid('queue_id').notNull(),
    place: bigint('place', { mode: 'number' }).notNull(),
    period: integer('period').notNull(),
    epoch: bigint('epoch', { mode: 'number' }).notNull(),
    kind: text('kind').notNull(),
    messageId: uuid('message_id'),
    removeHash: bytea('remove_hash'),
    bytes: bytea('bytes'),
    /** Of a change or a start in a group alone: which device sent it. It goes with the envelope. */
    senderId: uuid('sender_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'chat_envelopes_queue_id_fkey',
      columns: [table.queueId],
      foreignColumns: [chatQueues.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_envelopes_pkey', columns: [table.queueId, table.place] }),
    check(
      'chat_envelopes_epoch_check',
      sql`${table.period} >= 1 and ${table.epoch} between 0 and 2147483647`,
    ),
    check('chat_envelopes_kind_check', sql`${table.kind} in ('text', 'change', 'start')`),
    check(
      'chat_envelopes_text_check',
      sql`(${table.kind} = 'text') = (${table.messageId} is not null and ${table.removeHash} is not null)`,
    ),
    check('chat_envelopes_sender_check', sql`${table.senderId} is null or ${table.kind} <> 'text'`),
    check(
      'chat_envelopes_bytes_check',
      sql`case ${table.kind} when 'change' then ${table.bytes} is not null when 'start' then ${table.bytes} is null else true end`,
    ),
    uniqueIndex('chat_envelopes_message')
      .on(table.messageId, table.queueId)
      .where(sql`${table.messageId} is not null`),
  ],
);

/**
 * How far each device has read, and the last number it sent (T-chat_cursors). `device_id` has no foreign
 * key: the place of a device in a group outlives its account until a change has taken its keys out.
 */
export const chatCursors = pgTable(
  'chat_cursors',
  {
    queueId: uuid('queue_id').notNull(),
    deviceId: uuid('device_id').notNull(),
    status: text('status').notNull().default('active'),
    fetchedPlace: bigint('fetched_place', { mode: 'number' }).notNull().default(0),
    /** Where the device came in. Nothing of before is given to it. */
    camePlace: bigint('came_place', { mode: 'number' }).notNull().default(0),
    sendNumber: bigint('send_number', { mode: 'number' }).notNull().default(0),
    pausedPlace: bigint('paused_place', { mode: 'number' }),
    skipped: places('skipped')
      .notNull()
      .default(sql`'{}'`),
    rejoinPackage: bytea('rejoin_package'),
  },
  (table) => [
    foreignKey({
      name: 'chat_cursors_queue_id_fkey',
      columns: [table.queueId],
      foreignColumns: [chatQueues.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_cursors_pkey', columns: [table.queueId, table.deviceId] }),
    check('chat_cursors_status_check', sql`${table.status} in ('active', 'out')`),
    index('chat_cursors_device').on(table.deviceId, table.queueId),
    index('chat_cursors_out')
      .on(table.queueId, table.deviceId)
      .where(sql`${table.status} = 'out'`),
    index('chat_cursors_rejoin')
      .on(table.queueId)
      .where(sql`${table.rejoinPackage} is not null`),
  ],
);

/**
 * What a person has said about a protected chat of two (T-chat_people): up to which message it was read,
 * and up to which place it was deleted for them.
 */
export const chatPeople = pgTable(
  'chat_people',
  {
    queueId: uuid('queue_id').notNull(),
    accountId: uuid('account_id').notNull(),
    readMessage: uuid('read_message'),
    clearedPlace: bigint('cleared_place', { mode: 'number' }).notNull().default(0),
    /** In a group, as the last roster has it: the role in the keys, and which change gave it. */
    role: text('role'),
    since: bigint('since', { mode: 'number' }),
    /** Of what is counted for a whole group, how much was this person's: by the day, and by the hour. */
    renewals: integer('renewals').notNull().default(0),
    renewalsSince: timestamp('renewals_since', { withTimezone: true, mode: 'date' }),
    changes: integer('changes').notNull().default(0),
    changesSince: timestamp('changes_since', { withTimezone: true, mode: 'date' }),
    /** In a group: with which number of `lists` something of this person moved last. Null: not known. */
    moved: bigint('moved', { mode: 'number' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_people_queue_id_fkey',
      columns: [table.queueId],
      foreignColumns: [chatQueues.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_people_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_people_pkey', columns: [table.queueId, table.accountId] }),
    check('chat_people_cleared_check', sql`${table.clearedPlace} >= 0`),
    check(
      'chat_people_role_check',
      sql`case when ${table.role} is null then ${table.since} is null else ${table.role} in ('owner', 'admin', 'member', 'invited') and ${table.since} is not null end`,
    ),
    index('chat_people_account').on(table.accountId),
  ],
);

/**
 * Encrypted files in the store of objects (T-chat_sealed_files). Whoever uploaded one is not known any
 * more once a text has taken it.
 */
export const chatSealedFiles = pgTable(
  'chat_sealed_files',
  {
    id: uuid('id').primaryKey(),
    queueId: uuid('queue_id'),
    messageId: uuid('message_id'),
    accountId: uuid('account_id'),
    objectKey: text('object_key').notNull(),
    sealedBytes: bigint('sealed_bytes', { mode: 'number' }).notNull(),
    state: text('state').notNull().default('uploading'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'chat_sealed_files_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'chat_sealed_files_queue_id_fkey',
      columns: [table.queueId],
      foreignColumns: [chatQueues.id],
    }).onDelete('set null'),
    unique('chat_sealed_files_object_key_key').on(table.objectKey),
    check(
      'chat_sealed_files_state_check',
      sql`${table.state} in ('uploading', 'ready', 'used', 'gone')`,
    ),
    check(
      'chat_sealed_files_used_check',
      sql`${table.state} <> 'used' or ${table.accountId} is null`,
    ),
    check('chat_sealed_files_size_check', sql`${table.sealedBytes} > 0`),
    index('chat_sealed_files_message')
      .on(table.messageId)
      .where(sql`${table.messageId} is not null`),
    index('chat_sealed_files_queue')
      .on(table.queueId)
      .where(sql`${table.queueId} is not null`),
    index('chat_sealed_files_account')
      .on(table.accountId)
      .where(sql`${table.accountId} is not null`),
    index('chat_sealed_files_age')
      .on(table.createdAt)
      .where(sql`${table.state} <> 'gone'`),
    index('chat_sealed_files_gone')
      .on(table.id)
      .where(sql`${table.state} = 'gone'`),
  ],
);

/** The public parts of the groups' keys, in pieces by the hash of their bytes (T-chat_tree_pieces). */
export const chatTreePieces = pgTable(
  'chat_tree_pieces',
  {
    hash: bytea('hash').primaryKey(),
    body: bytea('body'),
    objectKey: text('object_key'),
    bytes: integer('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('chat_tree_pieces_object_key_key').on(table.objectKey),
    check(
      'chat_tree_pieces_where_check',
      sql`(${table.body} is null) <> (${table.objectKey} is null)`,
    ),
    index('chat_tree_pieces_age').on(table.createdAt),
  ],
);

/** What a start or a change has for all devices it brings in (T-chat_invitations). */
export const chatInvitations = pgTable(
  'chat_invitations',
  {
    queueId: uuid('queue_id').notNull(),
    place: bigint('place', { mode: 'number' }).notNull(),
    welcome: bytea('welcome').notNull(),
    roster: bytea('roster').notNull(),
    tree: byteaList('tree').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'chat_invitations_queue_id_fkey',
      columns: [table.queueId],
      foreignColumns: [chatQueues.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_invitations_pkey', columns: [table.queueId, table.place] }),
    check('chat_invitations_tree_check', sql`cardinality(${table.tree}) >= 1`),
    index('chat_invitations_tree').using('gin', table.tree),
    index('chat_invitations_age').on(table.createdAt),
  ],
);

/** What one of them needs beside it, until it has taken it (T-chat_welcomes). */
export const chatWelcomes = pgTable(
  'chat_welcomes',
  {
    queueId: uuid('queue_id').notNull(),
    place: bigint('place', { mode: 'number' }).notNull(),
    deviceId: uuid('device_id').notNull(),
    secrets: bytea('secrets').notNull(),
  },
  (table) => [
    foreignKey({
      name: 'chat_welcomes_invitation_fkey',
      columns: [table.queueId, table.place],
      foreignColumns: [chatInvitations.queueId, chatInvitations.place],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_welcomes_device_id_fkey',
      columns: [table.deviceId],
      foreignColumns: [chatDevices.id],
    }).onDelete('cascade'),
    primaryKey({
      name: 'chat_welcomes_pkey',
      columns: [table.queueId, table.place, table.deviceId],
    }),
    index('chat_welcomes_device').on(table.deviceId, table.queueId),
  ],
);

/**
 * Names that stand in the key log or are to go there (T-chat_log_names): the account and the handle of
 * whoever has a list of devices. The triggers `chat_identities_log` and `users_handle_log` write it in the
 * transaction of the change; the job `keylog.run` reads what is true of a name when it logs it.
 */
export const chatLogNames = pgTable(
  'chat_log_names',
  {
    kind: text('kind').notNull(),
    /** The id of an account, or a handle in lower case. */
    name: text('name').notNull(),
    /** Set before the log is told: a name that may stand there is given up there, and is not forgotten. */
    isLogged: boolean('is_logged').notNull().default(false),
    /** Which change is to be logged, the oldest first. Null: nothing is. */
    wanted: bigint('wanted', { mode: 'bigint' }),
    wantedAt: timestamp('wanted_at', { withTimezone: true, mode: 'date' }),
    /** Why the log did not take what is true here. */
    refused: text('refused'),
    refusedAt: timestamp('refused_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    primaryKey({ name: 'chat_log_names_pkey', columns: [table.kind, table.name] }),
    check('chat_log_names_kind_check', sql`${table.kind} in ('account', 'handle')`),
    check(
      'chat_log_names_wanted_check',
      sql`(${table.wanted} is null) = (${table.wantedAt} is null)`,
    ),
    check(
      'chat_log_names_refused_check',
      sql`(${table.refused} is null) = (${table.refusedAt} is null)`,
    ),
    uniqueIndex('chat_log_names_wanted')
      .on(table.wanted)
      .where(sql`${table.wanted} is not null`),
    index('chat_log_names_refused')
      .on(table.refusedAt)
      .where(sql`${table.refused} is not null`),
  ],
);

/**
 * The newest state of the key log that anybody may have been shown (T-chat_log_seen), one row or none. It
 * stands here and not in the log's own database, so that a log which went back, or was lost, is noticed.
 */
export const chatLogSeen = pgTable(
  'chat_log_seen',
  {
    id: smallint('id').primaryKey().default(1),
    epoch: bigint('epoch', { mode: 'number' }).notNull(),
    root: bytea('root').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('chat_log_seen_id_check', sql`${table.id} = 1`),
    check('chat_log_seen_root_check', sql`octet_length(${table.root}) = 32`),
  ],
);

/**
 * The sealed copy of a person's chats (T-chat_copies): one that counts, and those set aside for some weeks.
 * `identity` is the list of devices it was written under.
 */
export const chatCopies = pgTable(
  'chat_copies',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    identity: bytea('identity').notNull(),
    state: text('state').notNull().default('current'),
    version: integer('version').notNull(),
    /** Of the public key of that version, which every sealed one names. */
    keyHash: bytea('key_hash').notNull(),
    highest: integer('highest').notNull().default(0),
    bytes: bigint('bytes', { mode: 'number' }).notNull().default(0),
    turnDue: boolean('turn_due').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    asideAt: timestamp('aside_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_copies_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('chat_copies_state_check', sql`${table.state} in ('current', 'aside')`),
    check(
      'chat_copies_aside_check',
      sql`(${table.state} = 'aside') = (${table.asideAt} is not null)`,
    ),
    check(
      'chat_copies_size_check',
      sql`${table.version} >= 1 and ${table.highest} >= 0 and ${table.bytes} >= 0`,
    ),
    check('chat_copies_key_hash_check', sql`octet_length(${table.keyHash}) = 48`),
    uniqueIndex('chat_copies_current')
      .on(table.accountId)
      .where(sql`${table.state} = 'current'`),
    index('chat_copies_aside')
      .on(table.accountId, table.asideAt)
      .where(sql`${table.state} = 'aside'`),
    index('chat_copies_aside_at')
      .on(table.asideAt)
      .where(sql`${table.state} = 'aside'`),
  ],
);

/**
 * The key of a copy, sealed once for each device and each passkey on the list (T-chat_copy_keys). Those of a
 * passkey stay after others took their place, until some weeks after it went.
 */
export const chatCopyKeys = pgTable(
  'chat_copy_keys',
  {
    copyId: uuid('copy_id').notNull(),
    toId: uuid('to_id').notNull(),
    version: integer('version').notNull(),
    sealed: bytea('sealed').notNull(),
    goneAt: timestamp('gone_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_copy_keys_copy_id_fkey',
      columns: [table.copyId],
      foreignColumns: [chatCopies.id],
    }).onDelete('cascade'),
    primaryKey({
      name: 'chat_copy_keys_pkey',
      columns: [table.copyId, table.toId, table.version],
    }),
  ],
);

/**
 * The key a passkey signs entries of the list with, sealed with the passkey itself (T-chat_passkey_keys).
 * `credential` is the id the passkey is known by where people sign in.
 */
export const chatPasskeyKeys = pgTable(
  'chat_passkey_keys',
  {
    accountId: uuid('account_id').notNull(),
    identity: bytea('identity').notNull(),
    keyId: uuid('key_id').notNull(),
    credential: bytea('credential').notNull(),
    sealed: bytea('sealed').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    goneAt: timestamp('gone_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_passkey_keys_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    primaryKey({
      name: 'chat_passkey_keys_pkey',
      columns: [table.accountId, table.identity, table.keyId],
    }),
    index('chat_passkey_keys_gone')
      .on(table.goneAt)
      .where(sql`${table.goneAt} is not null`),
  ],
);

/**
 * The pieces of a copy (T-chat_copy_pieces): a small one in its row, a large one in the store of objects.
 * Which device wrote one is not known any more once it counts, but for the front (number 0), whose own bytes
 * name it: each device's last one under a key is kept as long as somebody has that key. Without a copy a piece is one to delete.
 */
export const chatCopyPieces = pgTable(
  'chat_copy_pieces',
  {
    id: uuid('id').primaryKey(),
    copyId: uuid('copy_id'),
    number: integer('number').notNull(),
    revision: integer('revision').notNull(),
    keyVersion: integer('key_version').notNull(),
    state: text('state').notNull(),
    deviceId: uuid('device_id'),
    bytes: integer('bytes').notNull(),
    data: bytea('data'),
    objectKey: text('object_key'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    replacedAt: timestamp('replaced_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    foreignKey({
      name: 'chat_copy_pieces_copy_id_fkey',
      columns: [table.copyId],
      foreignColumns: [chatCopies.id],
    }).onDelete('set null'),
    unique('chat_copy_pieces_object_key_key').on(table.objectKey),
    check(
      'chat_copy_pieces_state_check',
      sql`${table.state} in ('held', 'stored', 'former', 'gone')`,
    ),
    check(
      'chat_copy_pieces_former_check',
      sql`${table.state} <> 'former' or ${table.replacedAt} is not null`,
    ),
    check(
      'chat_copy_pieces_where_check',
      sql`(${table.data} is null) <> (${table.objectKey} is null)`,
    ),
    check(
      'chat_copy_pieces_device_check',
      sql`(${table.state} = 'held' or ${table.number} = 0) = (${table.deviceId} is not null)`,
    ),
    check(
      'chat_copy_pieces_size_check',
      sql`${table.number} >= 0 and ${table.revision} >= 1 and ${table.bytes} > 0`,
    ),
    uniqueIndex('chat_copy_pieces_number')
      .on(table.copyId, table.number)
      .where(sql`${table.state} = 'stored'`),
    uniqueIndex('chat_copy_pieces_held')
      .on(table.copyId, table.number, table.deviceId)
      .where(sql`${table.state} = 'held'`),
    index('chat_copy_pieces_former')
      .on(table.copyId, table.keyVersion)
      .where(sql`${table.state} = 'former'`),
    index('chat_copy_pieces_replaced')
      .on(table.replacedAt)
      .where(sql`${table.state} = 'former'`),
    index('chat_copy_pieces_copy').on(table.copyId),
    index('chat_copy_pieces_age')
      .on(table.createdAt)
      .where(sql`${table.state} = 'held'`),
    index('chat_copy_pieces_gone')
      .on(table.id)
      .where(sql`${table.copyId} is null`),
  ],
);

/**
 * The browsers of an account that keep chats, each by the random id of its store (T-chat_stores).
 * `session_id` is the session that asked last; it may be over, so it is no reference. A row goes only with
 * the account: a store the server does not know gets its part again.
 */
export const chatStores = pgTable(
  'chat_stores',
  {
    accountId: uuid('account_id').notNull(),
    id: uuid('id').notNull(),
    sessionId: uuid('session_id'),
    /** The device of the list that this browser was last, also after its session and the device are gone. */
    deviceId: uuid('device_id'),
    /** Since when it is set aside. */
    asideAt: timestamp('aside_at', { withTimezone: true, mode: 'date' }),
    /** The list of devices of then: a device of that list may give it back. */
    asideIdentity: bytea('aside_identity'),
    /** When a yes was last given since then: it has no end from then on. */
    openedAt: timestamp('opened_at', { withTimezone: true, mode: 'date' }),
    /** When the account brought its number in. Null: it came from the log beside the backups. */
    knownAt: timestamp('known_at', { withTimezone: true, mode: 'date' }),
    /** Why it is set aside: a fresh start of private chats elsewhere, or null where its person closed it. */
    asideCause: text('aside_cause').$type<'fresh_start'>(),
  },
  (table) => [
    foreignKey({
      name: 'chat_stores_account_id_fkey',
      columns: [table.accountId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    primaryKey({ name: 'chat_stores_pkey', columns: [table.accountId, table.id] }),
    check(
      'chat_stores_aside_check',
      sql`${table.asideAt} is not null or (${table.asideIdentity} is null and ${table.openedAt} is null)`,
    ),
    check(
      'chat_stores_aside_cause_check',
      sql`${table.asideCause} is null or (${table.asideCause} = 'fresh_start' and ${table.asideAt} is not null)`,
    ),
  ],
);

/**
 * The sessions that asked for the part of a store while it was set aside, and which of them got a yes
 * (T-chat_store_asks). A row goes with its store and with its session.
 */
export const chatStoreAsks = pgTable(
  'chat_store_asks',
  {
    accountId: uuid('account_id').notNull(),
    storeId: uuid('store_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** One word each from a list of the server's own, for the question on the screen. */
    browser: text('browser'),
    system: text('system'),
    openedAt: timestamp('opened_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    primaryKey({
      name: 'chat_store_asks_pkey',
      columns: [table.accountId, table.storeId, table.sessionId],
    }),
    foreignKey({
      name: 'chat_store_asks_store_fkey',
      columns: [table.accountId, table.storeId],
      foreignColumns: [chatStores.accountId, chatStores.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_store_asks_session_id_fkey',
      columns: [table.sessionId],
      foreignColumns: [sessions.id],
    }).onDelete('cascade'),
    index('chat_store_asks_session').on(table.sessionId),
  ],
);

/**
 * By which the server knows that a key of the stores is the one it always had under this number
 * (T-chat_store_keys). It gives nothing of the key away.
 */
export const chatStoreKeys = pgTable('chat_store_keys', {
  version: smallint('version').primaryKey(),
  proof: bytea('proof').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

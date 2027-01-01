import {
  CONVERSATION_REPORT_CONTEXT,
  LAST_PREVIEW_CODE_POINTS,
  MessageMediaJsonSchema,
  PUSH_PREVIEW_CODE_POINTS,
  REPORT_CONTEXT_AFTER,
  REPORT_CONTEXT_BEFORE,
  REPORTED_OBJECT_KEEP_DAYS,
  ReportContextSchema,
  ReportedProfileSchema,
  previewText,
} from '@citizenrun/shared';
import type { MessageMediaJson, ReportContext, ReportedProfile } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import { unmadeLegalHoldTargets } from './legal-hold-made.ts';
import { readInPages } from './sql/read-in-pages.ts';

// L-message-body: the only code that reads or writes messages.body, conversations.last_preview and
// reports.context (INV-44, D-488). Every statement is a parameterised template; nothing here logs.

export type { MessageMediaJson, ReportContext, ReportedProfile } from '@citizenrun/shared';

export type StoredMessageStatus = 'processing' | 'sent' | 'hidden' | 'blocked';
type SharedTypeValue = 'post' | 'office' | 'person' | 'user';

export type MessageRow = {
  id: string;
  conversationId: string;
  senderId: string;
  /** Null when the message has no text or is removed (masked in SQL). */
  body: string | null;
  mediaKey: string | null;
  media: MessageMediaJson | null;
  sharedType: SharedTypeValue | null;
  sharedId: string | null;
  status: StoredMessageStatus;
  deletedAt: Date | null;
  createdAt: Date;
};

// The driver hands timestamps back as Postgres text; that text goes back into SQL unchanged, so no
// microsecond is lost, and becomes a Date only on the way out.
type PgInstant = Date | string;

function instantParam(value: PgInstant | null): SQL {
  if (value === null) {
    return sql`${null}::timestamptz`;
  }
  return sql`${typeof value === 'string' ? value : value.toISOString()}::timestamptz`;
}

function toDate(value: PgInstant): Date {
  return value instanceof Date ? value : new Date(value);
}

function toDateOrNull(value: PgInstant | null): Date | null {
  return value === null ? null : toDate(value);
}

function idArray(ids: readonly string[]): SQL {
  return sql`${sql.param([...ids])}::uuid[]`;
}

/** D-488: the stored preview of a sent text message with no photo and no shared item; null otherwise. */
function lastPreviewOf(message: {
  status: StoredMessageStatus;
  body: string | null;
  mediaKey: string | null;
  sharedType: string | null;
}): string | null {
  if (
    message.status !== 'sent' ||
    message.body === null ||
    message.mediaKey !== null ||
    message.sharedType !== null
  ) {
    return null;
  }
  return previewText(message.body, LAST_PREVIEW_CODE_POINTS, 'collapse');
}

/** The last_* move: one statement that never moves the columns back to an older message. */
async function moveLast(
  tx: Tx,
  args: {
    conversationId: string;
    messageId: string;
    senderId: string;
    createdAt: PgInstant;
    preview: string | null;
  },
): Promise<void> {
  await tx.execute(
    sql`update conversations
        set last_message_at = ${instantParam(args.createdAt)},
            last_message_id = ${args.messageId}::uuid,
            last_sender_id = ${args.senderId}::uuid,
            last_preview = ${args.preview}::text
        where id = ${args.conversationId}::uuid
          and (last_message_id is null or last_message_id < ${args.messageId}::uuid)`,
  );
}

/** Masked columns of `messages m`: a removed row returns no text, photo or shared item. */
const MASKED_COLUMNS = sql`m.id, m.conversation_id, m.sender_id,
  case when m.deleted_at is null then m.body end as body,
  case when m.deleted_at is null then m.media_key end as media_key,
  case when m.deleted_at is null then m.media end as media,
  case when m.deleted_at is null then m.shared_type end as shared_type,
  case when m.deleted_at is null then m.shared_id end as shared_id,
  m.status, m.deleted_at, m.created_at`;

type MaskedDbRow = {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string | null;
  media_key: string | null;
  media: MessageMediaJson | null;
  shared_type: SharedTypeValue | null;
  shared_id: string | null;
  status: StoredMessageStatus;
  deleted_at: PgInstant | null;
  created_at: PgInstant;
};

function messageRowOf(row: MaskedDbRow): MessageRow {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    body: row.body,
    mediaKey: row.media_key,
    media: row.media,
    sharedType: row.shared_type,
    sharedId: row.shared_id,
    status: row.status,
    deletedAt: toDateOrNull(row.deleted_at),
    createdAt: toDate(row.created_at),
  };
}

/** Every object of `messages m` with its attachment `a`, for whoever deletes them. */
const OBJECT_KEYS = sql`array_remove(array[m.media_key, m.media->>'thumb_key', a.thumb_key, a.poster_key], null)`;

async function countOf(db: Db | Tx, statement: SQL): Promise<number> {
  const rows = await db.execute<{ n: number }>(
    sql`with changed as (${statement}) select count(*)::int as n from changed`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

/** Inserts one message (on conflict (id) do nothing). For status sent or hidden also moves the conversation's last_* columns. */
export async function insertMessage(
  tx: Tx,
  input: {
    id: string;
    conversationId: string;
    senderId: string;
    body: string | null;
    uploadId: string | null;
    mediaKey: string | null;
    sharedType: MessageRow['sharedType'];
    sharedId: string | null;
    status: 'processing' | 'sent' | 'hidden';
  },
): Promise<{ inserted: boolean }> {
  if ((input.mediaKey !== null) !== (input.status === 'processing')) {
    throw new Error('message insert does not match its status');
  }
  const rows = await tx.execute<{ created_at: PgInstant }>(
    sql`insert into messages
          (id, conversation_id, sender_id, body, upload_id, media_key, shared_type, shared_id, status)
        values (${input.id}::uuid, ${input.conversationId}::uuid, ${input.senderId}::uuid,
          ${input.body}::text, ${input.uploadId}::uuid, ${input.mediaKey}::text,
          ${input.sharedType}::text, ${input.sharedId}::uuid, ${input.status})
        on conflict (id) do nothing
        returning created_at`,
    'objects',
  );
  const inserted = rows[0];
  if (inserted === undefined) {
    return { inserted: false };
  }
  if (input.status === 'sent' || input.status === 'hidden') {
    await moveLast(tx, {
      conversationId: input.conversationId,
      messageId: input.id,
      senderId: input.senderId,
      createdAt: inserted.created_at,
      preview: lastPreviewOf(input),
    });
  }
  return { inserted: true };
}

/** Worker: a processing photo becomes sent; stores media, null for a message whose attachment row holds it; moves last_* when newer. False when the row is not processing or is removed. */
export async function markMessageDelivered(
  tx: Tx,
  messageId: string,
  media: MessageMediaJson | null,
): Promise<{ delivered: boolean }> {
  const stored = media === null ? null : JSON.stringify(MessageMediaJsonSchema.parse(media));
  const rows = await tx.execute<{
    conversation_id: string;
    sender_id: string;
    created_at: PgInstant;
  }>(
    sql`update messages set status = 'sent', media = ${stored}::jsonb
        where id = ${messageId}::uuid and status = 'processing' and deleted_at is null
        returning conversation_id, sender_id, created_at`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    return { delivered: false };
  }
  await moveLast(tx, {
    conversationId: row.conversation_id,
    messageId,
    senderId: row.sender_id,
    createdAt: row.created_at,
    preview: null,
  });
  return { delivered: true };
}

/** Worker: a processing photo becomes blocked (L-message-photo). Stores no scores; media stays null. */
export async function markMessageBlocked(tx: Tx, messageId: string): Promise<{ changed: boolean }> {
  const rows = await tx.execute<{ one: number }>(
    sql`update messages set status = 'blocked'
        where id = ${messageId}::uuid and status = 'processing'
        returning 1 as one`,
    'objects',
  );
  return { changed: rows.length > 0 };
}

/**
 * E-MSG-06, the admin removal and a restore: sets deleted_at, to `at` when it was removed before; clears
 * last_preview when it is the conversation's last message.
 */
export async function removeMessage(
  tx: Tx,
  messageId: string,
  at?: Date,
): Promise<{ changed: boolean }> {
  const removedAt = at === undefined ? sql`now()` : sql`${at.toISOString()}::timestamptz`;
  const rows = await tx.execute<{ conversation_id: string }>(
    sql`update messages set deleted_at = ${removedAt}
        where id = ${messageId}::uuid and deleted_at is null
        returning conversation_id`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    return { changed: false };
  }
  await tx.execute(
    sql`update conversations set last_preview = null
        where id = ${row.conversation_id}::uuid and last_message_id = ${messageId}::uuid`,
  );
  return { changed: true };
}

/** J-legal.hold (04 step 5, D-281) only: one message with its stored body, removed or not, and the facts the hold needs. */
export async function readMessageForLegalHold(
  tx: Tx,
  messageId: string,
): Promise<{
  id: string;
  conversationId: string;
  senderId: string;
  otherId: string;
  body: string | null;
  status: StoredMessageStatus;
  deletedAt: Date | null;
  mediaKey: string | null;
  media: MessageMediaJson | null;
  uploadId: string | null;
} | null> {
  // Unmasked, with the row locked: the hold removes the message and then snapshots this body.
  // index: messages_pkey, conversations_pkey
  const rows = await tx.execute<{
    id: string;
    conversation_id: string;
    sender_id: string;
    body: string | null;
    status: StoredMessageStatus;
    deleted_at: PgInstant | null;
    media_key: string | null;
    media: MessageMediaJson | null;
    upload_id: string | null;
    other_id: string;
  }>(
    sql`select m.id, m.conversation_id, m.sender_id, m.body, m.status, m.deleted_at, m.media_key,
          m.media, m.upload_id,
          case when c.user_a = m.sender_id then c.user_b else c.user_a end as other_id
        from messages m
        join conversations c on c.id = m.conversation_id
        where m.id = ${messageId}::uuid
        for update of m`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    return null;
  }
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    otherId: row.other_id,
    body: row.body,
    status: row.status,
    deletedAt: toDateOrNull(row.deleted_at),
    mediaKey: row.media_key,
    media: row.media,
    uploadId: row.upload_id,
  };
}

/** The admin restore: clears deleted_at while body or media is still stored; recomputes last_preview when it is the conversation's last message. False when the content was already purged. */
export async function restoreMessage(tx: Tx, messageId: string): Promise<{ changed: boolean }> {
  const rows = await tx.execute<{
    conversation_id: string;
    status: StoredMessageStatus;
    body: string | null;
    media_key: string | null;
    shared_type: string | null;
  }>(
    sql`update messages set deleted_at = null
        where id = ${messageId}::uuid and deleted_at is not null
          and (body is not null or media_key is not null or media is not null)
        returning conversation_id, status, body, media_key, shared_type`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    return { changed: false };
  }
  const preview = lastPreviewOf({
    status: row.status,
    body: row.body,
    mediaKey: row.media_key,
    sharedType: row.shared_type,
  });
  await tx.execute(
    sql`update conversations set last_preview = ${preview}::text
        where id = ${row.conversation_id}::uuid and last_message_id = ${messageId}::uuid`,
  );
  return { changed: true };
}

/** E-MSG-04: one page of the viewer's visible messages, newest first; bodies of removed rows are null. */
export async function selectThreadPage(
  db: Db,
  args: {
    conversationId: string;
    viewerId: string;
    clearedAt: Date | null;
    beforeId: string | null;
    limit: number;
  },
): Promise<MessageRow[]> {
  // index: messages_thread
  const rows = await db.execute<MaskedDbRow>(
    sql`select ${MASKED_COLUMNS}
        from messages m
        where m.conversation_id = ${args.conversationId}::uuid
          and m.created_at > coalesce(${instantParam(args.clearedAt)}, '-infinity'::timestamptz)
          and (m.status in ('sent', 'hidden')
               or (m.sender_id = ${args.viewerId}::uuid and m.status in ('processing', 'blocked')))
          and (${args.beforeId}::uuid is null or m.id < ${args.beforeId}::uuid)
        order by m.id desc
        limit ${args.limit}`,
    'objects',
  );
  return rows.map(messageRowOf);
}

/** Rows by id, with the same masking; used to build responses after a send. */
export async function selectMessagesByIds(db: Db, ids: readonly string[]): Promise<MessageRow[]> {
  if (ids.length === 0) {
    return [];
  }
  // index: messages_pkey
  const rows = await db.execute<MaskedDbRow>(
    sql`select ${MASKED_COLUMNS}
        from messages m
        where m.id = any(${idArray(ids)})
        order by m.id desc`,
    'objects',
  );
  return rows.map(messageRowOf);
}

/** E-MSG-01, E-MSG-03: last_preview per conversation id. */
export async function selectLastPreviews(
  db: Db,
  conversationIds: readonly string[],
): Promise<Map<string, string | null>> {
  const previews = new Map<string, string | null>();
  if (conversationIds.length === 0) {
    return previews;
  }
  // index: conversations_pkey
  const rows = await db.execute<{ id: string; last_preview: string | null }>(
    sql`select id, last_preview from conversations where id = any(${idArray(conversationIds)})`,
    'objects',
  );
  for (const row of rows) {
    previews.set(row.id, row.last_preview);
  }
  return previews;
}

/** J-notify.push: the push text of a delivered, unremoved message, or null when it may not be shown. */
export async function selectPushPreview(
  db: Db,
  messageId: string,
): Promise<{ text: string | null } | null> {
  const rows = await db.execute<{
    status: StoredMessageStatus;
    deleted_at: PgInstant | null;
    body: string | null;
  }>(sql`select status, deleted_at, body from messages where id = ${messageId}::uuid`, 'objects');
  const row = rows[0];
  if (row === undefined || row.status !== 'sent' || row.deleted_at !== null) {
    return null;
  }
  return {
    text: row.body === null ? null : previewText(row.body, PUSH_PREVIEW_CODE_POINTS, 'each'),
  };
}

type ContextDbRow = {
  id: string;
  sender_id: string;
  body: string | null;
  media_key: string | null;
  status: 'sent' | 'hidden';
  deleted_at: PgInstant | null;
  created_at: PgInstant;
};

/** What a report names went while the report waited for it. */
export class ReportTargetGoneError extends Error {
  override readonly name = 'ReportTargetGoneError';
}

/**
 * L-report-context: writes reports.context for a message or conversation report already inserted in this
 * transaction. The anchor must be a sent or hidden message created after the reporter's cleared_at;
 * otherwise it throws. It holds the row of the conversation, so whoever clears a text meanwhile waits
 * and then finds the report.
 */
export async function attachReportContext(
  tx: Tx,
  args: {
    reportId: string;
    reporterId: string;
    conversationId: string;
    anchorMessageId: string;
    kind: 'message' | 'conversation';
  },
): Promise<void> {
  // Until the report is stored nothing it needs is cleared. index: conversations_pkey
  await tx.execute<never>(
    sql`select 1 from conversations where id = ${args.conversationId}::uuid for no key update`,
  );
  const members = await tx.execute<{ cleared_at: PgInstant | null }>(
    sql`select cleared_at from conversation_members
        where conversation_id = ${args.conversationId}::uuid and user_id = ${args.reporterId}::uuid`,
    'objects',
  );
  const member = members[0];
  if (member === undefined) {
    throw new ReportTargetGoneError('reporter is not a member');
  }
  // Removed messages keep their stored body here (reports keep removed bodies).
  const eligible = sql`m.conversation_id = ${args.conversationId}::uuid
    and m.created_at > coalesce(${instantParam(member.cleared_at)}, '-infinity'::timestamptz)
    and m.status in ('sent', 'hidden')`;
  const columns = sql`m.id, m.sender_id, m.body, m.media_key, m.status, m.deleted_at, m.created_at`;

  // index: messages_thread
  const anchors = await tx.execute<ContextDbRow>(
    sql`select ${columns} from messages m where ${eligible} and m.id = ${args.anchorMessageId}::uuid`,
    'objects',
  );
  const anchor = anchors[0];
  if (anchor === undefined) {
    throw new ReportTargetGoneError('report anchor is not eligible');
  }
  const beforeLimit = args.kind === 'message' ? REPORT_CONTEXT_BEFORE : CONVERSATION_REPORT_CONTEXT;
  // index: messages_thread
  const before = await tx.execute<ContextDbRow>(
    sql`select ${columns} from messages m
        where ${eligible} and m.id < ${args.anchorMessageId}::uuid
        order by m.id desc
        limit ${beforeLimit}`,
    'objects',
  );
  let after: ContextDbRow[] = [];
  if (args.kind === 'message') {
    // index: messages_thread
    after = await tx.execute<ContextDbRow>(
      sql`select ${columns} from messages m
          where ${eligible} and m.id > ${args.anchorMessageId}::uuid
          order by m.id asc
          limit ${REPORT_CONTEXT_AFTER}`,
      'objects',
    );
  }
  const ordered = [...before.reverse(), anchor, ...after];
  const context: ReportContext = ReportContextSchema.parse({
    messages: ordered.map((row) => ({
      id: row.id,
      sender_id: row.sender_id,
      body: row.body,
      media_key: row.media_key,
      status: row.status,
      deleted_at: row.deleted_at === null ? null : toDate(row.deleted_at).toISOString(),
      created_at: toDate(row.created_at).toISOString(),
    })),
    reported_message_id: args.anchorMessageId,
  });
  const written = await tx.execute<{ one: number }>(
    sql`update reports set context = ${JSON.stringify(context)}::jsonb
        where id = ${args.reportId}::uuid and context is null
        returning 1 as one`,
    'objects',
  );
  if (written.length === 0) {
    throw new Error('report row not ready for context');
  }
}

/** The captured messages of one report, or null when cleared. */
export async function readReportContext(
  db: Db | Tx,
  reportId: string,
): Promise<ReportContext | null> {
  const rows = await db.execute<{ context: unknown }>(
    sql`select context from reports where id = ${reportId}::uuid`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined || row.context === null) {
    return null;
  }
  return ReportContextSchema.parse(row.context);
}

/**
 * Copies what the reporter is shown of a profile into a report stored in this transaction. The row of
 * the account is held, so a photo named here is not replaced before the report is stored, and no
 * account goes from under it. A held bio and a photo in review are left out.
 */
export async function attachReportedProfile(
  tx: Tx,
  args: { reportId: string; userId: string },
): Promise<void> {
  // A weak lock: two people may report each other at the same moment. index: users_pkey
  const [shown] = await tx.execute(
    sql`select name, handle, case when not bio_held then bio end as bio, link, avatar_key
        from users where id = ${args.userId}::uuid and status <> 'deleting'
        for key share`,
    'objects',
  );
  if (shown === undefined) {
    throw new ReportTargetGoneError('the reported account is gone');
  }
  const copy = ReportedProfileSchema.parse(shown);
  // index: reports_pkey
  const written = await tx.execute<never>(
    sql`update reports set context = ${JSON.stringify(copy)}::jsonb
        where id = ${args.reportId}::uuid and context is null and target_type = 'user'`,
  );
  if ((written.rowCount ?? 0) === 0) {
    throw new Error('The report is not ready for the profile.');
  }
}

/** The profile as a report on it was made; null for an older report, and when it is cleared by now. */
export async function readReportedProfile(
  db: Db | Tx,
  reportId: string,
): Promise<ReportedProfile | null> {
  // index: reports_pkey
  const [row] = await db.execute<{ context: unknown }>(
    sql`select context from reports
        where id = ${reportId}::uuid and target_type = 'user' and context_cleared_at is null`,
    'objects',
  );
  return row == null || row.context === null ? null : ReportedProfileSchema.parse(row.context);
}

/** A profile as one report on it has it, in the form a legal hold keeps. */
export type HeldReportedProfile = {
  report_id: string;
  reported_at: string;
  reason: string;
  /** As the report has it: a hold never fails because of what somebody wrote. */
  profile: unknown;
};

/**
 * J-legal.hold: the copies of this account's profile in the reports on it, the oldest first. Each is
 * the evidence of its report, which loses it 90 days after the decision or with the account.
 */
export async function selectReportedProfilesForLegalHold(
  db: Db | Tx,
  userId: string,
): Promise<HeldReportedProfile[]> {
  // index: reports_target
  const rows = await db.execute<{ id: string; created_at: Date; reason: string; context: unknown }>(
    sql`select id, created_at, reason, context from reports
        where target_type = 'user' and target_id = ${userId}::uuid
          and context is not null and context_cleared_at is null
        order by id`,
    'objects',
  );
  return rows.map((row) => ({
    report_id: row.id,
    reported_at: new Date(row.created_at).toISOString(),
    reason: row.reason,
    profile: row.context,
  }));
}

/** SQL: a legal hold on the account `userId` is asked for, and no copy is made yet. */
function holdAwaited(userId: SQL): SQL {
  return sql`exists (select 1 from (${unmadeLegalHoldTargets()}) asked where asked.id = ${userId}::text)`;
}

/** The photos that the open reports on this account name, by their keys. */
export async function selectOpenReportPhotos(db: Db | Tx, userId: string): Promise<string[]> {
  // index: reports_target
  const rows = await db.execute<{ key: string }>(
    sql`select distinct context ->> 'avatar_key' as key from reports
        where target_type = 'user' and target_id = ${userId}::uuid and status = 'open'
          and context ->> 'avatar_key' is not null
        order by key`,
    'objects',
  );
  return rows.map(({ key }) => key);
}

/**
 * What the reports on an account say of its photo under `prefix`. `kept`: one that is open names it, or
 * a legal hold is still to copy it. `noCopy`: one that names it was upheld as an intimate image or as
 * child abuse, so that no copy of it may stay.
 */
export async function readReportedPhoto(
  db: Db | Tx,
  args: { userId: string; prefix: string },
): Promise<{ kept: boolean; noCopy: boolean }> {
  // index: reports_target
  const [row] = await db.execute<{ kept: boolean; no_copy: boolean }>(
    sql`select coalesce(bool_or(status = 'open' or ${holdAwaited(sql`target_id`)}), false) as kept,
          coalesce(bool_or(status = 'actioned' and reason in ('intimate_image', 'child_safety')), false)
            as no_copy
        from reports
        where target_type = 'user' and target_id = ${args.userId}::uuid
          and starts_with(context ->> 'avatar_key', ${args.prefix})`,
    'objects',
  );
  return { kept: row?.kept === true, noCopy: row?.no_copy === true };
}

/** After the objects under `prefix` are deleted: no report names a photo of the account there any more. */
export async function forgetReportedPhotos(
  db: Db | Tx,
  args: { userId: string; prefix: string },
): Promise<void> {
  // index: reports_target
  await db.execute<never>(
    sql`update reports set context = context - 'avatar_key'
        where target_type = 'user' and target_id = ${args.userId}::uuid
          and starts_with(context ->> 'avatar_key', ${args.prefix})`,
  );
}

/**
 * J-cleanup.retention rule N19: the photos that only decided reports name, and that the account shows
 * no more, in order from `after` on.
 */
export async function selectPhotosOfDecidedReports(
  db: Db | Tx,
  args: { after: string; limit: number },
): Promise<{ userId: string; key: string }[]> {
  // index: reports_decided, users_pkey, reports_target
  return db.execute<{ userId: string; key: string }>(
    sql`select distinct r.target_id as "userId", r.context ->> 'avatar_key' as key
        from reports r join users u on u.id = r.target_id
        where r.target_type = 'user' and r.decided_at is not null and r.context_cleared_at is null
          and r.context ->> 'avatar_key' > ${args.after}
          and r.context ->> 'avatar_key' is distinct from u.avatar_key
          and r.context ->> 'avatar_key' is distinct from u.avatar_pending_key
          and not exists (select 1 from reports o
            where o.target_type = 'user' and o.target_id = r.target_id and o.status = 'open'
              and o.context ->> 'avatar_key' = r.context ->> 'avatar_key')
          and not ${holdAwaited(sql`r.target_id`)}
        order by key
        limit ${args.limit}`,
    'objects',
  );
}

/** J-account.delete: clears the copies of this profile, all of them or those of decided reports alone. */
export async function clearReportedProfiles(
  tx: Tx,
  args: { userId: string; of: 'all' | 'decided' },
): Promise<void> {
  // index: reports_target
  await tx.execute<never>(
    sql`update reports set context = null, context_cleared_at = now()
        where target_type = 'user' and target_id = ${args.userId}::uuid and context is not null
          and (${args.of === 'all'}::boolean or status <> 'open')`,
  );
}

/** One message of an export, with the conversation it is in. */
export type ExportMessage = {
  conversationId: string;
  otherHandle: string | null;
  id: string;
  fromUser: boolean;
  body: string | null;
  hasPhoto: boolean;
  /** A video or a file; the name of a file only where this person sent it. */
  attachment: { kind: 'video' | 'file'; name: string | null } | null;
  sharedType: MessageRow['sharedType'];
  sharedId: string | null;
  createdAt: string;
};

/**
 * J-account.export: every message the user can still see, a page at a time, those of one
 * conversation after another; a conversation with an account being deleted is left out.
 */
export async function selectExportMessages(
  db: Db,
  userId: string,
  onPage: (messages: ExportMessage[], tx: Tx) => Promise<void>,
): Promise<void> {
  // index: conversation_members_user, messages_thread, chat_attachments_message_id_key
  await readInPages<{
    conversation_id: string;
    other_handle: string | null;
    id: string;
    from_user: boolean;
    body: string | null;
    has_photo: boolean;
    attachment_kind: 'video' | 'file' | null;
    attachment_name: string | null;
    shared_type: SharedTypeValue | null;
    shared_id: string | null;
    created_at: PgInstant;
  }>(
    db,
    sql`select cm.conversation_id, ou.handle as other_handle, m.id,
          m.sender_id = ${userId}::uuid as from_user,
          case when m.deleted_at is null then m.body end as body,
          m.media_key is not null and a.id is null as has_photo, a.kind as attachment_kind,
          case when m.sender_id = ${userId}::uuid then a.name end as attachment_name,
          m.shared_type, m.shared_id, m.created_at
        from conversation_members cm
        join conversations c on c.id = cm.conversation_id
        join users ou on ou.id = case when c.user_a = ${userId}::uuid then c.user_b else c.user_a end
        join messages m on m.conversation_id = cm.conversation_id
        left join chat_attachments a on a.message_id = m.id
        where cm.user_id = ${userId}::uuid
          and ou.status <> 'deleting'
          and m.deleted_at is null
          and m.created_at > coalesce(cm.cleared_at, '-infinity'::timestamptz)
          and (m.status in ('sent', 'hidden')
               or (m.sender_id = ${userId}::uuid and m.status in ('processing', 'blocked')))
        order by cm.conversation_id, m.id`,
    async (rows, tx) => {
      await onPage(
        rows.map((row) => ({
          conversationId: row.conversation_id,
          otherHandle: row.other_handle,
          id: row.id,
          fromUser: row.from_user,
          body: row.body,
          hasPhoto: row.has_photo,
          attachment:
            row.attachment_kind === null
              ? null
              : { kind: row.attachment_kind, name: row.attachment_name },
          sharedType: row.shared_type,
          sharedId: row.shared_id,
          createdAt: toDate(row.created_at).toISOString(),
        })),
        tx,
      );
    },
  );
}

/** SQL: no legal hold needs message `m`: none that stands, and none asked for of which no copy is made. */
const NO_HOLD = sql`(not exists (
    select 1 from legal_holds h
    where h.status = 'active' and h.target_type = 'message' and h.target_id = m.id)
  and not exists (
    select 1 from (${unmadeLegalHoldTargets()}) asked where asked.id = m.id::text))`;

/** SQL: message `m` was removed before `removedBefore`, and no report or legal hold needs its content. */
function purgeable(removedBefore: Date): SQL {
  // The first test must imply the predicate of the index messages_purge.
  return sql`m.deleted_at is not null
    and m.deleted_at < ${instantParam(removedBefore)}
    and not exists (
      select 1 from messages rm
      join reports r on r.target_type in ('message', 'conversation') and r.target_id = rm.id
      where rm.conversation_id = m.conversation_id
        and (r.status = 'open'
             or r.decided_at > now() - make_interval(days => ${REPORTED_OBJECT_KEEP_DAYS})))
    and ${NO_HOLD}`;
}

/**
 * Holds the conversations of these messages, in id order. Who stores a report or asks for a legal hold
 * takes the same lock first, so what is asked in a statement after this one is still true when it writes.
 */
async function lockConversationsOf(tx: Tx, messageIds: readonly string[]): Promise<void> {
  // index: messages_pkey, conversations_pkey
  await tx.execute<never>(
    sql`select 1 from conversations
        where id in (select conversation_id from messages where id = any(${idArray(messageIds)}))
        order by id for no key update`,
  );
}

/** J-cleanup.retention: removed messages whose content may now be cleared, with their object keys. */
export async function selectPurgeableRemovedMessages(
  db: Db,
  args: { removedBefore: Date; limit: number },
): Promise<Array<{ id: string; objectKeys: string[] }>> {
  // The predicate leaves out `media is not null`: it must imply the index predicate, and media is
  // never set without media_key.
  // index: messages_purge
  const rows = await db.execute<{ id: string; keys: string[] }>(
    sql`select m.id, ${OBJECT_KEYS} as keys
        from messages m left join chat_attachments a on a.message_id = m.id
        where (m.body is not null or m.media_key is not null)
          and ${purgeable(args.removedBefore)}
        order by m.deleted_at
        limit ${args.limit}`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, objectKeys: row.keys }));
}

/** Of these messages those whose content may still go, asked right before their objects do. */
export async function selectStillPurgeableRemoved(
  db: Db,
  args: { removedBefore: Date; ids: readonly string[] },
): Promise<Set<string>> {
  // index: messages_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select m.id from messages m
        where m.id = any(${idArray(args.ids)}) and ${purgeable(args.removedBefore)}`,
    'objects',
  );
  return new Set(rows.map(({ id }) => id));
}

/**
 * Then, after the objects are deleted: body, media_key and media set to null, and what it carried goes,
 * but of a message that a report or a legal hold has come to keep since it was read. Returns how many
 * were cleared.
 */
export async function clearRemovedMessageContent(
  tx: Tx,
  args: { removedBefore: Date; ids: readonly string[] },
): Promise<number> {
  if (args.ids.length === 0) {
    return 0;
  }
  await lockConversationsOf(tx, args.ids);
  // index: messages_pkey
  const cleared = await tx.execute<{ id: string }>(
    sql`update messages m set body = null, media_key = null, media = null
        where m.id = any(${idArray(args.ids)}) and ${purgeable(args.removedBefore)}
        returning m.id`,
    'objects',
  );
  // index: chat_attachments_message_id_key
  await tx.execute<never>(
    sql`delete from chat_attachments
        where message_id = any(${idArray(cleared.map(({ id }) => id))})`,
  );
  return cleared.length;
}

/**
 * J-cleanup.retention: the rows, with the name of a file, of refused attachments whose message was
 * removed before `removedBefore` and holds nothing any more, so that the rule above does not find it.
 * A legal hold keeps one; nobody but its sender saw it, so no report does.
 */
export async function clearRefusedAttachments(
  tx: Tx,
  args: { removedBefore: Date; limit: number },
): Promise<number> {
  const due = sql`a.state = 'blocked' and a.object_deleted_at is not null
    and m.deleted_at < ${instantParam(args.removedBefore)}
    and m.body is null and m.media_key is null
    and ${NO_HOLD}`;
  // Read once a night over what was refused. index: messages_pkey, legal_holds_target
  const rows = await tx.execute<{ id: string }>(
    sql`select m.id from chat_attachments a join messages m on m.id = a.message_id
        where ${due}
        limit ${args.limit}`,
    'objects',
  );
  const ids = rows.map(({ id }) => id);
  if (ids.length === 0) {
    return 0;
  }
  await lockConversationsOf(tx, ids);
  // index: chat_attachments_message_id_key, messages_pkey, legal_holds_target
  return countOf(
    tx,
    sql`delete from chat_attachments a using messages m
        where m.id = a.message_id and m.id = any(${idArray(ids)}) and ${due}
        returning 1`,
  );
}

/**
 * J-cleanup.retention rule H8: after the objects of blocked photos are deleted, media_key and media set
 * to null on those rows, but of one that a legal hold has come to keep since they were read.
 */
export async function clearBlockedMessageMedia(tx: Tx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  await lockConversationsOf(tx, ids);
  return countOf(
    tx,
    sql`update messages m set media_key = null, media = null
        where m.id = any(${idArray(ids)}) and m.status = 'blocked' and ${NO_HOLD}
        returning 1`,
  );
}

/** J-account.delete: messages that share the deleted user's card get shared_type and shared_id null and deleted_at set; last_preview is cleared where one of them is a conversation's last message. */
export async function clearSharedUserMessages(tx: Tx, userId: string): Promise<number> {
  // index: messages_shared_user
  const changed = await tx.execute<{ id: string; conversation_id: string }>(
    sql`update messages
        set shared_type = null, shared_id = null, deleted_at = coalesce(deleted_at, now())
        where shared_type = 'user' and shared_id = ${userId}::uuid
        returning id, conversation_id`,
    'objects',
  );
  if (changed.length > 0) {
    const conversationIds = changed.map((row) => row.conversation_id);
    const messageIds = changed.map((row) => row.id);
    await tx.execute(
      sql`update conversations set last_preview = null
          where (id, last_message_id) in (
            select * from unnest(${idArray(conversationIds)}, ${idArray(messageIds)}))`,
    );
  }
  return changed.length;
}

/**
 * Whether the message or conversation report `r` is about the user: the user sent the reported
 * message `t`, or the other member of its conversation `c` filed the conversation report. A
 * conversation report whose reporter is gone counts against the sender. A report the user filed is
 * never about them.
 */
export function messageReportIsAbout(userId: SQL): SQL {
  return sql`((r.target_type = 'message' and t.sender_id = ${userId})
    or (r.target_type = 'conversation' and ${userId} in (c.user_a, c.user_b)
        and ((r.reporter_id is not null and r.reporter_id <> ${userId})
          or (r.reporter_id is null and t.sender_id = ${userId}))))`;
}

/**
 * J-account.delete: the messages an open report about the user still needs: the reported message
 * (`reported`), and each photo message captured with the report, whose photo is signed from the row. The text of
 * the other captured messages is in the report. Never returns a body.
 */
export async function selectReportedMessages(
  db: Db | Tx,
  userId: string,
): Promise<
  Array<{
    reportId: string;
    reason: string;
    reported: boolean;
    id: string;
    conversationId: string;
    objectKeys: string[];
  }>
> {
  // index: conversation_members_user, messages_thread, reports_target, messages_pkey
  const rows = await db.execute<{
    report_id: string;
    reason: string;
    reported: boolean;
    id: string;
    conversation_id: string;
    keys: string[];
  }>(
    sql`select o.report_id, o.reason, m.id = o.target_id as reported, m.id, m.conversation_id,
               ${OBJECT_KEYS} as keys
        from (
          select r.id as report_id, r.reason, r.context, t.id as target_id, t.conversation_id
          from conversation_members cm
          join conversations c on c.id = cm.conversation_id
          join messages t on t.conversation_id = c.id
          join reports r on r.target_type in ('message', 'conversation') and r.target_id = t.id
            and r.status = 'open'
          where cm.user_id = ${userId}::uuid and ${messageReportIsAbout(sql`${userId}::uuid`)}
        ) o
        join messages m on m.conversation_id = o.conversation_id
          and (m.id = o.target_id
            or (m.media_key is not null and m.status in ('sent', 'hidden')
                and o.context -> 'messages'
                  @> jsonb_build_array(jsonb_build_object('id', m.id::text))))
        left join chat_attachments a on a.message_id = m.id
        order by o.report_id, m.id`,
    'objects',
  );
  return rows.map((row) => ({
    reportId: row.report_id,
    reason: row.reason,
    reported: row.reported,
    id: row.id,
    conversationId: row.conversation_id,
    objectKeys: row.keys,
  }));
}

/**
 * J-account.delete, before it asks for the last time what is still needed: holds every conversation the
 * user is in, so that a report on one is stored by then or finds it gone.
 */
export async function lockConversationsWith(tx: Tx, userId: string): Promise<void> {
  // index: conversations_user_a, conversations_user_b, conversations_pkey
  await tx.execute<never>(
    sql`select 1 from conversations
        where user_a = ${userId}::uuid or user_b = ${userId}::uuid
        order by id for no key update`,
  );
}

/** J-account.delete: in each held conversation, every message but the held ones is deleted, and the last_* columns with the preview are cleared. */
export async function trimHeldConversations(
  tx: Tx,
  args: { conversationIds: readonly string[]; messageIds: readonly string[] },
): Promise<void> {
  if (args.conversationIds.length === 0) {
    return;
  }
  // index: messages_thread
  await tx.execute(
    sql`delete from messages
        where conversation_id = any(${idArray(args.conversationIds)})
          and id <> all(${idArray(args.messageIds)})`,
  );
  // index: conversations_pkey
  await tx.execute(
    sql`update conversations
        set last_message_at = null, last_message_id = null, last_sender_id = null,
            last_preview = null
        where id = any(${idArray(args.conversationIds)})`,
  );
}

/** J-account.delete: hands the conversations one user is in to another user row: the member columns, the member row (its read marker, mute and clear time reset) and the messages sent. */
export async function reassignConversations(
  tx: Tx,
  args: { conversationIds: readonly string[]; from: string; to: string },
): Promise<void> {
  if (args.conversationIds.length === 0) {
    return;
  }
  const ids = idArray(args.conversationIds);
  const { from, to } = args;
  // The pair is stored in uuid order, so both columns are written again.
  // index: conversations_pkey
  await tx.execute(
    sql`update conversations c
        set user_a = least(n.other, ${to}::uuid), user_b = greatest(n.other, ${to}::uuid),
            requested_by = case when c.requested_by = ${from}::uuid then ${to}::uuid
                                else c.requested_by end
        from (select id, case when user_a = ${from}::uuid then user_b else user_a end as other
              from conversations
              where id = any(${ids}) and ${from}::uuid in (user_a, user_b)) n
        where c.id = n.id`,
  );
  // index: conversation_members_pkey
  await tx.execute(
    sql`update conversation_members
        set user_id = ${to}::uuid, last_read_id = null, muted = false, cleared_at = null
        where conversation_id = any(${ids}) and user_id = ${from}::uuid`,
  );
  // index: messages_thread
  await tx.execute(
    sql`update messages set sender_id = ${to}::uuid
        where conversation_id = any(${ids}) and sender_id = ${from}::uuid`,
  );
}

/**
 * J-cleanup.retention rule N19: reports.context set null, context_cleared_at set, 90 days after
 * decided_at. Of a report of child abuse on a whole chat the ids of the messages stay as long as the
 * report does: they say which files it showed (shownByRoomReport), and nothing of what was in them.
 */
export async function clearReportContexts(tx: Tx, args: { decidedBefore: Date }): Promise<number> {
  const due = sql`decided_at is not null
    and decided_at < ${instantParam(args.decidedBefore)}
    and context_cleared_at is null`;
  // Asked of the row itself too: one that was opened again meanwhile keeps its copy.
  // At most 10,000 rows per call; the job calls it until it returns 0.
  // index: reports_decided
  return countOf(
    tx,
    sql`update reports
        set context = case when target_type = 'room' and reason = 'child_safety' and context is not null
              then jsonb_build_object('messages', coalesce(
                (select jsonb_agg(jsonb_build_object('id', message -> 'id') order by place)
                 from jsonb_array_elements(context -> 'messages')
                   with ordinality as copied (message, place)), '[]'::jsonb)) end,
            context_cleared_at = now()
        where id in (
          select id from reports
          where ${due}
          limit 10000)
          and ${due}
        returning 1`,
  );
}

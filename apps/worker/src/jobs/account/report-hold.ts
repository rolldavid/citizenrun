import {
  authIdentities,
  copiedByRoomReport,
  heldIdentity,
  isHeldIdentitySql,
  messageReportIsAbout,
  reassignConversations,
  selectOpenReportPhotos,
  selectReportedMessages,
  selectReportedRoomMessages,
  trimHeldConversations,
  uploads,
  users,
  withinCopyKeep,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import type { ReportReason } from '@citizenrun/shared';
import { avatarUploadPrefix, uploadIdOfAvatarKey } from '@citizenrun/shared/storage';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// What an open report about a deleting user's content keeps, and nothing else (D-407): the
// reported item and what the report's decision shows of it. Used by J-account.delete, and by
// J-reports.sla for its stuck deletions.

const DAY_MS = 24 * 60 * 60 * 1000;

/** Reported content is kept at most this many days from the deletion request. */
export const REPORT_HOLD_MAX_DAYS = 30; // J-account.delete step 2
/** While something is kept, the job runs again this many seconds later. */
export const REPORT_HOLD_CHECK_SECONDS = 3600; // J-account.delete step 2

/** The one report reason that also keeps who the account belonged to (D-1079). */
export const IDENTITY_REASON: ReportReason = 'child_safety';

/**
 * What stays of a deleted account while a report about it is open. The kept rows belong to a user
 * row that is `deleting` and holds nothing but its id, its times, `profile` and `identity`.
 */
export type ReportHold = {
  /** The open reports that keep something. */
  reportIds: string[];
  /** Reported posts, whole: caption, tags, media and flags. */
  postIds: string[];
  /** The user's own posts a kept comment or repost points at: emptied rows, kept for the foreign key. */
  emptiedPostIds: string[];
  commentIds: string[];
  declarationIds: string[];
  /** Reported messages and the photo messages captured with their reports. */
  messageIds: string[];
  conversationIds: string[];
  /** The kept messages' photos in `media`. */
  messageKeys: string[];
  /**
   * Reported messages in rooms, each with its attachment and flags, and those whose photo, video or
   * file a report of child abuse on the whole chat has copied.
   */
  roomMessageIds: string[];
  /** `full` for a report on the profile, `name` for one on a declaration, which names the user. */
  profile: 'none' | 'name' | 'full';
  /** The prefixes of the current avatar and of each one an open report names, for a `full` profile. */
  avatarPrefixes: string[];
  /**
   * True while a child-safety report is open: the address, the sign-in subjects and the handle
   * stay for J-legal.hold's snapshot, in a form no sign-in, email or search reaches.
   */
  identity: boolean;
  /** The uploads that snapshot reads, whose originals are still stored, and their keys. */
  uploadIds: string[];
  uploadKeys: string[];
};

type IdRow = { id: string };
type ReportedRow = IdRow & { report_id: string; reason: string };

function uuids(ids: readonly string[]): SQL {
  return sql`${sql.param([...ids])}::uuid[]`;
}

/** Seconds until a hold of this request ends; 0 when it has ended or there is no request time. */
export function holdSecondsLeft(requestedAt: Date | null, now: Date): number {
  if (requestedAt === null) {
    return 0;
  }
  const endsAt = requestedAt.getTime() + REPORT_HOLD_MAX_DAYS * DAY_MS;
  return Math.max(0, Math.ceil((endsAt - now.getTime()) / 1000));
}

/**
 * What the open reports about the user keep, or null when none does. A report the user filed keeps
 * nothing, nor does one on a declaration that is not public, which its decision never shows.
 */
export async function findReportHold(
  db: Db | Tx,
  userId: string,
  now: Date,
): Promise<ReportHold | null> {
  // index: posts_author, reports_target
  const postRows = await db.execute<ReportedRow>(
    sql`select p.id, r.id as report_id, r.reason from posts p
        join reports r on r.target_type = 'post' and r.target_id = p.id and r.status = 'open'
        where p.author_id = ${userId}::uuid order by p.id`,
    'objects',
  );
  // index: comments_author, reports_target
  const commentRows = await db.execute<ReportedRow>(
    sql`select c.id, r.id as report_id, r.reason from comments c
        join reports r on r.target_type = 'comment' and r.target_id = c.id and r.status = 'open'
        where c.author_id = ${userId}::uuid order by c.id`,
    'objects',
  );
  // index: declarations_user, reports_target
  const declarationRows = await db.execute<ReportedRow>(
    sql`select d.id, r.id as report_id, r.reason from declarations d
        join reports r on r.target_type = 'declaration' and r.target_id = d.id
          and r.status = 'open'
        where d.user_id = ${userId}::uuid and d.is_public order by d.id`,
    'objects',
  );
  // index: users_pkey, reports_target
  const profileRows = await db.execute<ReportedRow & { avatar_key: string | null }>(
    sql`select u.id, r.id as report_id, r.reason, u.avatar_key from users u
        join reports r on r.target_type = 'user' and r.target_id = u.id and r.status = 'open'
        where u.id = ${userId}::uuid`,
    'objects',
  );
  const messages = await selectReportedMessages(db, userId);
  const roomMessages = await selectReportedRoomMessages(db, userId, now);
  const reportIds = [
    ...postRows.map((row) => row.report_id),
    ...commentRows.map((row) => row.report_id),
    ...declarationRows.map((row) => row.report_id),
    ...profileRows.map((row) => row.report_id),
    ...messages.map((row) => row.reportId),
    ...roomMessages.map((row) => row.reportId),
  ];
  if (reportIds.length === 0) {
    return null;
  }
  const postIds = [...new Set(postRows.map((row) => row.id))];
  const commentIds = [...new Set(commentRows.map((row) => row.id))];
  // index: comments_pkey, posts_pkey
  const pointedAt = await db.execute<IdRow>(
    sql`select p.id from posts p
        where p.author_id = ${userId}::uuid and p.id <> all(${uuids(postIds)})
          and (p.id in (select post_id from comments where id = any(${uuids(commentIds)}))
            or p.id in (select repost_of from posts where id = any(${uuids(postIds)})))
        order by p.id`,
    'objects',
  );
  const forIdentity = (row: { reason: string }): boolean => row.reason === IDENTITY_REASON;
  const identityPosts = postRows.filter(forIdentity).map((row) => row.id);
  const identityMessages = messages
    .filter((row) => row.reported && forIdentity(row))
    .map((row) => row.id);
  const identityRoomMessages = roomMessages.filter(forIdentity).map((row) => row.id);
  // What J-legal.hold reads of each target: a post's originals, a message's, and for a profile
  // every one. index: uploads_user, post_media_position_key, messages_pkey,
  // chat_attachments_room_message_id_key
  const originals = await db.execute<IdRow & { key: string }>(
    sql`select u.id, u.key from uploads u
        where u.user_id = ${userId}::uuid and u.object_deleted_at is null
          and (${profileRows.some(forIdentity)}::boolean
            or u.id in (select upload_id from post_media
                        where post_id = any(${uuids(identityPosts)}))
            or u.id in (select upload_id from messages
                        where id = any(${uuids(identityMessages)}))
            or u.id in (select upload_id from chat_attachments
                        where room_message_id = any(${uuids(identityRoomMessages)})))
        order by u.id`,
    'objects',
  );
  const [profile] = profileRows;
  const photos =
    profile === undefined
      ? []
      : [profile.avatar_key ?? '', ...(await selectOpenReportPhotos(db, userId))]
          .map((key) => uploadIdOfAvatarKey(key))
          .filter((uploadId) => uploadId !== null);
  return {
    reportIds: [...new Set(reportIds)].sort(),
    postIds,
    emptiedPostIds: pointedAt.map((row) => row.id),
    commentIds,
    declarationIds: [...new Set(declarationRows.map((row) => row.id))],
    messageIds: [...new Set(messages.map((row) => row.id))],
    conversationIds: [...new Set(messages.map((row) => row.conversationId))],
    messageKeys: [...new Set(messages.flatMap((row) => row.objectKeys))],
    roomMessageIds: [...new Set(roomMessages.map((row) => row.id))],
    profile: profile !== undefined ? 'full' : declarationRows.length > 0 ? 'name' : 'none',
    avatarPrefixes: [...new Set(photos)].map((uploadId) => avatarUploadPrefix(userId, uploadId)),
    identity: [
      ...postRows,
      ...commentRows,
      ...declarationRows,
      ...profileRows,
      ...messages,
      ...roomMessages,
    ].some(forIdentity),
    uploadIds: originals.map((row) => row.id),
    uploadKeys: originals.map((row) => row.key),
  };
}

/**
 * True when a report open now, or decided after `decidedAfter`, keeps something of the user:
 * findReportHold's test in SQL, with the time J-account.delete has to see a decision.
 */
export function reportKeepsContent(userId: SQL, decidedAfter: Date, now: Date): SQL {
  const counts = sql`(r.status = 'open' or r.decided_at > ${decidedAfter.toISOString()}::timestamptz)`;
  return sql`(exists (select 1 from reports r
      where r.target_type = 'user' and r.target_id = ${userId} and ${counts})
    or exists (select 1 from posts p
      join reports r on r.target_type = 'post' and r.target_id = p.id and ${counts}
      where p.author_id = ${userId})
    or exists (select 1 from comments co
      join reports r on r.target_type = 'comment' and r.target_id = co.id and ${counts}
      where co.author_id = ${userId})
    or exists (select 1 from declarations d
      join reports r on r.target_type = 'declaration' and r.target_id = d.id and ${counts}
      where d.user_id = ${userId} and d.is_public)
    or exists (select 1 from room_messages rm
      join reports r on r.target_type = 'room_message' and r.target_id = rm.id and ${counts}
      where rm.sender_id = ${userId} and rm.purged_at is null)
    or exists (select 1 from room_messages rm
      join reports r on ${copiedByRoomReport(sql`r`, sql`rm`)} and ${counts}
      where rm.sender_id = ${userId} and rm.purged_at is null
        and ${withinCopyKeep(sql`rm`, now)})
    or exists (select 1 from conversation_members cm
      join conversations c on c.id = cm.conversation_id
      join messages t on t.conversation_id = c.id
      join reports r on r.target_type in ('message', 'conversation') and r.target_id = t.id
        and ${counts}
      where cm.user_id = ${userId} and ${messageReportIsAbout(userId)}))`;
}

/**
 * True when a first run already emptied the user row `u`: no age record, and no email or sign-in
 * method but a held one. Nobody posts, comments or messages without an age record, so an account
 * with reported content never reads so before that run.
 */
export function emptiedUser(): SQL {
  return sql`(u.age_method is null
    and (u.email is null or ${isHeldIdentitySql(sql`u.id`, sql`u.email`)})
    and not exists (select 1 from auth_identities ai
      where ai.user_id = u.id and not ${isHeldIdentitySql(sql`ai.user_id`, sql`ai.subject`)}))`;
}

// Hands the kept rows from one user row to another.
async function reassign(tx: Tx, hold: ReportHold, from: string, to: string): Promise<void> {
  const kept = uuids([...hold.postIds, ...hold.emptiedPostIds]);
  // index: posts_pkey, comments_pkey, declarations_pkey
  await tx.execute(
    sql`update posts set author_id = ${to}::uuid
        where id = any(${kept}) and author_id = ${from}::uuid`,
  );
  await tx.execute(
    sql`update comments set author_id = ${to}::uuid
        where id = any(${uuids(hold.commentIds)}) and author_id = ${from}::uuid`,
  );
  await tx.execute(
    sql`update declarations set user_id = ${to}::uuid
        where id = any(${uuids(hold.declarationIds)}) and user_id = ${from}::uuid`,
  );
  await reassignConversations(tx, { conversationIds: hold.conversationIds, from, to });
  // index: room_messages_pkey
  await tx.execute(
    sql`update room_messages set sender_id = ${to}::uuid
        where id = any(${uuids(hold.roomMessageIds)}) and sender_id = ${from}::uuid`,
  );
  if (hold.uploadIds.length > 0) {
    // index: uploads_pkey
    await tx
      .update(uploads)
      .set({ userId: to })
      .where(and(inArray(uploads.id, hold.uploadIds), eq(uploads.userId, from)));
  }
  if (hold.identity) {
    // index: auth_identities_user
    await tx.update(authIdentities).set({ userId: to }).where(eq(authIdentities.userId, from));
  }
}

// Turns the sign-in methods into their held form: the provider and the subject, and nothing else.
async function holdIdentities(tx: Tx, userId: string): Promise<void> {
  // index: auth_identities_user
  const rows = await tx
    .select({ provider: authIdentities.provider, subject: authIdentities.subject })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId));
  for (const row of rows) {
    // index: auth_identities_pkey
    await tx
      .update(authIdentities)
      .set({
        subject: heldIdentity(userId, row.subject),
        refreshTokenEnc: null,
        clientId: null,
        isPrivateEmail: null,
        email: null,
        emailVerified: null,
      })
      .where(
        and(eq(authIdentities.provider, row.provider), eq(authIdentities.subject, row.subject)),
      );
  }
}

// Cuts the kept rows down to what the hold names and takes them off every surface by their own
// status, beside the author's. The counters go to zero with the likes, comments and reposts.
async function trimKeptRows(tx: Tx, hold: ReportHold, now: Date): Promise<void> {
  const emptied = uuids(hold.emptiedPostIds);
  const kept = uuids([...hold.postIds, ...hold.emptiedPostIds]);
  const comments = uuids(hold.commentIds);
  // index: comments_pkey, comments_parent, comments_post
  await tx.execute(
    sql`update comments
        set parent_id = null,
            status = case when status in ('live', 'pending') then 'held' else status end
        where id = any(${comments})`,
  );
  await tx.execute(
    sql`delete from comments
        where (post_id = any(${kept}) or parent_id = any(${comments})) and id <> all(${comments})`,
  );
  // index: likes_post, posts_repost_of
  await tx.execute(sql`delete from likes where post_id = any(${kept})`);
  await tx.execute(sql`delete from posts where repost_of = any(${kept}) and id <> all(${kept})`);
  // index: post_media_position_key, post_tags_pkey, posts_pkey
  await tx.execute(sql`delete from post_media where post_id = any(${emptied})`);
  await tx.execute(sql`delete from post_tags where post_id = any(${emptied})`);
  await tx.execute(
    sql`update posts
        set kind = 'post', caption = null, repost_of = null, shared_office_id = null,
            share_type = null, share_key = null, share_person_id = null, share_office_id = null,
            share_digest = null, ai_screen_status = null
        where id = any(${emptied})`,
  );
  await tx.execute(
    sql`update posts
        set status = case when status in ('live', 'processing') then 'held' else status end,
            like_count = 0, comment_count = 0, repost_count = 0,
            ranked_like_count = 0, ranked_comment_count = 0, ranked_repost_count = 0
        where id = any(${kept})`,
  );
  // The report shows a declaration's user, office, times and candidacy.
  // index: declarations_pkey
  await tx.execute(
    sql`update declarations
        set hidden_at = coalesce(hidden_at, ${now.toISOString()}::timestamptz),
            ballot_line = null, plan_state = '{}'::jsonb, name_in_alerts = false,
            announced_at = null
        where id = any(${uuids(hold.declarationIds)})`,
  );
  await trimHeldConversations(tx, {
    conversationIds: hold.conversationIds,
    messageIds: hold.messageIds,
  });
}

/**
 * Locks the hold's reports, before any other row of the transaction. An admin's decision locks the
 * same reports first, in id order, and only then posts, comments and accounts, so whichever comes
 * second waits here with nothing locked.
 */
export async function lockHoldReports(tx: Tx, hold: ReportHold): Promise<void> {
  // index: reports_pkey
  await tx.execute(
    sql`select id from reports where id = any(${uuids(hold.reportIds)}) order by id for share`,
  );
}

/** The same for the reports on the profile of an account that keeps nothing: their copies go with it. */
export async function lockProfileReports(tx: Tx, userId: string): Promise<void> {
  // index: reports_target
  await tx.execute(
    sql`select id from reports
        where target_type = 'user' and target_id = ${userId}::uuid order by id for update`,
  );
}

/**
 * Deletes the user row, so every foreign key does to the account what it does in a full deletion,
 * and puts back a row with the same id that holds only the reported content. The kept rows wait
 * under a stand-in row meanwhile, so nothing has to be listed table by table and a table added
 * later is covered. False when the user row is gone. Runs in the caller's transaction, after
 * lockHoldReports.
 */
export async function deleteAllButHold(
  tx: Tx,
  userId: string,
  hold: ReportHold,
  now: Date,
): Promise<boolean> {
  const [user] = await tx
    .select({
      createdAt: users.createdAt,
      deletionRequestedAt: users.deletionRequestedAt,
      email: users.email,
      handle: users.handle,
      name: users.name,
      bio: users.bio,
      bioHeld: users.bioHeld,
      bioAiScreenStatus: users.bioAiScreenStatus,
      link: users.link,
      avatarKey: users.avatarKey,
    })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (user === undefined) {
    return false;
  }
  await trimKeptRows(tx, hold, now);
  if (hold.identity) {
    await holdIdentities(tx, userId);
  }
  const standIn = newId();
  const { createdAt, deletionRequestedAt } = user;
  await tx.insert(users).values({ id: standIn, status: 'deleting', deletionRequestedAt });
  await reassign(tx, hold, userId, standIn);
  await tx.delete(users).where(eq(users.id, userId));
  await tx.insert(users).values({
    id: userId,
    status: 'deleting',
    createdAt,
    deletionRequestedAt,
    ...(hold.profile === 'none' ? {} : { handle: user.handle, name: user.name }),
    ...(hold.identity
      ? {
          handle: user.handle,
          email: user.email === null ? null : heldIdentity(userId, user.email),
          emailStatus: 'disabled',
        }
      : {}),
    ...(hold.profile === 'full'
      ? {
          bio: user.bio,
          bioHeld: user.bioHeld,
          bioAiScreenStatus: user.bioAiScreenStatus,
          link: user.link,
          avatarKey: user.avatarKey,
        }
      : {}),
  });
  await reassign(tx, hold, standIn, userId);
  await tx.delete(users).where(eq(users.id, standIn));
  return true;
}

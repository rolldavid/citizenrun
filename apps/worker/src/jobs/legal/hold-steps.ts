import { GetObjectCommand } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  forgetReportedPhotos,
  applyRepostCounter,
  authIdentities,
  AUTOMATIC_ADMIN_ID,
  comments,
  legalHolds,
  plainIdentity,
  postMedia,
  posts,
  readHeldAttachment,
  readMessageForLegalHold,
  readRoomMessageForLegalHold,
  recordSystemAdminAction,
  removeMessage,
  selectReportedProfilesForLegalHold,
  slidesOf,
  uploads,
  users,
  takeAwayRoomMessage,
} from '@citizenrun/db';
import type { Db, Enqueue, HeldReportedProfile, Tx } from '@citizenrun/db';
import { VIDEO_MAX_BYTES_WEB, assertNever } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { avatarUserPrefix, postPrefix } from '@citizenrun/shared/storage';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { headObject, listKeys, putObject } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import { downloadToFile } from '../../lib/media/video-io.ts';
import type { Bucket } from '../../lib/storage.ts';
import { emitMessageRemoved } from './message-frames.ts';

// The steps of J-legal.hold (D-281), in its order: remove the item from every surface, collect its
// objects, copy and verify each into the `legal` bucket before deleting it from `media`, snapshot
// the account, then one transaction for the hold row, the silent suspension, the audit row and the
// jobs. Nothing here hands out a link to an object, logs a key or sends material anywhere.

export const NIL_ADMIN_ID = AUTOMATIC_ADMIN_ID; // T-admin_actions: the nil admin id

/** The largest object an item can hold: a web video original. */
const HELD_OBJECT_MAX_BYTES = VIDEO_MAX_BYTES_WEB;

const DAY_MS = 86_400_000;

/** What a hold names, other than a message, whose steps are their own. */
export type HoldTarget = { type: 'post' | 'post_media' | 'comment' | 'user'; id: string };

/** Every target a hold row records. */
export type HoldItem =
  HoldTarget | { type: 'message'; id: string } | { type: 'room_message'; id: string };

/** The held message as step 2 read it, unmasked and before its removal (D-281). */
export type HeldMessage = Pick<
  NonNullable<Awaited<ReturnType<typeof readMessageForLegalHold>>>,
  'body' | 'uploadId'
> & {
  /** Every object the message may have, whether it was ever written or not. */
  objectKeys: string[];
  /** The name of a file it carries. */
  fileName: string | null;
};

/**
 * What step 2 found: the hold's user, and the post or comment it moved to `removed`, or the direct
 * message or message of a room it took away, if any.
 */
export type HoldRemoval = {
  userId: string | null;
  removedPostId: string | null;
  removedCommentId: string | null;
  removedMessageId: string | null;
  removedRoomMessageId: string | null;
};

/** `legal_holds.user_snapshot` (02 section 4.3, D-281). */
export type LegalHoldSnapshot = {
  user: { id: string; handle: string | null; email: string | null; created_at: string } | null;
  identities: { provider: string; subject: string }[];
  uploads: {
    id: string;
    key: string;
    content_type: string;
    bytes: number | null;
    sha256: string | null;
    created_at: string;
  }[];
  content:
    | { caption: string | null; slides: unknown[] }
    | { body: string | null; file_name?: string }
    | { bio: string | null; reported?: HeldReportedProfile[] }
    | null;
};

/** The copy read back from `legal` differs from the source; the job is retried. */
export class HoldCopyMismatchError extends Error {
  override readonly name = 'HoldCopyMismatchError';

  constructor() {
    super('The held copy does not match its source.');
  }
}

const NOTHING_REMOVED: HoldRemoval = {
  userId: null,
  removedPostId: null,
  removedCommentId: null,
  removedMessageId: null,
  removedRoomMessageId: null,
};

/** `holds/<hold id>/`, the prefix of a hold's objects in the `legal` bucket (L-object-keys). */
export function holdPrefix(holdId: string): string {
  return `holds/${holdId}/`;
}

// The post's comment counters for one comment, moved by `delta`: the ranked one only for an author
// 7 days old at the comment's time (T-posts).
async function moveCommentCounters(tx: Tx, commentId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts p
        set comment_count = p.comment_count + ${delta},
            ranked_comment_count = p.ranked_comment_count
              + ${delta} * (c.created_at >= u.created_at + interval '7 days')::int
        from comments c join users u on u.id = c.author_id
        where c.id = ${commentId}::uuid and p.id = c.post_id`,
  );
}

async function removePost(tx: Tx, postId: string, now: Date): Promise<HoldRemoval> {
  const [post] = await tx.execute<{
    author_id: string;
    status: string;
    kind: string;
    repost_of: string | null;
  }>(
    sql`select author_id, status, kind, repost_of from posts where id = ${postId}::uuid for update`,
    'objects',
  );
  if (post === undefined) {
    return NOTHING_REMOVED;
  }
  if (post.status === 'removed' || post.status === 'failed') {
    return { ...NOTHING_REMOVED, userId: post.author_id };
  }
  await tx.update(posts).set({ status: 'removed', removedAt: now }).where(eq(posts.id, postId));
  // A live repost leaves its original's counters (L-moderation-apply's statement, INV-61).
  if (post.status === 'live' && post.kind === 'repost' && post.repost_of !== null) {
    await applyRepostCounter(tx, postId, -1);
  }
  return { ...NOTHING_REMOVED, userId: post.author_id, removedPostId: postId };
}

async function removeComment(tx: Tx, commentId: string, now: Date): Promise<HoldRemoval> {
  const [comment] = await tx.execute<{ author_id: string; status: string }>(
    sql`select author_id, status from comments where id = ${commentId}::uuid for update`,
    'objects',
  );
  if (comment === undefined) {
    return NOTHING_REMOVED;
  }
  if (comment.status === 'removed') {
    return { ...NOTHING_REMOVED, userId: comment.author_id };
  }
  await tx
    .update(comments)
    .set({ status: 'removed', removedAt: now })
    .where(eq(comments.id, commentId));
  if (comment.status === 'live') {
    await moveCommentCounters(tx, commentId, -1);
  }
  return { ...NOTHING_REMOVED, userId: comment.author_id, removedCommentId: commentId };
}

/**
 * Step 2: removes the item from every surface in `tx`. A post, or a post media item's post, that
 * is not already `removed` or `failed` becomes `removed` (a live repost lowers its original's
 * counters); a comment not already `removed` becomes `removed` (a live one lowers its post's
 * counters). A user target changes nothing here. Returns the hold's user and what moved.
 */
export async function removeHoldTarget(
  tx: Tx,
  target: HoldTarget,
  now: Date,
): Promise<HoldRemoval> {
  switch (target.type) {
    case 'post':
      return removePost(tx, target.id, now);
    case 'post_media': {
      const [media] = await tx
        .select({ postId: postMedia.postId })
        .from(postMedia)
        .where(eq(postMedia.id, target.id));
      return media === undefined ? NOTHING_REMOVED : removePost(tx, media.postId, now);
    }
    case 'comment':
      return removeComment(tx, target.id, now);
    case 'user': {
      const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, target.id));
      return { ...NOTHING_REMOVED, userId: user?.id ?? null };
    }
    default:
      return assertNever(target.type);
  }
}

async function listedKeys(media: Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const item of listKeys(media, prefix)) {
    keys.push(item.key);
  }
  return keys;
}

// The listed objects of each media row and the originals of their uploads not yet deleted.
async function mediaObjects(
  db: Db,
  media: Bucket,
  rows: readonly { id: string; postId: string; uploadId: string | null }[],
): Promise<{ keys: string[]; uploadIds: string[] }> {
  const keys: string[] = [];
  for (const row of rows) {
    keys.push(...(await listedKeys(media, `${postPrefix(row.postId)}${row.id}/`)));
  }
  const ids = rows.flatMap((row) => (row.uploadId === null ? [] : [row.uploadId]));
  if (ids.length === 0) {
    return { keys, uploadIds: [] };
  }
  const originals = await db
    .select({ id: uploads.id, key: uploads.key })
    .from(uploads)
    .where(and(inArray(uploads.id, ids), isNull(uploads.objectDeletedAt)))
    .orderBy(asc(uploads.id));
  return {
    keys: [...keys, ...originals.map((upload) => upload.key)],
    uploadIds: originals.map((upload) => upload.id),
  };
}

/**
 * Step 3: the `media` keys a hold copies and the uploads whose originals are among them. A post:
 * every object under `posts/<post id>/<media id>/` of each media row, and the originals of their
 * uploads not yet deleted; a post media item: the same for that row only; a user: every object
 * under `avatars/<user id>/` and every original of the user's uploads not yet deleted; a comment:
 * none.
 */
export async function collectHoldObjects(
  db: Db,
  media: Bucket,
  target: HoldTarget,
): Promise<{ keys: string[]; uploadIds: string[] }> {
  switch (target.type) {
    case 'post': {
      const rows = await db
        .select({ id: postMedia.id, postId: postMedia.postId, uploadId: postMedia.uploadId })
        .from(postMedia)
        .where(eq(postMedia.postId, target.id))
        .orderBy(asc(postMedia.position));
      return mediaObjects(db, media, rows);
    }
    case 'post_media': {
      const rows = await db
        .select({ id: postMedia.id, postId: postMedia.postId, uploadId: postMedia.uploadId })
        .from(postMedia)
        .where(eq(postMedia.id, target.id));
      return mediaObjects(db, media, rows);
    }
    case 'user': {
      const avatars = await listedKeys(media, avatarUserPrefix(target.id));
      // index: uploads_user
      const originals = await db
        .select({ id: uploads.id, key: uploads.key })
        .from(uploads)
        .where(and(eq(uploads.userId, target.id), isNull(uploads.objectDeletedAt)))
        .orderBy(asc(uploads.id));
      return {
        keys: [...avatars, ...originals.map((upload) => upload.key)],
        uploadIds: originals.map((upload) => upload.id),
      };
    }
    case 'comment':
      return { keys: [], uploadIds: [] };
    default:
      return assertNever(target.type);
  }
}

/**
 * Step 2 for a message, in `tx`: reads the message unmasked with its row locked, removes it through
 * the message-body module and, when that changed the row, sends the E-06 frames. A retry finds it
 * removed, sends nothing and still reads the stored body for step 5. A message that is gone names
 * no user and nothing, as a post that is gone does.
 */
export async function removeHeldMessage(
  tx: Tx,
  messageId: string,
): Promise<{ removal: HoldRemoval; message: HeldMessage | null }> {
  const message = await readMessageForLegalHold(tx, messageId);
  if (message === null) {
    return { removal: NOTHING_REMOVED, message: null };
  }
  const { changed } = await removeMessage(tx, messageId);
  if (changed) {
    await emitMessageRemoved(tx, message);
  }
  const carried = (await readHeldAttachment(tx, { messageId })) ?? { keys: [], name: null };
  const own = [message.mediaKey, message.media?.thumb_key ?? null];
  return {
    // Also when it was away already: a retry finds what the attempt before it took.
    removal: { ...NOTHING_REMOVED, userId: message.senderId, removedMessageId: messageId },
    message: {
      body: message.body,
      uploadId: message.uploadId,
      objectKeys: [...own, ...carried.keys].filter((key) => key !== null),
      fileName: carried.name,
    },
  };
}

/** Step 2 for a message in a room: read unmasked, then taken away for everybody in the room. */
export async function removeHeldRoomMessage(
  tx: Tx,
  messageId: string,
  now: Date,
): Promise<{ removal: HoldRemoval; message: HeldMessage | null }> {
  const message = await readRoomMessageForLegalHold(tx, messageId);
  if (message === null) {
    return { removal: NOTHING_REMOVED, message: null };
  }
  const { roomId, senderId, body } = message;
  await takeAwayRoomMessage(tx, { messageId, roomId, by: 'platform', now });
  const carried = await readHeldAttachment(tx, { roomMessageId: messageId });
  return {
    // Also when it was away already: a retry finds what the attempt before it took.
    removal: { ...NOTHING_REMOVED, userId: senderId, removedRoomMessageId: messageId },
    message: {
      body,
      uploadId: carried?.uploadId ?? null,
      objectKeys: carried?.keys ?? [],
      fileName: carried?.name ?? null,
    },
  };
}

/**
 * Step 3 for a message: its photo, video or file, their pictures, and the original while the upload's
 * object is not yet deleted. A key that neither `media` holds nor an earlier attempt moved into
 * the hold was never written (an unfinished or blocked photo has no derivatives) and is left out.
 */
export async function collectMessageObjects(
  ctx: JobContext,
  holdId: string,
  message: HeldMessage | null,
): Promise<{ keys: string[]; uploadIds: string[] }> {
  if (message === null) {
    return { keys: [], uploadIds: [] };
  }
  const legal = ctx.storage.legal;
  if (legal === null) {
    throw new Error('legal bucket not configured');
  }
  const candidates = [...message.objectKeys];
  const uploadIds: string[] = [];
  if (message.uploadId !== null) {
    const [original] = await ctx.db
      .select({ id: uploads.id, key: uploads.key })
      .from(uploads)
      .where(and(eq(uploads.id, message.uploadId), isNull(uploads.objectDeletedAt)));
    if (original !== undefined) {
      candidates.push(original.key);
      uploadIds.push(original.id);
    }
  }
  const keys: string[] = [];
  for (const key of [...new Set(candidates)]) {
    const inMedia = (await headObject(ctx.storage.media, key, ctx.signal)) !== null;
    if (inMedia || (await headObject(legal, `${holdPrefix(holdId)}${key}`, ctx.signal)) !== null) {
      keys.push(key);
    }
  }
  return { keys, uploadIds };
}

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array | string> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

/**
 * Step 4 for one object: copies `key` from `media` to `legal` at `holds/<holdId>/<key>` through a
 * scratch file, checks the copy's length and SHA-256 against the source, and only then deletes the
 * key from `media`. `already_held` when `legal` has it and `media` no longer does; `missing` when
 * neither has it (logged with the hold id only). A mismatch throws HoldCopyMismatchError, so the
 * job is retried and `media` keeps the object. The read back from `legal` here is the only read of
 * that bucket in the code base (D-491).
 */
export async function copyAndVerify(
  ctx: JobContext,
  holdId: string,
  key: string,
): Promise<'copied' | 'already_held' | 'missing'> {
  const legal = ctx.storage.legal;
  if (legal === null) {
    throw new Error('legal bucket not configured');
  }
  const media = ctx.storage.media;
  const heldKey = `${holdPrefix(holdId)}${key}`;
  const absent = async (): Promise<'already_held' | 'missing'> => {
    if ((await headObject(legal, heldKey, ctx.signal)) !== null) {
      return 'already_held';
    }
    ctx.log.warn('legal.hold.object_missing', { holdId });
    return 'missing';
  };
  const source = await headObject(media, key, ctx.signal);
  if (source === null) {
    return absent();
  }
  const dir = join(tmpdir(), 'legal', ctx.job.id);
  const file = join(dir, 'object');
  try {
    await mkdir(dir, { recursive: true });
    const read = await downloadToFile(media, key, file, HELD_OBJECT_MAX_BYTES, ctx.signal);
    if (read === null) {
      return await absent();
    }
    await putObject(
      legal,
      heldKey,
      createReadStream(file),
      { contentType: source.contentType ?? 'application/octet-stream', contentLength: read.bytes },
      ctx.signal,
    );
    const head = await headObject(legal, heldKey, ctx.signal);
    if (head === null || head.size !== read.bytes) {
      throw new HoldCopyMismatchError();
    }
    const copy = await legal.client.send(
      new GetObjectCommand({ Bucket: legal.bucket, Key: heldKey }),
      { abortSignal: ctx.signal },
    );
    const body: unknown = copy.Body;
    const hash = createHash('sha256');
    if (body !== undefined && body !== null) {
      if (!isAsyncIterable(body)) {
        throw new TypeError('The object body is not a stream.');
      }
      for await (const chunk of body) {
        hash.update(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
    }
    if (hash.digest('hex') !== read.sha256) {
      throw new HoldCopyMismatchError();
    }
    // Held material never stays retrievable in `media`: at once, no trash copy (D-281, D-491).
    await deleteMediaObjects(media, [key], 'restricted', {
      now: ctx.now(),
      log: ctx.log,
      signal: ctx.signal,
    });
    return 'copied';
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Marks an original copied into `legal` as gone from `media` (D-075: it is no longer processed). */
export async function markOriginalHeld(db: Db, uploadId: string, now: Date): Promise<void> {
  await db
    .update(uploads)
    .set({ objectDeletedAt: now })
    .where(and(eq(uploads.id, uploadId), isNull(uploads.objectDeletedAt)));
}

async function targetText(db: Db, target: HoldTarget): Promise<LegalHoldSnapshot['content']> {
  switch (target.type) {
    case 'post': {
      const [post] = await db
        .select({ caption: posts.caption })
        .from(posts)
        .where(eq(posts.id, target.id));
      return post === undefined
        ? null
        : { caption: post.caption, slides: await slidesOf(db, target.id) };
    }
    case 'post_media': {
      const [post] = await db
        .select({ id: posts.id, caption: posts.caption })
        .from(postMedia)
        .innerJoin(posts, eq(posts.id, postMedia.postId))
        .where(eq(postMedia.id, target.id));
      return post === undefined
        ? null
        : { caption: post.caption, slides: await slidesOf(db, post.id) };
    }
    case 'comment': {
      const [comment] = await db
        .select({ body: comments.body })
        .from(comments)
        .where(eq(comments.id, target.id));
      return comment === undefined ? null : { body: comment.body };
    }
    case 'user': {
      const [user] = await db.select({ bio: users.bio }).from(users).where(eq(users.id, target.id));
      if (user === undefined) {
        return null;
      }
      // The words people reported, which the account may have changed since.
      const reported = await selectReportedProfilesForLegalHold(db, target.id);
      return { bio: user.bio, ...(reported.length === 0 ? {} : { reported }) };
    }
    default:
      return assertNever(target.type);
  }
}

/**
 * Step 5: the account and upload metadata as it stands, and the target's text (a post's caption
 * and its slides' designs, a comment's body, a user's bio with the profile as each report on it has
 * it). It goes into `legal_holds.user_snapshot` and nowhere else.
 */
export async function buildUserSnapshot(
  db: Db,
  userId: string | null,
  uploadIds: readonly string[],
  target: HoldTarget,
): Promise<LegalHoldSnapshot> {
  return snapshotOf(db, userId, uploadIds, await targetText(db, target));
}

/**
 * Step 5 for a message: as buildUserSnapshot, with the text step 2 read before the removal, so a
 * retry after the removal still keeps it (D-281). It is never logged and never in a job payload.
 */
export async function buildMessageSnapshot(
  db: Db,
  userId: string | null,
  uploadIds: readonly string[],
  message: HeldMessage | null,
): Promise<LegalHoldSnapshot> {
  if (message === null) {
    return snapshotOf(db, userId, uploadIds, null);
  }
  const { body, fileName } = message;
  const content = { body, ...(fileName === null ? {} : { file_name: fileName }) };
  return snapshotOf(db, userId, uploadIds, content);
}

async function snapshotOf(
  db: Db,
  userId: string | null,
  uploadIds: readonly string[],
  content: LegalHoldSnapshot['content'],
): Promise<LegalHoldSnapshot> {
  const [user] =
    userId === null
      ? []
      : await db
          .select({
            id: users.id,
            handle: users.handle,
            email: users.email,
            createdAt: users.createdAt,
          })
          .from(users)
          .where(eq(users.id, userId));
  const identities =
    userId === null
      ? []
      : await db
          .select({ provider: authIdentities.provider, subject: authIdentities.subject })
          .from(authIdentities)
          .where(eq(authIdentities.userId, userId))
          .orderBy(asc(authIdentities.provider), asc(authIdentities.subject));
  const held =
    uploadIds.length === 0
      ? []
      : await db
          .select({
            id: uploads.id,
            key: uploads.key,
            contentType: uploads.contentType,
            bytes: uploads.bytes,
            sha256: uploads.sha256,
            createdAt: uploads.createdAt,
          })
          .from(uploads)
          .where(inArray(uploads.id, [...uploadIds]))
          .orderBy(asc(uploads.id));
  return {
    user:
      user === undefined
        ? null
        : {
            id: user.id,
            handle: user.handle,
            // Held by J-account.delete when the account was deleted under a child-safety report.
            email: user.email === null ? null : plainIdentity(user.id, user.email),
            created_at: user.createdAt.toISOString(),
          },
    identities: identities.map(({ provider, subject }) => ({
      provider,
      subject: userId === null ? subject : plainIdentity(userId, subject),
    })),
    uploads: held.map((upload) => ({
      id: upload.id,
      key: upload.key,
      content_type: upload.contentType,
      bytes: upload.bytes,
      sha256: upload.sha256,
      created_at: upload.createdAt.toISOString(),
    })),
    content,
  };
}

/**
 * Step 6, in `tx`: the hold row, expiring LEGAL_HOLD_DAYS after `now`; the account suspended with
 * reason `legal` and no notice (an earlier `suspended_at` kept; a `deleting` account left to its
 * deletion, D-407), a user target's avatar keys cleared; the `legal_hold.create` audit row; one
 * `replay.log` job per change, carrying that row's id; and for a CyberTipline report the
 * `cybertip_task` alert. Returns the account it suspended, if it was active, so the caller tells
 * that account's conversation partners in the same transaction.
 */
export async function recordHold(
  tx: Tx,
  enqueue: Enqueue,
  input: {
    payload: JobPayload<'legal.hold'>;
    target: HoldItem;
    removal: HoldRemoval;
    snapshot: LegalHoldSnapshot;
    objectKeys: readonly string[];
    days: number;
    now: Date;
  },
): Promise<{ suspendedUserId: string | null }> {
  const { payload, target, removal, now } = input;
  const userId = removal.userId;
  // The account before anything else, and not against rows that only refer to it: a hold waits for no
  // message that is being sent. index: users_pkey
  const [user] =
    userId === null
      ? []
      : await tx.execute<{ status: string }>(
          sql`select status from users where id = ${userId}::uuid for no key update`,
          'objects',
        );
  await tx.insert(legalHolds).values({
    id: payload.holdId,
    reason: payload.reason,
    status: 'active',
    targetType: payload.targetType,
    targetId: payload.targetId,
    userId,
    userSnapshot: input.snapshot,
    objectKeys: [...input.objectKeys],
    expiresAt: new Date(now.getTime() + input.days * DAY_MS),
    createdBy: payload.adminId,
    createdAt: now,
  });
  let suspended = false;
  if (userId !== null && (user?.status === 'active' || user?.status === 'suspended')) {
    suspended = user.status === 'active';
    await tx
      .update(users)
      .set({
        status: 'suspended',
        suspendedAt: sql`coalesce(${users.suspendedAt}, ${now.toISOString()}::timestamptz)`,
        suspendedReason: 'legal',
        ...(target.type === 'user' ? { avatarKey: null, avatarPendingKey: null } : {}),
      })
      .where(eq(users.id, userId));
  }
  if (target.type === 'user') {
    // Every photo of the account left `media` with the copies of step 4.
    await forgetReportedPhotos(tx, { userId: target.id, prefix: avatarUserPrefix(target.id) });
  }
  const adminActionId = await recordSystemAdminAction(tx, {
    adminId: payload.adminId ?? NIL_ADMIN_ID,
    action: 'legal_hold.create',
    target: { type: payload.targetType, id: payload.targetId, hold_id: payload.holdId },
  });
  if (suspended && userId !== null) {
    await enqueue(
      'replay.log',
      { kind: 'user_suspended', targetId: userId, adminActionId, reason: 'legal' },
      { tx },
    );
  }
  if (removal.removedPostId !== null) {
    await enqueue(
      'replay.log',
      { kind: 'post_removed', targetId: removal.removedPostId, adminActionId, reason: null },
      { tx },
    );
  }
  if (removal.removedCommentId !== null) {
    await enqueue(
      'replay.log',
      { kind: 'comment_removed', targetId: removal.removedCommentId, adminActionId, reason: null },
      { tx },
    );
  }
  if (removal.removedMessageId !== null) {
    await enqueue(
      'replay.log',
      { kind: 'message_removed', targetId: removal.removedMessageId, adminActionId, reason: null },
      { tx },
    );
  }
  if (removal.removedRoomMessageId !== null) {
    const targetId = removal.removedRoomMessageId;
    await enqueue(
      'replay.log',
      { kind: 'room_message_removed', targetId, adminActionId, reason: null },
      { tx },
    );
  }
  if (payload.reason === 'ncmec_report') {
    await enqueue(
      'notify.event',
      {
        event: 'admin_alert',
        kind: 'cybertip_task',
        subjectType: 'legal_hold',
        subjectId: payload.holdId,
      },
      { tx },
    );
  }
  return { suspendedUserId: suspended ? userId : null };
}

import {
  adminActions,
  legalHolds,
  posts,
  removeMessage,
  roomMessages,
  uploads,
  users,
  comments,
  readReportedProfile,
} from '@citizenrun/db';
import {
  captureLogs,
  captureOsEvents,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertComment,
  insertConversation,
  insertMessage,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertRoom,
  insertRoomMessageRow,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
  insertReport,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload, OsEvent, SlideDesign } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { FakeClock, marker, slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { deleteKeys } from '../../lib/bucket-ops.ts';
import { applyRoomEntry } from '../../backup/reconcile-rooms.ts';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
import type { ModerationReplayEntry } from '../../lib/replay.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { LEGAL_HOLD_DAYS, legalHoldJob } from './hold.ts';
import { NIL_ADMIN_ID } from './hold-steps.ts';

// TEST-legal-hold, the worker's steps: D-281's order, the copy before the delete, the silent
// suspension, the audit row and the jobs. Every image is a generated placeholder (CTL-68).

const NOW = new Date('2027-03-05T09:10:00.000Z');
const DAY_MS = 86_400_000;

beforeEach(async () => {
  await resetStorage();
});

type Item = { mediaId: string; uploadId: string; keys: string[]; originalKey: string };

/** A live photo post by `authorId` with `count` items, each with its objects and its original. */
async function photoPost(
  authorId: string,
  count: number,
): Promise<{ postId: string; caption: string; slides: SlideDesign[]; items: Item[] }> {
  const db = getTestDb();
  const post = await insertPost(db, { authorId, status: 'live' });
  // The first item is a slide, so its words and its sticker are held with the post.
  const slide = slideDesign(`Fixture slide ${marker()}`);
  slide.boxes.push(slideSticker('Fixture sticker', { sticker: 'mention' }));
  const slides = [slide];
  const items: Item[] = [];
  for (let position = 0; position < count; position += 1) {
    const original = await solidJpeg(64 + position, 48);
    const upload = await insertUpload(db, {
      userId: authorId,
      purpose: 'post',
      kind: 'photo',
      declaredBytes: original.byteLength,
      bytes: original.byteLength,
      consumedAt: NOW,
    });
    await putTestObject('media', upload.key, original, 'image/jpeg');
    const media = await insertPostMedia(db, {
      postId: post.id,
      uploadId: upload.id,
      position,
      withObject: true,
      slide: slides[position] ?? null,
    });
    items.push({
      mediaId: media.id,
      uploadId: upload.id,
      keys: [media.objectKey, media.thumbKey ?? '', upload.key],
      originalKey: upload.key,
    });
  }
  return { postId: post.id, caption: post.caption ?? '', slides, items };
}

function hold(
  targetType: JobPayload<'legal.hold'>['targetType'],
  targetId: string,
  overrides: Partial<JobPayload<'legal.hold'>> = {},
): JobPayload<'legal.hold'> {
  return {
    holdId: newId(),
    reason: 'ncmec_report',
    targetType,
    targetId,
    adminId: newId(),
    ...overrides,
  };
}

async function run(payload: JobPayload<'legal.hold'>, legal?: null) {
  return runJob(legalHoldJob, payload, {
    clock: new FakeClock(NOW),
    ...(legal === null ? { legal: null } : {}),
  });
}

async function holdRow(holdId: string) {
  const [row] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
  return row;
}

async function userRow(userId: string) {
  const [row] = await getTestDb().select().from(users).where(eq(users.id, userId));
  return row;
}

async function bytesOf(kind: 'media' | 'legal', key: string): Promise<string | null> {
  const bytes = await getTestObject(kind, key);
  return bytes === null ? null : Buffer.from(bytes).toString('hex');
}

async function replayJobs(): Promise<JobPayload<'replay.log'>[]> {
  return (await peekQueue('replay.log')).map((job) => job.data as JobPayload<'replay.log'>);
}

async function holdActions(): Promise<{ id: string; adminId: string; target: unknown }[]> {
  return getTestDb()
    .select({ id: adminActions.id, adminId: adminActions.adminId, target: adminActions.target })
    .from(adminActions)
    .where(eq(adminActions.action, 'legal_hold.create'));
}

type StoredMessage = { body: string | null; deleted_at: string | null; status: string };

// A message as stored, read raw.
async function storedMessage(id: string): Promise<StoredMessage | undefined> {
  const [row] = await getTestDb().execute<StoredMessage>(
    sql`select body, deleted_at::text, status from messages where id = ${id}::uuid`,
    'objects',
  );
  return row;
}

async function storedPreview(conversationId: string): Promise<string | null | undefined> {
  const [row] = await getTestDb().execute<{ last_preview: string | null }>(
    sql`select last_preview from conversations where id = ${conversationId}::uuid`,
    'objects',
  );
  return row?.last_preview;
}

/** A sender in two active conversations: with `other`, and with `third`. */
async function correspondents(): Promise<{
  sender: Awaited<ReturnType<typeof insertUser>>;
  other: string;
  third: string;
  conversationId: string;
  thirdConversationId: string;
}> {
  const db = getTestDb();
  const sender = await insertUser(db);
  const other = (await insertUser(db)).id;
  const third = (await insertUser(db)).id;
  const conversation = await insertConversation(db, { users: [sender.id, other] });
  const thirdConversation = await insertConversation(db, { users: [sender.id, third] });
  return {
    sender,
    other,
    third,
    conversationId: conversation.id,
    thirdConversationId: thirdConversation.id,
  };
}

/** A photo message by the sender with an original stored under the sender's `incoming/` prefix. */
async function photoMessage(
  conversationId: string,
  senderId: string,
  status: 'sent' | 'blocked',
): Promise<{
  id: string;
  mediaKey: string;
  thumbKey: string;
  uploadId: string;
  originalKey: string;
}> {
  const db = getTestDb();
  const original = await solidJpeg(64, 48);
  const upload = await insertUpload(db, {
    userId: senderId,
    purpose: 'message',
    kind: 'photo',
    declaredBytes: original.byteLength,
    bytes: original.byteLength,
    consumedAt: NOW,
  });
  await putTestObject('media', upload.key, original, 'image/jpeg');
  const message = await insertMessage(db, {
    conversationId,
    senderId,
    photo: true,
    status,
    uploadId: upload.id,
    withObjects: status === 'sent',
  });
  const mediaKey = message.mediaKey ?? '';
  return {
    id: message.id,
    mediaKey,
    thumbKey: mediaKey.replace(/1080\.jpg$/, '320.jpg'),
    uploadId: upload.id,
    originalKey: upload.key,
  };
}

/** Live events on os_events, stopped when the test ends. */
async function liveEvents(): Promise<{ read(): Promise<OsEvent[]> }> {
  const capture = await captureOsEvents(getTestDb());
  onTestFinished(() => capture.stop());
  return {
    async read(): Promise<OsEvent[]> {
      await capture.flush();
      return [...capture.events];
    },
  };
}

describe('J-legal.hold', () => {
  it('the hold steps, in order', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 2);
    const allKeys = post.items.flatMap((item) => item.keys).sort();
    const before = new Map<string, string | null>();
    for (const key of allKeys) {
      before.set(key, await bytesOf('media', key));
    }
    const payload = hold('post', post.postId);

    const result = await run(payload);
    expect(result.outcome, String(result.error)).toBe('completed');

    const [stored] = await getTestDb().select().from(posts).where(eq(posts.id, post.postId));
    expect(stored?.status).toBe('removed');
    expect(stored?.removedAt).toEqual(NOW);
    // Every object is in `legal` with equal bytes, and gone from `media`.
    const heldKeys = allKeys.map((key) => `holds/${payload.holdId}/${key}`);
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(heldKeys.sort());
    for (const key of allKeys) {
      expect(await bytesOf('legal', `holds/${payload.holdId}/${key}`), key).toBe(before.get(key));
      expect(await bytesOf('media', key), key).toBeNull();
    }
    // The originals are marked deleted.
    for (const item of post.items) {
      const [upload] = await getTestDb()
        .select({ deletedAt: uploads.objectDeletedAt })
        .from(uploads)
        .where(eq(uploads.id, item.uploadId));
      expect(upload?.deletedAt).toEqual(NOW);
    }
    // The author is suspended without being told why.
    const user = await userRow(author.id);
    expect(user?.status).toBe('suspended');
    expect(user?.suspendedReason).toBe('legal');
    expect(user?.suspendedAt).toEqual(NOW);
    // One hold row, a year ahead, with the legal keys and the snapshot's four keys.
    const row = await holdRow(payload.holdId);
    expect(row?.status).toBe('active');
    expect(row?.reason).toBe('ncmec_report');
    expect(row?.userId).toBe(author.id);
    expect(row?.createdBy).toBe(payload.adminId);
    expect(row?.expiresAt).toEqual(new Date(NOW.getTime() + LEGAL_HOLD_DAYS * DAY_MS));
    expect(row?.objectKeys).toEqual(heldKeys.sort());
    const snapshot = row?.userSnapshot ?? {};
    expect(Object.keys(snapshot).sort()).toEqual(['content', 'identities', 'uploads', 'user']);
    expect(snapshot['user']).toEqual({
      id: author.id,
      handle: author.handle,
      email: author.email,
      created_at: author.createdAt.toISOString(),
    });
    expect(snapshot['content']).toEqual({ caption: post.caption, slides: post.slides });
    expect((snapshot['uploads'] as { id: string }[]).map((upload) => upload.id).sort()).toEqual(
      post.items.map((item) => item.uploadId).sort(),
    );
    // One audit row with the admin and the hold.
    const actions = await holdActions();
    expect(actions).toEqual([
      {
        id: expect.any(String),
        adminId: payload.adminId,
        target: { type: 'post', id: post.postId, hold_id: payload.holdId },
      },
    ]);
    const actionId = actions[0]?.id ?? '';
    // A replay entry per change, carrying that row's id.
    expect((await replayJobs()).sort((left, right) => left.kind.localeCompare(right.kind))).toEqual(
      [
        { kind: 'post_removed', targetId: post.postId, adminActionId: actionId, reason: null },
        { kind: 'user_suspended', targetId: author.id, adminActionId: actionId, reason: 'legal' },
      ],
    );
    // The CyberTipline task, and no notice to the account.
    expect((await peekQueue('notify.event')).map((job) => job.data)).toEqual([
      {
        event: 'admin_alert',
        kind: 'cybertip_task',
        subjectType: 'legal_hold',
        subjectId: payload.holdId,
      },
    ]);
    const done = result.logs.filter((line) => line.parsed.event === 'legal.hold.done');
    expect(done.map((line) => line.parsed['objectCount'])).toEqual([heldKeys.length]);
  });

  it('a preservation request opens no CyberTipline task', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const payload = hold('post', post.postId, { reason: 'preservation_request' });
    expect((await run(payload)).outcome).toBe('completed');
    expect((await holdRow(payload.holdId))?.reason).toBe('preservation_request');
    expect(await peekQueue('notify.event')).toEqual([]);
  });

  it('a retry after a partial copy finishes without loss', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const item = post.items[0];
    if (item === undefined) {
      throw new Error('The fixture has no item.');
    }
    const payload = hold('post', post.postId);
    const [copiedStillInMedia, copiedAndGone] = item.keys;
    if (copiedStillInMedia === undefined || copiedAndGone === undefined) {
      throw new Error('The fixture has too few keys.');
    }
    const expected = new Map<string, string | null>();
    for (const key of item.keys) {
      expected.set(key, await bytesOf('media', key));
    }
    // An earlier attempt copied one object and stopped before its delete, and copied and deleted
    // another.
    for (const key of [copiedStillInMedia, copiedAndGone]) {
      const bytes = await getTestObject('media', key);
      await putTestObject(
        'legal',
        `holds/${payload.holdId}/${key}`,
        bytes ?? new Uint8Array(),
        'image/jpeg',
      );
    }
    await deleteKeys(await getTestBucket('media'), [copiedAndGone]);

    expect((await run(payload)).outcome).toBe('completed');
    const heldKeys = item.keys.map((key) => `holds/${payload.holdId}/${key}`).sort();
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(heldKeys);
    for (const key of item.keys) {
      expect(await bytesOf('media', key), key).toBeNull();
      expect(await bytesOf('legal', `holds/${payload.holdId}/${key}`), key).toBe(expected.get(key));
    }
    expect((await holdRow(payload.holdId))?.objectKeys).toEqual(heldKeys);
    // Held material never stays in the media trash (D-281, D-491).
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
  });

  it('no trash copy', async () => {
    const db = getTestDb();
    const author = await insertUser(db);
    const post = await photoPost(author.id, 1);
    // A video item of the same post: its object, its poster and its original.
    const video = await insertUpload(db, {
      userId: author.id,
      purpose: 'post',
      kind: 'video',
      contentType: 'video/mp4',
      declaredBytes: 64,
      bytes: 64,
      consumedAt: NOW,
    });
    const media = await insertPostMedia(db, {
      postId: post.postId,
      uploadId: video.id,
      kind: 'video',
      position: 1,
    });
    const videoKeys = [media.objectKey, media.posterKey, video.key].filter(
      (key): key is string => key !== null,
    );
    for (const key of videoKeys) {
      await putTestObject('media', key, new Uint8Array(64).fill(7), 'video/mp4');
    }
    const people = await correspondents();
    const photo = await photoMessage(people.conversationId, people.sender.id, 'sent');
    const postKeys = [...(post.items[0]?.keys ?? []), ...videoKeys];
    const messageKeys = [photo.mediaKey, photo.thumbKey, photo.originalKey];

    const holds = [hold('post', post.postId), hold('message', photo.id)];
    captureLogs().clear();
    for (const payload of holds) {
      const result = await run(payload);
      expect(result.outcome, String(result.error)).toBe('completed');
    }

    for (const [payload, keys] of [
      [holds[0], postKeys],
      [holds[1], messageKeys],
    ] as const) {
      const holdId = payload?.holdId ?? '';
      expect(await listTestKeys('legal', `holds/${holdId}/`)).toEqual(
        keys.map((key) => `holds/${holdId}/${key}`).sort(),
      );
      for (const key of keys) {
        expect(await bytesOf('media', key), key).toBeNull();
      }
    }
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    const reasons = captureLogs()
      .lines.filter((line) => line.parsed.event === 'media.deleted')
      .map((line) => line.parsed['reason']);
    expect(reasons).toHaveLength(postKeys.length + messageKeys.length);
    expect(reasons).toEqual(reasons.map(() => 'restricted'));
  });

  it('a missing object is skipped and the hold still completes', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const item = post.items[0];
    if (item === undefined) {
      throw new Error('The fixture has no item.');
    }
    // The original is gone from both buckets.
    await deleteKeys(await getTestBucket('media'), [item.originalKey]);
    const payload = hold('post', post.postId);

    const result = await run(payload);
    expect(result.outcome, String(result.error)).toBe('completed');
    const missing = result.logs.filter((line) => line.parsed.event === 'legal.hold.object_missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.parsed['holdId']).toBe(payload.holdId);
    expect(missing[0]?.raw).not.toContain(item.originalKey);
    const heldKeys = item.keys
      .filter((key) => key !== item.originalKey)
      .map((key) => `holds/${payload.holdId}/${key}`)
      .sort();
    expect((await holdRow(payload.holdId))?.objectKeys).toEqual(heldKeys);
  });

  it('a second run does nothing', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const payload = hold('post', post.postId);
    expect((await run(payload)).outcome).toBe('completed');
    const second = await run(payload);
    expect(second.outcome).toBe('completed');
    expect(second.logs.some((line) => line.parsed.event === 'legal.hold.exists')).toBe(true);
    const [count] = await getTestDb().execute<{ holds: number }>(
      sql`select count(*)::int as holds from legal_holds`,
      'objects',
    );
    expect(count?.holds).toBe(1);
    expect(await holdActions()).toHaveLength(1);
    expect(await replayJobs()).toHaveLength(2);
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('a user target copies the avatars and originals, clears both avatar keys and suspends', async () => {
    const db = getTestDb();
    const user = await insertUser(db, { bio: `Fixture bio ${marker()}` });
    const current = await insertUpload(db, { userId: user.id, consumedAt: NOW });
    const pending = await insertUpload(db, { userId: user.id, consumedAt: NOW });
    const live = avatarKeys(user.id, current.id);
    const waiting = avatarKeys(user.id, pending.id);
    const jpeg = await solidJpeg(32, 32);
    for (const key of [live.small, live.large, waiting.small, waiting.large]) {
      await putTestObject('media', key, jpeg, 'image/jpeg');
    }
    await putTestObject('media', pending.key, jpeg, 'image/jpeg');
    // The current avatar's original was deleted after processing, as usual.
    await db.update(uploads).set({ objectDeletedAt: NOW }).where(eq(uploads.id, current.id));
    await db
      .update(users)
      .set({ avatarKey: live.small, avatarPendingKey: waiting.small })
      .where(eq(users.id, user.id));
    // A reported photo that its owner has replaced since.
    const old = avatarKeys(user.id, newId());
    for (const key of [old.small, old.large]) {
      await putTestObject('media', key, jpeg, 'image/jpeg');
    }
    const profile = { name: null, handle: null, bio: 'Fixture bio', link: null };
    const report = await insertReport(db, {
      targetType: 'user',
      targetId: user.id,
      context: { ...profile, avatar_key: old.small },
    });
    // One without a copy, and one of which the time of keeping it is over.
    await insertReport(db, { targetType: 'user', targetId: user.id });
    await insertReport(db, { targetType: 'user', targetId: user.id, contextClearedAt: NOW });
    const payload = hold('user', user.id, { reason: 'preservation_request' });

    expect((await run(payload)).outcome).toBe('completed');
    expect(await readReportedProfile(db, report.id)).toEqual(profile);
    const copied = [
      ...[live.small, live.large, waiting.small, waiting.large, pending.key],
      ...[old.small, old.large],
    ];
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(
      copied.map((key) => `holds/${payload.holdId}/${key}`).sort(),
    );
    for (const key of copied) {
      expect(await bytesOf('media', key), key).toBeNull();
    }
    const stored = await userRow(user.id);
    expect(stored?.avatarKey).toBeNull();
    expect(stored?.avatarPendingKey).toBeNull();
    expect(stored?.status).toBe('suspended');
    expect(stored?.suspendedReason).toBe('legal');
    const snapshot = (await holdRow(payload.holdId))?.userSnapshot ?? {};
    expect(snapshot['content']).toEqual({
      bio: `Fixture bio ${marker()}`,
      reported: [
        {
          report_id: report.id,
          reported_at: report.createdAt.toISOString(),
          reason: report.reason,
          profile: { ...profile, avatar_key: old.small },
        },
      ],
    });
    expect((snapshot['uploads'] as { id: string }[]).map((upload) => upload.id)).toEqual([
      pending.id,
    ]);
    expect((await replayJobs()).map((job) => job.kind)).toEqual(['user_suspended']);
  });

  it('a comment target removes the comment and lowers comment_count', async () => {
    const db = getTestDb();
    const commenter = await insertUser(db);
    const post = await insertPost(db, { status: 'live' });
    const comment = await insertComment(db, { postId: post.id, authorId: commenter.id });
    const [counted] = await db.select().from(posts).where(eq(posts.id, post.id));
    expect([counted?.commentCount, counted?.rankedCommentCount]).toEqual([1, 1]);
    const payload = hold('comment', comment.id);

    expect((await run(payload)).outcome).toBe('completed');
    const [stored] = await db.select().from(comments).where(eq(comments.id, comment.id));
    expect(stored?.status).toBe('removed');
    expect(stored?.removedAt).toEqual(NOW);
    const [after] = await db.select().from(posts).where(eq(posts.id, post.id));
    expect([after?.commentCount, after?.rankedCommentCount]).toEqual([0, 0]);
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual([]);
    const row = await holdRow(payload.holdId);
    expect(row?.objectKeys).toEqual([]);
    expect(row?.userId).toBe(commenter.id);
    expect(row?.userSnapshot?.['content']).toEqual({ body: comment.body });
    expect(
      (await replayJobs()).map((job) => [job.kind, 'targetId' in job ? job.targetId : null]).sort(),
    ).toEqual([
      ['comment_removed', comment.id],
      ['user_suspended', commenter.id],
    ]);
  });

  it('a post_media target copies only that item', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 2);
    const [held, kept] = post.items;
    if (held === undefined || kept === undefined) {
      throw new Error('The fixture has too few items.');
    }
    const payload = hold('post_media', held.mediaId);

    expect((await run(payload)).outcome).toBe('completed');
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(
      held.keys.map((key) => `holds/${payload.holdId}/${key}`).sort(),
    );
    for (const key of kept.keys) {
      expect(await bytesOf('media', key), key).not.toBeNull();
    }
    const [stored] = await getTestDb().select().from(posts).where(eq(posts.id, post.postId));
    expect(stored?.status).toBe('removed');
    expect(
      (await replayJobs()).map((job) => [job.kind, 'targetId' in job ? job.targetId : null]).sort(),
    ).toEqual([
      ['post_removed', post.postId],
      ['user_suspended', author.id],
    ]);
  });

  it("a live repost target lowers the original's repost_count", async () => {
    const db = getTestDb();
    const original = await insertPost(db, { status: 'live' });
    const repost = await insertRepost(db, { original });
    const [counted] = await db.select().from(posts).where(eq(posts.id, original.id));
    expect([counted?.repostCount, counted?.rankedRepostCount]).toEqual([1, 1]);

    expect((await run(hold('post', repost.id))).outcome).toBe('completed');
    const [after] = await db.select().from(posts).where(eq(posts.id, original.id));
    expect([after?.repostCount, after?.rankedRepostCount]).toEqual([0, 0]);
    const [removed] = await db.select().from(posts).where(eq(posts.id, repost.id));
    expect(removed?.status).toBe('removed');
  });

  it('an already suspended account changes its reason to legal and gets no user_suspended entry', async () => {
    const earlier = new Date(NOW.getTime() - 3 * DAY_MS);
    const author = await insertUser(getTestDb(), {
      status: 'suspended',
      suspendedAt: earlier,
      suspendedReason: 'spam',
    });
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'live' });

    expect((await run(hold('post', post.id))).outcome).toBe('completed');
    const stored = await userRow(author.id);
    expect(stored?.status).toBe('suspended');
    expect(stored?.suspendedReason).toBe('legal');
    expect(stored?.suspendedAt).toEqual(earlier);
    expect((await replayJobs()).map((job) => job.kind)).toEqual(['post_removed']);
  });

  it('a deleting account stays deleting', async () => {
    const author = await insertUser(getTestDb(), {
      status: 'deleting',
      deletionRequestedAt: new Date(NOW.getTime() - DAY_MS),
    });
    const post = await insertPost(getTestDb(), { authorId: author.id, status: 'live' });

    const payload = hold('post', post.id);
    expect((await run(payload)).outcome).toBe('completed');
    const stored = await userRow(author.id);
    expect(stored?.status).toBe('deleting');
    expect(stored?.suspendedReason).toBeNull();
    expect((await holdRow(payload.holdId))?.userId).toBe(author.id);
    expect((await replayJobs()).map((job) => job.kind)).toEqual(['post_removed']);
  });

  it('an automatic hold uses the nil admin id', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const item = post.items[0];
    if (item === undefined) {
      throw new Error('The fixture has no item.');
    }
    const payload = hold('post_media', item.mediaId, { adminId: null });

    expect((await run(payload)).outcome).toBe('completed');
    expect(await holdActions()).toEqual([
      {
        id: expect.any(String),
        adminId: NIL_ADMIN_ID,
        target: { type: 'post_media', id: item.mediaId, hold_id: payload.holdId },
      },
    ]);
    expect(NIL_ADMIN_ID).toBe('00000000-0000-0000-0000-000000000000');
    expect((await holdRow(payload.holdId))?.createdBy).toBeNull();
  });

  it('without a legal bucket the job throws and media is untouched', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const keys = post.items.flatMap((item) => item.keys);
    const payload = hold('post', post.postId);

    const result = await run(payload, null);
    expect(result.outcome).toBe('failed');
    expect(String(result.error)).toBe('Error: legal bucket not configured');
    for (const key of keys) {
      expect(await bytesOf('media', key), key).not.toBeNull();
    }
    const [stored] = await getTestDb().select().from(posts).where(eq(posts.id, post.postId));
    expect(stored?.status).toBe('live');
    expect(await holdRow(payload.holdId)).toBeUndefined();
    expect((await userRow(author.id))?.status).toBe('active');
  });

  it('the caption never reaches a log or admin_actions', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    expect(post.caption).toContain(marker());
    const payload = hold('post', post.postId);

    const result = await run(payload);
    expect(result.outcome).toBe('completed');
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
    for (const key of post.items.flatMap((item) => item.keys)) {
      expect(
        captureLogs().lines.some((line) => line.raw.includes(key)),
        key,
      ).toBe(false);
    }
    const [target] = await getTestDb().execute<{ text: string }>(
      sql`select coalesce(string_agg(target::text, ' '), '') as text from admin_actions`,
      'objects',
    );
    expect(target?.text).not.toContain(marker());
    // The snapshot is the one place the caption and the address go.
    const [held] = await getTestDb().execute<{ text: string }>(
      sql`select user_snapshot::text as text from legal_holds where id = ${payload.holdId}::uuid`,
      'objects',
    );
    expect(held?.text).toContain(marker());
  });

  it('the case runs with safety_registrations_done false', async () => {
    const [flag] = await getTestDb().execute<{ enabled: boolean }>(
      sql`select enabled from app_flags where key = 'safety_registrations_done'`,
      'objects',
    );
    expect(flag?.enabled).toBe(false);
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const payload = hold('post', post.postId);
    expect((await run(payload)).outcome).toBe('completed');
    expect((await holdRow(payload.holdId))?.status).toBe('active');
    expect(await peekQueue('notify.event')).toHaveLength(1);
  });

  it('J-legal.hold on a post writes a post_removed and a user_suspended entry', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    expect((await run(hold('post', post.postId))).outcome).toBe('completed');

    const ran = await runQueued({ queues: ['replay.log'], clock: new FakeClock(NOW) });
    expect(ran.map((job) => job.outcome)).toEqual(['completed', 'completed']);
    const written = await listTestKeys('backups', 'replay/moderation/');
    expect(written).toHaveLength(2);
    const kinds: string[] = [];
    for (const key of written) {
      const bytes = await getTestObject('backups', key);
      const entry = JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as {
        kind: string;
      };
      kinds.push(entry.kind);
    }
    expect(kinds.sort()).toEqual(['post_removed', 'user_suspended']);
  });

  it('a hold on a message that is gone records the hold and changes nothing else', async () => {
    const payload = hold('message', newId());
    const result = await run(payload);
    expect(result.outcome, String(result.error)).toBe('completed');
    // As for a post that is gone: the hold names no user and holds nothing.
    const row = await holdRow(payload.holdId);
    expect(row?.targetType).toBe('message');
    expect(row?.userId).toBeNull();
    expect(row?.objectKeys).toEqual([]);
    expect(row?.userSnapshot).toEqual({ user: null, identities: [], uploads: [], content: null });
    expect(await replayJobs()).toEqual([]);
  });

  it('a message of a room that a hold took away stays away after a restore', async () => {
    const author = await insertUser(getTestDb());
    const { id: roomId } = await insertRoom(getTestDb(), { members: [author.id] });
    const message = await insertRoomMessageRow(getTestDb(), { roomId, senderId: author.id });
    const payload = hold('room_message', message.id);

    expect((await run(payload)).outcome).toBe('completed');

    const [action] = await holdActions();
    const entry = {
      kind: 'room_message_removed',
      targetId: message.id,
      adminActionId: action?.id,
      reason: null,
    };
    expect(await replayJobs()).toEqual(expect.arrayContaining([entry]));

    // The backup from before the hold holds the message as everybody saw it.
    await getTestDb()
      .update(roomMessages)
      .set({ deletedAt: null, removedBy: null })
      .where(eq(roomMessages.id, message.id));
    const outcome = await getTestDb().transaction((tx) =>
      applyRoomEntry(
        tx,
        { ...entry, at: NOW.toISOString() } as unknown as ModerationReplayEntry,
        null,
        NOW,
      ),
    );
    expect(outcome).toBe('applied');
    const [back] = await getTestDb()
      .select()
      .from(roomMessages)
      .where(eq(roomMessages.id, message.id));
    expect(back).toMatchObject({ removedBy: 'platform', deletedAt: NOW });
  });

  it("a hold on a message removes it through removeMessage and clears the conversation's preview when it was the last message", async () => {
    const people = await correspondents();
    const older = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.other,
    });
    const last = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.sender.id,
    });
    expect(await storedPreview(people.conversationId)).not.toBeNull();
    const payload = hold('message', last.id, { reason: 'preservation_request' });

    const result = await run(payload);

    expect(result.outcome, String(result.error)).toBe('completed');
    const stored = await storedMessage(last.id);
    expect(stored?.deleted_at).not.toBeNull();
    // Removal keeps the stored text until rule N28; only the masked reads lose it.
    expect(stored?.body).toBe(last.body);
    expect(await storedPreview(people.conversationId)).toBeNull();
    expect((await storedMessage(older.id))?.deleted_at).toBeNull();
    const row = await holdRow(payload.holdId);
    expect(row?.targetType).toBe('message');
    expect(row?.targetId).toBe(last.id);
    expect(row?.userId).toBe(people.sender.id);
    expect(await holdActions()).toEqual([
      {
        id: expect.any(String),
        adminId: payload.adminId,
        target: { type: 'message', id: last.id, hold_id: payload.holdId },
      },
    ]);

    // A hold on an older message leaves the preview of the last one.
    const keeps = await correspondents();
    const earlier = await insertMessage(getTestDb(), {
      conversationId: keeps.conversationId,
      senderId: keeps.sender.id,
    });
    await insertMessage(getTestDb(), {
      conversationId: keeps.conversationId,
      senderId: keeps.other,
    });
    const preview = await storedPreview(keeps.conversationId);
    expect(preview).not.toBeNull();
    expect((await run(hold('message', earlier.id))).outcome).toBe('completed');
    expect((await storedMessage(earlier.id))?.deleted_at).not.toBeNull();
    expect(await storedPreview(keeps.conversationId)).toBe(preview);
  });

  it('the message photo and its original move to legal and leave media', async () => {
    const people = await correspondents();
    const photo = await photoMessage(people.conversationId, people.sender.id, 'sent');
    const keys = [photo.mediaKey, photo.thumbKey, photo.originalKey];
    const before = new Map<string, string | null>();
    for (const key of keys) {
      before.set(key, await bytesOf('media', key));
      expect(before.get(key), key).not.toBeNull();
    }
    const payload = hold('message', photo.id);

    const result = await run(payload);

    expect(result.outcome, String(result.error)).toBe('completed');
    const heldKeys = keys.map((key) => `holds/${payload.holdId}/${key}`).sort();
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(heldKeys);
    for (const key of keys) {
      expect(await bytesOf('legal', `holds/${payload.holdId}/${key}`), key).toBe(before.get(key));
      expect(await bytesOf('media', key), key).toBeNull();
    }
    const [upload] = await getTestDb()
      .select({ deletedAt: uploads.objectDeletedAt })
      .from(uploads)
      .where(eq(uploads.id, photo.uploadId));
    expect(upload?.deletedAt).toEqual(NOW);
    const row = await holdRow(payload.holdId);
    expect(row?.objectKeys).toEqual(heldKeys);
    expect(
      ((row?.userSnapshot?.['uploads'] ?? []) as { id: string }[]).map((item) => item.id),
    ).toEqual([photo.uploadId]);
    const done = result.logs.filter((line) => line.parsed.event === 'legal.hold.done');
    expect(done.map((line) => line.parsed['objectCount'])).toEqual([3]);
    // No line names a key.
    for (const key of keys) {
      expect(
        result.logs.some((line) => line.raw.includes(key)),
        key,
      ).toBe(false);
    }
  });

  it('the snapshot holds the message text', async () => {
    const people = await correspondents();
    const message = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.sender.id,
      body: `Fixture held message ${marker()}`,
    });
    const payload = hold('message', message.id);

    const result = await run(payload);

    expect(result.outcome, String(result.error)).toBe('completed');
    const snapshot = (await holdRow(payload.holdId))?.userSnapshot ?? {};
    expect(Object.keys(snapshot).sort()).toEqual(['content', 'identities', 'uploads', 'user']);
    expect(snapshot['content']).toEqual({ body: message.body });
    expect(snapshot['user']).toEqual({
      id: people.sender.id,
      handle: people.sender.handle,
      email: people.sender.email,
      created_at: people.sender.createdAt.toISOString(),
    });
    // The text is in the snapshot and in no log line, audit row or queued job.
    const text = message.body ?? '';
    expect(text.length).toBeGreaterThan(0);
    expect(result.logs.some((line) => line.raw.includes(text))).toBe(false);
    expect(captureLogs().lines.some((line) => line.raw.includes(text))).toBe(false);
    expect(JSON.stringify(await holdActions())).not.toContain(text);
    expect(JSON.stringify(await replayJobs())).not.toContain(text);
    expect(JSON.stringify((await peekQueue('notify.event')).map((job) => job.data))).not.toContain(
      text,
    );
  });

  it('a hold on a blocked photo copies the original and skips keys that were never written', async () => {
    const people = await correspondents();
    const photo = await photoMessage(people.conversationId, people.sender.id, 'blocked');
    // The derivatives were never written.
    expect(await bytesOf('media', photo.mediaKey)).toBeNull();
    const original = await bytesOf('media', photo.originalKey);
    expect(original).not.toBeNull();
    const payload = hold('message', photo.id);

    const result = await run(payload);

    expect(result.outcome, String(result.error)).toBe('completed');
    const heldOriginal = `holds/${payload.holdId}/${photo.originalKey}`;
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual([heldOriginal]);
    expect(await bytesOf('legal', heldOriginal)).toBe(original);
    expect(await bytesOf('media', photo.originalKey)).toBeNull();
    expect((await holdRow(payload.holdId))?.objectKeys).toEqual([heldOriginal]);
    expect(result.logs.some((line) => line.parsed.event === 'legal.hold.object_missing')).toBe(
      false,
    );
    expect((await storedMessage(photo.id))?.deleted_at).not.toBeNull();
  });

  it('the sender is suspended with no notice and every partner gets unread', async () => {
    const people = await correspondents();
    const message = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.sender.id,
    });
    const events = await liveEvents();
    const payload = hold('message', message.id, { reason: 'preservation_request' });

    expect((await run(payload)).outcome).toBe('completed');

    const user = await userRow(people.sender.id);
    expect(user?.status).toBe('suspended');
    expect(user?.suspendedReason).toBe('legal');
    expect(user?.suspendedAt).toEqual(NOW);
    // No notice of any kind reaches the account.
    expect(await peekQueue('notify.event')).toEqual([]);
    const actionId = (await holdActions())[0]?.id ?? '';
    expect((await replayJobs()).sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: 'message_removed', targetId: message.id, adminActionId: actionId, reason: null },
      {
        kind: 'user_suspended',
        targetId: people.sender.id,
        adminActionId: actionId,
        reason: 'legal',
      },
    ]);
    const unread = (await events.read()).filter((event) => event.t === 'unread');
    expect(unread.map((event) => event.u).sort()).toEqual([people.other, people.third].sort());
  });

  it('the E-06 frames reach the sender and, for a delivered message, the other member', async () => {
    const people = await correspondents();
    const delivered = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.sender.id,
    });
    const blocked = await insertMessage(getTestDb(), {
      conversationId: people.thirdConversationId,
      senderId: people.sender.id,
      photo: true,
      status: 'blocked',
    });
    const events = await liveEvents();

    expect((await run(hold('message', delivered.id))).outcome).toBe('completed');
    expect((await run(hold('message', blocked.id))).outcome).toBe('completed');

    const frames = (await events.read()).filter((event) => event.t === 'message');
    expect(frames).toEqual([
      { u: people.sender.id, t: 'message', c: people.conversationId, m: delivered.id },
      { u: people.other, t: 'message', c: people.conversationId, m: delivered.id },
      { u: people.sender.id, t: 'message', c: people.thirdConversationId, m: blocked.id },
    ]);
  });

  it('a retry after the removal finishes with the body in the snapshot', async () => {
    const people = await correspondents();
    const message = await insertMessage(getTestDb(), {
      conversationId: people.conversationId,
      senderId: people.sender.id,
      body: `Fixture retried message ${marker()}`,
    });
    // An earlier attempt removed the message and stopped before the hold row.
    await getTestDb().transaction((tx) => removeMessage(tx, message.id));
    const removedAt = (await storedMessage(message.id))?.deleted_at;
    expect(removedAt).not.toBeNull();
    const events = await liveEvents();
    const payload = hold('message', message.id);

    expect((await run(payload)).outcome).toBe('completed');

    expect(((await holdRow(payload.holdId))?.userSnapshot ?? {})['content']).toEqual({
      body: message.body,
    });
    expect((await storedMessage(message.id))?.deleted_at).toBe(removedAt);
    // The removal already happened: no frame is sent again.
    expect((await events.read()).filter((event) => event.t === 'message')).toEqual([]);
  });

  it("a hold on a post also tells the author's conversation partners", async () => {
    const people = await correspondents();
    const post = await photoPost(people.sender.id, 1);
    const events = await liveEvents();

    expect((await run(hold('post', post.postId))).outcome).toBe('completed');

    expect((await userRow(people.sender.id))?.status).toBe('suspended');
    const unread = (await events.read()).filter((event) => event.t === 'unread');
    expect(unread.map((event) => event.u).sort()).toEqual([people.other, people.third].sort());

    // An account already suspended is not suspended again, and its partners are not told again.
    const again = await liveEvents();
    expect((await run(hold('user', people.sender.id))).outcome).toBe('completed');
    expect((await again.read()).filter((event) => event.t === 'unread')).toEqual([]);
  });

  it('is idempotent', async () => {
    const author = await insertUser(getTestDb());
    const post = await photoPost(author.id, 1);
    const payload = hold('post', post.postId);
    expect((await run(payload)).outcome).toBe('completed');
    const held = await listTestKeys('legal', `holds/${payload.holdId}/`);
    const row = await holdRow(payload.holdId);
    expect((await run(payload)).outcome).toBe('completed');
    expect(await listTestKeys('legal', `holds/${payload.holdId}/`)).toEqual(held);
    expect(await holdRow(payload.holdId)).toEqual(row);
    expect((await userRow(author.id))?.suspendedAt).toEqual(NOW);
  });
});

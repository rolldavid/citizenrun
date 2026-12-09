import { adminActions, legalHolds, posts, uploads, users, comments } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertComment,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUpload,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys } from '../../lib/bucket-ops.ts';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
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
): Promise<{ postId: string; caption: string; items: Item[] }> {
  const db = getTestDb();
  const post = await insertPost(db, { authorId, status: 'live' });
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
    });
    items.push({
      mediaId: media.id,
      uploadId: upload.id,
      keys: [media.objectKey, media.thumbKey ?? '', upload.key],
      originalKey: upload.key,
    });
  }
  return { postId: post.id, caption: post.caption ?? '', items };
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
    expect(snapshot['content']).toEqual({ caption: post.caption });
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
    const payload = hold('user', user.id, { reason: 'preservation_request' });

    expect((await run(payload)).outcome).toBe('completed');
    const copied = [live.small, live.large, waiting.small, waiting.large, pending.key];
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
    expect(snapshot['content']).toEqual({ bio: `Fixture bio ${marker()}` });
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
    expect((await replayJobs()).map((job) => [job.kind, job.targetId]).sort()).toEqual([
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
    expect((await replayJobs()).map((job) => [job.kind, job.targetId]).sort()).toEqual([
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

  it('a message hold is a permanent failure until the messages exist', async () => {
    const payload = hold('message', newId());
    const result = await run(payload);
    expect(result.outcome).toBe('permanent');
    expect(await holdRow(payload.holdId)).toBeUndefined();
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

import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { legalHolds, lockRoom, posts, roomMessages, users } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  getTestObject,
  insertComment,
  insertPost,
  insertPostMedia,
  insertRoom,
  insertRoomMessageRow,
  insertUpload,
  insertUser,
  listTestKeys,
  noJobs,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JobContext } from '../../context.ts';
import { solidJpeg } from '../../lib/media/images.fixtures.ts';
import type { Bucket } from '../../lib/storage.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { runJob } from '../../testing/job.ts';
import type { JobDefinition } from '../types.ts';
import {
  HoldCopyMismatchError,
  collectHoldObjects,
  copyAndVerify,
  holdPrefix,
  recordHold,
  removeHeldRoomMessage,
  removeHoldTarget,
} from './hold-steps.ts';

// The step functions of J-legal.hold, each run inside a fixture definition on the hold's queue so
// they get a job context with the test buckets.

const NOW = new Date('2027-03-05T09:10:00.000Z');

beforeEach(async () => {
  await resetStorage();
});

function payload(): JobPayload<'legal.hold'> {
  return {
    holdId: newId(),
    reason: 'preservation_request',
    targetType: 'post',
    targetId: newId(),
    adminId: newId(),
  };
}

/** Runs `step` with a job context, as the hold's handler would. */
async function withContext<T>(
  step: (ctx: JobContext) => Promise<T>,
  legal?: Bucket,
): Promise<{ outcome: string; error: unknown; value: T | null }> {
  let value: T | null = null;
  const definition: JobDefinition<'legal.hold'> = {
    name: 'legal.hold',
    queue: QUEUE_OPTIONS['legal.hold'].queue,
    work: QUEUE_OPTIONS['legal.hold'].work,
    async handle(_payload, ctx) {
      value = await step(ctx);
    },
  };
  const result = await runJob(definition, payload(), {
    clock: new FakeClock(NOW),
    ...(legal === undefined ? {} : { legal }),
  });
  return { outcome: result.outcome, error: result.error, value };
}

/** The test `legal` bucket behind a client that writes `bytes` in place of every put's body. */
function tamperedLegal(real: Bucket, bytes: Uint8Array): Bucket {
  const client = new Proxy<S3Client>(real.client, {
    get(target, prop, receiver) {
      if (prop !== 'send') {
        return Reflect.get(target, prop, receiver);
      }
      return (command: unknown, options: unknown): Promise<unknown> => {
        if (command instanceof PutObjectCommand) {
          return target.send(
            new PutObjectCommand({
              ...command.input,
              Body: bytes,
              ContentLength: bytes.byteLength,
            }),
          );
        }
        const send: unknown = Reflect.get(target, 'send');
        if (typeof send !== 'function') {
          throw new TypeError('The client has no send.');
        }
        return Reflect.apply(send, target, [command, options]) as Promise<unknown>; // the client's own send, untouched
      };
    },
  });
  return { client, bucket: real.bucket };
}

async function bytesOf(kind: 'media' | 'legal', key: string): Promise<string | null> {
  const bytes = await getTestObject(kind, key);
  return bytes === null ? null : Buffer.from(bytes).toString('hex');
}

describe('copyAndVerify', () => {
  it('copies, verifies and only then deletes the source', async () => {
    const key = `posts/${newId()}/${newId()}/1080.jpg`;
    const jpeg = await solidJpeg(40, 30);
    await putTestObject('media', key, jpeg, 'image/jpeg');
    const holdId = newId();

    const run = await withContext((ctx) => copyAndVerify(ctx, holdId, key));
    expect(run.outcome, String(run.error)).toBe('completed');
    expect(run.value).toBe('copied');
    expect(await bytesOf('legal', `${holdPrefix(holdId)}${key}`)).toBe(
      Buffer.from(jpeg).toString('hex'),
    );
    expect(await bytesOf('media', key)).toBeNull();
  });

  it('an object held and gone from media is already held', async () => {
    const key = `posts/${newId()}/${newId()}/320.jpg`;
    const holdId = newId();
    await putTestObject(
      'legal',
      `${holdPrefix(holdId)}${key}`,
      await solidJpeg(8, 8),
      'image/jpeg',
    );
    const run = await withContext((ctx) => copyAndVerify(ctx, holdId, key));
    expect(run.value).toBe('already_held');
  });

  it('an object in neither bucket is missing, logged by the hold id only', async () => {
    const key = `incoming/${newId()}/${newId()}.jpg`;
    const holdId = newId();
    const run = await withContext((ctx) => copyAndVerify(ctx, holdId, key));
    expect(run.value).toBe('missing');
    expect(await listTestKeys('legal', holdPrefix(holdId))).toEqual([]);
  });

  it('a copy that reads back other bytes is refused and media keeps the object', async () => {
    const key = `posts/${newId()}/${newId()}/1080.jpg`;
    const jpeg = await solidJpeg(40, 30);
    await putTestObject('media', key, jpeg, 'image/jpeg');
    // The same length, other bytes.
    const flipped = new Uint8Array(jpeg.byteLength).map((_, index) => 255 - (jpeg[index] ?? 0));
    const legal = tamperedLegal(await getTestBucket('legal'), flipped);

    const run = await withContext((ctx) => copyAndVerify(ctx, newId(), key), legal);
    expect(run.outcome).toBe('failed');
    expect(run.error).toBeInstanceOf(HoldCopyMismatchError);
    expect(await bytesOf('media', key)).toBe(Buffer.from(jpeg).toString('hex'));
  });
});

describe('collectHoldObjects and removeHoldTarget', () => {
  it("collects a post's listed objects and the originals not yet deleted", async () => {
    const db = getTestDb();
    const post = await insertPost(db);
    const kept = await insertUpload(db, { userId: post.authorId, purpose: 'post' });
    const gone = await insertUpload(db, {
      userId: post.authorId,
      purpose: 'post',
      objectDeletedAt: NOW,
    });
    const first = await insertPostMedia(db, {
      postId: post.id,
      uploadId: kept.id,
      withObject: true,
    });
    await insertPostMedia(db, { postId: post.id, uploadId: gone.id, withObject: true });
    const run = await withContext((ctx) =>
      collectHoldObjects(ctx.db, ctx.storage.media, { type: 'post', id: post.id }),
    );
    expect(run.value?.uploadIds).toEqual([kept.id]);
    expect(run.value?.keys).toHaveLength(5);
    expect(run.value?.keys).toContain(kept.key);
    expect(run.value?.keys).not.toContain(gone.key);
    expect(run.value?.keys).toContain(first.objectKey);
  });

  it('a comment collects nothing', async () => {
    const comment = await insertComment(getTestDb());
    const run = await withContext((ctx) =>
      collectHoldObjects(ctx.db, ctx.storage.media, { type: 'comment', id: comment.id }),
    );
    expect(run.value).toEqual({ keys: [], uploadIds: [] });
  });

  it('a failed post is left as it is and names its author', async () => {
    const db = getTestDb();
    const post = await insertPost(db, { status: 'failed' });
    const run = await withContext((ctx) =>
      ctx.db.transaction((tx) => removeHoldTarget(tx, { type: 'post', id: post.id }, NOW)),
    );
    expect(run.value).toEqual({
      userId: post.authorId,
      removedPostId: null,
      removedCommentId: null,
      removedMessageId: null,
      removedRoomMessageId: null,
    });
    const [stored] = await db.select().from(posts).where(eq(posts.id, post.id));
    expect(stored?.status).toBe('failed');
  });

  it('a target that no longer exists names no user', async () => {
    const run = await withContext((ctx) =>
      ctx.db.transaction((tx) => removeHoldTarget(tx, { type: 'post', id: newId() }, NOW)),
    );
    expect(run.value).toEqual({
      userId: null,
      removedPostId: null,
      removedCommentId: null,
      removedMessageId: null,
      removedRoomMessageId: null,
    });
  });
});

/** Until a statement of another transaction waits for a lock, or for two seconds. */
async function untilWaiting(): Promise<void> {
  for (let round = 0; round < 200; round += 1) {
    const [row] = await getTestDb().execute<{ waiting: boolean }>(
      sql`select exists (select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock') as waiting`,
      'objects',
    );
    if (row?.waiting === true) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('the order of the locks of a hold', () => {
  it('waits for the account before it takes the room, so whoever writes gets both', async () => {
    const db = getTestDb();
    const { id: userId } = await insertUser(db);
    const { id: roomId } = await insertRoom(db, { members: [userId] });
    const { id } = await insertRoomMessageRow(db, { roomId, senderId: userId });
    const statusOf = async () =>
      (await db.select().from(roomMessages).where(eq(roomMessages.id, id)))[0]?.deletedAt;
    const removals: Promise<unknown>[] = [];
    await db.transaction(async (writer) => {
      await writer.execute(sql`select 1 from users where id = ${userId}::uuid for no key update`);
      removals.push(db.transaction((tx) => removeHeldRoomMessage(tx, id, NOW)));
      await untilWaiting();
      expect(await statusOf()).toBeNull();
      await writer.execute(sql`set local lock_timeout = '500ms'`);
      expect(await lockRoom(writer, roomId)).toBe(true);
    });
    expect(await Promise.all(removals)).toEqual([
      expect.objectContaining({
        removal: expect.objectContaining({ userId, removedRoomMessageId: id }) as object,
      }),
    ]);
    expect(await statusOf()).toEqual(NOW);
  });

  it('a hold is recorded while a message of the account is being stored', async () => {
    const db = getTestDb();
    const { id: userId } = await insertUser(db);
    const hold = payload();
    await db.transaction(async (writer) => {
      // What the row of a new message holds of its author.
      await writer.execute(sql`select 1 from users where id = ${userId}::uuid for key share`);
      const recorded = await db.transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout = '500ms'`);
        return recordHold(tx, noJobs, {
          payload: { ...hold, targetType: 'user', targetId: userId },
          target: { type: 'user', id: userId },
          removal: {
            userId,
            removedPostId: null,
            removedCommentId: null,
            removedMessageId: null,
            removedRoomMessageId: null,
          },
          snapshot: { user: null, identities: [], uploads: [], content: null },
          objectKeys: [],
          days: 365,
          now: NOW,
        });
      });
      expect(recorded).toEqual({ suspendedUserId: userId });
    });
    expect(await db.$count(legalHolds, eq(legalHolds.id, hold.holdId))).toBe(1);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ status: 'suspended', suspendedReason: 'legal' });
  });
});

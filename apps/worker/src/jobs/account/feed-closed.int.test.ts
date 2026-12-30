import {
  comments,
  dataExports,
  feedOpen,
  likes,
  markAccountDeleting,
  notifications,
  postMedia,
  posts,
  users,
} from '@citizenrun/db';
import {
  getTestDb,
  getTestObject,
  insertComment,
  insertDataExport,
  insertLike,
  insertPost,
  insertPostMedia,
  insertRepost,
  insertUser,
  noJobs,
  resetStorage,
} from '@citizenrun/db/testing';
import { ExportFileSchema } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { notifyEvent } from '../notify/event.ts';
import { accountDelete } from './delete.ts';
import { accountExport } from './export.ts';

// Without the feed (D-1176) the rows of posts stay what they were: a person takes theirs out in the
// export and with the account, and what a moderator removes is told and cleaned up.

const DAY_MS = 86_400_000;

function db() {
  return getTestDb();
}

/** A person with a post that has a photo, a repost, a comment and a like, and the one they answered. */
async function history() {
  const person = await insertUser(db());
  const other = await insertUser(db());
  const own = await insertPost(db(), { authorId: person.id, caption: 'Fixture words of a post.' });
  const media = await insertPostMedia(db(), { postId: own.id, withObject: true });
  const theirs = await insertPost(db(), { authorId: other.id });
  const repost = await insertRepost(db(), { authorId: person.id, original: theirs });
  const comment = await insertComment(db(), { postId: theirs.id, authorId: person.id });
  await insertLike(db(), { postId: theirs.id, userId: person.id });
  return { person, other, own, media, theirs, repost, comment };
}

beforeEach(async () => {
  await resetStorage();
});

describe('the rows of posts without the feed', () => {
  it('the export holds the posts, reposts, comments and likes of the person', async () => {
    expect(feedOpen()).toBe(false);
    const { person, own, theirs, repost, comment } = await history();
    const row = await insertDataExport(db(), { userId: person.id, status: 'queued' });
    const result = await runJob(accountExport, { exportId: row.id }, { clock: new FakeClock() });
    expect(result.outcome, String(result.error)).toBe('completed');
    const [stored] = await db().select().from(dataExports).where(eq(dataExports.id, row.id));
    const bytes = await getTestObject('media', stored?.objectKey ?? '');
    const file = ExportFileSchema.parse(JSON.parse(new TextDecoder().decode(bytes ?? undefined)));
    expect(file.posts.map((post) => post.id).sort()).toEqual([own.id, repost.id].sort());
    const post = file.posts.find((item) => item.id === own.id);
    expect(post?.caption).toBe('Fixture words of a post.');
    expect(post?.mediaUrls).toHaveLength(1);
    expect(file.comments.map((item) => item.id)).toEqual([comment.id]);
    expect(file.likes.map((item) => item.postId)).toEqual([theirs.id]);
  });

  it('they go with the account, and nothing of another person does', async () => {
    expect(feedOpen()).toBe(false);
    const { person, other, media, theirs } = await history();
    expect(await getTestObject('media', media.objectKey)).not.toBeNull();
    await db().transaction((tx) => markAccountDeleting(tx, person.id, noJobs));
    const result = await runJob(
      accountDelete,
      { userId: person.id, skipDeferral: false },
      { clock: new FakeClock() },
    );
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(await db().select({ id: users.id }).from(users)).toEqual([{ id: other.id }]);
    const left = await db().select().from(posts);
    expect(left).toMatchObject([
      { id: theirs.id, likeCount: 0, commentCount: 0, repostCount: 0, status: 'live' },
    ]);
    expect(await db().select().from(comments)).toEqual([]);
    expect(await db().select().from(likes)).toEqual([]);
    expect(await db().select().from(postMedia)).toEqual([]);
    expect(await getTestObject('media', media.objectKey)).toBeNull();
  });

  it('a post a moderator removes is told to its author, and its files go after the month', async () => {
    expect(feedOpen()).toBe(false);
    const { person, own, media } = await history();
    const removedAt = new Date();
    // What the admin's removal writes, and the event it queues.
    await db().update(posts).set({ status: 'removed', removedAt }).where(eq(posts.id, own.id));
    const told = await runJob(notifyEvent, {
      event: 'account_notice',
      userId: person.id,
      kind: 'content_removed',
      subjectType: 'post',
      subjectId: own.id,
    });
    expect(told.outcome, String(told.error)).toBe('completed');
    expect(await db().select({ type: notifications.type }).from(notifications)).toEqual([
      { type: 'account_notice' },
    ]);

    const cleanAt = async (days: number): Promise<void> => {
      const clock = new FakeClock(new Date(removedAt.getTime() + days * DAY_MS).toISOString());
      const result = await runJob(cleanupRetention, { scope: 'nightly' }, { clock });
      expect(result.outcome, String(result.error)).toBe('completed');
    };
    await cleanAt(29);
    expect(await getTestObject('media', media.objectKey)).not.toBeNull();
    await cleanAt(31);
    expect(await getTestObject('media', media.objectKey)).toBeNull();
    const [row] = await db().select().from(posts).where(eq(posts.id, own.id));
    expect(row?.status).toBe('removed');
  });
});

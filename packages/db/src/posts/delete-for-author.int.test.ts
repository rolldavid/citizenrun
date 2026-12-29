import { newId } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createEnqueue } from '../queue/enqueue.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { adminActions } from '../schema/moderation.ts';
import { comments, likes, postMedia, postTags, posts } from '../schema/social.ts';
import {
  createTestBoss,
  getTestDb,
  insertComment,
  insertLegalHold,
  insertLike,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRemovalRequest,
  insertReport,
  insertRepost,
  insertUpload,
  insertUser,
} from '../testing/index.ts';
import { deleteForAuthor } from './delete-for-author.ts';
import type { AuthorDeletion, AuthorDeletionTarget } from './delete-for-author.ts';

// The deletion an author asks the support address for: one post or one comment is gone for good, with
// what hung on it, unless it is still needed.

const WORDS = 'Fixture words that must be gone.';
const ADMIN = newId();

let enqueue: Enqueue;

beforeEach(async () => {
  enqueue = createEnqueue(await createTestBoss());
});

function db() {
  return getTestDb();
}

function deleteAs(authorId: string, target: AuthorDeletionTarget): Promise<AuthorDeletion> {
  return db().transaction((tx) =>
    deleteForAuthor(tx, { adminId: ADMIN, authorId, target }, { enqueue }),
  );
}

async function jobs(): Promise<{ name: string; data: unknown }[]> {
  return db().execute<{ name: string; data: unknown }>(
    sql`select name, data from pgboss.job where name in ('uploads.cleanup', 'replay.log') order by name desc`,
    'objects',
  );
}

async function idsOf(table: typeof posts | typeof comments): Promise<string[]> {
  const rows = await db().select({ id: table.id }).from(table);
  return rows.map((row) => row.id).sort();
}

async function countersOf(postId: string) {
  const [row] = await db()
    .select({
      comments: posts.commentCount,
      rankedComments: posts.rankedCommentCount,
      reposts: posts.repostCount,
      rankedReposts: posts.rankedRepostCount,
    })
    .from(posts)
    .where(eq(posts.id, postId));
  return row;
}

describe('deleteForAuthor', () => {
  it('deletes a post with all that hung on it, and leaves ids alone', async () => {
    const author = await insertUser(db());
    const other = await insertPost(db());
    const post = await insertPost(db(), { authorId: author.id, caption: WORDS });
    const upload = await insertUpload(db(), {
      userId: author.id,
      purpose: 'post',
      consumedAt: new Date(),
    });
    await insertPostMedia(db(), { postId: post.id, uploadId: upload.id });
    await insertPostTag(db(), { postId: post.id });
    await insertLike(db(), { postId: post.id });
    const comment = await insertComment(db(), { postId: post.id, body: WORDS });
    await insertComment(db(), { postId: post.id, parentId: comment.id });
    await insertRepost(db(), { original: post });
    // What is decided or over keeps nothing.
    await insertReport(db(), { targetType: 'post', targetId: post.id, status: 'dismissed' });
    await insertLegalHold(db(), { targetType: 'post', targetId: post.id, status: 'destroyed' });

    const result = await deleteAs(author.id, { type: 'post', id: post.id });

    const [action, ...more] = await db().select().from(adminActions);
    expect(more).toEqual([]);
    expect(result).toEqual({ deleted: true, adminActionId: action?.id });
    expect(action).toMatchObject({ adminId: ADMIN, action: 'post.delete' });
    expect(action?.target).toEqual({ type: 'post', id: post.id, reason: 'author_request' });
    expect(await idsOf(posts)).toEqual([other.id]);
    expect(await idsOf(comments)).toEqual([]);
    expect(await db().select().from(postMedia)).toEqual([]);
    expect(await db().select().from(postTags)).toEqual([]);
    expect(await db().select().from(likes)).toEqual([]);
    expect(await jobs()).toEqual([
      {
        name: 'uploads.cleanup',
        data: { scope: 'post', postId: post.id, uploadIds: [upload.id] },
      },
      {
        name: 'replay.log',
        data: {
          kind: 'post_deleted',
          targetId: post.id,
          adminActionId: action?.id,
          reason: null,
        },
      },
    ]);
    // A second request for the same post finds nothing and writes nothing.
    expect(await deleteAs(author.id, { type: 'post', id: post.id })).toEqual({
      deleted: false,
      reason: 'not_found',
    });
    expect(await db().select().from(adminActions)).toHaveLength(1);
  });

  it('takes a live repost out of the counts of its original, and a removed one is out already', async () => {
    const author = await insertUser(db());
    const original = await insertPost(db());
    const repost = await insertRepost(db(), { original, authorId: author.id });
    await insertRepost(db(), { original });
    expect(await countersOf(original.id)).toMatchObject({ reposts: 2, rankedReposts: 2 });
    expect(await deleteAs(author.id, { type: 'post', id: repost.id })).toMatchObject({
      deleted: true,
    });
    expect(await countersOf(original.id)).toMatchObject({ reposts: 1, rankedReposts: 1 });

    const removed = await insertPost(db(), { authorId: author.id, status: 'removed' });
    expect(await deleteAs(author.id, { type: 'post', id: removed.id })).toMatchObject({
      deleted: true,
    });
    expect(await idsOf(posts)).not.toContain(removed.id);
    expect(await countersOf(original.id)).toMatchObject({ reposts: 1, rankedReposts: 1 });
  });

  it('deletes a comment with its replies and lowers the counts by those that were live', async () => {
    const author = await insertUser(db());
    const post = await insertPost(db());
    const kept = await insertComment(db(), { postId: post.id });
    const comment = await insertComment(db(), {
      postId: post.id,
      authorId: author.id,
      body: WORDS,
    });
    const newcomer = await insertUser(db(), { newAccount: true });
    await insertComment(db(), { postId: post.id, parentId: comment.id, authorId: newcomer.id });
    await insertComment(db(), { postId: post.id, parentId: comment.id, status: 'pending' });
    expect(await countersOf(post.id)).toMatchObject({ comments: 3, rankedComments: 2 });

    const result = await deleteAs(author.id, { type: 'comment', id: comment.id });

    const [action] = await db().select().from(adminActions);
    expect(result).toEqual({ deleted: true, adminActionId: action?.id });
    expect(action).toMatchObject({
      action: 'comment.delete',
      target: { type: 'comment', id: comment.id, reason: 'author_request' },
    });
    expect(await idsOf(comments)).toEqual([kept.id]);
    expect(await idsOf(posts)).toEqual([post.id]);
    expect(await countersOf(post.id)).toMatchObject({ comments: 1, rankedComments: 1 });
    expect(await jobs()).toEqual([
      {
        name: 'replay.log',
        data: {
          kind: 'comment_deleted',
          targetId: comment.id,
          adminActionId: action?.id,
          reason: null,
        },
      },
    ]);
  });

  type World = {
    authorId: string;
    postId: string;
    mediaId: string;
    commentId: string;
    commenterId: string;
    replyId: string;
    repostId: string;
  };

  /** A post with a photo, a comment by another person, a reply to it and a repost. */
  async function world(): Promise<World> {
    const author = await insertUser(db());
    const commenter = await insertUser(db());
    const post = await insertPost(db(), { authorId: author.id });
    const media = await insertPostMedia(db(), { postId: post.id });
    const comment = await insertComment(db(), { postId: post.id, authorId: commenter.id });
    const reply = await insertComment(db(), { postId: post.id, parentId: comment.id });
    const repost = await insertRepost(db(), { original: post });
    return {
      authorId: author.id,
      postId: post.id,
      mediaId: media.id,
      commentId: comment.id,
      commenterId: commenter.id,
      replyId: reply.id,
      repostId: repost.id,
    };
  }

  const hold = (targetType: string, targetId: string) =>
    insertLegalHold(db(), { targetType, targetId });
  const report = (targetType: string, targetId: string) =>
    insertReport(db(), { targetType, targetId });
  const request = (targetType: string, targetId: string) =>
    insertRemovalRequest(db(), { kind: 'intimate_image', targetType, targetId });

  type Case = [string, 'post' | 'comment', (w: World) => Promise<unknown>, string, string];
  const NEEDED: Case[] = [
    ['a held post', 'post', (w) => hold('post', w.postId), 'legal_hold', 'itself'],
    [
      'a post with a held photo',
      'post',
      (w) => hold('post_media', w.mediaId),
      'legal_hold',
      'itself',
    ],
    ['a post of a held account', 'post', (w) => hold('user', w.authorId), 'legal_hold', 'itself'],
    [
      'a post whose hold is being made',
      'post',
      (w) =>
        enqueue('legal.hold', {
          holdId: newId(),
          reason: 'preservation_request',
          targetType: 'post',
          targetId: w.postId,
          adminId: ADMIN,
        }),
      'legal_hold',
      'itself',
    ],
    [
      'a post with a held comment',
      'post',
      (w) => hold('comment', w.commentId),
      'legal_hold',
      'attached',
    ],
    ['a reported post', 'post', (w) => report('post', w.postId), 'open_report', 'itself'],
    [
      'a post with a reported reply',
      'post',
      (w) => report('comment', w.replyId),
      'open_report',
      'attached',
    ],
    [
      'a post with a reported repost',
      'post',
      (w) => report('post', w.repostId),
      'open_report',
      'attached',
    ],
    [
      'a post whose photo somebody asked to remove',
      'post',
      (w) => request('post_media', w.mediaId),
      'open_request',
      'itself',
    ],
    ['a held comment', 'comment', (w) => hold('comment', w.commentId), 'legal_hold', 'itself'],
    [
      'a comment of a held account',
      'comment',
      (w) => hold('user', w.commenterId),
      'legal_hold',
      'itself',
    ],
    [
      'a reported comment',
      'comment',
      (w) => report('comment', w.commentId),
      'open_report',
      'itself',
    ],
    [
      'a comment with a reported reply',
      'comment',
      (w) => report('comment', w.replyId),
      'open_report',
      'attached',
    ],
    [
      'a reported post that is held too',
      'post',
      async (w) => {
        await report('post', w.postId);
        await hold('comment', w.replyId);
      },
      'legal_hold',
      'attached',
    ],
  ];

  it.each(NEEDED)('keeps %s, says why and writes nothing', async (_, type, need, reason, of) => {
    const w = await world();
    await need(w);
    const target = { type, id: type === 'post' ? w.postId : w.commentId };
    const author = type === 'post' ? w.authorId : w.commenterId;
    expect(await deleteAs(author, target)).toEqual({ deleted: false, reason, of });
    expect(await idsOf(posts)).toEqual([w.postId, w.repostId].sort());
    expect(await idsOf(comments)).toEqual([w.commentId, w.replyId].sort());
    expect(await db().select().from(adminActions)).toEqual([]);
    expect(await jobs()).toEqual([]);
  });

  it('a hold or a report of the post does not keep a comment on it', async () => {
    const w = await world();
    await hold('post', w.postId);
    await report('post', w.postId);
    expect(await deleteAs(w.commenterId, { type: 'comment', id: w.commentId })).toMatchObject({
      deleted: true,
    });
  });

  it('deletes nothing of somebody else, nor what is not there', async () => {
    const w = await world();
    for (const [authorId, target] of [
      [w.commenterId, { type: 'post', id: w.postId }],
      // The author of the post is not the author of a comment on it.
      [w.authorId, { type: 'comment', id: w.commentId }],
    ] as const) {
      expect(await deleteAs(authorId, target)).toEqual({
        deleted: false,
        reason: 'not_the_author',
      });
    }
    // An id of the other kind is no id.
    for (const target of [
      { type: 'comment', id: w.postId },
      { type: 'post', id: w.commentId },
      { type: 'post', id: newId() },
    ] as const) {
      expect(await deleteAs(w.authorId, target)).toEqual({ deleted: false, reason: 'not_found' });
    }
    expect(await idsOf(posts)).toHaveLength(2);
    expect(await idsOf(comments)).toHaveLength(2);
    expect(await db().select().from(adminActions)).toEqual([]);
  });
});

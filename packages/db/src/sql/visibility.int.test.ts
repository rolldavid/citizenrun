import { and, asc, eq, or } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { users } from '../schema/accounts.ts';
import { blocks, comments, posts } from '../schema/social.ts';
import {
  getTestDb,
  insertBlock,
  insertComment,
  insertPost,
  insertRepost,
  insertUser,
} from '../testing/index.ts';
import type { UserOverrides } from '../testing/index.ts';
import {
  activeUser,
  establishedAuthor,
  ownComment,
  ownPost,
  visibleComment,
  visiblePost,
  visibleTo,
  visibleUser,
} from './visibility.ts';

const p = alias(posts, 'p');
const au = alias(users, 'au');
const c = alias(comments, 'c');
const cu = alias(users, 'cu');
const u = alias(users, 'u');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The ids of the posts the condition admits, joined to their authors as `p` and `au`. */
async function postIds(where: SQL | undefined): Promise<string[]> {
  const rows = await getTestDb()
    .select({ id: p.id })
    .from(p)
    .innerJoin(au, eq(au.id, p.authorId))
    .where(where)
    .orderBy(asc(p.id));
  return rows.map((row) => row.id);
}

/** The ids of the comments the condition admits, joined to their authors as `c` and `cu`. */
async function commentIds(where: SQL | undefined): Promise<string[]> {
  const rows = await getTestDb()
    .select({ id: c.id })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(where)
    .orderBy(asc(c.id));
  return rows.map((row) => row.id);
}

/** The ids of the users the condition admits, as `u`. */
async function userIds(where: SQL | undefined): Promise<string[]> {
  const rows = await getTestDb().select({ id: u.id }).from(u).where(where).orderBy(asc(u.id));
  return rows.map((row) => row.id);
}

const visiblePostsFor = (viewer: string | null): Promise<string[]> =>
  postIds(visiblePost(viewer, p, au));

async function user(overrides: UserOverrides = {}): Promise<string> {
  return (await insertUser(getTestDb(), overrides)).id;
}

async function suspendedUser(): Promise<string> {
  return user({ status: 'suspended', suspendedAt: new Date(), suspendedReason: 'spam' });
}

async function post(authorId: string, state = 'live'): Promise<string> {
  return (await insertPost(getTestDb(), { authorId, status: state })).id;
}

async function block(blockerId: string, blockedId: string): Promise<void> {
  await insertBlock(getTestDb(), { blockerId, blockedId });
}

async function unblock(blockerId: string, blockedId: string): Promise<void> {
  await getTestDb()
    .delete(blocks)
    .where(and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId)));
}

async function setPostStatus(id: string, status: string): Promise<void> {
  await getTestDb().update(posts).set({ status }).where(eq(posts.id, id));
}

async function suspend(id: string): Promise<void> {
  await getTestDb()
    .update(users)
    .set({ status: 'suspended', suspendedAt: new Date(), suspendedReason: 'spam' })
    .where(eq(users.id, id));
}

describe('L-visible-to', () => {
  it('a live post of an active author is visible to others and to a logged-out reader', async () => {
    const author = await user();
    const other = await user();
    const live = await post(author);
    expect(await visiblePostsFor(other)).toEqual([live]);
    expect(await visiblePostsFor(null)).toEqual([live]);
    expect(await visiblePostsFor(author)).toEqual([live]);
  });

  it('processing, held, removed and failed posts are not in visiblePost for anyone, the author included', async () => {
    const author = await user();
    const other = await user();
    for (const status of ['processing', 'held', 'removed', 'failed']) {
      await post(author, status);
    }
    expect(await visiblePostsFor(author)).toEqual([]);
    expect(await visiblePostsFor(other)).toEqual([]);
    expect(await visiblePostsFor(null)).toEqual([]);
  });

  it('ownPost shows the author their processing, held, live and failed posts and never a removed one', async () => {
    const author = await user();
    const other = await user();
    const shown: string[] = [];
    for (const status of ['processing', 'held', 'live', 'failed']) {
      shown.push(await post(author, status));
    }
    await post(author, 'removed');
    expect(await postIds(ownPost(author, p))).toEqual([...shown].sort());
    expect(await postIds(ownPost(other, p))).toEqual([]);
    expect(await postIds(ownPost(null, p))).toEqual([]);
  });

  it('a block hides posts both ways', async () => {
    const a = await user();
    const b = await user();
    const viewerC = await user();
    const ofA = await post(a);
    const ofB = await post(b);
    const both = [ofA, ofB].sort();
    await block(a, b);
    expect(await visiblePostsFor(a)).toEqual([ofA]);
    expect(await visiblePostsFor(b)).toEqual([ofB]);
    expect(await visiblePostsFor(viewerC)).toEqual(both);
    expect(await visiblePostsFor(null)).toEqual(both);
    await unblock(a, b);
    expect(await visiblePostsFor(a)).toEqual(both);
    expect(await visiblePostsFor(b)).toEqual(both);
  });

  it('suspended and deleting authors are hidden', async () => {
    const viewerC = await user();
    await post(await suspendedUser());
    await post(await user({ status: 'deleting' }));
    expect(await visiblePostsFor(viewerC)).toEqual([]);
    expect(await visiblePostsFor(null)).toEqual([]);
  });

  it('a repost needs a visible original', async () => {
    const db = getTestDb();
    const a = await user();
    const b = await user();
    const viewerC = await user();
    const originalAuthor = await user();
    const original = await post(originalAuthor);
    const repost = (await insertRepost(db, { original, authorId: b })).id;
    const reposts = async (viewer: string | null): Promise<string[]> =>
      postIds(and(visiblePost(viewer, p, au), eq(p.id, repost)));

    expect(await reposts(viewerC)).toEqual([repost]);
    expect(await reposts(a)).toEqual([repost]);

    await setPostStatus(original, 'held');
    expect(await reposts(viewerC)).toEqual([]);
    await setPostStatus(original, 'removed');
    expect(await reposts(viewerC)).toEqual([]);
    await setPostStatus(original, 'live');
    expect(await reposts(viewerC)).toEqual([repost]);

    await suspend(originalAuthor);
    expect(await reposts(viewerC)).toEqual([]);
    await db.update(users).set({ status: 'active' }).where(eq(users.id, originalAuthor));
    expect(await reposts(viewerC)).toEqual([repost]);

    await block(a, originalAuthor);
    expect(await reposts(a)).toEqual([]);
    expect(await reposts(viewerC)).toEqual([repost]);
    await unblock(a, originalAuthor);
    await block(originalAuthor, a);
    expect(await reposts(a)).toEqual([]);
    expect(await reposts(viewerC)).toEqual([repost]);
    await unblock(originalAuthor, a);
    expect(await reposts(a)).toEqual([repost]);

    await block(a, b);
    expect(await reposts(a)).toEqual([]);
    expect(await reposts(viewerC)).toEqual([repost]);
  });

  it('comments follow the same rule', async () => {
    const db = getTestDb();
    const a = await user();
    const b = await user();
    const viewerC = await user();
    const onPost = await post(await user());
    const comment = async (authorId: string, state = 'live'): Promise<string> =>
      (await insertComment(db, { postId: onPost, authorId, status: state })).id;
    const visibleFor = (viewer: string | null): Promise<string[]> =>
      commentIds(visibleComment(viewer, c, cu));

    const ofA = await comment(a);
    expect(await visibleFor(viewerC)).toEqual([ofA]);
    expect(await visibleFor(null)).toEqual([ofA]);

    const pending = await comment(a, 'pending');
    const held = await comment(a, 'held');
    await comment(a, 'removed');
    expect(await visibleFor(viewerC)).toEqual([ofA]);
    expect(await commentIds(ownComment(a, c))).toEqual([ofA, pending, held].sort());
    expect(await commentIds(ownComment(viewerC, c))).toEqual([]);
    expect(await commentIds(ownComment(null, c))).toEqual([]);

    const ofB = await comment(b);
    await block(b, a);
    expect(await visibleFor(a)).toEqual([ofA]);
    expect(await visibleFor(b)).toEqual([ofB]);
    expect(await visibleFor(viewerC)).toEqual([ofA, ofB].sort());

    await suspend(b);
    expect(await visibleFor(viewerC)).toEqual([ofA]);
    expect(await visibleFor(null)).toEqual([ofA]);
  });

  it('users follow the same rule', async () => {
    const a = await user();
    const b = await user();
    const viewerC = await user();
    const suspended = await suspendedUser();
    const deleting = await user({ status: 'deleting' });
    const active = [a, b, viewerC].sort();

    expect(await userIds(visibleUser(viewerC, u))).toEqual(active);
    expect(await userIds(visibleUser(null, u))).toEqual(active);
    await block(a, b);
    expect(await userIds(visibleUser(a, u))).toEqual([a, viewerC].sort());
    expect(await userIds(visibleUser(b, u))).toEqual([b, viewerC].sort());
    expect(await userIds(visibleUser(viewerC, u))).toEqual(active);

    expect(await userIds(activeUser(u))).toEqual(active);
    const notActive = await userIds(or(eq(u.id, suspended), eq(u.id, deleting)));
    expect(notActive).toEqual([suspended, deleting].sort());
    expect(await userIds(and(activeUser(u), or(eq(u.id, suspended), eq(u.id, deleting))))).toEqual(
      [],
    );
  });

  it('visibleTo alone tests only blocks', async () => {
    const a = await user();
    const b = await user();
    await block(b, a);
    expect(await userIds(and(visibleTo(a, u.id), eq(u.id, b)))).toEqual([]);
    expect(await userIds(and(visibleTo(null, u.id), eq(u.id, b)))).toEqual([b]);
  });

  it('established authors are a week old', async () => {
    const now = Date.now();
    const week = await user({ createdAt: new Date(now - 7 * DAY_MS - MINUTE_MS) });
    const almost = await user({ createdAt: new Date(now - 6 * DAY_MS - 23 * HOUR_MS) });
    expect(await userIds(establishedAuthor(u))).toContain(week);
    expect(await userIds(establishedAuthor(u))).not.toContain(almost);
  });

  it('fragments compose without changing each other', async () => {
    const a = await user();
    const b = await user();
    const heldOfA = await post(a, 'held');
    const liveOfB = await post(b);
    await post(b, 'held');
    expect(await postIds(or(visiblePost(a, p, au), ownPost(a, p)))).toEqual(
      [heldOfA, liveOfB].sort(),
    );

    const newAuthor = await user({ newAccount: true });
    const liveOfNew = await post(newAuthor);
    expect(await visiblePostsFor(null)).toContain(liveOfNew);
    expect(await postIds(and(visiblePost(null, p, au), establishedAuthor(au)))).toEqual([liveOfB]);
  });
});

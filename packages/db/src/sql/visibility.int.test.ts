import { and, asc, eq, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { users } from '../schema/accounts.ts';
import { conversationMembers, conversations } from '../schema/messages.ts';
import { blocks, comments, posts } from '../schema/social.ts';
import {
  getTestDb,
  insertBlock,
  insertComment,
  insertConversation,
  insertOfficeShare,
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
  visibleConversation,
  visiblePost,
  visibleTo,
  visibleUser,
} from './visibility.ts';

const p = alias(posts, 'p');
const au = alias(users, 'au');
const c = alias(comments, 'c');
const cu = alias(users, 'cu');
const u = alias(users, 'u');
const cv = alias(conversations, 'cv');
const cm = alias(conversationMembers, 'cm');
const other = alias(users, 'other');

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

describe('L-visible-to for conversations', () => {
  /** The viewer's conversations: their member row, the conversation and the other member's user row. */
  async function conversationsFor(viewer: string): Promise<string[]> {
    const rows = await getTestDb()
      .select({ id: cv.id })
      .from(cm)
      .innerJoin(cv, eq(cv.id, cm.conversationId))
      .innerJoin(
        other,
        eq(
          other.id,
          sql`case when ${cv.userA} = ${viewer}::uuid then ${cv.userB} else ${cv.userA} end`,
        ),
      )
      .where(and(eq(cm.userId, viewer), visibleConversation(viewer, cv, other)))
      .orderBy(asc(cv.id));
    return rows.map((row) => row.id);
  }

  async function pair(): Promise<{ viewer: string; otherId: string; id: string }> {
    const viewer = await user();
    const otherId = await user();
    const { id } = await insertConversation(getTestDb(), { users: [viewer, otherId] });
    return { viewer, otherId, id };
  }

  async function conversationExists(id: string): Promise<boolean> {
    const rows = await getTestDb()
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.id, id));
    return rows.length === 1;
  }

  it('visibleConversation holds for an active other member and no block', async () => {
    const { viewer, otherId, id } = await pair();
    expect(await conversationsFor(viewer)).toEqual([id]);
    expect(await conversationsFor(otherId)).toEqual([id]);
  });

  it('visibleConversation is false when the viewer blocks the other', async () => {
    const { viewer, otherId, id } = await pair();
    await block(viewer, otherId);
    expect(await conversationsFor(viewer)).toEqual([]);
    expect(await conversationsFor(otherId)).toEqual([]);
    expect(await conversationExists(id)).toBe(true);
  });

  it('visibleConversation is false when the other blocks the viewer', async () => {
    const { viewer, otherId, id } = await pair();
    await block(otherId, viewer);
    expect(await conversationsFor(viewer)).toEqual([]);
    expect(await conversationExists(id)).toBe(true);
  });

  it('visibleConversation is false when the other member is suspended', async () => {
    const { viewer, otherId, id } = await pair();
    await suspend(otherId);
    expect(await conversationsFor(viewer)).toEqual([]);
    expect(await conversationExists(id)).toBe(true);
  });

  it('visibleConversation is false when the other member is deleting', async () => {
    const { viewer, otherId, id } = await pair();
    await getTestDb().update(users).set({ status: 'deleting' }).where(eq(users.id, otherId));
    expect(await conversationsFor(viewer)).toEqual([]);
    expect(await conversationExists(id)).toBe(true);
  });

  it('a block with a third user changes nothing', async () => {
    const { viewer, otherId, id } = await pair();
    const third = await user();
    await block(viewer, third);
    await block(third, otherId);
    expect(await conversationsFor(viewer)).toEqual([id]);
    expect(await conversationsFor(otherId)).toEqual([id]);
  });
});

describe('L-visible-to for reposts and office shares', () => {
  async function repostWorld(): Promise<{
    viewer: string;
    reposter: string;
    originalAuthor: string;
    original: string;
    repost: string;
  }> {
    const viewer = await user();
    const reposter = await user();
    const originalAuthor = await user();
    const original = await post(originalAuthor);
    const repost = (await insertRepost(getTestDb(), { original, authorId: reposter })).id;
    return { viewer, reposter, originalAuthor, original, repost };
  }

  /** Whether the list select with visiblePost returns the post for the viewer. */
  async function listed(viewer: string | null, id: string): Promise<boolean> {
    return (await visiblePostsFor(viewer)).includes(id);
  }

  it('a repost of a live original by active authors is visible', async () => {
    const w = await repostWorld();
    expect(await listed(w.viewer, w.repost)).toBe(true);
  });

  it('a repost whose original is held is hidden', async () => {
    const w = await repostWorld();
    await setPostStatus(w.original, 'held');
    expect(await listed(w.viewer, w.repost)).toBe(false);
  });

  it('a repost whose original is removed is hidden', async () => {
    const w = await repostWorld();
    await setPostStatus(w.original, 'removed');
    expect(await listed(w.viewer, w.repost)).toBe(false);
  });

  it('a repost whose original author is suspended is hidden', async () => {
    const w = await repostWorld();
    await suspend(w.originalAuthor);
    expect(await listed(w.viewer, w.repost)).toBe(false);
  });

  it('a repost is hidden when the viewer blocks the original author', async () => {
    const w = await repostWorld();
    await block(w.viewer, w.originalAuthor);
    expect(await listed(w.viewer, w.repost)).toBe(false);
  });

  it('a repost is hidden when the original author blocks the viewer', async () => {
    const w = await repostWorld();
    await block(w.originalAuthor, w.viewer);
    expect(await listed(w.viewer, w.repost)).toBe(false);
  });

  it('a repost is hidden when the viewer blocks the reposter', async () => {
    const w = await repostWorld();
    await block(w.viewer, w.reposter);
    expect(await listed(w.viewer, w.repost)).toBe(false);
    expect(await listed(w.viewer, w.original)).toBe(true);
  });

  it('a logged-out reader sees a repost of a live original and not one of a held original', async () => {
    const w = await repostWorld();
    const heldOriginal = await post(await user(), 'held');
    const repostOfHeld = (await insertRepost(getTestDb(), { original: heldOriginal })).id;
    expect(await listed(null, w.repost)).toBe(true);
    expect(await listed(null, repostOfHeld)).toBe(false);
  });

  it('an office share by an active author is visible, and hidden when the viewer blocks its author', async () => {
    const viewer = await user();
    const author = await user();
    const share = (await insertOfficeShare(getTestDb(), { authorId: author })).id;
    expect(await listed(viewer, share)).toBe(true);
    await block(viewer, author);
    expect(await listed(viewer, share)).toBe(false);
  });
});

import {
  insertBlock,
  insertLike,
  insertOffice,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertRepost,
  insertUser,
} from '@citizenrun/db/testing';
import { PostViewSchema } from '@citizenrun/shared';
import type { PostView } from '@citizenrun/shared';
import { slideDesign, slideSticker } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { loadPostViews, postViewContextOf } from './post-view.ts';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  // The switches and scope rules are kept for 30 seconds, so no count below holds their reads.
  await postViewContextOf(testApp.deps, testApp.deps.clock.now());
});

async function views(viewerId: string | null, ids: readonly string[]) {
  const { deps } = testApp;
  return loadPostViews(deps.db, viewerId, ids, await postViewContextOf(deps, deps.clock.now()));
}

async function viewOf(viewerId: string | null, id: string): Promise<PostView> {
  const view = (await views(viewerId, [id])).get(id);
  if (view === undefined) {
    throw new Error('The post has no view.');
  }
  // Every view is a valid PostView.
  return PostViewSchema.parse(view);
}

/** Every key of a JSON value, at any depth. */
function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(keysOf);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) => [key, ...keysOf(inner)]);
  }
  return [];
}

/** Every `url` of a JSON value, at any depth. */
function urlsOf(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(urlsOf);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) =>
      key === 'url' && typeof inner === 'string' ? [inner] : urlsOf(inner),
    );
  }
  return [];
}

/** A live post by a fresh author with one finished photo and one office tag. */
async function richPost() {
  const db = testApp.deps.db;
  const post = await insertPost(db);
  await insertPostMedia(db, { postId: post.id });
  await insertPostTag(db, { postId: post.id });
  return post;
}

describe('loadPostViews', () => {
  it('an empty list runs no statement', async () => {
    testApp.resetStatementCount();
    expect((await views(null, [])).size).toBe(0);
    expect(testApp.statementCount()).toBe(0);
  });

  it('builds a post with finished media only', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const post = await insertPost(db);
    const first = await insertPostMedia(db, { postId: post.id });
    await insertPostMedia(db, { postId: post.id, unfinished: true });
    const third = await insertPostMedia(db, { postId: post.id, kind: 'video' });
    const view = await viewOf(viewer.id, post.id);
    expect(view).toMatchObject({
      id: post.id,
      kind: 'post',
      caption: post.caption,
      mediaCount: 3,
      status: 'live',
      counts: { likes: 0, comments: 0, reposts: 0 },
      createdAt: post.createdAt.toISOString(),
      repostOf: null,
      sharedOffice: null,
      viewer: { liked: false, reposted: false, isAuthor: false },
    });
    expect(view.author.id).toBe(post.authorId);
    expect(view.media.map((item) => item.id)).toEqual([first.id, third.id]);
    expect(view.media[0]?.display).toMatchObject({ kind: 'image', key: first.objectKey });
    expect(view.media[1]?.display).toMatchObject({
      kind: 'video',
      key: third.objectKey,
      poster: { key: third.posterKey },
      durationMs: third.durationMs,
    });
    // The author sees their own flag.
    expect((await viewOf(post.authorId, post.id)).viewer.isAuthor).toBe(true);
  });

  it('a slide carries its words and never its design', async () => {
    const db = testApp.deps.db;
    const post = await insertPost(db);
    await insertPostMedia(db, { postId: post.id, slide: slideDesign('Vote\non Tuesday') });
    await insertPostMedia(db, { postId: post.id });
    // Drawn first and standing lowest: a description is read from top to bottom.
    const design = slideDesign('Words', { box: { y: 0.4 } });
    design.boxes.unshift(slideSticker('My town', { y: 0.8 }), slideSticker('Hello', { y: 0.1 }));
    await insertPostMedia(db, { postId: post.id, slide: design });
    const view = await viewOf(null, post.id);
    expect(view.media.map((item) => item.description)).toEqual([
      'Vote\non Tuesday',
      null,
      'Hello\nWords\nMy town',
    ]);
    expect(JSON.stringify(view)).not.toContain('jakarta-bold');
    expect(JSON.stringify(view)).not.toContain('my-town');
  });

  it('tags drop retired, merged and invisible targets', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const post = await insertPost(db);
    const office = await insertOffice(db);
    const retiredOffice = await insertOffice(db, { retiredAt: new Date('2027-01-01T00:00:00Z') });
    const person = await insertPerson(db);
    const mergedPerson = await insertPerson(db, { mergedInto: person.id });
    const rosterOnly = await insertPerson(db, { rosterOnly: true });
    const user = await insertUser(db);
    const suspended = await insertUser(db, {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
    });
    const blocker = await insertUser(db);
    await insertBlock(db, { blockerId: blocker.id, blockedId: viewer.id });
    const targets = [
      ['office', office.id],
      ['office', retiredOffice.id],
      ['person', person.id],
      ['person', mergedPerson.id],
      ['person', rosterOnly.id],
      ['user', user.id],
      ['user', suspended.id],
      ['user', blocker.id],
    ] as const;
    for (const [targetType, targetId] of targets) {
      await insertPostTag(db, { postId: post.id, targetType, targetId });
    }
    const view = await viewOf(viewer.id, post.id);
    expect(view.tags).toHaveLength(3);
    expect(view.tags).toEqual(
      expect.arrayContaining([
        {
          targetType: 'office',
          id: office.id,
          label: office.title,
          slug: office.slug,
          handle: null,
        },
        {
          targetType: 'person',
          id: person.id,
          label: person.name,
          slug: person.slug,
          handle: null,
        },
        { targetType: 'user', id: user.id, label: user.handle, slug: null, handle: user.handle },
      ]),
    );
    // Logged out, the block no longer hides the blocker's tag.
    const loggedOut = await viewOf(null, post.id);
    expect(loggedOut.tags.map((tag) => tag.id)).toEqual(
      expect.arrayContaining([office.id, person.id, user.id, blocker.id]),
    );
    expect(loggedOut.tags).toHaveLength(4);
  });

  it('a repost reads counts and liked from the original', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const original = await insertPost(db);
    await insertPostMedia(db, { postId: original.id });
    await insertLike(db, { userId: viewer.id, postId: original.id });
    const repost = await insertRepost(db, { original });
    const view = await viewOf(viewer.id, repost.id);
    expect(view).toMatchObject({
      id: repost.id,
      kind: 'repost',
      media: [],
      tags: [],
      mediaCount: 0,
      counts: { likes: 1, comments: 0, reposts: 1 },
      viewer: { liked: true, reposted: false, isAuthor: false },
    });
    expect(view.author.id).toBe(repost.authorId);
    expect(view.repostOf).toMatchObject({
      id: original.id,
      kind: 'post',
      repostOf: null,
      mediaCount: 1,
      counts: { likes: 1, comments: 0, reposts: 1 },
      viewer: { liked: true, reposted: false, isAuthor: false },
    });
    expect(view.repostOf?.media).toHaveLength(1);
    // The reposter sees the repost as theirs.
    const own = await viewOf(repost.authorId, repost.id);
    expect(own.viewer).toEqual({ liked: false, reposted: true, isAuthor: true });
  });

  it('an office share carries the office card', async () => {
    const db = testApp.deps.db;
    const office = await insertOffice(db);
    const share = await insertPost(db, { sharedOfficeId: office.id });
    const view = await viewOf(null, share.id);
    expect(view).toMatchObject({ id: share.id, kind: 'office_share', media: [], tags: [] });
    expect(view.sharedOffice?.id).toBe(office.id);
    expect(view.repostOf).toBeNull();
  });

  it('viewer flags are false logged out', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const post = await richPost();
    await insertLike(db, { userId: viewer.id, postId: post.id });
    testApp.resetStatementCount();
    await views(viewer.id, [post.id]);
    const signedIn = testApp.statementCount();
    expect((await viewOf(viewer.id, post.id)).viewer.liked).toBe(true);
    testApp.resetStatementCount();
    const loggedOut = (await views(null, [post.id])).get(post.id);
    expect(testApp.statementCount()).toBe(signedIn - 1);
    expect(loggedOut?.viewer).toEqual({ liked: false, reposted: false, isAuthor: false });
    expect(loggedOut?.author.viewer.following).toBe(false);
  });

  it('no query per item', async () => {
    const db = testApp.deps.db;
    const viewer = await insertUser(db);
    const posts = [];
    for (let index = 0; index < 20; index += 1) {
      const post = await richPost();
      await insertLike(db, { userId: viewer.id, postId: post.id });
      posts.push(post);
    }
    const ids = posts.map((post) => post.id);
    testApp.resetStatementCount();
    const one = await views(viewer.id, ids.slice(0, 1));
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    const twenty = await views(viewer.id, ids);
    expect(testApp.statementCount()).toBe(forOne);
    expect(one.size).toBe(1);
    expect(twenty.size).toBe(20);
  });

  it('no ranked counter is returned', async () => {
    const db = testApp.deps.db;
    const post = await insertPost(db, { rankedLikeCount: 4, likeCount: 4 });
    const repost = await insertRepost(db, { original: post });
    const all = await views(null, [post.id, repost.id]);
    const keys = keysOf(JSON.parse(JSON.stringify([...all.values()])));
    expect(keys).toContain('counts');
    expect(keys.filter((key) => key.startsWith('ranked'))).toEqual([]);
  });

  it('no URL holds incoming/', async () => {
    const db = testApp.deps.db;
    const post = await insertPost(db);
    await insertPostMedia(db, { postId: post.id });
    await insertPostMedia(db, { postId: post.id, kind: 'video' });
    const repost = await insertRepost(db, { original: post });
    const all = await views(null, [post.id, repost.id]);
    const urls = urlsOf([...all.values()]);
    // Two media rows with their thumbnails and the video's poster, in the post and in the repost.
    expect(urls.length).toBeGreaterThanOrEqual(10);
    for (const url of urls) {
      expect(url).not.toContain('incoming/');
    }
  });

  it('an id with no row is left out', async () => {
    const post = await insertPost(testApp.deps.db);
    const missing = '0195d2c4-0000-7000-8000-0000000000ff';
    const all = await views(null, [post.id, missing]);
    expect([...all.keys()]).toEqual([post.id]);
  });
});

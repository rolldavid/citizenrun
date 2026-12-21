import type { Page, PostView, SearchResult, UserProfile } from '@citizenrun/shared';
import {
  getGetPostQueryKey,
  getGetUserQueryKey,
  getListCommentsInfiniteQueryKey,
  getListExploreInfiniteQueryKey,
  getListNotificationsInfiniteQueryKey,
  getListUserPostsInfiniteQueryKey,
  getSearchQueryKey,
} from '@citizenrun/shared/api';
import { describe, expect, it } from 'vitest';

import { fixtureOfficeSummary } from './view-models/__fixtures__/civic';
import { fixturePost, fixtureUser, fixtureUserProfile } from './view-models/__fixtures__/social';
import {
  isCacheUnder,
  patchPostLiked,
  patchPostReposted,
  patchUserFollowing,
  POST_CACHE_PREFIXES,
  USER_CACHE_PREFIXES,
} from './social-cache';

const POST = fixturePost();
const OTHER = fixturePost({ id: '01890000-0000-7000-8000-000000000712' });
const REPOST_ID = '01890000-0000-7000-8000-000000000713';

function postsOf(data: unknown): PostView[] {
  return (data as Page<PostView>).items; // the page shape this test cached
}

function repostOf(post: PostView): PostView {
  return fixturePost({
    id: REPOST_ID,
    kind: 'repost',
    caption: null,
    media: [],
    mediaCount: 0,
    author: fixtureUser({ id: '01890000-0000-7000-8000-000000000702', handle: 'test_bell' }),
    counts: post.counts,
    viewer: { ...post.viewer },
    repostOf: { ...post, repostOf: null },
  });
}

describe('patchPostLiked', () => {
  it('likes a post wherever it is cached', () => {
    const page: Page<PostView> = { items: [POST, OTHER, POST], nextCursor: null };
    const patched = postsOf(patchPostLiked(page, POST.id, true));

    expect(patched[0]?.viewer.liked).toBe(true);
    expect(patched[0]?.counts.likes).toBe(13);
    expect(patched[2]?.viewer.liked).toBe(true);
    expect(patched[2]?.counts.likes).toBe(13);
    expect(patched[1]).toBe(OTHER);
    // The input is never changed in place.
    expect(POST.viewer.liked).toBe(false);
    expect(POST.counts.likes).toBe(12);
  });

  it('liking twice changes the count once', () => {
    const once = patchPostLiked(POST, POST.id, true);
    const twice = patchPostLiked(once, POST.id, true);
    expect(twice).toBe(once);
    expect((twice as PostView).counts.likes).toBe(13);
  });

  it('unliking never goes below zero', () => {
    const liked = fixturePost({
      counts: { likes: 0, comments: 0, reposts: 0 },
      viewer: { liked: true, reposted: false, isAuthor: false },
    });
    const patched = patchPostLiked(liked, POST.id, false) as PostView;
    expect(patched.viewer.liked).toBe(false);
    expect(patched.counts.likes).toBe(0);
  });

  it('a repost moves with its original', () => {
    const repost = repostOf(POST);
    const pages = { pages: [{ items: [repost], nextCursor: null }], pageParams: [undefined] };
    const patched = patchPostLiked(pages, POST.id, true) as {
      pages: Page<PostView>[];
    };
    const item = patched.pages[0]?.items[0];
    expect(item?.viewer.liked).toBe(true);
    expect(item?.counts.likes).toBe(13);
    expect(item?.repostOf?.viewer.liked).toBe(true);
    expect(item?.repostOf?.counts.likes).toBe(13);
  });

  it('untouched data keeps its reference', () => {
    const page: Page<PostView> = { items: [OTHER], nextCursor: null };
    expect(patchPostLiked(page, POST.id, true)).toBe(page);
    const liked = fixturePost({ viewer: { liked: true, reposted: false, isAuthor: false } });
    expect(patchPostLiked(liked, POST.id, true)).toBe(liked);
    expect(patchPostLiked(undefined, POST.id, true)).toBeUndefined();
    expect(patchPostLiked('text', POST.id, true)).toBe('text');
  });
});

describe('patchUserFollowing', () => {
  it('follows a user everywhere', () => {
    const profile = fixtureUserProfile();
    const followedProfile = patchUserFollowing(profile, profile.id, true) as UserProfile;
    expect(followedProfile.viewer.following).toBe(true);
    expect(followedProfile.counts.followers).toBe(49);
    expect(followedProfile.counts.following).toBe(31);

    const back = patchUserFollowing(followedProfile, profile.id, false) as UserProfile;
    expect(back.viewer.following).toBe(false);
    expect(back.counts.followers).toBe(48);

    const post = fixturePost();
    const patchedPost = patchUserFollowing(post, post.author.id, true) as PostView;
    expect(patchedPost.author.viewer.following).toBe(true);
    expect(patchedPost.viewer).toBe(post.viewer);

    const result: SearchResult = {
      searchId: null,
      intent: 'name',
      powers: [],
      items: [{ kind: 'user', user: fixtureUser() }],
    };
    const patchedResult = patchUserFollowing(result, post.author.id, true) as SearchResult;
    const first = patchedResult.items[0];
    expect(first?.kind === 'user' ? first.user.viewer.following : null).toBe(true);
    expect(patchedResult.powers).toBe(result.powers);
  });

  it('a summary has no follower count to move', () => {
    const user = fixtureUser();
    const patched = patchUserFollowing(user, user.id, true);
    expect(patched).toEqual({ ...user, viewer: { following: true } });
    expect(patchUserFollowing(patched, user.id, true)).toBe(patched);
  });

  it('an object without a handle is not a user', () => {
    const office = fixtureOfficeSummary();
    expect(patchUserFollowing(office, office.id, true)).toBe(office);
    const list = [office];
    expect(patchUserFollowing(list, office.id, true)).toBe(list);
  });
});

describe('isCacheUnder', () => {
  it('the cache filter matches the generated keys', () => {
    const users = isCacheUnder(USER_CACHE_PREFIXES);
    const posts = isCacheUnder(POST_CACHE_PREFIXES);
    const userKeys = [
      getGetUserQueryKey('test_ames'),
      getListUserPostsInfiniteQueryKey('test_ames'),
      getGetPostQueryKey(POST.id),
      getListCommentsInfiniteQueryKey(POST.id),
      getSearchQueryKey({ q: 'fixture' }),
      getListNotificationsInfiniteQueryKey(),
    ];
    for (const queryKey of userKeys) {
      expect(users({ queryKey }), JSON.stringify(queryKey)).toBe(true);
    }
    const postKeys = [
      getGetPostQueryKey(POST.id),
      getListUserPostsInfiniteQueryKey('test_ames'),
      getListExploreInfiniteQueryKey(),
      getListNotificationsInfiniteQueryKey(),
    ];
    for (const queryKey of postKeys) {
      expect(posts({ queryKey }), JSON.stringify(queryKey)).toBe(true);
    }
    expect(users({ queryKey: ['/v1/me'] })).toBe(false);
    expect(posts({ queryKey: ['/v1/me'] })).toBe(false);
    expect(posts({ queryKey: getSearchQueryKey({ q: 'fixture' }) })).toBe(false);
    expect(users({ queryKey: [42] })).toBe(false);
  });
});

describe('patchPostReposted', () => {
  it('reposts a post wherever it is cached', () => {
    const page: Page<PostView> = { items: [POST, OTHER, POST], nextCursor: null };
    const patched = postsOf(patchPostReposted(page, POST.id, true));

    for (const index of [0, 2]) {
      expect(patched[index]?.viewer.reposted).toBe(true);
      expect(patched[index]?.counts.reposts).toBe(POST.counts.reposts + 1);
      // The like is left as it was.
      expect(patched[index]?.viewer.liked).toBe(POST.viewer.liked);
    }
    expect(patched[1]).toBe(OTHER);
    expect(POST.viewer.reposted).toBe(false);
  });

  it('a repost object of the post gets the same change', () => {
    const repost = repostOf(POST);
    const pages = { pages: [{ items: [repost], nextCursor: null }], pageParams: [undefined] };
    const patched = patchPostReposted(pages, POST.id, true) as { pages: Page<PostView>[] };
    const item = patched.pages[0]?.items[0];
    expect(item?.id).toBe(REPOST_ID);
    expect(item?.viewer.reposted).toBe(true);
    expect(item?.counts.reposts).toBe(POST.counts.reposts + 1);
    expect(item?.repostOf?.viewer.reposted).toBe(true);
    expect(item?.repostOf?.counts.reposts).toBe(POST.counts.reposts + 1);
  });

  it('the count moves only when reposted changes and never below 0', () => {
    const once = patchPostReposted(POST, POST.id, true);
    expect(patchPostReposted(once, POST.id, true)).toBe(once);
    expect((once as PostView).counts.reposts).toBe(POST.counts.reposts + 1);

    const atZero = fixturePost({
      counts: { likes: 0, comments: 0, reposts: 0 },
      viewer: { liked: false, reposted: true, isAuthor: false },
    });
    const undone = patchPostReposted(atZero, POST.id, false) as PostView;
    expect(undone.viewer.reposted).toBe(false);
    expect(undone.counts.reposts).toBe(0);

    const page: Page<PostView> = { items: [OTHER], nextCursor: null };
    expect(patchPostReposted(page, POST.id, true)).toBe(page);
  });
});

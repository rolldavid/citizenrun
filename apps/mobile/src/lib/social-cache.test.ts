import type { PostView, SearchResult, UserProfile } from '@citizenrun/shared';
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
import { isCacheUnder, patchUserFollowing, USER_CACHE_PREFIXES } from './social-cache';

const POST = fixturePost();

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
    const userKeys = [
      getGetUserQueryKey('test_ames'),
      getListUserPostsInfiniteQueryKey('test_ames'),
      getGetPostQueryKey(POST.id),
      getListCommentsInfiniteQueryKey(POST.id),
      getSearchQueryKey({ q: 'fixture' }),
      getListExploreInfiniteQueryKey(),
      getListNotificationsInfiniteQueryKey(),
    ];
    for (const queryKey of userKeys) {
      expect(users({ queryKey }), JSON.stringify(queryKey)).toBe(true);
    }
    expect(users({ queryKey: ['/v1/me'] })).toBe(false);
    expect(users({ queryKey: [42] })).toBe(false);
  });
});

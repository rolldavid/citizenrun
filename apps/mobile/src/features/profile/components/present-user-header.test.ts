import { createI18n } from '@citizenrun/shared';
import type { TFunction, UserProfile } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { userBlocked, userDefault } from '../view-models/user-profile.fixtures';

import { presentUserHeader } from './present-user-header';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const BELL: UserProfile = userDefault.data.profile;

/** A profile with the counts given. */
function counted(counts: UserProfile['counts']): UserProfile {
  return { ...BELL, counts };
}

const NO_LISTS = {
  locale: 'en',
  actions: [],
  notice: null,
  onOpenFollowers: null,
  onOpenFollowing: null,
};

describe('presentUserHeader', () => {
  it('counts are whole sentences', () => {
    const header = presentUserHeader(BELL, t, NO_LISTS);
    expect(header.stats.map((stat) => stat.id)).toEqual(['posts', 'followers', 'following']);
    expect(header.stats.map((stat) => stat.text)).toEqual([
      '18 posts',
      '1,204 followers',
      '87 following',
    ]);
    // The number and its word apart, for the two are drawn in two faces.
    expect(header.stats.map(({ count, word }) => [count, word])).toEqual([
      ['18', 'posts'],
      ['1,204', 'followers'],
      ['87', 'following'],
    ]);
    // One of each reads as one.
    const one = presentUserHeader(counted({ posts: 1, followers: 1, following: 1 }), t, NO_LISTS);
    expect(one.stats.map((stat) => stat.text)).toEqual(['1 post', '1 follower', '1 following']);
    expect(one.stats.map((stat) => stat.word)).toEqual(['post', 'follower', 'following']);
    // None is said as none, never left out.
    const none = presentUserHeader(counted({ posts: 0, followers: 0, following: 0 }), t, NO_LISTS);
    expect(none.stats.map((stat) => stat.text)).toEqual(['0 posts', '0 followers', '0 following']);
  });

  it('the followers and the following open their lists', () => {
    const onOpenFollowers = vi.fn<() => void>();
    const onOpenFollowing = vi.fn<() => void>();
    const header = presentUserHeader(BELL, t, { ...NO_LISTS, onOpenFollowers, onOpenFollowing });
    const [posts, followers, following] = header.stats;
    // The posts are under the header already: their count leads nowhere.
    expect(posts).toEqual({ id: 'posts', count: '18', word: 'posts', text: '18 posts' });
    expect(followers).toEqual({
      id: 'followers',
      count: '1,204',
      word: 'followers',
      text: '1,204 followers',
      onPress: onOpenFollowers,
    });
    expect(following).toEqual({
      id: 'following',
      count: '87',
      word: 'following',
      text: '87 following',
      onPress: onOpenFollowing,
    });
    // A list is a sheet over the profile, never a page of its own.
    expect(header.stats.some((stat) => 'href' in stat)).toBe(false);
    expect(header.statPartTestIDs).toEqual({
      followers: 'profile.followers',
      following: 'profile.following',
    });
  });

  it("a visitor's counts are not links", () => {
    const header = presentUserHeader(BELL, t, NO_LISTS);
    expect(header.stats).toHaveLength(3);
    for (const stat of header.stats) {
      expect(Object.keys(stat).sort()).toEqual(['count', 'id', 'text', 'word']);
    }
  });

  it('the header shows who the account is and what it wrote', () => {
    const header = presentUserHeader(BELL, t, NO_LISTS);
    expect(header.name).toBe('Bell Fixture');
    expect(header.handle).toBe('test_bell');
    expect(header.bio).toBe(BELL.bio);
    expect(header.link).toEqual({ href: BELL.link, domain: BELL.linkDomain });
    expect(header.testID).toBe('profile.header');
    // Nothing a person from public records has, and nothing the account keeps to itself.
    expect(header.tag).toBeNull();
    expect(header.notice).toBeNull();
    // An account with no link shows none.
    const plain = presentUserHeader({ ...BELL, link: null, linkDomain: null }, t, NO_LISTS);
    expect(plain.link).toBeNull();
    // An account with no photo shows its initials.
    expect(presentUserHeader({ ...BELL, avatar: null }, t, NO_LISTS).image).toBeNull();
  });

  it('the blocked header carries only the notice and actions', () => {
    const actions = [] as const;
    const header = presentUserHeader(userBlocked.data.profile, t, {
      locale: 'en',
      actions,
      notice: 'You blocked this account.',
      onOpenFollowers: vi.fn<() => void>(),
      onOpenFollowing: vi.fn<() => void>(),
    });
    expect(header.notice).toBe('You blocked this account.');
    expect(header.actions).toBe(actions);
    // Who it is stays; what it wrote and how many follow it do not.
    expect(header.name).toBe(userBlocked.data.profile.name);
    expect(header.handle).toBe(userBlocked.data.profile.handle);
    expect(header.bio).toBeNull();
    expect(header.link).toBeNull();
    expect(header.stats).toEqual([]);
  });
});

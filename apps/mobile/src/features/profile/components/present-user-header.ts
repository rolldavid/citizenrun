import { formatNumber } from '@citizenrun/shared';
import type { TFunction, UserProfile } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import type { ProfileHeaderProps } from '@/ui/components/profile-header';

/** The ids of the header's parts that a screen names itself. */
export const USER_HEADER_TEST_ID = 'profile.header';
export const STAT_TEST_IDS = {
  followers: 'profile.followers',
  following: 'profile.following',
} as const;

export type UserHeaderInput = {
  /** The language the figures are written in. */
  locale: string;
  /** C-FollowButton or C-Button, in order. */
  actions: readonly ReactElement[];
  /** "You blocked this account.": the header then draws it and the actions alone. */
  notice: string | null;
  /** Opens the followers list; null where the count is plain text. */
  onOpenFollowers: (() => void) | null;
  /** Opens the following list; null where the count is plain text. */
  onOpenFollowing: (() => void) | null;
};

type Stat = ProfileHeaderProps['stats'][number];

/**
 * The three figures of an account: the number, the word it counts and the two as one sentence, a
 * button where there is a list to open.
 */
export function presentUserStats(
  counts: UserProfile['counts'],
  t: TFunction,
  input: Pick<UserHeaderInput, 'locale' | 'onOpenFollowers' | 'onOpenFollowing'>,
): readonly Stat[] {
  const { posts, followers, following } = counts;
  const statOf = (
    id: string,
    value: number,
    word: string,
    text: string,
    onPress: (() => void) | null,
  ): Stat => ({
    id,
    count: formatNumber(value, input.locale),
    word,
    text,
    ...(onPress === null ? {} : { onPress }),
  });
  return [
    statOf(
      'posts',
      posts,
      t('profile:stats.postsWord', { count: posts }),
      t('profile:stats.posts', { count: posts }),
      null,
    ),
    statOf(
      'followers',
      followers,
      t('profile:stats.followersWord', { count: followers }),
      t('profile:stats.followers', { count: followers }),
      input.onOpenFollowers,
    ),
    statOf(
      'following',
      following,
      t('profile:stats.followingWord'),
      t('profile:stats.following', { count: following }),
      input.onOpenFollowing,
    ),
  ];
}

/**
 * C-ProfileHeader's props for an account (SCR-u-handle, SCR-profile): the avatar or the initials,
 * the name, the handle, the bio, the link by its domain, and the three figures. The followers and following counts open their lists where the view-model offers them.
 * With a notice, nothing of the account is handed over but who it is: no bio, no link, no count.
 * Issues and location are never part of it (INV-18).
 */
export function presentUserHeader(
  profile: UserProfile,
  t: TFunction,
  input: UserHeaderInput,
): ProfileHeaderProps {
  const blocked = input.notice !== null;
  const link =
    blocked || profile.link === null || profile.linkDomain === null
      ? null
      : { href: profile.link, domain: profile.linkDomain };
  return {
    image: profile.avatar === null ? null : { key: profile.avatar.key, url: profile.avatar.url },
    name: profile.name,
    handle: profile.handle,
    tag: null,
    bio: blocked ? null : profile.bio,
    link,
    stats: blocked ? [] : presentUserStats(profile.counts, t, input),
    actions: input.actions,
    notice: input.notice,
    statPartTestIDs: STAT_TEST_IDS,
    testID: USER_HEADER_TEST_ID,
  };
}

import type { TFunction, UserProfile } from '@citizenrun/shared';
import type { ReactElement } from 'react';

import type { ProfileHeaderProps } from '@/ui/components/profile-header';

/** The ids of the header's parts that a screen names itself. */
export const USER_HEADER_TEST_ID = 'profile.header';
const STAT_TEST_IDS = { followers: 'profile.followers', following: 'profile.following' } as const;

export type UserHeaderInput = {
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

/** One count as a whole sentence, a button where there is a list to open. */
function statOf(id: string, text: string, onPress: (() => void) | null): Stat {
  return onPress === null ? { id, text } : { id, text, onPress };
}

/**
 * C-ProfileHeader's props for an account (SCR-u-handle, SCR-profile): the avatar or the initials,
 * the name, the handle, the bio, the link by its domain, and the three counts, each a whole
 * sentence. The followers and following counts open their lists where the view-model offers them.
 * With a notice, nothing of the account is handed over but who it is: no bio, no link, no count.
 * Issues and location are never part of it (INV-18).
 */
export function presentUserHeader(
  profile: UserProfile,
  t: TFunction,
  input: UserHeaderInput,
): ProfileHeaderProps {
  const { counts } = profile;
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
    lines: [],
    bio: blocked ? null : profile.bio,
    link,
    photoCredit: null,
    stats: blocked
      ? []
      : [
          statOf('posts', t('profile:stats.posts', { count: counts.posts }), null),
          statOf(
            'followers',
            t('profile:stats.followers', { count: counts.followers }),
            input.onOpenFollowers,
          ),
          statOf(
            'following',
            t('profile:stats.following', { count: counts.following }),
            input.onOpenFollowing,
          ),
        ],
    actions: input.actions,
    notice: input.notice,
    statPartTestIDs: STAT_TEST_IDS,
    testID: USER_HEADER_TEST_ID,
  };
}

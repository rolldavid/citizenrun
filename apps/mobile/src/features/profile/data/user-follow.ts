import type { UserSummary } from '@citizenrun/shared';
import { followUser, unfollowUser } from '@citizenrun/shared/api';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { isCacheUnder, patchUserFollowing, USER_CACHE_PREFIXES } from '@/lib/social-cache';
import { useIsOnline } from '@/lib/view-models/query';

type FollowVars = { userId: string; following: boolean };

const USERS = { predicate: isCacheUnder(USER_CACHE_PREFIXES) };

/** Follow and Unfollow of a user, optimistic: every cached copy of the user changes at once. */
export function useUserFollowToggle(): { toggle: (user: UserSummary) => void; pending: boolean } {
  const online = useIsOnline();
  // E-USR-05 / E-USR-06
  const follow = useOptimisticToggle<FollowVars>({
    mutationFn: ({ userId, following }) => (following ? followUser(userId) : unfollowUser(userId)),
    action: ({ following }) => (following ? 'follow' : 'unfollow'),
    places: ({ userId, following }) => [
      { filters: USERS, patch: (data) => patchUserFollowing(data, userId, following) },
      ...feedCachePlaces({ entity: 'user', id: userId, following }),
    ],
    // An unfollow ends the follow of the person the account owns as well.
    invalidate: () => [USERS, { queryKey: CAMPAIGNS_KEY }],
  });
  return {
    toggle: (user) => {
      if (!online) return;
      follow.toggle({ userId: user.id, following: !user.viewer.following });
    },
    pending: follow.pending,
  };
}

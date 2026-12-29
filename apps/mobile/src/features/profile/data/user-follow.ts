import type { UserSummary } from '@citizenrun/shared';
import { followUser, unfollowUser } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { useOptimisticToggle } from '@/lib/optimistic';
import { isCacheUnder, patchUserFollowing, USER_CACHE_PREFIXES } from '@/lib/social-cache';
import { useIsOnline } from '@/lib/view-models/query';

type FollowVars = { userId: string; following: boolean };

const USERS = { predicate: isCacheUnder(USER_CACHE_PREFIXES) };

/**
 * Follow and Unfollow of a user, optimistic: every cached copy of the user changes at once. Following an
 * account says nothing of a chat: the discussion of a person is joined from the person alone.
 */
export function useUserFollowToggle(): { toggle: (user: UserSummary) => void; pending: boolean } {
  const online = useIsOnline();
  // E-USR-05 / E-USR-06
  const { toggle: change, pending } = useOptimisticToggle<FollowVars>({
    mutationFn: ({ userId, following }) => (following ? followUser(userId) : unfollowUser(userId)),
    action: ({ following }) => (following ? 'follow' : 'unfollow'),
    field: ({ userId }) => `user:${userId}:follow`,
    places: ({ userId, following }) => [
      { filters: USERS, patch: (data) => patchUserFollowing(data, userId, following) },
    ],
    // An unfollow ends the follow of the person the account owns as well.
    invalidate: () => [USERS, { queryKey: CAMPAIGNS_KEY }],
  });
  // The same at every drawing: rows are built with it.
  const toggle = useCallback(
    (user: UserSummary) => {
      if (!online) return;
      change({ userId: user.id, following: !user.viewer.following });
    },
    [online, change],
  );
  return { toggle, pending };
}

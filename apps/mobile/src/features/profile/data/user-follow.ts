import type { UserSummary } from '@citizenrun/shared';
import { followUser, unfollowUser } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { holdSession } from '@/lib/session-generation';
import { isCacheUnder, patchUserFollowing, USER_CACHE_PREFIXES } from '@/lib/social-cache';
import { useIsOnline } from '@/lib/view-models/query';

type FollowVars = {
  userId: string;
  following: boolean;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
};

const USERS = { predicate: isCacheUnder(USER_CACHE_PREFIXES) };

/** Follow and Unfollow of a user, optimistic: every cached copy of the user changes at once. */
export function useUserFollowToggle(): { toggle: (user: UserSummary) => void; pending: boolean } {
  const online = useIsOnline();
  // E-USR-05 / E-USR-06
  const { toggle: change, pending } = useOptimisticToggle<FollowVars>({
    mutationFn: ({ userId, following }) => (following ? followUser(userId) : unfollowUser(userId)),
    action: ({ following }) => (following ? 'follow' : 'unfollow'),
    places: ({ userId, following }) => [
      { filters: USERS, patch: (data) => patchUserFollowing(data, userId, following) },
      ...feedCachePlaces({ entity: 'user', id: userId, following }),
    ],
    // An unfollow ends the follow of the person the account owns as well.
    invalidate: () => [USERS, { queryKey: CAMPAIGNS_KEY }],
    // The answer speaks of a chat for the owner of a candidate page only.
    onSuccess: (response, vars) => {
      if (typeof response !== 'object' || response === null || !('chat' in response)) return;
      reportFollow({
        following: vars.following,
        response,
        isStillHere: vars.isStillHere,
        onUndo: () => {
          change({ ...vars, following: true, isStillHere: holdSession() });
        },
      });
    },
  });
  // The same at every drawing: rows are built with it.
  const toggle = useCallback(
    (user: UserSummary) => {
      if (!online) return;
      change({
        userId: user.id,
        following: !user.viewer.following,
        isStillHere: holdSession(),
      });
    },
    [online, change],
  );
  return { toggle, pending };
}

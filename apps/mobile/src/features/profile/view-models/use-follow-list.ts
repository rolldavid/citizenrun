import type { OfficeSummary } from '@citizenrun/shared';
import { useCallback, useMemo, useState } from 'react';

import { useMe } from '@/features/system';
import type { OfficeEntry } from '@/lib/view-models/common.types';

import { useBookmarkActions } from '../data/bookmark-actions';
import { useFollowerPages, useFollowingPages } from '../data/follow-list-queries';
import { useUserFollowToggle } from '../data/user-follow';

import { buildFollowerEntries, buildFollowingEntries, isCapped } from './follow-list.build';
import { bookmarkEntry } from './own-profile.build';
import type { FollowListEntry, FollowListViewModel } from './user-profile.types';

type Which = FollowListViewModel['which'];

/**
 * The followers and following lists of a user's profile (R-112): nothing is asked until a list is
 * opened, and a visitor with no session gets neither list.
 */
export function useFollowList(input: { handle: string; isSelf: boolean; signedIn: boolean }): {
  followList: FollowListViewModel | null;
  onOpenFollowers: (() => void) | null;
  onOpenFollowing: (() => void) | null;
} {
  const { handle, isSelf, signedIn } = input;
  const viewerId = useMe().me?.id ?? null;
  const [which, setWhich] = useState<Which | null>(null);
  const open = signedIn ? which : null;

  const followers = useFollowerPages(handle, open === 'followers');
  const following = useFollowingPages(handle, open === 'following');
  const { toggle } = useUserFollowToggle();
  const actionsFor = useBookmarkActions();

  const officeEntry = useCallback(
    (office: OfficeSummary): OfficeEntry => bookmarkEntry(office, actionsFor(office)),
    [actionsFor],
  );
  const followerEntries = useMemo<readonly FollowListEntry[]>(
    () => buildFollowerEntries(followers.items, { viewerId, onToggleFollow: toggle }),
    [followers.items, viewerId, toggle],
  );
  const followingEntries = useMemo<readonly FollowListEntry[]>(
    () => buildFollowingEntries(following.items, { viewerId, onToggleFollow: toggle, officeEntry }),
    [following.items, viewerId, toggle, officeEntry],
  );

  const onOpenFollowers = useCallback(() => {
    setWhich('followers');
  }, []);
  const onOpenFollowing = useCallback(() => {
    setWhich('following');
  }, []);
  const onClose = useCallback(() => {
    setWhich(null);
  }, []);

  let followList: FollowListViewModel | null = null;
  if (open !== null) {
    const pages = open === 'followers' ? followers : following;
    const items = open === 'followers' ? followerEntries : followingEntries;
    followList = {
      which: open,
      list: {
        items,
        status: pages.status,
        onEndReached: pages.onEndReached,
        onRetryMore: pages.onRetryMore,
      },
      capped: isCapped({ isSelf, loaded: pages.items.length, nextCursor: pages.nextCursor }),
      onClose,
    };
  }

  return {
    followList,
    onOpenFollowers: signedIn ? onOpenFollowers : null,
    onOpenFollowing: signedIn ? onOpenFollowing : null,
  };
}

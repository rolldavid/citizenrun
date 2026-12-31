import {
  bookmarkOffice,
  followOffice,
  unbookmarkOffice,
  unfollowOffice,
} from '@citizenrun/shared/api';
import { useMemo } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import { holdSession } from '@/lib/session-generation';

import { OFFICE_CACHE_FILTERS, patchOfficeViewer } from './office-cache';

/** The office a follow press names. */
export type FollowTarget = { id: string };

export type OfficeToggles = {
  setFollowing: (office: FollowTarget, following: boolean) => void;
  setBookmarked: (officeId: string, bookmarked: boolean) => void;
};

type FollowVars = {
  id: string;
  following: boolean;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
};
type BookmarkVars = { officeId: string; bookmarked: boolean };

/**
 * Follow and Bookmark of an office, optimistic: every cached copy of the office changes at once. The
 * two are the same at every drawing: a grid builds its tiles with them, and tiles that were new each
 * time would report the one under the pointer again, which draws the page again, without an end.
 */
export function useOfficeToggles(): OfficeToggles {
  // E-OFF-04 / E-OFF-05
  const { toggle: follow } = useOptimisticToggle<FollowVars>({
    mutationFn: ({ id, following }) => (following ? followOffice(id) : unfollowOffice(id)),
    action: ({ following }) => (following ? 'follow' : 'unfollow'),
    field: ({ id }) => `office:${id}:follow`,
    places: ({ id, following }) => [
      {
        filters: OFFICE_CACHE_FILTERS,
        patch: (data) => patchOfficeViewer(data, id, { following }),
      },
    ],
    invalidate: () => [OFFICE_CACHE_FILTERS, { queryKey: CAMPAIGNS_KEY }],
    onSuccess: (response, { id, following, isStillHere }) => {
      reportFollow({
        following,
        response,
        isStillHere,
        onUndo: () => {
          follow({ id, following: true, isStillHere: holdSession() });
        },
      });
    },
  });
  // E-OFF-06 / E-OFF-07
  const { toggle: bookmark } = useOptimisticToggle<BookmarkVars>({
    mutationFn: ({ officeId, bookmarked }) =>
      bookmarked ? bookmarkOffice(officeId) : unbookmarkOffice(officeId),
    action: ({ bookmarked }) => (bookmarked ? 'bookmark' : 'unbookmark'),
    field: ({ officeId }) => `office:${officeId}:bookmark`,
    places: ({ officeId, bookmarked }) => [
      {
        filters: OFFICE_CACHE_FILTERS,
        patch: (data) => patchOfficeViewer(data, officeId, { bookmarked }),
      },
    ],
    invalidate: () => [OFFICE_CACHE_FILTERS],
  });
  return useMemo(
    () => ({
      setFollowing: ({ id }, following) => {
        follow({ id, following, isStillHere: holdSession() });
      },
      setBookmarked: (officeId, bookmarked) => {
        bookmark({ officeId, bookmarked });
      },
    }),
    [follow, bookmark],
  );
}

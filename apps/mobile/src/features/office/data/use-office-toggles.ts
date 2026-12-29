import {
  bookmarkOffice,
  followOffice,
  unbookmarkOffice,
  unfollowOffice,
} from '@citizenrun/shared/api';
import { useMemo } from 'react';

import { requestNudge } from '@/features/nudges';
import { endSeatLine, offerSeat } from '@/features/share';
import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { holdSession } from '@/lib/session-generation';

import { OFFICE_CACHE_FILTERS, patchOfficeViewer } from './office-cache';

/** The office a follow press names: its id for the request, its slug for the nudge's path. */
export type FollowTarget = { id: string; slug: string };

export type OfficeToggles = {
  setFollowing: (office: FollowTarget, following: boolean) => void;
  setBookmarked: (officeId: string, bookmarked: boolean) => void;
};

type FollowVars = {
  id: string;
  slug: string;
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
    places: ({ id, following }) => [
      {
        filters: OFFICE_CACHE_FILTERS,
        patch: (data) => patchOfficeViewer(data, id, { following }),
      },
      ...feedCachePlaces({ entity: 'office', id, following }),
    ],
    invalidate: () => [OFFICE_CACHE_FILTERS, { queryKey: CAMPAIGNS_KEY }],
    // After the server has answered E-OFF-04, never E-OFF-05; the registry keeps the visit's first.
    onSuccess: (response, { id, slug, following, isStillHere }) => {
      reportFollow({
        following,
        response,
        isStillHere,
        onUndo: () => {
          follow({ id, slug, following: true, isStillHere: holdSession() });
        },
      });
      if (!following) {
        endSeatLine();
        return;
      }
      requestNudge('after_follow_office', `/office/${slug}`);
      offerSeat(id);
    },
  });
  // E-OFF-06 / E-OFF-07
  const { toggle: bookmark } = useOptimisticToggle<BookmarkVars>({
    mutationFn: ({ officeId, bookmarked }) =>
      bookmarked ? bookmarkOffice(officeId) : unbookmarkOffice(officeId),
    action: ({ bookmarked }) => (bookmarked ? 'bookmark' : 'unbookmark'),
    places: ({ officeId, bookmarked }) => [
      {
        filters: OFFICE_CACHE_FILTERS,
        patch: (data) => patchOfficeViewer(data, officeId, { bookmarked }),
      },
      ...feedCachePlaces({ entity: 'office', id: officeId, bookmarked }),
    ],
    invalidate: () => [OFFICE_CACHE_FILTERS],
  });
  return useMemo(
    () => ({
      setFollowing: ({ id, slug }, following) => {
        follow({ id, slug, following, isStillHere: holdSession() });
      },
      setBookmarked: (officeId, bookmarked) => {
        bookmark({ officeId, bookmarked });
      },
    }),
    [follow, bookmark],
  );
}

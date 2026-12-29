import type { PersonSummary } from '@citizenrun/shared';
import { followPerson, getGetPersonQueryKey, unfollowPerson } from '@citizenrun/shared/api';
import type { QueryFilters } from '@tanstack/react-query';
import { useCallback } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { holdSession } from '@/lib/session-generation';

import { OFFICE_CACHE_FILTERS, patchOfficePersonFollowing } from './office-cache';

type FollowVars = {
  personId: string;
  slug: string;
  following: boolean;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
};

/** The E-PPL-01 read of this slug alone. */
function personQuery(slug: string): QueryFilters {
  return { queryKey: getGetPersonQueryKey(slug), exact: true };
}

/** A person's detail (E-PPL-01) with the viewer's follow set and the count moved by one, never below 0. */
export function patchPersonDetailFollowing(
  data: unknown,
  personId: string,
  following: boolean,
): unknown {
  if (
    typeof data !== 'object' ||
    data === null ||
    !('id' in data) ||
    data.id !== personId ||
    !('viewer' in data) ||
    typeof data.viewer !== 'object' ||
    data.viewer === null ||
    !('followerCount' in data) ||
    typeof data.followerCount !== 'number'
  ) {
    return data;
  }
  if ('following' in data.viewer && data.viewer.following === following) {
    return data;
  }
  return {
    ...data,
    viewer: { ...data.viewer, following },
    followerCount: Math.max(0, data.followerCount + (following ? 1 : -1)),
  };
}

/** Follow or unfollow any listed person: E-PPL-03 or E-PPL-04 through the one optimistic helper. */
export function usePersonFollowToggle(): (person: PersonSummary) => void {
  const { toggle } = useOptimisticToggle<FollowVars>({
    mutationFn: ({ personId, following }) =>
      following ? followPerson(personId) : unfollowPerson(personId),
    action: ({ following }) => (following ? 'follow' : 'unfollow'),
    places: ({ personId, slug, following }) => [
      {
        filters: personQuery(slug),
        patch: (data) => patchPersonDetailFollowing(data, personId, following),
      },
      // The office page lists the person too: its row shows the follow at once.
      {
        filters: OFFICE_CACHE_FILTERS,
        patch: (data) => patchOfficePersonFollowing(data, personId, following),
      },
      ...feedCachePlaces({ entity: 'person', id: personId, following }),
    ],
    invalidate: ({ slug }) => [personQuery(slug), { queryKey: CAMPAIGNS_KEY }],
    onSuccess: (response, vars) => {
      reportFollow({
        following: vars.following,
        response,
        isStillHere: vars.isStillHere,
        onUndo: () => {
          toggle({ ...vars, following: true, isStillHere: holdSession() });
        },
      });
    },
  });
  return useCallback(
    (person: PersonSummary) => {
      toggle({
        personId: person.id,
        slug: person.slug,
        following: !person.viewer.following,
        isStillHere: holdSession(),
      });
    },
    [toggle],
  );
}

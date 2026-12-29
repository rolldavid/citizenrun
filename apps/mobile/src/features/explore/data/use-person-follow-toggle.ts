import type { PersonDetail, PersonSummary } from '@citizenrun/shared';
import { followPerson, getGetPersonQueryKey, unfollowPerson } from '@citizenrun/shared/api';
import type { QueryFilters } from '@tanstack/react-query';
import { useCallback } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import type { OptimisticToggleOptions } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { holdSession } from '@/lib/session-generation';

type FollowVars = {
  personId: string;
  slug: string;
  following: boolean;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
};

/** The E-PPL-01 read of this slug alone. */
function personDetailQuery(slug: string): QueryFilters {
  return { queryKey: getGetPersonQueryKey(slug), exact: true };
}

/** A cached or answered value that is a person's detail (E-PPL-01's shape). */
function isPersonDetail(data: unknown): data is PersonDetail {
  return (
    typeof data === 'object' &&
    data !== null &&
    'id' in data &&
    'slug' in data &&
    'viewer' in data &&
    'followerCount' in data
  );
}

/** A cached person's detail with the viewer's follow set and the count moved by one, never below 0. */
function patchPersonFollowing(data: unknown, personId: string, following: boolean): unknown {
  if (!isPersonDetail(data) || data.id !== personId || data.viewer.following === following) {
    return data;
  }
  return {
    ...data,
    viewer: { ...data.viewer, following },
    followerCount: Math.max(0, data.followerCount + (following ? 1 : -1)),
  };
}

// The person page's follow (E-PPL-03, E-PPL-04), its places extended by the cached feed and
// suggestions; the helper patches, restores on failure and re-reads the person page on settle.
const FOLLOW: OptimisticToggleOptions<FollowVars> = {
  mutationFn: ({ personId, following }) =>
    following ? followPerson(personId) : unfollowPerson(personId),
  action: ({ following }) => (following ? 'follow' : 'unfollow'),
  places: ({ personId, slug, following }) => [
    {
      filters: personDetailQuery(slug),
      patch: (data) => patchPersonFollowing(data, personId, following),
    },
    ...feedCachePlaces({ entity: 'person', id: personId, following }),
  ],
  invalidate: ({ slug }) => [personDetailQuery(slug), { queryKey: CAMPAIGNS_KEY }],
};

/** Follow or unfollow any listed person: E-PPL-03 or E-PPL-04 through the one optimistic helper. */
export function usePersonFollowToggle(): (person: PersonSummary) => void {
  const { toggle } = useOptimisticToggle<FollowVars>({
    ...FOLLOW,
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

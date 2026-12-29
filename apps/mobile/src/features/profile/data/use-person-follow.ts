import { followPerson, unfollowPerson } from '@citizenrun/shared/api';
import { useCallback } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { reportFollow } from '@/lib/follow-notices';
import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { holdSession } from '@/lib/session-generation';

import { isPersonDetail, personDetailQuery } from './person-cache';

type FollowVars = {
  personId: string;
  slug: string;
  following: boolean;
  /** Whether the session of the press is still the one the app is in. */
  isStillHere: () => boolean;
};

/** The person's detail with the viewer's follow set and the count moved by one, never below 0. */
export function patchPersonFollowing(data: unknown, personId: string, following: boolean): unknown {
  if (!isPersonDetail(data) || data.id !== personId || data.viewer.following === following) {
    return data;
  }
  return {
    ...data,
    viewer: { ...data.viewer, following },
    followerCount: Math.max(0, data.followerCount + (following ? 1 : -1)),
  };
}

/** Follow and Unfollow of a person (E-PPL-03, E-PPL-04), optimistic; nothing while the person is null. */
export function useTogglePersonFollow(
  person: { id: string; slug: string; following: boolean } | null,
): () => void {
  const follow = useOptimisticToggle<FollowVars>({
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
  const { toggle } = follow;
  const id = person?.id ?? null;
  const slug = person?.slug ?? null;
  const following = person?.following ?? false;
  return useCallback(() => {
    if (id === null || slug === null) return;
    toggle({ personId: id, slug, following: !following, isStillHere: holdSession() });
  }, [id, slug, following, toggle]);
}

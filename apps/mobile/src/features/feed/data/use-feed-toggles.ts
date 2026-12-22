import type {
  OfficeSummary,
  PersonDetail,
  PersonSummary,
  PostView,
  UserSummary,
} from '@citizenrun/shared';
import { followPerson, getGetPersonQueryKey, unfollowPerson } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryFilters } from '@tanstack/react-query';

import { useOfficeToggles } from '@/features/office';
import { usePostLikeToggle } from '@/features/post';
import { useUserFollowToggle } from '@/features/profile';
import { useOptimisticToggle } from '@/lib/optimistic';
import type { OptimisticToggleOptions } from '@/lib/optimistic';
import { applyFeedPatch, feedCachePlaces } from '@/lib/optimistic-feed';

export type FeedToggles = {
  toggleOfficeFollow: (office: OfficeSummary) => void; // E-OFF-04, or E-OFF-05 when office.viewer.following
  toggleOfficeBookmark: (office: OfficeSummary) => void; // E-OFF-06, or E-OFF-07 when office.viewer.bookmarked
  toggleLike: (post: PostView) => void; // E-POST-04, or E-POST-05 when post.viewer.liked; the original for a repost
  toggleUserFollow: (user: UserSummary) => void; // E-USR-05, or E-USR-06 when user.viewer.following
  togglePersonFollow: (person: PersonSummary) => void; // E-PPL-03, or E-PPL-04 when person.viewer.following
  markRunning: (officeId: string) => void; // after E-RUN-01 succeeds: applyFeedPatch running true
};

type PersonFollowVars = { personId: string; slug: string; following: boolean };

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

// The person page's follow, its places extended by the cached feed and suggestions: the helper
// patches every copy of the person, restores them on failure, and re-reads only the person page
// (D-179: the feed and the suggestions are never invalidated).
const PERSON_FOLLOW: OptimisticToggleOptions<PersonFollowVars> = {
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
  invalidate: ({ slug }) => [personDetailQuery(slug)],
};

/**
 * The feed's toggles: the pages' own optimistic toggles, whose places include the cached feed and
 * suggestions, so a feed card changes at once and is put back on failure. They report no feed
 * event; Home reports each action with the item's origin.
 */
export function useFeedToggles(): FeedToggles {
  const client = useQueryClient();
  const office = useOfficeToggles();
  const like = usePostLikeToggle();
  const userFollow = useUserFollowToggle();
  const personFollow = useOptimisticToggle<PersonFollowVars>(PERSON_FOLLOW);
  return {
    toggleOfficeFollow: (target) => {
      office.setFollowing(target.id, !target.viewer.following);
    },
    toggleOfficeBookmark: (target) => {
      office.setBookmarked(target.id, !target.viewer.bookmarked);
    },
    toggleLike: (post) => {
      like.toggle(post);
    },
    toggleUserFollow: (user) => {
      userFollow.toggle(user);
    },
    togglePersonFollow: (person) => {
      personFollow.toggle({
        personId: person.id,
        slug: person.slug,
        following: !person.viewer.following,
      });
    },
    markRunning: (officeId) => {
      applyFeedPatch(client, { entity: 'office', id: officeId, running: true });
    },
  };
}

import type { OfficeSummary, PostView, UserSummary } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';

import { useOfficeToggles } from '@/features/office';
import { usePostLikeToggle } from '@/features/post';
import { useUserFollowToggle } from '@/features/profile';
import { applyFeedPatch } from '@/lib/optimistic-feed';

export type FeedToggles = {
  toggleOfficeFollow: (office: OfficeSummary) => void; // E-OFF-04, or E-OFF-05 when office.viewer.following
  toggleOfficeBookmark: (office: OfficeSummary) => void; // E-OFF-06, or E-OFF-07 when office.viewer.bookmarked
  toggleLike: (post: PostView) => void; // E-POST-04, or E-POST-05 when post.viewer.liked; the original for a repost
  toggleUserFollow: (user: UserSummary) => void; // E-USR-05, or E-USR-06 when user.viewer.following
  markRunning: (officeId: string) => void; // after E-RUN-01 succeeds: applyFeedPatch running true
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
    markRunning: (officeId) => {
      applyFeedPatch(client, { entity: 'office', id: officeId, running: true });
    },
  };
}

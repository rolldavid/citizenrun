import type { PostView } from '@citizenrun/shared';
import { likePost, unlikePost } from '@citizenrun/shared/api';

import { useOptimisticToggle } from '@/lib/optimistic';
import { feedCachePlaces } from '@/lib/optimistic-feed';
import { isCacheUnder, patchPostLiked, POST_CACHE_PREFIXES } from '@/lib/social-cache';
import { useIsOnline } from '@/lib/view-models/query';

type LikeVars = { postId: string; liked: boolean };

const POSTS = { predicate: isCacheUnder(POST_CACHE_PREFIXES) };

/** Like and Unlike of a post, optimistic: every cached copy changes at once. A repost's like is its original's. */
export function usePostLikeToggle(): { toggle: (post: PostView) => void; pending: boolean } {
  const online = useIsOnline();
  // E-POST-04 / E-POST-05
  const like = useOptimisticToggle<LikeVars>({
    mutationFn: ({ postId, liked }) => (liked ? likePost(postId) : unlikePost(postId)),
    action: ({ liked }) => (liked ? 'like' : 'unlike'),
    places: ({ postId, liked }) => [
      { filters: POSTS, patch: (data) => patchPostLiked(data, postId, liked) },
      ...feedCachePlaces({ entity: 'post', id: postId, liked, likesDelta: liked ? 1 : -1 }),
    ],
    invalidate: () => [POSTS],
  });
  return {
    toggle: (post) => {
      if (!online) return;
      const effective = post.kind === 'repost' && post.repostOf !== null ? post.repostOf : post;
      like.toggle({ postId: effective.id, liked: !effective.viewer.liked });
    },
    pending: like.pending,
  };
}

import type { QueryFilters } from '@tanstack/react-query';

import type { CachePlace } from './optimistic';
import { feedCachePlaces } from './optimistic-feed';
import { isCacheUnder, patchPostReposted, POST_CACHE_PREFIXES } from './social-cache';

// The repost toggle's cached places (E-POST-07, E-POST-08): the like's places, and the feed through
// its own field, patched in place and never invalidated (D-179).

const POSTS: QueryFilters = { predicate: isCacheUnder(POST_CACHE_PREFIXES) };

/** Every cached place the original with this id sits in, with the viewer's repost set and its count moved. */
export function repostCachePlaces(postId: string, reposted: boolean): readonly CachePlace[] {
  return [
    { filters: POSTS, patch: (data) => patchPostReposted(data, postId, reposted) },
    ...feedCachePlaces({
      entity: 'post',
      id: postId,
      reposted,
      repostsDelta: reposted ? 1 : -1,
    }),
  ];
}

/** What a settled repost or undo reads again: the like's places, never the feed or the suggestions. */
export function repostInvalidations(): readonly QueryFilters[] {
  return [POSTS];
}

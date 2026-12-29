import type { QueryFilters } from '@tanstack/react-query';

import type { CachePlace } from './optimistic';
import { isCacheUnder, patchPostReposted, POST_CACHE_PREFIXES } from './social-cache';

// The repost toggle's cached places (E-POST-07, E-POST-08).

const POSTS: QueryFilters = { predicate: isCacheUnder(POST_CACHE_PREFIXES) };

/** Every cached place the original with this id sits in, with the viewer's repost set and its count moved. */
export function repostCachePlaces(postId: string, reposted: boolean): readonly CachePlace[] {
  return [{ filters: POSTS, patch: (data) => patchPostReposted(data, postId, reposted) }];
}

/** What a settled repost or undo reads again. */
export function repostInvalidations(): readonly QueryFilters[] {
  return [POSTS];
}

import { getListExploreInfiniteQueryKey } from '@citizenrun/shared/api';
import type { Query } from '@tanstack/react-query';

// The cached places a post or a user may sit in, by the path the generated query keys start with.
// A generated infinite key puts a marker before the path; it is read from a key function, never
// written by hand.
const INFINITE_MARKER = getListExploreInfiniteQueryKey()[0];

/** Every cached query that may hold a post: a post, a user's or an office's or a person's posts, Explore, Activity. */
export const POST_CACHE_PREFIXES: readonly string[] = [
  '/v1/posts',
  '/v1/users/',
  '/v1/offices/',
  '/v1/people/',
  '/v1/explore',
  '/v1/notifications',
];

/** Every cached query that may hold a user: profiles and lists, posts, comments, search, Explore, Activity. */
export const USER_CACHE_PREFIXES: readonly string[] = [
  '/v1/users',
  '/v1/posts',
  '/v1/comments',
  '/v1/search',
  '/v1/explore',
  '/v1/notifications',
  '/v1/offices/',
  '/v1/people/',
];

/** A query filter: true when the query's path starts with one of the prefixes. */
export function isCacheUnder(
  prefixes: readonly string[],
): (query: Pick<Query, 'queryKey'>) => boolean {
  return (query) => {
    const [first, second] = query.queryKey;
    const path = first === INFINITE_MARKER ? second : first;
    return typeof path === 'string' && prefixes.some((prefix) => path.startsWith(prefix));
  };
}

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Walks arrays and plain objects from the leaves up, giving each object (its children already
 * walked) to `visit`. Answers the same reference wherever nothing changed.
 */
function walk(value: unknown, visit: (record: Plain) => Plain): unknown {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    const next = items.map((item) => walk(item, visit));
    return next.some((item, index) => item !== items[index]) ? next : value;
  }
  if (!isPlain(value)) {
    return value;
  }
  let changed = false;
  const next: Plain = {};
  for (const [key, child] of Object.entries(value)) {
    const walked = walk(child, visit);
    changed ||= walked !== child;
    next[key] = walked;
  }
  return visit(changed ? next : value);
}

function moved(count: number, up: boolean): number {
  return Math.max(0, count + (up ? 1 : -1));
}

/** Sets the viewer's like on the post with this id, and on every repost of it, wherever it sits in a cached value. */
export function patchPostLiked(data: unknown, postId: string, liked: boolean): unknown {
  return walk(data, (record) => {
    const original = record['repostOf'];
    const isPost = record['id'] === postId;
    const isRepostOf =
      record['kind'] === 'repost' && isPlain(original) && original['id'] === postId;
    if (!isPost && !isRepostOf) {
      return record;
    }
    const viewer = record['viewer'];
    const counts = record['counts'];
    if (
      !isPlain(viewer) ||
      typeof viewer['liked'] !== 'boolean' ||
      !isPlain(counts) ||
      typeof counts['likes'] !== 'number' ||
      viewer['liked'] === liked
    ) {
      return record;
    }
    return {
      ...record,
      viewer: { ...viewer, liked },
      counts: { ...counts, likes: moved(counts['likes'], liked) },
    };
  });
}

/** Sets the viewer's repost of the post with this id, and on every repost of it, wherever it sits in a cached value. */
export function patchPostReposted(data: unknown, postId: string, reposted: boolean): unknown {
  return walk(data, (record) => {
    const original = record['repostOf'];
    const isPost = record['id'] === postId;
    const isRepostOf =
      record['kind'] === 'repost' && isPlain(original) && original['id'] === postId;
    if (!isPost && !isRepostOf) {
      return record;
    }
    const viewer = record['viewer'];
    const counts = record['counts'];
    if (
      !isPlain(viewer) ||
      typeof viewer['reposted'] !== 'boolean' ||
      !isPlain(counts) ||
      typeof counts['reposts'] !== 'number' ||
      viewer['reposted'] === reposted
    ) {
      return record;
    }
    return {
      ...record,
      viewer: { ...viewer, reposted },
      counts: { ...counts, reposts: moved(counts['reposts'], reposted) },
    };
  });
}

/** Sets the viewer's follow of the user with this id wherever the user sits in a cached value; a profile's follower count moves with it. */
export function patchUserFollowing(data: unknown, userId: string, following: boolean): unknown {
  return walk(data, (record) => {
    const viewer = record['viewer'];
    if (
      record['id'] !== userId ||
      typeof record['handle'] !== 'string' ||
      !isPlain(viewer) ||
      typeof viewer['following'] !== 'boolean' ||
      viewer['following'] === following
    ) {
      return record;
    }
    const next: Plain = { ...record, viewer: { ...viewer, following } };
    const counts = record['counts'];
    if (
      isPlain(counts) &&
      typeof counts['followers'] === 'number' &&
      typeof record['isSelf'] === 'boolean'
    ) {
      next['counts'] = { ...counts, followers: moved(counts['followers'], following) };
    }
    return next;
  });
}

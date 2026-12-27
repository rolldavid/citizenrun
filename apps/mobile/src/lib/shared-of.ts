import type { PostView, SharedThing } from '@citizenrun/shared';

/** What a post shares, read live; null for a post of its own photos. An older API sends no such key. */
export function sharedOf(post: PostView): SharedThing | null {
  return post.shared ?? null;
}

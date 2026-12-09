import { ApiError } from '@citizenrun/shared';
import type { ListPersonPostsQuery, Page, PostView } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { listTaggedPosts } from '../offices/office-posts.ts';
import { resolvePerson } from './resolve-person.ts';

// E-PPL-02: posts that tag the person. A claimed person's own posts join with claims; until then
// `own` is empty and `all` is the tagged list.

/** E-PPL-02: one page of the person's posts; 404 `not_found` when L-person-resolve refuses the id. */
export async function listPersonPosts(
  deps: Deps,
  viewer: Viewer | null,
  personId: string,
  query: ListPersonPostsQuery,
): Promise<Page<PostView>> {
  const now = deps.clock.now();
  const person = await resolvePerson(deps.db, personId);
  if (person === null) {
    throw new ApiError('not_found');
  }
  if (query.kind === 'own') {
    return { items: [], nextCursor: null };
  }
  return listTaggedPosts(deps, {
    viewerId: viewer?.userId ?? null,
    targetType: 'person',
    targetId: person.id,
    cursor: query.cursor ?? null,
    limit: query.limit,
    now,
  });
}

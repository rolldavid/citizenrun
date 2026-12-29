import { establishedAuthor, feedOpen, posts, users, visiblePost } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { ListPersonPostsQuery, Page, PostView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { TaggedPostCursorSchema } from '../offices/office-posts.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';
import { resolvePerson } from './resolve-person.ts';

// E-PPL-02: the posts that tag the person (`tagged`, from established authors only), the claimed
// owner's own posts (`own`, no account-age rule: the author is the owner), or both without
// duplicates (`all`); newest first by post id, every list under visiblePost, so a blocked pair or a
// suspended owner hides the posts (PB-36). The cursor is the last post id.

const p = alias(posts, 'p');
const au = alias(users, 'au');

type IdRow = { id: string };

/** Up to `limit` ids of the posts tagging the person, below the cursor. */
async function taggedIds(
  db: Db,
  input: { viewerId: string | null; personId: string; after: string | null; limit: number },
): Promise<string[]> {
  // index: post_tags_target
  const rows = await db.execute<IdRow>(
    sql`select pt.post_id as id
        from post_tags pt
        join ${posts} ${p} on ${p.id} = pt.post_id
        join ${users} ${au} on ${au.id} = ${p.authorId}
        where pt.target_type = 'person' and pt.target_id = ${input.personId}::uuid
          and ${visiblePost(input.viewerId, p, au)} and ${establishedAuthor(au)}
          and (${input.after}::uuid is null or pt.post_id < ${input.after}::uuid)
        order by pt.post_id desc
        limit ${input.limit}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** Up to `limit` ids of the owner's own posts, below the cursor. */
async function ownIds(
  db: Db,
  input: { viewerId: string | null; ownerId: string; after: string | null; limit: number },
): Promise<string[]> {
  // index: posts_author
  const rows = await db.execute<IdRow>(
    sql`select ${p.id} as id
        from ${posts} ${p}
        join ${users} ${au} on ${au.id} = ${p.authorId}
        where ${p.authorId} = ${input.ownerId}::uuid
          and ${visiblePost(input.viewerId, p, au)}
          and (${input.after}::uuid is null or ${p.id} < ${input.after}::uuid)
        order by ${p.id} desc
        limit ${input.limit}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

async function claimedOwnerOf(db: Db, personId: string): Promise<string | null> {
  // index: people_pkey
  const rows = await db.execute<{ claimedBy: string | null }>(
    sql`select claimed_by as "claimedBy" from people where id = ${personId}::uuid`,
    'objects',
  );
  return rows[0]?.claimedBy ?? null;
}

function descending(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? 1 : -1;
}

/** E-PPL-02: one page of the person's posts; 404 `not_found` when L-person-resolve refuses the id. */
export async function listPersonPosts(
  deps: Deps,
  viewer: Viewer | null,
  personId: string,
  query: ListPersonPostsQuery,
): Promise<Page<PostView>> {
  const { db } = deps;
  const now = deps.clock.now();
  const viewerId = viewer?.userId ?? null;
  const person = await resolvePerson(db, personId);
  if (person === null) {
    throw new ApiError('not_found');
  }
  if (!feedOpen()) {
    return { items: [], nextCursor: null };
  }
  const after =
    query.cursor === undefined ? null : decodeCursor(TaggedPostCursorSchema, query.cursor).id;
  const ownerId = query.kind === 'tagged' ? null : await claimedOwnerOf(db, person.id);
  // One row past the page tells whether another page follows.
  const take = query.limit + 1;
  const [tagged, own] = await Promise.all([
    query.kind === 'own'
      ? Promise.resolve([])
      : taggedIds(db, { viewerId, personId: person.id, after, limit: take }),
    ownerId === null ? Promise.resolve([]) : ownIds(db, { viewerId, ownerId, after, limit: take }),
  ]);
  const merged = [...new Set([...tagged, ...own])].sort(descending).slice(0, take);
  const ids = merged.slice(0, query.limit);
  const last = ids.at(-1);
  const nextCursor =
    merged.length > query.limit && last !== undefined
      ? encodeCursor(TaggedPostCursorSchema, { id: last })
      : null;
  const views = await loadPostViews(db, viewerId, ids, await postViewContextOf(deps, now));
  const items = ids.flatMap((id) => {
    const view = views.get(id);
    return view === undefined ? [] : [view];
  });
  return { items, nextCursor };
}

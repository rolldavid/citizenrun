import { posts } from '@citizenrun/db';
import type { SharePreview, ShareType } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { recordContextReader } from '../records/context.ts';
import { loadShared } from './load-shared.ts';

// The viewer's earlier share of the same thing (D-1160): for 7 days the app leads to it, later a new
// share that names it takes its place. A thing is the same after two people are merged, whoever's key it was
// shared under.

/** How long an earlier share stands before a new one may take its place. */
export const SHARE_REPLACE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** The viewer's shares of earlier people read for a match by who stands for them now. */
const MERGED_MAX = 100;

export type EarlierShare = NonNullable<SharePreview['earlier']>;

type EarlierRow = {
  id: string;
  createdAt: Date | string;
  caption: string | null;
  key: string;
  personId: string | null;
  merged: boolean;
};

async function readEarlier(
  deps: Deps,
  viewerId: string,
  thing: { type: ShareType; key: string },
): Promise<EarlierRow[]> {
  if (thing.type === 'office') {
    // index: posts_one_share
    return deps.db.execute<EarlierRow>(
      sql`select p.id, p.created_at as "createdAt", p.caption, p.shared_office_id::text as key,
                 null::uuid as "personId", false as merged
          from ${posts} p
          where p.author_id = ${viewerId}::uuid and p.shared_office_id = ${thing.key}::uuid`,
      'objects',
    );
  }
  // index: posts_one_shared_thing (author and type prefix), people_pkey
  return deps.db.execute<EarlierRow>(
    sql`select p.id, p.created_at as "createdAt", p.caption, p.share_key as key,
               p.share_person_id as "personId", p.share_key <> ${thing.key} as merged
        from ${posts} p
        where p.author_id = ${viewerId}::uuid and p.share_type = ${thing.type}
          and (p.share_key = ${thing.key}
            or exists (select 1 from people m
                       where m.id = p.share_person_id and m.merged_into is not null))
        order by (p.share_key = ${thing.key}) desc, p.id desc
        limit ${MERGED_MAX}`,
    'objects',
  );
}

/** The viewer's newest share of `thing`, whatever its status; null when there is none. `key` is the thing's key as it stands now. */
export async function earlierShare(
  deps: Deps,
  viewerId: string,
  thing: { type: ShareType; key: string },
  now: Date,
): Promise<EarlierShare | null> {
  const rows = await readEarlier(deps, viewerId, thing);
  const same = rows.filter((row) => !row.merged);
  const others = rows.filter((row) => row.merged);
  if (same.length === 0 && others.length > 0) {
    const read = await loadShared(deps.db, {
      refs: others.map((row) => ({
        id: row.id,
        type: thing.type,
        key: row.key,
        personId: row.personId,
        digest: null,
      })),
      viewerId,
      now,
      ctx: { media: deps.storage.media, log: deps.logger },
      record: await recordContextReader(deps, now),
    });
    same.push(...others.filter((row) => read.get(row.id)?.thing.key === thing.key));
  }
  const [found] = same;
  if (found === undefined) {
    return null;
  }
  const createdAt = new Date(found.createdAt);
  return {
    postId: found.id,
    createdAt: createdAt.toISOString(),
    note: found.caption,
    replaceable: now.getTime() - createdAt.getTime() >= SHARE_REPLACE_AFTER_MS,
  };
}

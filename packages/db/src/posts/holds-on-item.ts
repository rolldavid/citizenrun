import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { goneWith, holdsOnGone } from './gone-with.ts';

/** One legal hold that keeps a post or a comment, by what it lies on. */
export type HoldOnItem = {
  /** It stands; it is being made; or it was asked for and never made, and must be asked for again. */
  state: 'active' | 'making' | 'not_made';
  targetType: 'post' | 'post_media' | 'comment' | 'user';
  targetId: string;
  reason: 'ncmec_report' | 'preservation_request';
  /** Null while the hold is not made. */
  holdId: string | null;
  /** On the item, one of its files or its author; false on what would go with it. */
  itself: boolean;
};

/**
 * The legal holds for which `deleteForAuthor` refuses this item, each target once with the hold that
 * stands before one being made before one never made; the never made ones first, as only they wait for
 * somebody. Ids and reasons only; writes and logs nothing.
 */
export async function readHoldsOnItem(
  db: Db | Tx,
  target: { type: 'post' | 'comment'; id: string },
  limit: number,
): Promise<HoldOnItem[]> {
  return db.execute<HoldOnItem>(
    sql`with recursive ${goneWith(target)}, ${holdsOnGone(target)}, one as (
          select distinct on (type, id) * from holds
          order by type, id, array_position(array['active', 'making', 'not_made'], state), at desc
        )
        select state, type as "targetType", id as "targetId", reason,
               case when state = 'active' then hold_id end as "holdId", itself
        from one
        order by state = 'not_made' desc, type, id
        limit ${limit}`,
    'objects',
  );
}

import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';

/** An item somebody can report, ask to remove or put under a legal hold. */
export type LockableItem = { type: 'post' | 'post_media' | 'comment' | 'user'; id: string };

/**
 * Locks the item for the transaction that is about to write a report, a removal request or a legal hold
 * of it; false when it is gone, and then there is nothing to write about. Taken before that write, it
 * makes a deletion at the author's request (`deleteForAuthor`) wait and see it, or be over already. A
 * post's file locks its post. The one item is locked and nothing beside it.
 */
export async function lockItem(tx: Tx, item: LockableItem): Promise<boolean> {
  const id = sql`${item.id}::uuid`;
  // index: posts_pkey, post_media_pkey, comments_pkey, users_pkey
  const query = {
    post: sql`select id from posts where id = ${id} for no key update`,
    post_media: sql`select p.id from posts p join post_media m on m.post_id = p.id
                    where m.id = ${id} for no key update of p`,
    comment: sql`select id from comments where id = ${id} for no key update`,
    user: sql`select id from users where id = ${id} for no key update`,
  }[item.type];
  return (await tx.execute(query, 'objects')).length > 0;
}

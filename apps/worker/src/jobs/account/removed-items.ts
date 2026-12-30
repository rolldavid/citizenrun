import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * A subquery of the id of everything a legal hold can name that deleting the user takes something
 * from, whoever it belongs to. It follows the foreign keys that cascade from the user's row, so a
 * post brings every repost of it, a post or a comment every comment under it, and a conversation
 * the other member's messages. removed-items.test.ts fails when the schema gains a cascade that is
 * not followed here.
 *
 * Two items are no cascade: the other member of a conversation, while the original of a photo they
 * sent there is stored, since a hold on that member copies it and the deletion removes it; and the
 * user's messages in rooms, with the rooms, since the deletion clears their text.
 */
export function removedItems(userId: string): SQL {
  const user = sql`${userId}::uuid`;
  // index: posts_author, posts_repost_of, comments_author, comments_post, comments_parent,
  // post_media_position_key, conversations_user_a, conversations_user_b, messages_thread,
  // messages_sender, uploads_pkey, room_messages_sender
  return sql`(
    with recursive gone_posts as (
      select id from posts where author_id = ${user}
      union
      select p.id from posts p join gone_posts g on p.repost_of = g.id
    ), gone_comments as (
      (select id from comments where author_id = ${user}
       union
       select c.id from comments c join gone_posts g on c.post_id = g.id)
      union
      select c.id from comments c join gone_comments g on c.parent_id = g.id
    ), gone_messages as (
      select m.id, m.upload_id from conversations c join messages m on m.conversation_id = c.id
      where c.user_a = ${user} or c.user_b = ${user}
      union
      select id, upload_id from messages where sender_id = ${user}
    )
    select ${user} as id
    union all select id from gone_posts
    union all select pm.id from post_media pm join gone_posts g on pm.post_id = g.id
    union all select id from gone_comments
    union all select id from gone_messages
    union all select id from room_messages where sender_id = ${user}
    union all select room_id from room_messages where sender_id = ${user}
    union all select up.user_id from gone_messages g join uploads up on up.id = g.upload_id
      where up.object_deleted_at is null)`;
}

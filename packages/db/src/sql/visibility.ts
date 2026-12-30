import { NEW_ACCOUNT_DAYS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { AnyColumn, SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { BuildAliasTable } from 'drizzle-orm/pg-core';
import { users } from '../schema/accounts.ts';
import type { conversations } from '../schema/messages.ts';
import type { roomMessages } from '../schema/rooms.ts';
import { blocks, posts } from '../schema/social.ts';
import type { comments } from '../schema/social.ts';

// L-visible-to: the block rule and "author active, content live" as inlined Drizzle fragments,
// never Postgres functions, so the planner can use the indexes (D-236). Each fragment is wrapped
// in parentheses, so `and`, `or` and `not` compose without changing it. The viewer id is always
// a bound parameter; the status words and table names are fixed text. Every table argument is
// the caller's table or an alias of it, and its columns render with the caller's alias.

export type PostsTable = typeof posts | BuildAliasTable<typeof posts, string>;
export type CommentsTable = typeof comments | BuildAliasTable<typeof comments, string>;
export type UsersTable = typeof users | BuildAliasTable<typeof users, string>;
export type RoomMessagesTable = typeof roomMessages | BuildAliasTable<typeof roomMessages, string>;
export type ConversationsTable =
  typeof conversations | BuildAliasTable<typeof conversations, string>;

// The fragments' own aliases. A FROM item is written as the base table followed by its alias, so
// it renders `"blocks" "vis_b"`; an alias interpolated alone renders as its name only.
const visB = alias(blocks, 'vis_b');
const visO = alias(posts, 'vis_o');
const visOu = alias(users, 'vis_ou');

/** The block rule: no block either way between the viewer and the author; true when viewerId is null. */
export function visibleTo(viewerId: string | null, authorId: AnyColumn | SQL): SQL {
  if (viewerId === null) {
    return sql`(true)`;
  }
  // Both probes are primary-key lookups of blocks; blocks_blocked serves the reverse scans.
  return sql`(not exists (select 1 from ${blocks} ${visB} where ${visB.blockerId} = ${viewerId} and ${visB.blockedId} = ${authorId}) and not exists (select 1 from ${blocks} ${visB} where ${visB.blockerId} = ${authorId} and ${visB.blockedId} = ${viewerId}))`;
}

/** The user's account is active. */
export function activeUser(u: UsersTable): SQL {
  return sql`(${u.status} = 'active')`;
}

/** A post another person may see in a list: live, active author, no block, and the same for a repost's original. */
export function visiblePost(viewerId: string | null, p: PostsTable, au: UsersTable): SQL {
  return sql`(${p.status} = 'live' and ${au.status} = 'active' and ${visibleTo(viewerId, p.authorId)} and (${p.repostOf} is null or exists (select 1 from ${posts} ${visO} join ${users} ${visOu} on ${visOu.id} = ${visO.authorId} where ${visO.id} = ${p.repostOf} and ${visO.status} = 'live' and ${visOu.status} = 'active' and ${visibleTo(viewerId, visO.authorId)})))`;
}

/** What an author sees of their own posts; false when viewerId is null. */
export function ownPost(viewerId: string | null, p: PostsTable): SQL {
  if (viewerId === null) {
    return sql`(false)`;
  }
  return sql`(${p.authorId} = ${viewerId} and ${p.status} in ('processing', 'held', 'live', 'failed'))`;
}

/** A comment another person may see: live, active author, no block. */
export function visibleComment(viewerId: string | null, c: CommentsTable, cu: UsersTable): SQL {
  return sql`(${c.status} = 'live' and ${cu.status} = 'active' and ${visibleTo(viewerId, c.authorId)})`;
}

/** What an author sees of their own comments; false when viewerId is null. */
export function ownComment(viewerId: string | null, c: CommentsTable): SQL {
  if (viewerId === null) {
    return sql`(false)`;
  }
  return sql`(${c.authorId} = ${viewerId} and ${c.status} in ('live', 'held', 'pending'))`;
}

/** A user another person may see: active and no block. */
export function visibleUser(viewerId: string | null, u: UsersTable): SQL {
  return sql`(${u.status} = 'active' and ${visibleTo(viewerId, u.id)})`;
}

/**
 * A conversation the viewer may see: the other member is active and neither blocks the other.
 * Callers also join the viewer's conversation_members row. `c` is the caller's conversations
 * table; the fragment reads only the other member's users row.
 */
export function visibleConversation(
  viewerId: string,
  c: ConversationsTable,
  other: UsersTable,
): SQL {
  return sql`(${other.status} = 'active' and ${visibleTo(viewerId, other.id)})`;
}

/** The author of a room's message is gone, or active with no block either way. `au` is left joined. */
export function roomAuthorShown(viewerId: string, senderId: AnyColumn | SQL, au: UsersTable): SQL {
  return sql`(${senderId} is null or (${au.status} = 'active' and ${visibleTo(viewerId, senderId)}))`;
}

/**
 * A room's message another member may see, or its placeholder when it was removed. The caller has
 * checked the active membership; `floor` is the place below which nothing exists for the viewer.
 */
export function visibleRoomMessage(
  viewerId: string,
  m: RoomMessagesTable,
  au: UsersTable,
  floor: number | SQL,
): SQL {
  return sql`(${m.position} > ${floor} and ${m.status} = 'sent' and ${roomAuthorShown(viewerId, m.senderId, au)})`;
}

/** The same with the viewer's own held messages. */
export function shownRoomMessage(
  viewerId: string,
  m: RoomMessagesTable,
  au: UsersTable,
  floor: number | SQL,
): SQL {
  return sql`(${visibleRoomMessage(viewerId, m, au, floor)} or (${m.position} > ${floor} and ${m.senderId} = ${viewerId}))`;
}

/** The author's account is at least 7 days old at query time (L-account-age). */
export function establishedAuthor(au: UsersTable): SQL {
  return sql`(${au.createdAt} <= now() - make_interval(days => ${NEW_ACCOUNT_DAYS}))`;
}

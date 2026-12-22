import { conversations, users, visibleConversation } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { uuidFloor } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// L-conversation-queries: the inbox and Requests pages, the request-message counts, the start
// counts and the help-thread facts. Only ids, counts, statuses and times are read; no message text.

/** The keyset of E-MSG-01: `t` is last_message_at as microsecond ISO text read from SQL, `i` the id. */
export type ConversationCursor = { t: string; i: string };

const DAY_MS = 24 * 60 * 60 * 1000;

const c = alias(conversations, 'c');
const o = alias(users, 'o');

/** One branch of a page: the conversations where the viewer is on `side` of the pair. */
function pageBranch(
  viewerId: string,
  side: 'a' | 'b',
  box: SQL,
  cursor: ConversationCursor | null,
  take: number,
): SQL {
  const v = sql`${viewerId}::uuid`;
  const viewerColumn = side === 'a' ? sql`c.user_a` : sql`c.user_b`;
  const otherColumn = side === 'a' ? sql`c.user_b` : sql`c.user_a`;
  const t = cursor?.t ?? null;
  const i = cursor?.i ?? null;
  return sql`(select c.id, c.last_message_at,
                     to_char(c.last_message_at at time zone 'UTC',
                             'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as t
              from ${conversations} ${c}
              join conversation_members cm on cm.conversation_id = c.id and cm.user_id = ${v}
              join ${users} ${o} on o.id = ${otherColumn}
              where ${viewerColumn} = ${v}
                and c.last_message_at is not null
                and c.last_message_at > coalesce(cm.cleared_at, '-infinity'::timestamptz)
                and ${box}
                and ${visibleConversation(viewerId, c, o)}
                and (${t}::timestamptz is null
                     or c.last_message_at < ${t}::timestamptz
                     or (c.last_message_at = ${t}::timestamptz and c.id > ${i}::uuid))
              order by c.last_message_at desc nulls last, c.id
              limit ${take})`;
}

async function page(
  db: Db,
  args: { viewerId: string; cursor: ConversationCursor | null; take: number },
  box: SQL,
): Promise<Array<{ id: string; t: string }>> {
  const { viewerId, cursor, take } = args;
  const rows = await db.execute<{ id: string; t: string }>(
    sql`select id, t from (
          ${pageBranch(viewerId, 'a', box, cursor, take)}
          union all
          ${pageBranch(viewerId, 'b', box, cursor, take)}
        ) page
        order by last_message_at desc, id
        limit ${take}`,
    'objects',
  );
  return rows.map((row) => ({ id: row.id, t: row.t }));
}

/** E-MSG-01 `box=inbox`: active conversations and the viewer's own requests, pending or declined (V-01, V-02, V-04). */
export async function inboxPage(
  db: Db,
  args: { viewerId: string; cursor: ConversationCursor | null; take: number },
): Promise<Array<{ id: string; t: string }>> {
  const v = sql`${args.viewerId}::uuid`;
  // index: conversations_user_a / conversations_user_b
  return page(
    db,
    args,
    sql`(c.status = 'active' or (c.status in ('request', 'declined') and c.requested_by = ${v}))`,
  );
}

/** E-MSG-01 `box=requests`: incoming requests (V-03). */
export async function requestsPage(
  db: Db,
  args: { viewerId: string; cursor: ConversationCursor | null; take: number },
): Promise<Array<{ id: string; t: string }>> {
  const v = sql`${args.viewerId}::uuid`;
  // index: conversations_user_a / conversations_user_b
  return page(db, args, sql`(c.status = 'request' and c.requested_by <> ${v})`);
}

/**
 * The requester's messages since the request start, for each request or declined conversation
 * among `conversationIds` (0 when none). Every status counts, removed messages included.
 */
export async function requestCounts(
  db: Db | Tx,
  conversationIds: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (conversationIds.length === 0) {
    return counts;
  }
  // index: messages_thread
  const rows = await db.execute<{ id: string; n: number }>(
    sql`select c.id, count(m.id)::int as n
        from conversations c
        join conversation_members rm on rm.conversation_id = c.id and rm.user_id <> c.requested_by
        left join messages m on m.conversation_id = c.id and m.sender_id = c.requested_by
                            and m.created_at > coalesce(rm.cleared_at, '-infinity'::timestamptz)
        where c.id = any(${sql.param([...conversationIds])}::uuid[])
          and c.status in ('request', 'declined')
        group by c.id`,
    'objects',
  );
  for (const row of rows) {
    counts.set(row.id, row.n);
  }
  return counts;
}

/** The counts behind the daily limits L-01 to L-06, over the last 24 hours. */
export type StartCounts = {
  conversationsStartedLast24h: number;
  oldestStartedAt: Date | null;
  hiddenOrBlockedLast24h: number;
  thirdNewestHiddenOrBlockedAt: Date | null;
};

function dateOrNull(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

/** Conversations the viewer started and their hidden or blocked messages in the last 24 hours, with the times Retry-After needs. */
export async function startCounts(
  db: Db | Tx,
  args: { viewerId: string; now: Date },
): Promise<StartCounts> {
  const floor = uuidFloor(new Date(args.now.getTime() - DAY_MS));
  const v = sql`${args.viewerId}::uuid`;
  // index: conversations_requested_by
  const [started] = await db.execute<{ n: number; oldest: string | null }>(
    sql`select count(*)::int as n,
               to_char(min(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as oldest
        from conversations where requested_by = ${v} and id >= ${floor}::uuid`,
    'objects',
  );
  // index: messages_sender
  const [flagged] = await db.execute<{ n: number; thirdNewest: string | null }>(
    sql`select count(*)::int as n,
               to_char((array_agg(created_at order by created_at desc, id desc))[3]
                         at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "thirdNewest"
        from messages
        where sender_id = ${v} and id >= ${floor}::uuid and status in ('hidden', 'blocked')`,
    'objects',
  );
  return {
    conversationsStartedLast24h: started?.n ?? 0,
    oldestStartedAt: dateOrNull(started?.oldest ?? null),
    hiddenOrBlockedLast24h: flagged?.n ?? 0,
    thirdNewestHiddenOrBlockedAt: dateOrNull(flagged?.thirdNewest ?? null),
  };
}

/** The facts behind the help gate, `unverifiedCandidate` and `linksClickable` for one conversation (L-help-thread). */
export type HelpThreadFacts = {
  /** The viewer has a help_offers row towards the other member, withdrawn or not. */
  viewerOffered: boolean;
  /** The other member has a delivered message in the conversation. */
  otherReplied: boolean;
  /** A help offer between the pair, either way, whose candidate has no approved claim. */
  unverifiedHelpThread: boolean;
  /** The other member has an approved claim. */
  otherApproved: boolean;
};

/** One row per conversation id of the page: the facts behind helpGate, unverifiedCandidate and linksClickable. */
export async function helpThreadFacts(
  tx: Db | Tx,
  viewerId: string,
  rows: ReadonlyArray<{ conversationId: string; otherId: string }>,
): Promise<Map<string, HelpThreadFacts>> {
  const facts = new Map<string, HelpThreadFacts>();
  if (rows.length === 0) {
    return facts;
  }
  const v = sql`${viewerId}::uuid`;
  const conversationIds = sql.param(rows.map((row) => row.conversationId));
  const otherIds = sql.param(rows.map((row) => row.otherId));
  // index: help_offers_pkey; messages_thread; claims_one_approved_user
  const found = await tx.execute<HelpThreadFacts & { conversationId: string }>(
    sql`select r.c as "conversationId",
               exists (select 1 from help_offers h
                       where h.user_id = ${v} and h.candidate_user_id = r.o) as "viewerOffered",
               exists (select 1 from messages m
                       where m.conversation_id = r.c and m.sender_id = r.o
                         and m.status in ('sent', 'hidden')) as "otherReplied",
               exists (select 1 from claims cl
                       where cl.user_id = r.o and cl.status = 'approved') as "otherApproved",
               exists (select 1 from help_offers h
                       where ((h.user_id = ${v} and h.candidate_user_id = r.o)
                              or (h.user_id = r.o and h.candidate_user_id = ${v}))
                         and not exists (select 1 from claims cl
                                         where cl.user_id = h.candidate_user_id
                                           and cl.status = 'approved')) as "unverifiedHelpThread"
        from unnest(${conversationIds}::uuid[], ${otherIds}::uuid[]) as r(c, o)`,
    'objects',
  );
  for (const row of found) {
    facts.set(row.conversationId, {
      viewerOffered: row.viewerOffered,
      otherReplied: row.otherReplied,
      unverifiedHelpThread: row.unverifiedHelpThread,
      otherApproved: row.otherApproved,
    });
  }
  return facts;
}

/** The viewer's help gate: an offer towards the other member and no delivered reply yet; false unless the conversation is active. */
export function helpGateOf(
  status: 'active' | 'request' | 'declined',
  facts: HelpThreadFacts | undefined,
): boolean {
  return status === 'active' && facts !== undefined && facts.viewerOffered && !facts.otherReplied;
}

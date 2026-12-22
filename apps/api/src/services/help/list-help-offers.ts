import { users, visibleUser } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import type { HelpOfferView, ListHelpOffersQuery, Page } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// E-HELP-03: the Supporters list (offers received) and the offers the viewer made. Withdrawn offers
// and other parties the viewer may not see (L-visible-to) are left out in SQL.

const CURSOR_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The keyset of E-HELP-03: the offer's created_at as microsecond ISO text, and the other party's id. */
export const HelpOffersCursorSchema = z.object({
  at: z.string().regex(CURSOR_INSTANT),
  id: z.uuid(),
});

const o = alias(users, 'o');

type OfferRow = { otherId: string; at: string };

/**
 * The pair conversation of the viewer with each other user, by that user's id, when the viewer is
 * a member and it is active or a request; one statement for the whole set.
 */
export async function pairConversationIds(
  db: Db | Tx,
  viewerId: string,
  otherIds: readonly string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (otherIds.length === 0) {
    return found;
  }
  const v = sql`${viewerId}::uuid`;
  // index: conversations_pair_key; conversation_members_pkey
  const rows = await db.execute<{ otherId: string; id: string }>(
    sql`select r.o as "otherId", c.id
        from unnest(${sql.param([...new Set(otherIds)])}::uuid[]) as r(o)
        join conversations c on c.user_a = least(${v}, r.o) and c.user_b = greatest(${v}, r.o)
        join conversation_members cm on cm.conversation_id = c.id and cm.user_id = ${v}
        where c.status in ('active', 'request')`,
    'objects',
  );
  for (const row of rows) {
    found.set(row.otherId, row.id);
  }
  return found;
}

/** E-HELP-03: one page of the offers received (default) or made, newest first. */
export async function listHelpOffers(
  deps: Deps,
  viewer: Viewer,
  query: ListHelpOffersQuery,
  now: Date,
): Promise<Page<HelpOfferView>> {
  const viewerId = viewer.userId;
  const cursor =
    query.cursor === undefined ? null : decodeCursor(HelpOffersCursorSchema, query.cursor);
  const at = cursor?.at ?? null;
  const after = cursor?.id ?? null;
  const v = sql`${viewerId}::uuid`;
  const received = query.direction === 'received';
  // received: index help_offers_candidate; made: index help_offers_user
  const mine = received ? sql`h.candidate_user_id` : sql`h.user_id`;
  const theirs = received ? sql`h.user_id` : sql`h.candidate_user_id`;
  const rows = await deps.db.execute<OfferRow>(
    sql`select ${theirs} as "otherId",
               to_char(h.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
        from help_offers h
        join ${users} ${o} on o.id = ${theirs}
        where ${mine} = ${v} and h.withdrawn_at is null
          and ${visibleUser(viewerId, o)}
          and (${at}::timestamptz is null
               or (h.created_at, ${theirs}) < (${at}::timestamptz, ${after}::uuid))
        order by h.created_at desc, ${theirs} desc
        limit ${query.limit + 1}`,
    'objects',
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > query.limit && last !== undefined
      ? encodeCursor(HelpOffersCursorSchema, { at: last.at, id: last.otherId })
      : null;
  const otherIds = page.map((row) => row.otherId);
  const conversations = await pairConversationIds(deps.db, viewerId, otherIds);
  const summaries = await loadUserSummaries(deps.db, viewerId, otherIds, {
    media: deps.storage.media,
    now,
  });
  const items = page.flatMap((row): HelpOfferView[] => {
    const user = summaries.get(row.otherId);
    // A user with no summary (no handle) is left out rather than shown half-built.
    return user === undefined
      ? []
      : [
          {
            user,
            offeredAt: row.at.replace(/(\.\d{3})\d{3}Z$/, '$1Z'),
            conversationId: conversations.get(row.otherId) ?? null,
          },
        ];
  });
  return { items, nextCursor };
}

import {
  conversations,
  feedOpen,
  posts,
  selectLastPreviews,
  selectThreadPage,
  users,
  visibleConversation,
  visiblePost,
  visibleUser,
} from '@citizenrun/db';
import type { Db, MessageRow, Tx } from '@citizenrun/db';
import { ApiError, REQUEST_MESSAGES_BEFORE_ANSWER, viewState } from '@citizenrun/shared';
import type {
  ConversationLastMessage,
  ConversationView,
  DmPolicy,
  ListConversationsQuery,
  ListMessagesQuery,
  MessageView,
  OfficeSummary,
  Page,
  PersonSummary,
  PostView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { toMessageMedia } from '../../lib/media.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf, loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';
import { attachmentViews } from '../rooms/attachments.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { helpGateOf, helpThreadFacts, inboxPage, requestCounts, requestsPage } from './queries.ts';

// E-MSG-01, E-MSG-03 and E-MSG-04, the common conversation load and the two view builders. Every
// statement names its columns: messages.body and conversations.last_preview are read only through
// the message-body module (L-message-body).

/** The nil uuid: below every message id, for a member who has read nothing. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** A conversation with the viewer's member row and the other member, as the common load reads it. */
export type ConversationRow = {
  id: string;
  userA: string;
  userB: string;
  status: 'request' | 'active' | 'declined';
  requestedBy: string;
  declinedAt: Date | null;
  lastMessageAt: Date | null;
  lastMessageId: string | null;
  lastSenderId: string | null;
  createdAt: Date;
  viewer: {
    userId: string;
    lastReadId: string | null;
    muted: boolean;
    clearedAt: Date | null;
    /** c.last_message_at > the viewer's cleared_at, compared in SQL. */
    lastMessageAfterCleared: boolean;
  };
  other: {
    userId: string;
    status: 'active' | 'suspended' | 'deleting';
    lastReadId: string | null;
    clearedAt: Date | null;
    dmPolicy: DmPolicy;
    followsViewer: boolean;
  };
};

type ConversationDbRow = {
  id: string;
  userA: string;
  userB: string;
  status: ConversationRow['status'];
  requestedBy: string;
  declinedAt: string | null;
  lastMessageAt: string | null;
  lastMessageId: string | null;
  lastSenderId: string | null;
  createdAt: string;
  vLastReadId: string | null;
  vMuted: boolean;
  vClearedAt: string | null;
  vLastAfterCleared: boolean;
  oId: string;
  oStatus: ConversationRow['other']['status'];
  oDmPolicy: DmPolicy;
  oLastReadId: string | null;
  oClearedAt: string | null;
  oFollowsViewer: boolean;
};

const c = alias(conversations, 'c');
const o = alias(users, 'o');

/** An instant column as ISO 8601 UTC text with microseconds, so the driver's text form is never parsed. */
function instantText(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

function dateOrNull(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

/**
 * A cleared_at as a Date, rounded up to the next millisecond when it has microseconds. A Date holds
 * milliseconds only, and a thread read with a truncated time would show a message created at the
 * cleared instant itself (the reset of a declined request clears to the newest message's time).
 */
function clearedDate(value: string | null): Date | null {
  const date = dateOrNull(value);
  if (value === null || date === null) {
    return null;
  }
  const micros = value.slice(-4, -1);
  return micros === '000' ? date : new Date(date.getTime() + 1);
}

/** The one statement of the common load; `where` picks the conversations by id. */
function conversationStatement(viewerId: string, where: SQL, forUpdate: boolean): SQL {
  const v = sql`${viewerId}::uuid`;
  // index: conversations_pkey; conversation_members_pkey; users_pkey
  return sql`select c.id, c.user_a as "userA", c.user_b as "userB", c.status,
                    c.requested_by as "requestedBy",
                    ${instantText(sql`c.declined_at`)} as "declinedAt",
                    ${instantText(sql`c.last_message_at`)} as "lastMessageAt",
                    c.last_message_id as "lastMessageId", c.last_sender_id as "lastSenderId",
                    ${instantText(sql`c.created_at`)} as "createdAt",
                    vm.last_read_id as "vLastReadId", vm.muted as "vMuted",
                    ${instantText(sql`vm.cleared_at`)} as "vClearedAt",
                    (c.last_message_at is not null
                     and c.last_message_at > coalesce(vm.cleared_at, '-infinity'::timestamptz))
                      as "vLastAfterCleared",
                    o.id as "oId", o.status as "oStatus", o.dm_policy as "oDmPolicy",
                    om.last_read_id as "oLastReadId",
                    ${instantText(sql`om.cleared_at`)} as "oClearedAt",
                    exists (select 1 from follows f
                            where f.follower_id = o.id and f.target_type = 'user'
                              and f.target_id = ${v}) as "oFollowsViewer"
             from ${conversations} ${c}
             join conversation_members vm on vm.conversation_id = c.id and vm.user_id = ${v}
             join ${users} ${o} on o.id = case when c.user_a = ${v} then c.user_b else c.user_a end
             join conversation_members om on om.conversation_id = c.id and om.user_id = o.id
             where ${where}
               and ${visibleConversation(viewerId, c, o)}
               and not (c.status = 'declined' and c.requested_by <> ${v})
             ${forUpdate ? sql`for update of c` : sql``}`;
}

function conversationRowOf(viewerId: string, row: ConversationDbRow): ConversationRow {
  const createdAt = dateOrNull(row.createdAt);
  if (createdAt === null) {
    throw new Error('A conversation row has no created_at.');
  }
  return {
    id: row.id,
    userA: row.userA,
    userB: row.userB,
    status: row.status,
    requestedBy: row.requestedBy,
    declinedAt: dateOrNull(row.declinedAt),
    lastMessageAt: dateOrNull(row.lastMessageAt),
    lastMessageId: row.lastMessageId,
    lastSenderId: row.lastSenderId,
    createdAt,
    viewer: {
      userId: viewerId,
      lastReadId: row.vLastReadId,
      muted: row.vMuted,
      clearedAt: clearedDate(row.vClearedAt),
      lastMessageAfterCleared: row.vLastAfterCleared,
    },
    other: {
      userId: row.oId,
      status: row.oStatus,
      lastReadId: row.oLastReadId,
      clearedAt: clearedDate(row.oClearedAt),
      dmPolicy: row.oDmPolicy,
      followsViewer: row.oFollowsViewer,
    },
  };
}

/**
 * The common load of every /conversations/:id endpoint. Null when the viewer is not a member, the
 * conversation is not visible (V-06), or the viewer declined it (V-05).
 */
export async function loadConversationForViewer(
  db: Db | Tx,
  args: { viewerId: string; conversationId: string; forUpdate: boolean },
): Promise<ConversationRow | null> {
  const rows = await db.execute<ConversationDbRow>(
    conversationStatement(args.viewerId, sql`c.id = ${args.conversationId}::uuid`, args.forUpdate),
    'objects',
  );
  const row = rows[0];
  return row === undefined ? null : conversationRowOf(args.viewerId, row);
}

/** The same rows, in the order of `ids`, for ids a list query already filtered; never locks. */
export async function loadConversationRows(
  db: Db | Tx,
  args: { viewerId: string; ids: readonly string[] },
): Promise<ConversationRow[]> {
  if (args.ids.length === 0) {
    return [];
  }
  const rows = await db.execute<ConversationDbRow>(
    conversationStatement(
      args.viewerId,
      sql`c.id = any(${sql.param([...args.ids])}::uuid[])`,
      false,
    ),
    'objects',
  );
  const byId = new Map(rows.map((row) => [row.id, conversationRowOf(args.viewerId, row)]));
  return args.ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

type LastMessageFact = {
  id: string;
  senderId: string;
  status: 'processing' | 'sent' | 'hidden' | 'blocked';
  hasMedia: boolean;
  /** A video or a file; a photo is not in it. */
  attachment: 'video' | 'file' | null;
  sharedType: 'post' | 'office' | 'person' | 'user' | null;
  removed: boolean;
  /** A text nobody but the two can read came after it. */
  overtaken: boolean;
};

/** The last messages' kind, sender, status and removal, by primary key; no text. */
async function loadLastMessageFacts(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, LastMessageFact>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: messages_pkey, chat_attachments_message_id_key, conversations_pkey, chat_queues_conversation
  const rows = await db.execute<LastMessageFact>(
    sql`select m.id, sender_id as "senderId", status, (media_key is not null) as "hasMedia",
               shared_type as "sharedType", (deleted_at is not null) as removed,
               a.kind as attachment,
               exists (select 1 from conversations c join chat_queues q on q.conversation_id = c.id
                       where c.id = m.conversation_id and c.last_message_at > m.created_at) as overtaken
        from messages m left join chat_attachments a on a.message_id = m.id
        where m.id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function lastMessageOf(
  row: ConversationRow,
  viewerId: string,
  facts: Map<string, LastMessageFact>,
  previews: Map<string, string | null>,
): ConversationLastMessage | null {
  if (
    row.lastMessageId === null ||
    row.lastMessageAt === null ||
    !row.viewer.lastMessageAfterCleared
  ) {
    return null;
  }
  const fact = facts.get(row.lastMessageId);
  // An old readable message is not the last one of a chat that is protected now.
  if (fact === undefined || fact.overtaken) {
    return null;
  }
  const carries = fact.removed ? null : fact.attachment;
  const kind =
    fact.hasMedia && fact.attachment === null
      ? 'photo'
      : fact.sharedType !== null
        ? 'shared'
        : 'text';
  return {
    id: row.lastMessageId,
    isOwn: row.lastSenderId === viewerId,
    kind,
    sharedType: kind === 'shared' ? fact.sharedType : null,
    preview: previews.get(row.id) ?? null,
    ...(carries === null ? {} : { attachment: carries }),
    hidden: fact.status === 'hidden' && fact.senderId !== viewerId,
    removed: fact.removed,
    createdAt: row.lastMessageAt.toISOString(),
  };
}

/** ConversationView of each row (V-01 to V-04), in the rows' order, with a fixed number of statements. */
export async function buildConversationViews(
  deps: Deps,
  args: { viewerId: string; rows: readonly ConversationRow[] },
): Promise<ConversationView[]> {
  const { viewerId, rows } = args;
  if (rows.length === 0) {
    return [];
  }
  const now = deps.clock.now();
  const civic = civicReadContextOf(deps);
  const previews = await selectLastPreviews(
    deps.db,
    rows.map((row) => row.id),
  );
  const facts = await loadLastMessageFacts(
    deps.db,
    rows.flatMap((row) => (row.lastMessageId === null ? [] : [row.lastMessageId])),
  );
  const counts = await requestCounts(
    deps.db,
    rows.filter((row) => row.status !== 'active').map((row) => row.id),
  );
  const others = await loadUserSummaries(
    deps.db,
    viewerId,
    rows.map((row) => row.other.userId),
    { media: civic.media, now },
  );
  // L-help-thread: one statement for the page.
  const help = await helpThreadFacts(
    deps.db,
    viewerId,
    rows.map((row) => ({ conversationId: row.id, otherId: row.other.userId })),
  );
  return rows.flatMap((row): ConversationView[] => {
    const helpFacts = help.get(row.id);
    const vs = viewState({
      isMember: true,
      visible: true,
      status: row.status,
      viewerIsRequester: row.requestedBy === viewerId,
      helpGate: helpGateOf(row.status, helpFacts),
    });
    const other = others.get(row.other.userId);
    // The load gives only rows a member may see; an other member with no summary (no handle) is
    // left out rather than shown half-built.
    if (!vs.visible || other === undefined) {
      return [];
    }
    const requestMessagesLeft =
      vs.state === 'request_outgoing'
        ? Math.max(0, REQUEST_MESSAGES_BEFORE_ANSWER - (counts.get(row.id) ?? 0))
        : null;
    const canSend =
      vs.send === 'yes' ? true : vs.send === 'no' ? false : (requestMessagesLeft ?? 0) > 0;
    // L-unread-count's predicate, so the view and E-MSG-12 agree.
    const unread =
      vs.state !== 'request_outgoing' &&
      row.lastMessageId !== null &&
      row.lastSenderId !== viewerId &&
      row.lastMessageId > (row.viewer.lastReadId ?? NIL_UUID) &&
      row.viewer.lastMessageAfterCleared;
    return [
      {
        id: row.id,
        other,
        state: vs.state,
        muted: row.viewer.muted,
        unread,
        lastReadId: row.viewer.lastReadId,
        otherLastReadId: vs.showsOtherLastRead ? row.other.lastReadId : null,
        canSend,
        requestMessagesLeft,
        // False for both members of an unverified-declarer help thread (L-help-thread).
        linksClickable: row.status === 'active' && helpFacts?.unverifiedHelpThread !== true,
        unverifiedCandidate:
          helpFacts !== undefined && helpFacts.viewerOffered && !helpFacts.otherApproved,
        lastMessage: lastMessageOf(row, viewerId, facts, previews),
        createdAt: row.createdAt.toISOString(),
      },
    ];
  });
}

const sp = alias(posts, 'sp');
const spu = alias(users, 'spu');
const su = alias(users, 'su');

/** The shared posts the viewer may see (visiblePost), as PostView. */
async function loadSharedPosts(
  deps: Deps,
  viewerId: string,
  ids: readonly string[],
  now: Date,
): Promise<Map<string, PostView>> {
  // Without the feed the message stays and says that what it shared is gone.
  if (ids.length === 0 || !feedOpen()) {
    return new Map();
  }
  // index: posts_pkey; users_pkey
  const visible = await deps.db.execute<{ id: string }>(
    sql`select sp.id from ${posts} ${sp} join ${users} ${spu} on spu.id = sp.author_id
        where sp.id = any(${sql.param([...ids])}::uuid[]) and ${visiblePost(viewerId, sp, spu)}`,
    'objects',
  );
  return loadPostViews(
    deps.db,
    viewerId,
    visible.map((row) => row.id),
    await postViewContextOf(deps, now),
  );
}

/** The shared users the viewer may see (visibleUser), as UserSummary. */
async function loadSharedUsers(
  deps: Deps,
  viewerId: string,
  ids: readonly string[],
  ctx: { media: Parameters<typeof loadUserSummaries>[3]['media']; now: Date },
): Promise<Map<string, UserSummary>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: users_pkey
  const visible = await deps.db.execute<{ id: string }>(
    sql`select su.id from ${users} ${su}
        where su.id = any(${sql.param([...ids])}::uuid[]) and ${visibleUser(viewerId, su)}`,
    'objects',
  );
  return loadUserSummaries(
    deps.db,
    viewerId,
    visible.map((row) => row.id),
    ctx,
  );
}

type SharedMaps = {
  posts: Map<string, PostView>;
  offices: Map<string, OfficeSummary>;
  people: Map<string, PersonSummary>;
  users: Map<string, UserSummary>;
};

function sharedItemOf(row: MessageRow, maps: SharedMaps): SharedItem | null {
  if (row.deletedAt !== null || row.sharedType === null || row.sharedId === null) {
    return null;
  }
  const id = row.sharedId;
  switch (row.sharedType) {
    case 'post':
      return { type: 'post', post: maps.posts.get(id) ?? null };
    case 'office':
      return { type: 'office', office: maps.offices.get(id) ?? null };
    case 'person':
      return { type: 'person', person: maps.people.get(id) ?? null };
    case 'user':
      return { type: 'user', user: maps.users.get(id) ?? null };
  }
}

/** The shared ids of one type among the rows that are not removed. */
function sharedIdsOf(rows: readonly MessageRow[], type: NonNullable<MessageRow['sharedType']>) {
  return [
    ...new Set(
      rows.flatMap((row) =>
        row.deletedAt === null && row.sharedType === type && row.sharedId !== null
          ? [row.sharedId]
          : [],
      ),
    ),
  ];
}

/** MessageView of each row, in the rows' order, with shared items resolved for the viewer in batch. */
export async function buildMessageViews(
  deps: Deps,
  args: { viewerId: string; rows: readonly MessageRow[] },
): Promise<MessageView[]> {
  const { viewerId, rows } = args;
  if (rows.length === 0) {
    return [];
  }
  const now = deps.clock.now();
  const civic = civicReadContextOf(deps);
  const officeIds = sharedIdsOf(rows, 'office');
  const personIds = sharedIdsOf(rows, 'person');
  const maps: SharedMaps = {
    posts: await loadSharedPosts(deps, viewerId, sharedIdsOf(rows, 'post'), now),
    offices:
      officeIds.length === 0
        ? new Map<string, OfficeSummary>()
        : await loadOfficeSummaries(deps.db, { ids: officeIds, viewerId, now, ctx: civic }),
    people:
      personIds.length === 0
        ? new Map<string, PersonSummary>()
        : await loadPersonSummaries(deps.db, { ids: personIds, viewerId, now, ctx: civic }),
    users: await loadSharedUsers(deps, viewerId, sharedIdsOf(rows, 'user'), {
      media: civic.media,
      now,
    }),
  };
  const attachments = await attachmentViews(
    deps,
    'direct',
    rows.flatMap((row) => (row.deletedAt === null && row.mediaKey !== null ? [row.id] : [])),
  );
  return Promise.all(
    rows.map(async (row): Promise<MessageView> => {
      const attachment = attachments.get(row.id);
      const removed = row.deletedAt !== null;
      // A processing or blocked photo is never served.
      const photo =
        row.status === 'sent' && !removed && row.mediaKey !== null && row.media !== null
          ? await toMessageMedia({ mediaKey: row.mediaKey, media: row.media }, civic.media, now)
          : null;
      return {
        id: row.id,
        conversationId: row.conversationId,
        senderId: row.senderId,
        isOwn: row.senderId === viewerId,
        status: row.status === 'hidden' ? 'sent' : row.status,
        collapsed: row.status === 'hidden' && row.senderId !== viewerId,
        removed,
        body: removed ? null : row.body,
        photo,
        ...(attachment === undefined ? {} : { attachment }),
        shared: sharedItemOf(row, maps),
        createdAt: row.createdAt.toISOString(),
      };
    }),
  );
}

const CURSOR_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The cursor of E-MSG-01: the last row's last_message_at as microsecond text, and its id. */
export const ConversationCursorSchema = z.object({
  t: z.string().regex(CURSOR_INSTANT),
  i: z.uuid(),
});

/** The cursor of E-MSG-04: the last message's id. */
export const MessageCursorSchema = z.object({ i: z.uuid() });

function viewerIdOf(viewer: Viewer): string {
  return viewer.userId;
}

/** E-MSG-01: one page of the inbox or of Requests, newest last message first. */
export async function listConversations(
  deps: Deps,
  viewer: Viewer,
  query: ListConversationsQuery,
): Promise<Page<ConversationView>> {
  const viewerId = viewerIdOf(viewer);
  const cursor =
    query.cursor === undefined ? null : decodeCursor(ConversationCursorSchema, query.cursor);
  const take = query.limit + 1;
  const found =
    query.box === 'requests'
      ? await requestsPage(deps.db, { viewerId, cursor, take })
      : await inboxPage(deps.db, { viewerId, cursor, take });
  const page = found.slice(0, query.limit);
  const rows = await loadConversationRows(deps.db, {
    viewerId,
    ids: page.map((row) => row.id),
  });
  const items = await buildConversationViews(deps, { viewerId, rows });
  const last = page.at(-1);
  return {
    items,
    nextCursor:
      found.length > query.limit && last !== undefined
        ? encodeCursor(ConversationCursorSchema, { t: last.t, i: last.id })
        : null,
  };
}

/** E-MSG-03: one conversation as the viewer sees it; 404 for V-05, V-06 and non-members. */
export async function getConversation(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
): Promise<ConversationView> {
  const viewerId = viewerIdOf(viewer);
  const row = await loadConversationForViewer(deps.db, {
    viewerId,
    conversationId,
    forUpdate: false,
  });
  if (row === null) {
    throw new ApiError('not_found');
  }
  const [view] = await buildConversationViews(deps, { viewerId, rows: [row] });
  if (view === undefined) {
    throw new ApiError('not_found');
  }
  return view;
}

/** E-MSG-04: one page of the thread, newest first. Reading never marks read. */
export async function listMessages(
  deps: Deps,
  viewer: Viewer,
  conversationId: string,
  query: ListMessagesQuery,
): Promise<Page<MessageView>> {
  const viewerId = viewerIdOf(viewer);
  const row = await loadConversationForViewer(deps.db, {
    viewerId,
    conversationId,
    forUpdate: false,
  });
  if (row === null) {
    throw new ApiError('not_found');
  }
  const cursor =
    query.cursor === undefined ? null : decodeCursor(MessageCursorSchema, query.cursor);
  const found = await selectThreadPage(deps.db, {
    conversationId: row.id,
    viewerId,
    clearedAt: row.viewer.clearedAt,
    beforeId: cursor?.i ?? null,
    limit: query.limit + 1,
  });
  const page = found.slice(0, query.limit);
  const items = await buildMessageViews(deps, { viewerId, rows: page });
  const last = page.at(-1);
  return {
    items,
    nextCursor:
      found.length > query.limit && last !== undefined
        ? encodeCursor(MessageCursorSchema, { i: last.id })
        : null,
  };
}

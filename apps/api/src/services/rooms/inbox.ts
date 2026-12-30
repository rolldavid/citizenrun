import {
  countOpenInvitations,
  fillFirst,
  readInboxRooms,
  readRoomNames,
  selectRoomExcerpts,
  subjectKey,
} from '@citizenrun/db';
import type { InboxRoom } from '@citizenrun/db';
import { ApiError, UNREAD_COUNT_CAP } from '@citizenrun/shared';
import type {
  ChatKind,
  ChatPreview,
  ChatThread,
  ChatsPage,
  ChatsUnread,
  ConversationView,
  ListChatsQuery,
} from '@citizenrun/shared';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { inboxPage } from '../messages/queries.ts';
import { buildConversationViews, loadConversationRows } from '../messages/read.ts';
import { countUnreadMessages } from '../messages/unread.ts';
import { hasWaiting } from '../protected/chats.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { refreshSecondsOf } from './pace.ts';
import { roomSubjects } from './subjects.ts';

// The one list of chats. Rooms and direct messages are read apart and joined by the time each last
// moved for this reader. Nothing about a room is stored for its readers, so all rooms of the reader are
// looked at, which is one read by index.

const KIND_RANK: Readonly<Record<ChatKind, number>> = { dm: 0, group: 1, discussion: 2 };
const LAST_ID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

const InstantUs = z.iso.datetime({ precision: 6 });

/** Whose list, which filter, how far it is read, and the last thread shown. */
const ChatsCursorSchema = z.object({
  v: z.uuid(),
  f: z.enum(['all', 'dm', 'group', 'discussion']),
  a: InstantUs,
  t: InstantUs,
  k: z.enum(['dm', 'group', 'discussion']),
  i: z.string().regex(/^[0-9a-f-]{36}$/),
});

/** The place of a thread in the list: later first, then by kind, then the smaller id, as direct messages are read. */
type Key = { t: string; k: ChatKind; i: string };

function compareKeys(a: Key, b: Key): number {
  if (a.t !== b.t) {
    return a.t > b.t ? -1 : 1;
  }
  if (a.k !== b.k) {
    return KIND_RANK[a.k] - KIND_RANK[b.k];
  }
  return a.i === b.i ? 0 : a.i < b.i ? -1 : 1;
}

/**
 * The direct messages after a place of the joined list, as their own list reads on. At one time they
 * stand before every room, so none of that time is left after one.
 */
function dmCursor(after: Key | null): { t: string; i: string } | null {
  if (after === null) {
    return null;
  }
  return { t: after.t, i: after.k === 'dm' ? after.i : LAST_ID };
}

function millis(instant: string): string {
  return new Date(instant).toISOString();
}

function micros(date: Date): string {
  return date.toISOString().replace(/Z$/, '000Z');
}

function previewOfDm(view: ConversationView): ChatPreview | null {
  const last = view.lastMessage;
  if (last === null || last.removed) {
    return null;
  }
  return {
    author: null,
    own: last.isOwn,
    text: last.hidden ? null : last.preview,
    attachment: last.kind === 'photo' ? 'photo' : (last.attachment ?? null),
    shared: last.kind === 'shared',
  };
}

function threadOfDm(view: ConversationView, activityAt: string): ChatThread {
  return {
    kind: 'dm',
    id: view.id,
    title: view.other.name ?? view.other.handle,
    subtitle: `@${view.other.handle}`,
    photo: view.other.avatar,
    activityAt,
    preview: previewOfDm(view),
    unread: view.unread,
    muted: view.muted,
    subject: null,
    personId: view.other.id,
  };
}

/** The rows of one page of rooms, with a fixed number of statements. */
async function threadsOfRooms(
  deps: Deps,
  viewerId: string,
  rooms: readonly InboxRoom[],
  now: Date,
): Promise<Map<string, ChatThread>> {
  if (rooms.length === 0) {
    return new Map();
  }
  const names = await readRoomNames(
    deps.db,
    rooms.flatMap((room) => (room.kind === 'group' ? [room.id] : [])),
  );
  const subjects = await roomSubjects(
    deps,
    rooms.flatMap((room) => (room.record === null ? [] : [room.record])),
    viewerId,
    now,
  );
  const excerpts = await selectRoomExcerpts(
    deps.db,
    viewerId,
    rooms.flatMap((room) =>
      room.lastMessageId === null ? [] : [{ id: room.lastMessageId, floor: room.floor }],
    ),
  );
  const people = await loadUserSummaries(
    deps.db,
    viewerId,
    [...excerpts.values()].flatMap(({ senderId }) => (senderId === null ? [] : [senderId])),
    { media: civicReadContextOf(deps).media, now },
  );
  const threads = new Map<string, ChatThread>();
  for (const room of rooms) {
    const subject = room.record === null ? null : (subjects.get(subjectKey(room.record)) ?? null);
    const title = room.kind === 'group' ? names.get(room.id) : subject?.name;
    if (title === undefined) {
      continue;
    }
    const last = room.lastMessageId === null ? undefined : excerpts.get(room.lastMessageId);
    const author = last?.senderId == null ? undefined : people.get(last.senderId);
    const own = last !== undefined && last.senderId === viewerId;
    threads.set(room.id, {
      kind: room.kind,
      id: room.id,
      title,
      subtitle: subject?.place ?? null,
      photo: subject?.photo ?? null,
      activityAt: millis(room.activityAt),
      preview:
        last === undefined
          ? null
          : {
              author: own || author === undefined ? null : (author.name ?? `@${author.handle}`),
              own,
              text: last.text,
              attachment: last.attachment,
              shared: last.shared,
            },
      unread: room.unread,
      muted: room.muted,
      subject,
      personId: null,
    });
  }
  return threads;
}

/** One page of the viewer's chats, the ones that moved last first. */
export async function listChats(
  deps: Deps,
  input: { viewerId: string; query: ListChatsQuery; now: Date },
): Promise<ChatsPage> {
  const { viewerId, query, now } = input;
  const cursor = query.cursor === undefined ? null : decodeCursor(ChatsCursorSchema, query.cursor);
  if (cursor !== null && (cursor.v !== viewerId || cursor.f !== query.filter)) {
    throw new ApiError('invalid_cursor');
  }
  const { filter, limit } = query;
  const after: Key | null = cursor === null ? null : { t: cursor.t, k: cursor.k, i: cursor.i };

  if (cursor === null && filter === 'all') {
    await fillFirst(deps.db, { userId: viewerId, now });
  }
  const rooms =
    filter === 'dm'
      ? []
      : await readInboxRooms(deps.db, { viewerId, kind: filter === 'all' ? null : filter, now });
  const withDms = filter === 'all' || filter === 'dm';
  const dms = withDms
    ? await inboxPage(deps.db, { viewerId, cursor: dmCursor(after), take: limit + 1 })
    : [];

  type Entry = Key & { room?: InboxRoom };
  const entries: Entry[] = [
    ...dms.map((dm) => ({ t: dm.t, k: 'dm' as const, i: dm.id })),
    ...rooms.map((room) => ({ t: room.activityAt, k: room.kind, i: room.id, room })),
  ];
  // What moved after the first page was read is at the head now; this page leaves it out.
  const asOf =
    cursor?.a ?? entries.reduce((latest, { t }) => (t > latest ? t : latest), micros(now));
  const rest = entries
    .filter((entry) => entry.t <= asOf && (after === null || compareKeys(entry, after) > 0))
    .sort(compareKeys);
  const page = rest.slice(0, limit);
  const last = page.at(-1);

  const conversationRows = await loadConversationRows(deps.db, {
    viewerId,
    ids: page.flatMap((entry) => (entry.k === 'dm' ? [entry.i] : [])),
  });
  const conversations = new Map(
    (await buildConversationViews(deps, { viewerId, rows: conversationRows })).map((view) => [
      view.id,
      view,
    ]),
  );
  const threads = await threadsOfRooms(
    deps,
    viewerId,
    page.flatMap(({ room }) => (room === undefined ? [] : [room])),
    now,
  );

  const headChanged =
    cursor !== null &&
    (rooms.some((room) => room.activityAt > asOf) ||
      (withDms && ((await newestDm(deps, viewerId)) ?? asOf) > asOf));
  const added =
    cursor === null
      ? rooms.reduce<string | null>(
          (latest, room) =>
            room.addedByFollow && (latest === null || room.joinedAt > latest)
              ? room.joinedAt
              : latest,
          null,
        )
      : null;
  return {
    threads: page.flatMap((entry): ChatThread[] => {
      const view = entry.k === 'dm' ? conversations.get(entry.i) : undefined;
      const thread = view === undefined ? threads.get(entry.i) : threadOfDm(view, millis(entry.t));
      return thread === undefined ? [] : [thread];
    }),
    nextCursor:
      rest.length > page.length && last !== undefined
        ? encodeCursor(ChatsCursorSchema, {
            v: viewerId,
            f: filter,
            a: asOf,
            t: last.t,
            k: last.k,
            i: last.i,
          })
        : null,
    asOf: millis(asOf),
    headChanged,
    addedByFollowsAt: added === null ? null : millis(added),
    joinsOpen: await flagsOf(deps).isOn('room_joins_open'),
    refreshSeconds: refreshSecondsOf(deps.db, now),
  };
}

async function newestDm(deps: Deps, viewerId: string): Promise<string | null> {
  const [first] = await inboxPage(deps.db, { viewerId, cursor: null, take: 1 });
  return first?.t ?? null;
}

/** How many threads hold something new. A muted room shows its mark in the list and is not counted. */
export async function countChatsUnread(
  deps: Deps,
  input: { viewer: Viewer; now: Date },
): Promise<ChatsUnread> {
  const { viewer, now } = input;
  const { userId: viewerId } = viewer;
  const cap = (count: number): number => Math.min(UNREAD_COUNT_CAP, count);
  const { messages, requests } = await countUnreadMessages(deps.db, viewerId);
  const rooms = (await readInboxRooms(deps.db, { viewerId, kind: null, now })).filter(
    (room) => room.unread && !room.muted,
  );
  const groups = rooms.filter((room) => room.kind === 'group').length;
  const discussions = rooms.length - groups;
  return {
    dms: messages,
    groups: cap(groups),
    discussions: cap(discussions),
    requests,
    invitations: await countOpenInvitations(deps.db, {
      userId: viewerId,
      now,
      cap: UNREAD_COUNT_CAP,
    }),
    threads: cap(messages + rooms.length),
    waiting: await hasWaiting(deps, viewer),
    refreshSeconds: refreshSecondsOf(deps.db, now),
  };
}

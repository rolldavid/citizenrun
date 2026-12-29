import {
  changesInLog,
  moveReadMarks,
  newestInRoom,
  readBlocksAmong,
  readNewestRoomMessages,
  readRoomLog,
  readRoomReaders,
  readWaitingRoomMessages,
  readersOfRecord,
  roomEyes,
  selectRoomPage,
  shownMessage,
} from '@citizenrun/db';
import type {
  ReadMark,
  RoomReaderFacts,
  RoomWithReaders,
  ShownRoomMessage,
  StoredRoomMessage,
} from '@citizenrun/db';
import {
  ApiError,
  ROOM_CHANGES_BEHIND_MAX,
  ROOM_PENDING_MAX,
  ROOM_READERS_AT_ONCE,
  ROOM_READERS_WAITING_MAX,
} from '@citizenrun/shared';
import type {
  ListRoomChangesQuery,
  ReadRoomBody,
  ReadRoomResponse,
  RoomChanges,
  RoomMessagesPage,
} from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { roomIdOf } from './doors.ts';
import { refuseWhenBusy } from './enter.ts';
import { roomGateOf } from './gate.ts';
import { createTogether } from './together.ts';
import type { Together } from './together.ts';
import { buildViewsOfReaders } from './views.ts';
import type { RowsOfViewer } from './views.ts';

// What every open app asks when a room moves: the changes, or the newest page, and that it was read.
// All who ask at one moment are answered by one read of the room. Each time anew, and for everybody by
// themselves, it is asked whether they are in the room; nothing of it is kept for later.

/** Rows of a log or a page that may be read beyond what is asked, for readers who see fewer of them. */
const LOG_ROWS_MAX = 2 * ROOM_CHANGES_BEHIND_MAX;
const NEWEST_ROWS_SPARE = 20;

type ReadAsk = { viewerId: string } & (
  { kind: 'changes'; query: ListRoomChangesQuery } | { kind: 'newest'; limit: number }
);
type ReadAnswer =
  { kind: 'changes'; answer: RoomChanges } | { kind: 'newest'; answer: RoomMessagesPage };

type Found =
  | { kind: 'error'; error: ApiError }
  | { kind: 'reset' }
  | { kind: 'changes'; rows: ShownRoomMessage[]; gone: string[]; upTo: number; more: boolean }
  | { kind: 'newest'; rows: ShownRoomMessage[]; pending: ShownRoomMessage[]; hasBefore: boolean };

const notFound = (): Found => ({ kind: 'error', error: new ApiError('not_found') });

/** The room with those who may read it; null when it opens for nobody. */
async function openForReaders(
  deps: Deps,
  roomId: string,
  viewerIds: readonly string[],
  now: Date,
): Promise<{ room: RoomWithReaders; readers: ReadonlyMap<string, RoomReaderFacts> } | null> {
  const room = await readRoomReaders(deps.db, roomId, viewerIds);
  if (room === null || room.state === 'hidden') {
    return null;
  }
  return { room, readers: await readersOfRecord(deps.db, room, now) };
}

/** Nothing can be told since that revision, only that the newest page is to be read again. */
function isOutOfReach(
  { after, epoch }: ListRoomChangesQuery,
  room: RoomWithReaders,
  reader: RoomReaderFacts,
): boolean {
  return (
    after > room.revision ||
    after < room.resetRevision ||
    room.revision - after > ROOM_CHANGES_BEHIND_MAX ||
    (epoch !== undefined && epoch !== reader.epoch)
  );
}

async function answerReads(
  deps: Deps,
  roomId: string,
  asks: readonly ReadAsk[],
): Promise<(ReadAnswer | Error)[]> {
  const now = deps.clock.now();
  const opened = await openForReaders(
    deps,
    roomId,
    asks.map(({ viewerId }) => viewerId),
    now,
  );
  if (opened === null) {
    return asks.map(() => new ApiError('not_found'));
  }
  // The revision was read before the messages: a change between the two comes again, never not at all.
  const { room, readers } = opened;
  const { revision } = room;

  let since = revision;
  let newestLimit = 0;
  const newestReaders: string[] = [];
  for (const ask of asks) {
    const reader = readers.get(ask.viewerId);
    if (reader === undefined) {
      continue;
    }
    if (ask.kind === 'newest') {
      newestLimit = Math.max(newestLimit, ask.limit);
      newestReaders.push(ask.viewerId);
    } else if (!isOutOfReach(ask.query, room, reader)) {
      since = Math.min(since, ask.query.after);
    }
  }
  const log =
    since < revision
      ? await readRoomLog(deps.db, roomId, { after: since, upTo: revision }, LOG_ROWS_MAX)
      : { rows: [], upTo: revision, cut: false };
  const newest =
    newestLimit > 0
      ? await readNewestRoomMessages(deps.db, roomId, newestLimit + NEWEST_ROWS_SPARE)
      : { rows: [], cut: false };
  const waiting = new Map<string | null, StoredRoomMessage[]>();
  if (newestReaders.length > 0) {
    for (const row of await readWaitingRoomMessages(
      deps.db,
      roomId,
      newestReaders,
      ROOM_PENDING_MAX,
    )) {
      waiting.set(row.senderId, [...(waiting.get(row.senderId) ?? []), row]);
    }
  }
  const authors = [...log.rows, ...newest.rows].flatMap(({ senderId }) =>
    senderId === null ? [] : [senderId],
  );
  const blocks = await readBlocksAmong(deps.db, [...readers.keys()], authors);

  const found: Found[] = [];
  for (const ask of asks) {
    const { viewerId } = ask;
    const reader = readers.get(viewerId);
    if (reader === undefined) {
      found.push(notFound());
      continue;
    }
    const eyes = roomEyes(viewerId, reader.floor, blocks);
    if (ask.kind === 'changes') {
      found.push(
        isOutOfReach(ask.query, room, reader)
          ? { kind: 'reset' }
          : { kind: 'changes', ...changesInLog(log, eyes, ask.query.after, ask.query.limit) },
      );
      continue;
    }
    // Who sees too few of the newest messages reads a page of their own.
    const page =
      newestInRoom(newest, eyes, ask.limit) ??
      (await selectRoomPage(
        deps.db,
        { roomId, viewerId, floor: reader.floor },
        { newest: true },
        ask.limit,
      ));
    const pending = (waiting.get(viewerId) ?? []).map((row) => shownMessage(row, viewerId));
    found.push({ kind: 'newest', rows: page.rows, pending, hasBefore: page.hasBefore });
  }

  const views = await buildViewsOfReaders(
    deps,
    found.map((one, index): RowsOfViewer => {
      const viewerId = asks[index]?.viewerId ?? '';
      const { role, floor } = readers.get(viewerId) ?? { role: 'member' as const, floor: 0 };
      const rows =
        one.kind === 'changes'
          ? one.rows
          : one.kind === 'newest'
            ? [...one.rows, ...one.pending]
            : [];
      return { viewer: { viewerId, kind: room.kind, role, floor }, rows };
    }),
    now,
  );
  // Asked once more at the end: who left or was removed meanwhile gets nothing of what was read.
  const after = await readRoomReaders(deps.db, roomId, [...readers.keys()]);
  const isStillIn = (viewerId: string | undefined): boolean =>
    viewerId !== undefined &&
    after !== null &&
    after.state !== 'hidden' &&
    after.readers.get(viewerId)?.epoch === readers.get(viewerId)?.epoch;
  return found.map((one, index): ReadAnswer | Error => {
    const messages = views[index] ?? [];
    if (one.kind === 'error') {
      return one.error;
    }
    if (!isStillIn(asks[index]?.viewerId)) {
      return new ApiError('not_found');
    }
    if (one.kind === 'reset') {
      return {
        kind: 'changes',
        answer: { changed: [], removedIds: [], revision, more: false, reset: true },
      };
    }
    if (one.kind === 'changes') {
      const { gone, upTo, more } = one;
      return {
        kind: 'changes',
        answer: { changed: messages, removedIds: gone, revision: upTo, more, reset: false },
      };
    }
    const { rows, hasBefore } = one;
    return {
      kind: 'newest',
      answer: {
        messages: messages.slice(0, rows.length),
        pending: messages.slice(rows.length),
        hasBefore,
        hasAfter: false,
        before: hasBefore ? (rows.at(0)?.position ?? null) : null,
        after: null,
        revision,
      },
    };
  });
}

async function answerMarks(
  deps: Deps,
  roomId: string,
  asks: readonly ReadMark[],
): Promise<(ReadRoomResponse | Error)[]> {
  const opened = await openForReaders(
    deps,
    roomId,
    asks.map(({ userId }) => userId),
    deps.clock.now(),
  );
  const readers = opened?.readers ?? new Map<string, RoomReaderFacts>();
  const marks = asks.filter(({ userId }) => readers.has(userId));
  const moved = await moveReadMarks(deps.db, roomId, marks);
  return asks.map(({ userId, epoch }) => {
    if (!readers.has(userId)) {
      return new ApiError('not_found');
    }
    const mark = moved.get(userId);
    return mark?.epoch === epoch ? { position: mark.position } : new ApiError('membership_changed');
  });
}

type RoomReads = {
  reads: Together<ReadAsk, ReadAnswer>;
  marks: Together<ReadMark, ReadRoomResponse>;
};

// One for each app, so two apps in one process never share one.
const readsByDeps = new WeakMap<Deps, RoomReads>();

function readsOf(deps: Deps): RoomReads {
  let found = readsByDeps.get(deps);
  if (found === undefined) {
    const room = { atOnce: ROOM_READERS_AT_ONCE, waiting: ROOM_READERS_WAITING_MAX };
    const gate = roomGateOf(deps.db);
    found = {
      reads: createTogether<ReadAsk, ReadAnswer>({
        ...room,
        turn: (id, run) => gate.run('read', gate.ofRoom(id), run),
        work: (id, asks) => answerReads(deps, id, asks),
      }),
      // In a line of their own: a mark that waits for a row keeps no reader waiting.
      marks: createTogether<ReadMark, ReadRoomResponse>({
        ...room,
        turn: (id, run) => gate.run('read', `marks:${gate.ofRoom(id)}`, run),
        work: (id, asks) => answerMarks(deps, id, asks),
      }),
    };
    readsByDeps.set(deps, found);
  }
  return found;
}

type Asked = { viewerId: string; id: string };

/** What changed since a revision, or that the newest page is to be read again. */
export async function readRoomChanges(
  deps: Deps,
  { viewerId, id }: Asked,
  query: ListRoomChangesQuery,
): Promise<RoomChanges> {
  const found = await refuseWhenBusy(() =>
    readsOf(deps).reads.ask(roomIdOf(id), { kind: 'changes', viewerId, query }),
  );
  if (found.kind !== 'changes') {
    throw new Error('Changes were answered with a page.');
  }
  return found.answer;
}

/** The newest page of the room. */
export async function readNewestPage(
  deps: Deps,
  { viewerId, id }: Asked,
  limit: number,
): Promise<RoomMessagesPage> {
  const found = await refuseWhenBusy(() =>
    readsOf(deps).reads.ask(roomIdOf(id), { kind: 'newest', viewerId, limit }),
  );
  if (found.kind !== 'newest') {
    throw new Error('A page was answered with changes.');
  }
  return found.answer;
}

/** Moves the viewer's own read mark. It never goes back. */
export async function markRoomRead(
  deps: Deps,
  { viewerId, id }: Asked,
  body: ReadRoomBody,
): Promise<ReadRoomResponse> {
  const roomId = roomIdOf(id);
  return refuseWhenBusy(() => readsOf(deps).marks.ask(roomId, { userId: viewerId, ...body }));
}

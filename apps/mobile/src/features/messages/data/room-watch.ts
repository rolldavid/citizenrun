import { WS_CLOSE, WS_PING_ID_MAX } from '@citizenrun/shared';
import type { WsRoomFrame, WsWatch } from '@citizenrun/shared/rooms';
import type { QueryClient } from '@tanstack/react-query';

import { isAppFocused } from '@/lib/app-activity';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveSocket } from '@/lib/realtime/live-thread';
import { refreshChats } from '@/lib/realtime/refresh';
import { onSessionEnd } from '@/lib/session-generation';

import { roomFrameOf } from './room-frame';
import { loseRoom, roomKeys } from './room-store';
import { chatsKeys } from './use-chats';

// What the app's one socket says about rooms while chats are on screen. A frame carries no message: it
// says that something is new, and the room then asks for it. The server is told of one room, the one in
// front.

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
/** Of the thirty the server takes in a minute. */
const WATCHES_A_MINUTE = 20;
/** How long a room that was left is still watched: the next one often follows at once. */
const LEAVE_MS = SECOND_MS;
/** The lists are read again at most this often for what happens in rooms that are not open. */
const LISTS_EVERY_MS = 5 * SECOND_MS;
/** A server that does not know `watch` ends the socket. It is asked again after a pause that grows. */
const HOLD_MS = 5 * MINUTE_MS;
const HOLD_MOST_MS = 60 * MINUTE_MS;

export type WatchedRoom = {
  id: string;
  /** How far its changes are known; null before its first page. */
  revision: () => number | null;
  ask: () => void;
  /** What was read is out of date: the part around the reader is read anew. */
  renew: () => void;
};

type Claim = { room: WatchedRoom | null };
type Timer = ReturnType<typeof setTimeout>;

const claims: Claim[] = [];
let client: QueryClient | null = null;
let stopHearingEnd: (() => void) | null = null;
let seq = 0;
/** What the server was told on this socket: a room, or none; undefined for nothing yet. */
let told: string | null | undefined;
let confirmed: string | null = null;
/** The socket is not the first one since the room was opened: many come back with it. */
let isBack = false;
let sentAt: number[] = [];
let sending: { timer: Timer; due: number } | null = null;
let coming: { timer: Timer; due: number; reset: boolean } | null = null;
let lists: { timer: Timer; due: number } | null = null;
let listsAt = -Infinity;
let holds = 0;
let heldUntil = 0;

/** Half of a pause is certain and half is chance, so that apps that wait together do not come together. */
function withChance(ms: number): number {
  return ms * (0.5 + 0.5 * Math.random());
}

function roomInFront(): WatchedRoom | null {
  for (let at = claims.length - 1; at >= 0; at -= 1) {
    const room = claims[at]?.room ?? null;
    if (room !== null) return room;
  }
  return null;
}

function forgetComing(): void {
  if (coming !== null) clearTimeout(coming.timer);
  coming = null;
}

function finish(): void {
  if (sending !== null) clearTimeout(sending.timer);
  if (lists !== null) clearTimeout(lists.timer);
  sending = null;
  lists = null;
  forgetComing();
  claims.length = 0;
  told = undefined;
  confirmed = null;
  isBack = false;
  client = null;
  liveRooms.read(null);
  stopHearingEnd?.();
  stopHearingEnd = null;
}

function tellIn(ms: number): void {
  const due = Date.now() + ms;
  if (sending !== null) {
    if (sending.due <= due) return;
    clearTimeout(sending.timer);
  }
  sending = {
    due,
    timer: setTimeout(() => {
      sending = null;
      tell();
    }, ms),
  };
}

function tell(): void {
  const now = Date.now();
  const roomId = roomInFront()?.id ?? null;
  const isKnown = told === roomId || (told === undefined && claims.length === 0);
  if (!isKnown && liveSocket.isOpen()) {
    if (now < heldUntil) {
      if (claims.length > 0) tellIn(heldUntil - now);
    } else {
      sentAt = sentAt.filter((at) => now - at < MINUTE_MS);
      const [first] = sentAt;
      if (first !== undefined && sentAt.length >= WATCHES_A_MINUTE) {
        tellIn(first + MINUTE_MS - now);
        return;
      }
      seq = seq >= WS_PING_ID_MAX ? 0 : seq + 1;
      const frame: WsWatch = { type: 'watch', roomId, seq };
      confirmed = null;
      if (liveRooms.send(JSON.stringify(frame))) {
        told = roomId;
        sentAt.push(now);
      }
    }
  }
  if (claims.length === 0) finish();
}

/**
 * The room in front asks, or is read anew, once for all that is said meanwhile, at the earliest time of
 * them: an answer to the person does not wait for the notice of a crowd.
 */
function heard(roomId: string, wait: number, reset: boolean): void {
  const due = Date.now() + wait;
  const isOld = reset || coming?.reset === true;
  if (coming !== null && coming.due <= due) {
    coming.reset = isOld;
    return;
  }
  forgetComing();
  const mine = {
    due,
    reset: isOld,
    timer: setTimeout(() => {
      coming = null;
      const room = roomInFront();
      if (room?.id !== roomId) return;
      if (mine.reset) room.renew();
      else room.ask();
    }, wait),
  };
  coming = mine;
}

function readListsIn(wait: number): void {
  const due = Math.max(Date.now() + wait, listsAt + LISTS_EVERY_MS);
  if (lists !== null) {
    if (lists.due <= due) return;
    clearTimeout(lists.timer);
  }
  lists = {
    due,
    timer: setTimeout(() => {
      lists = null;
      listsAt = Date.now();
      if (client === null) return;
      if (isAppFocused()) {
        refreshChats(client);
        return;
      }
      // Read on the way back to the app.
      void client.invalidateQueries({ queryKey: chatsKeys.lists(), refetchType: 'none' });
      void client.invalidateQueries({ queryKey: chatsKeys.unread(), refetchType: 'none' });
    }, due - Date.now()),
  };
}

function take(frame: WsRoomFrame, held: QueryClient): void {
  const room = roomInFront();
  switch (frame.type) {
    case 'watching': {
      holds = 0;
      if (frame.seq !== seq || room?.id !== frame.roomId) return;
      confirmed = frame.roomId;
      const known = room.revision();
      const wait = isBack ? Math.random() * frame.spreadMs : 0;
      isBack = false;
      if (known !== null && frame.revision > known) heard(room.id, wait, false);
      return;
    }
    case 'watch_refused':
      holds = 0;
      if (frame.seq !== seq || room === null) return;
      // The room says itself whether the person is still in it; until then it asks by itself.
      void held.invalidateQueries({ queryKey: roomKeys.access(room.id) });
      told = undefined;
      tellIn(withChance(2 * MINUTE_MS));
      return;
    case 'room': {
      const wait = Math.random() * frame.spreadMs;
      if (room?.id !== frame.roomId) {
        readListsIn(wait);
        return;
      }
      const known = room.revision();
      if (frame.reset === true) heard(room.id, wait, true);
      else if (known !== null && frame.revision > known) heard(room.id, wait, false);
      return;
    }
    case 'room_out':
      if (confirmed === frame.roomId) confirmed = null;
      loseRoom(held, frame.roomId);
      return;
    case 'rooms_reset':
      // A block of this person's own: nobody else asks at this moment.
      held.removeQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === '/v1/rooms' && queryKey[2] === 'messages' && queryKey[1] !== room?.id,
      });
      refreshChats(held);
      room?.renew();
  }
}

const reader = {
  opened: (): void => {
    told = undefined;
    confirmed = null;
    isBack = true;
    // Everybody on a server hears of its gap at once: not all of them ask it back in one moment.
    if (claims.length > 0) tellIn(Math.random() * SECOND_MS);
  },
  closed: (code: number): void => {
    const wasTold = told !== undefined;
    told = undefined;
    confirmed = null;
    if (code !== WS_CLOSE.badFrame || !wasTold) return;
    heldUntil = Date.now() + withChance(Math.min(HOLD_MOST_MS, HOLD_MS * 2 ** holds));
    holds += 1;
  },
  frame: (raw: unknown): void => {
    const read = roomFrameOf(raw);
    if (read !== null && client !== null) take(read, client);
  },
};

function claim(held: QueryClient, room: WatchedRoom | null): () => void {
  if (client === null) {
    client = held;
    liveRooms.read(reader);
    stopHearingEnd = onSessionEnd(finish);
  }
  const mine: Claim = { room };
  claims.push(mine);
  if (room !== null) {
    isBack = false;
    forgetComing();
  }
  tellIn(0);
  return () => {
    const at = claims.indexOf(mine);
    if (at < 0) return;
    claims.splice(at, 1);
    if (room !== null) forgetComing();
    tellIn(LEAVE_MS);
  };
}

/** While a list of chats is on screen it hears of what is new in rooms that are not open. */
export function watchChats(held: QueryClient): () => void {
  return claim(held, null);
}

/** While `room` is in front it hears at once that it has changed. Answers how to let go of it. */
export function watchRoom(held: QueryClient, room: WatchedRoom): () => void {
  return claim(held, room);
}

/** Whether the socket tells of this room now. Where it does not, the room asks by itself. */
export function isWatched(roomId: string): boolean {
  return confirmed === roomId && liveSocket.isOpen();
}

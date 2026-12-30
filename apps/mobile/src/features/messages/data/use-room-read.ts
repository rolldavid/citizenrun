import type { RoomView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { isAppFocused, subscribeAppReturn } from '@/lib/app-activity';
import { holdLive } from '@/lib/realtime/live-session';
import { holdSession } from '@/lib/session-generation';
import { whenFree } from '@/lib/when-free';

import { countedAt, putBackOnCount, takeOffCount } from './count-read';
import { roomRequests } from './room-requests';
import { changeChat } from './use-chats';
import { changeRoom } from './room-store';

/** How often the server hears how far a room was read, at most. */
export const READ_EVERY_MS = 10_000;
/** The longest pause after tries that failed; half of each pause is chance. */
const REST_MOST_MS = 5 * 60_000;

type Reading = {
  told: number;
  reached: number;
  at: number;
  failures: number;
  restUntil: number;
  isOpen: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  isSameSession: (() => boolean) | null;
  /** The server's last count, how far it knew this room as read, and whether it was taken off since. */
  count: { at: number; from: number; isOff: boolean };
};

/** The room was read to its end: it counts no more. `from`: as far as the server knows it as read. */
function takeOff(now: Reading, room: RoomView, from: number, client: QueryClient): void {
  const at = countedAt(client);
  if (now.count.at !== at) now.count = { at, from, isOff: false };
  if (!now.count.isOff) now.count.isOff = takeOffCount(client, room, now.count.from);
}

function putBack(now: Reading, room: RoomView, client: QueryClient): void {
  const { at, isOff } = now.count;
  if (!isOff || at !== countedAt(client)) return;
  putBackOnCount(client, room.kind);
  now.count.isOff = false;
}

/** Tells what is left. It stands outside the hook because it calls itself. */
function tell(now: Reading, room: RefObject<RoomView | null>, client: QueryClient): void {
  if (now.timer !== null) clearTimeout(now.timer);
  now.timer = null;
  const member = room.current;
  // How far one person read is never told in the session of the next.
  if (now.isSameSession?.() === false) now.reached = now.told;
  if (member === null || now.reached <= now.told) return;
  const { id, epoch, kind } = member;
  const before = Math.max(now.told, member.lastReadPosition);
  const isSameSession = now.isSameSession ?? holdSession();
  now.told = now.reached;
  now.at = Date.now();
  const { told } = now;
  changeRoom(client, id, (held) => ({
    ...held,
    lastReadPosition: Math.max(held.lastReadPosition, told),
    latestPosition: Math.max(held.latestPosition, told),
  }));
  whenFree(() => roomRequests.read(id, epoch, told), holdLive(client)).then(
    () => {
      if (told >= (room.current?.latestPosition ?? 0)) {
        // The try before this one put the mark of the list back.
        if (now.failures > 0 && now.isOpen) changeChat(client, kind, id, { unread: false });
        // A count that came meanwhile does not know of it.
        takeOff(now, member, before, client);
      }
      now.failures = 0;
      now.restUntil = 0;
    },
    () => {
      // One that was told since, further on, stands for this one.
      if (now.told !== told || !isSameSession()) return;
      now.told = before;
      changeRoom(client, id, (held) =>
        held.lastReadPosition === told ? { ...held, lastReadPosition: before } : held,
      );
      changeChat(client, kind, id, { unread: true });
      putBack(now, member, client);
      if (!now.isOpen) return;
      const most = Math.min(REST_MOST_MS, READ_EVERY_MS * 2 ** now.failures);
      const pause = most * (0.5 + 0.5 * Math.random());
      now.failures += 1;
      now.restUntil = Date.now() + pause;
      now.timer ??= setTimeout(() => {
        now.timer = null;
        // Whoever comes back to the app tells it then.
        if (isAppFocused()) tell(now, room, client);
      }, pause);
    },
  );
}

/**
 * Tells the server how far a room was read: at once for the first message that is new, then at most
 * every ten seconds, and what is left as the reader goes. The marks on this device follow at once, and
 * go back where the server did not hear of it: it is told again while the room is open, after pauses
 * that grow until the network or the app comes back.
 */
export function useRoomRead(room: RoomView | null): {
  /** The newest message that was on screen. */
  seen: (position: number) => void;
  /** Tells what is left. */
  leave: () => void;
} {
  const client = useQueryClient();
  const latest = useRef(room);
  const state = useRef<Reading>({
    told: 0,
    reached: 0,
    at: 0,
    failures: 0,
    restUntil: 0,
    isOpen: true,
    timer: null,
    isSameSession: null,
    count: { at: -1, from: 0, isOff: false },
  });
  useEffect(() => {
    latest.current = room;
  });
  const leave = useCallback(() => {
    tell(state.current, latest, client);
  }, [client]);

  const seen = useCallback(
    (position: number) => {
      const now = state.current;
      const member = latest.current;
      if (member === null) return;
      now.told = Math.max(now.told, member.lastReadPosition);
      if (position <= Math.max(now.told, now.reached)) return;
      // From where the count of now knew it, though it is read in parts.
      if (now.count.at !== countedAt(client)) {
        now.count = { at: countedAt(client), from: now.told, isOff: false };
      }
      now.reached = position;
      now.isSameSession = holdSession();
      if (position >= member.latestPosition) {
        changeChat(client, member.kind, member.id, { unread: false });
        takeOff(now, member, now.told, client);
      }
      const wait = Math.max(now.at + READ_EVERY_MS, now.restUntil) - Date.now();
      if (wait <= 0) leave();
      else if (now.timer === null) now.timer = setTimeout(leave, wait);
    },
    [client, leave],
  );

  useEffect(() => {
    const now = state.current;
    now.isOpen = true;
    const stopReturn = subscribeAppReturn(() => {
      if (now.failures === 0) return;
      // The mark of the list is still back where it was.
      now.failures = 1;
      now.restUntil = 0;
      if (now.reached <= now.told) return;
      if (now.timer !== null) clearTimeout(now.timer);
      now.timer = setTimeout(leave, Math.max(0, now.at + READ_EVERY_MS - Date.now()));
    });
    return () => {
      stopReturn();
      now.isOpen = false;
      leave();
    };
  }, [leave]);
  return { seen, leave };
}

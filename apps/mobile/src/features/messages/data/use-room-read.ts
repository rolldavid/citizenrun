import type { RoomView } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';

import { holdLive } from '@/lib/realtime/live-session';
import { holdSession } from '@/lib/session-generation';

import { whenFree } from './busy';
import { roomRequests } from './room-requests';
import { changeChat, chatsKeys } from './use-chats';
import { changeRoom } from './room-store';

/** How often the server hears how far a room was read, at most. */
export const READ_EVERY_MS = 10_000;

/**
 * Tells the server how far a room was read: at once for the first message that is new, then at most
 * every ten seconds, and what is left as the reader goes. The marks on this device follow at once.
 */
export function useRoomRead(room: RoomView | null): {
  /** The newest message that was on screen. */
  seen: (position: number) => void;
  /** Tells what is left. */
  leave: () => void;
} {
  const client = useQueryClient();
  const latest = useRef(room);
  const state = useRef({
    told: 0,
    reached: 0,
    at: 0,
    timer: null as ReturnType<typeof setTimeout> | null,
    isSameSession: null as (() => boolean) | null,
  });
  useEffect(() => {
    latest.current = room;
  });

  const tell = useCallback(() => {
    const now = state.current;
    if (now.timer !== null) clearTimeout(now.timer);
    now.timer = null;
    const member = latest.current;
    // How far one person read is never told in the session of the next.
    if (now.isSameSession?.() === false) now.reached = now.told;
    if (member === null || now.reached <= now.told) return;
    const { id, epoch } = member;
    const before = now.told;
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
        void client.invalidateQueries({ queryKey: chatsKeys.unread() });
      },
      () => {
        // The next message on screen tells it again.
        if (now.told === now.reached) now.told = before;
      },
    );
  }, [client]);

  const seen = useCallback(
    (position: number) => {
      const now = state.current;
      const member = latest.current;
      if (member === null) return;
      now.told = Math.max(now.told, member.lastReadPosition);
      if (position <= Math.max(now.told, now.reached)) return;
      now.reached = position;
      now.isSameSession = holdSession();
      if (position >= member.latestPosition) {
        changeChat(client, member.kind, member.id, { unread: false });
      }
      const wait = now.at + READ_EVERY_MS - Date.now();
      if (wait <= 0) tell();
      else now.timer ??= setTimeout(tell, wait);
    },
    [client, tell],
  );

  useEffect(() => tell, [tell]);
  return { seen, leave: tell };
}

import type { RoomAccess, RoomView } from '@citizenrun/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { isAppFocused, isAppOnline, subscribeAppReturn } from '@/lib/app-activity';
import { whenFree } from '@/lib/when-free';

import { IDLE_EDGES, createRoomLive } from './room-live';
import type { Edges, RoomLive } from './room-live';
import { roomRequests } from './room-requests';
import { roomKeys, rowIsUnread } from './room-store';
import { isWatched, watchRoom } from './room-watch';
import { keptOf } from './room-window';
import type { RoomWindow } from './room-window';
import { ASK_RULES } from './use-chats';

/** How often an open room asks what has changed, while no socket tells it. */
export const CHANGES_EVERY_MS = 10_000;
/** Each app asks at a time of its own: up to a fifth sooner or later. */
const SPREAD = 0.2;
/** How often its settings are read again: whether one may write, and with what. */
const ACCESS_EVERY_MS = 60_000;
/** The messages kept of a room that was left, for a quick return. */
const KEPT = 60;

/** What the server says of a room: all of it to a member, its subject to anybody else. */
export function useRoomAccess(roomId: string, enabled: boolean): UseQueryResult<RoomAccess> {
  return useQuery<RoomAccess>({
    queryKey: roomKeys.access(roomId),
    queryFn: ({ signal }) =>
      whenFree(
        () => roomRequests.room(roomId, signal),
        () => !signal.aborted,
      ),
    refetchInterval: ACCESS_EVERY_MS,
    enabled,
    ...ASK_RULES,
  });
}

export type RoomMessages = {
  query: UseQueryResult<RoomWindow>;
  edges: Edges;
  /** The place read up to when the room was opened, where something newer waited; else null. */
  newFrom: number | null;
  live: RoomLive;
};

/**
 * The messages of an open room: a part of them without a gap, read further in both directions.
 * `isOpen` is whether the room is in front: then it hears what has changed. The room is the same one
 * for the life of the screen.
 */
export function useRoomMessages(
  roomId: string,
  room: RoomView | null,
  isOpen: boolean,
): RoomMessages {
  const client = useQueryClient();
  const [edges, setEdges] = useState(IDLE_EDGES);
  const [live] = useState(() => createRoomLive(client, roomId, setEdges));

  // Where this visit begins, once the room is known: at the first message that is new, or the end.
  // What was kept of the last visit ends before what is new: this one begins afresh.
  const [rowUnread] = useState(() => {
    const isNew = rowIsUnread(client, roomId);
    if (isNew) client.removeQueries({ queryKey: roomKeys.messages(roomId) });
    return isNew;
  });
  const [start, setStart] = useState<{ from: number | null } | null>(null);
  if (start === null && room !== null) {
    const isNew = rowUnread || room.latestPosition > room.lastReadPosition;
    setStart({ from: isNew ? room.lastReadPosition : null });
  }
  // Who comes back after leaving begins anew.
  if (start !== null && room === null) setStart(null);
  const from = start?.from ?? null;

  const query = useQuery<RoomWindow>({
    queryKey: roomKeys.messages(roomId),
    queryFn: ({ signal }) => live.first(from, signal),
    enabled: start !== null && room !== null,
    staleTime: Infinity,
    retry: ASK_RULES.retry,
  });

  const isMember = room !== null;
  const epoch = room?.epoch ?? 0;
  useEffect(() => {
    live.setEpoch(epoch);
  }, [epoch, live]);

  // While the room is in front the socket tells it that something has changed.
  useEffect(() => {
    if (!isOpen || !isMember) return undefined;
    return watchRoom(client, {
      id: roomId,
      revision: () => client.getQueryData<RoomWindow>(roomKeys.messages(roomId))?.revision ?? null,
      ask: () => {
        void live.catchUp();
      },
      renew: () => {
        void live.renew();
      },
    });
  }, [client, isMember, isOpen, live, roomId]);

  // It asks at once, and as the app or the network comes back, and again and again while no socket
  // tells it.
  const isRead = query.data !== undefined;
  useEffect(() => {
    if (!isOpen || !isRead) return undefined;
    live.begin();
    const ask = (): void => {
      if (isAppFocused() && isAppOnline()) void live.catchUp();
    };
    let timer: ReturnType<typeof setTimeout>;
    const askInTurn = (): void => {
      timer = setTimeout(
        () => {
          if (!isWatched(roomId)) ask();
          askInTurn();
        },
        CHANGES_EVERY_MS * (1 + SPREAD * (2 * Math.random() - 1)),
      );
    };
    ask();
    askInTurn();
    const stopReturn = subscribeAppReturn(() => {
      live.comeBack();
      ask();
    });
    return () => {
      clearTimeout(timer);
      stopReturn();
      live.stop();
    };
  }, [isOpen, isRead, live, roomId]);

  // The room's settings are read again each minute and say how far it is: a word of the socket that was
  // lost is found out by them.
  const revision = room?.revision ?? 0;
  useEffect(() => {
    const held = client.getQueryData<RoomWindow>(roomKeys.messages(roomId));
    if (isOpen && held !== undefined && revision > held.revision) void live.catchUp();
  }, [client, isOpen, live, revision, roomId]);

  // What stays when the room is left is its end alone.
  useEffect(
    () => () => {
      const queryKey = roomKeys.messages(roomId);
      const held = client.getQueryData<RoomWindow>(queryKey);
      if (held === undefined) return;
      const kept = keptOf(held, KEPT);
      if (kept === null) client.removeQueries({ queryKey });
      else client.setQueryData<RoomWindow>(queryKey, kept);
    },
    [client, roomId],
  );

  return { query, edges, newFrom: from, live };
}

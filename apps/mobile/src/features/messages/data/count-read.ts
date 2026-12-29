import type { RoomView } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';

import type { ChatsUnread } from './chat-types';
import { roomKeys } from './room-store';
import type { RoomWindow } from './room-window';
import { chatsKeys } from './use-chats';

/** The server counts no further than this, so one less is not known there. */
const COUNTED_MOST = 100;

/** When the server last counted; 0 while it never did. */
export function countedAt(client: QueryClient): number {
  return client.getQueryState<ChatsUnread>(chatsKeys.unread())?.dataUpdatedAt ?? 0;
}

function change(client: QueryClient, kind: RoomView['kind'], by: 1 | -1): boolean {
  const queryKey = chatsKeys.unread();
  const state = client.getQueryState<ChatsUnread>(queryKey);
  const field = kind === 'group' ? 'groups' : 'discussions';
  const held = state?.data;
  if (state === undefined || held === undefined) return false;
  const next = held[field] + by;
  if (next < 0 || held[field] >= COUNTED_MOST) return false;
  client.setQueryData<ChatsUnread>(
    queryKey,
    { ...held, [field]: next, threads: Math.max(0, held.threads + by) },
    // It stays as old as the server's count, which is read again when it is due.
    { updatedAt: state.dataUpdatedAt },
  );
  if (state.isInvalidated) void client.invalidateQueries({ queryKey, refetchType: 'none' });
  return true;
}

/** Whether the last count held this room: something after `from` was there by then. */
function wasCounted(client: QueryClient, room: RoomView, from: number): boolean {
  if (room.muted) return false;
  const window = client.getQueryData<RoomWindow>(roomKeys.messages(room.id));
  const first = window?.messages.find(({ own, position }) => !own && (position ?? 0) > from);
  // What is older than all that is held here was there before it.
  if (
    window === undefined ||
    (window.hasBefore && (window.messages[0]?.position ?? 0) > from + 1)
  ) {
    return true;
  }
  return first !== undefined && Date.parse(first.sentAt) <= countedAt(client);
}

/**
 * Takes a room that was read to its end off the counts of this device, where the last count held it.
 * The server is not asked: with a crowd in one discussion that would be a question a message from
 * everybody. True when it was taken off.
 */
export function takeOffCount(client: QueryClient, room: RoomView, from: number): boolean {
  return wasCounted(client, room, from) && change(client, room.kind, -1);
}

/** The server did not hear of it: the room counts again. */
export function putBackOnCount(client: QueryClient, kind: RoomView['kind']): void {
  change(client, kind, 1);
}

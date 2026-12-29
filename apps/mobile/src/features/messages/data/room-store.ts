import type { RoomAccess, RoomView } from '@citizenrun/shared';
import { getGetRoomQueryKey } from '@citizenrun/shared/api';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';

import type { ChatsList } from './chats-list';
import type { RoomWindow } from './room-window';
import { dropDraft } from './use-draft';
import { chatsKeys, dropChat } from './use-chats';

export const roomKeys = {
  access: (id: string): QueryKey => getGetRoomQueryKey(id),
  /** Everything read inside of a room: its messages, its members, who was invited. */
  inside: (id: string): QueryKey => ['/v1/rooms', id],
  messages: (id: string): QueryKey => ['/v1/rooms', id, 'messages'],
};

/** Changes what is held of a room its member sees. */
export function changeRoom(
  client: QueryClient,
  roomId: string,
  change: (room: RoomView) => RoomView,
): void {
  client.setQueryData<RoomAccess>(roomKeys.access(roomId), (held) =>
    held?.access === 'member' ? { ...held, room: change(held.room) } : held,
  );
}

export function changeWindow(
  client: QueryClient,
  roomId: string,
  change: (window: RoomWindow) => RoomWindow,
): void {
  client.setQueryData<RoomWindow>(roomKeys.messages(roomId), (held) =>
    held === undefined ? held : change(held),
  );
}

/** Takes from the device what only a member may hold: messages, members, invitations, unsent words. */
export function forgetRoom(client: QueryClient, roomId: string): void {
  const queryKey = roomKeys.inside(roomId);
  void client.cancelQueries({ queryKey });
  client.removeQueries({ queryKey });
  dropDraft(roomId);
}

/** A room is closed to this person: nothing of it stays on the device. */
export function loseRoom(client: QueryClient, roomId: string): void {
  forgetRoom(client, roomId);
  dropChat(client, 'discussion', roomId);
  dropChat(client, 'group', roomId);
  void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
  void client.invalidateQueries({ queryKey: chatsKeys.unread() });
  void client.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
}

/** Whether its row in the inbox says that something in it is new. */
export function rowIsUnread(client: QueryClient, roomId: string): boolean {
  return client
    .getQueriesData<ChatsList>({ queryKey: chatsKeys.lists() })
    .some(([, list]) => list?.threads.some(({ id, unread }) => id === roomId && unread) === true);
}

import type { Me } from '@citizenrun/shared';

import type { GroupStand, GroupView, ProtectedGroups } from './private-groups';
import { heldPrivately, usePrivateChats } from './protected-chats';
import type { ChatView, OpenChats, ProtectedChats } from './protected-chats';

// Whether groups are private here: the server has opened them, and this version of the client has them.
// Where either is missing a group is what it was before, and no screen says anything of it.

export type ChatsOfGroups = ProtectedChats & ProtectedGroups;
export type OpenGroups = OpenChats & { chats: ChatsOfGroups };

/** Whether this version of the client answers about groups. */
function asksGroups(open: OpenChats): open is OpenGroups {
  return 'beginGroup' in open.chats;
}

/** Whether the server has opened private groups. A server from before says nothing of them. */
export function groupsArePrivate(me: Me | null): boolean {
  const flags: Partial<Me['flags']> = me?.flags ?? {};
  return flags.protectedGroups?.enabled === true;
}

/** The private groups of this device; null where there are none. */
export function groupsIn(me: Me | null, open: OpenChats): OpenGroups | null {
  return groupsArePrivate(me) && asksGroups(open) ? open : null;
}

/** The same for a press outside of a group, where nothing waits for the chats to open. */
export function groupsNow(me: Me | null): OpenGroups | null {
  const { chats } = heldPrivately();
  return chats.status === 'open' ? groupsIn(me, chats.open) : null;
}

/** Whether a private group can be made here, also while the chats of this device are on their way. */
export function canMakeGroups(me: Me | null): boolean {
  const { chats } = heldPrivately();
  return groupsArePrivate(me) && (chats.status !== 'open' || groupsIn(me, chats.open) !== null);
}

/** The same for what is drawn: null as well while the chats are on their way. */
export function useOpenGroups(me: Me | null): OpenGroups | null {
  const chats = usePrivateChats();
  return chats.status === 'open' ? groupsIn(me, chats.open) : null;
}

/** How a group stands; null for a chat of two, and for every chat of a client without groups. */
export function groupOfChat(chat: ChatView | null): GroupView | null {
  const view: (ChatView & { group?: GroupView | null }) | null = chat;
  return view?.group ?? null;
}

/** How this person went from a group whose texts are still here; null while they are in it. */
export type GroupOut = 'left' | 'removed';
export function outOf(stand: GroupStand | null): GroupOut | null {
  return stand?.is === 'out' ? stand.how : null;
}

/** This device has a group of that room already, and none was begun. */
export function isGroupExists(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'group_exists';
}

/** The chat of a room, on this device. */
export function chatOfRoom(chats: readonly ChatView[] | undefined, room: string): ChatView | null {
  return chats?.find((chat) => chat.kind === 'group' && chat.room === room) ?? null;
}

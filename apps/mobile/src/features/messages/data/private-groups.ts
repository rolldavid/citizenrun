import { ApiError } from '@citizenrun/shared';
import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import type { GroupPeople, GroupView } from '@/lib/private-groups';
import type { OpenGroups } from '@/lib/private-groups-here';
import { chatOfRoom, groupOfChat } from '@/lib/private-groups-here';
import type { ChatOnScreen, ChatView } from '@/lib/protected-chats';

import { roomRequests } from './room-requests';
import { groupKeys } from './use-groups';
import { KEY, LOCAL } from './sealed-list';

// What this device answers of a private group, and what it asks of the room by itself.

/** So often a page that is open has the device look at who is in the room. */
const LOOK_AGAIN_MS = 30_000;

/**
 * While a group is in front the device looks at its room now and then: news of somebody who joined can be
 * lost. `chat`: the group as it stands on the page, or null where this device is not in it yet and `waits` to be
 * let in.
 */
export function useGroupInFront(
  { chats }: OpenGroups,
  { chat, waits, isInFront }: { chat: ChatOnScreen | null; waits: boolean; isInFront: boolean },
): void {
  const shown = useRef(chat);
  useEffect(() => {
    shown.current = chat;
  }, [chat]);
  const id = chat?.chat ?? null;
  useEffect(() => {
    if (!isInFront || (id === null && !waits)) return undefined;
    const look = (): void => {
      const { current } = shown;
      const told = current === null ? chats.sync(null) : chats.inFront({ chat: current });
      told.catch(() => undefined);
    };
    if (id !== null) look();
    const timer = setInterval(look, LOOK_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [chats, id, isInFront, waits]);
}

/** The group of a room that the list of chats does not have; idle while `room` is null. */
export function useRoomGroup(
  { chats }: OpenGroups,
  room: string | null,
  isOwner: boolean,
): UseQueryResult<GroupView> {
  return useQuery<GroupView>({
    ...LOCAL,
    queryKey: [KEY, 'group', room, isOwner],
    queryFn: room === null ? skipToken : () => chats.groupOf({ room, isOwner }),
  });
}

/**
 * Somebody has written, or is asked about, who is not in the list of the room that is here, as whoever has just
 * joined: it is read once more for them. True while that is on its way.
 */
export function useNewcomers(room: string, unlisted: readonly string[], isOn: boolean): boolean {
  const client = useQueryClient();
  const who = [...new Set(unlisted)].toSorted().join(' ');
  return useQuery({
    queryKey: ['private-groups', 'newcomers', room, who],
    queryFn: async () => {
      await client.refetchQueries({ queryKey: groupKeys.members(room) });
      return true;
    },
    enabled: isOn && who !== '',
    staleTime: Infinity,
    retry: false,
  }).isLoading;
}

/** Who is in a group by its keys; idle while there is no chat of it here. */
export function useGroupPeople(
  { chats }: OpenGroups,
  chat: ChatOnScreen | null,
): UseQueryResult<GroupPeople | null> {
  return useQuery<GroupPeople | null>({
    ...LOCAL,
    queryKey: [KEY, 'people', chat?.chat ?? null],
    queryFn: chat === null ? skipToken : () => chats.peopleOfGroup({ chat }),
  });
}

/**
 * Keeps what the room calls each group beside its chat: whoever is out of it is told nothing by the server
 * any more, and still reads what was written up to then.
 */
export function useGroupNames(
  open: OpenGroups | null,
  list: readonly ChatView[] | undefined,
  rooms: readonly { id: string; title: string }[],
): void {
  // As one string: the rooms are made anew with every answer, and seldom are called anything new.
  const chats = open?.chats ?? null;
  const unsaid = JSON.stringify(
    rooms.flatMap(({ id, title }) => {
      const group = groupOfChat(chatOfRoom(list, id));
      return group === null || group.name === title ? [] : [{ room: id, name: title }];
    }),
  );
  useEffect(() => {
    for (const one of JSON.parse(unsaid) as { room: string; name: string }[]) {
      chats?.sawGroup(one).catch(() => undefined);
    }
  }, [chats, unsaid]);
}

const AGAIN_MS = 60_000;

/** Leaves the room of a group whose others have been told already. Out of it is out of it. */
async function leaveAgain(room: string, signal: AbortSignal): Promise<null> {
  if (goingNow.has(room)) return null;
  try {
    const answer = await roomRequests.room(room, signal);
    if (answer.access === 'member') await roomRequests.leave(room, answer.room.epoch);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'not_found') throw error;
  }
  return null;
}

/** The rooms whose Leave was pressed here and is not through yet. */
const goingNow = new Set<string>();

/**
 * Leaves a group of this device: the others' devices hear of it first, and then the room. Once the room has
 * somebody out, their device can tell nobody any more.
 */
export async function leaveInOrder(
  room: string,
  tellOthers: () => Promise<unknown>,
  tellRoom: () => Promise<unknown>,
): Promise<void> {
  goingNow.add(room);
  try {
    await tellOthers();
    // They know it by now, and the room is asked again until it knows too.
    await tellRoom().catch(() => undefined);
  } finally {
    goingNow.delete(room);
  }
}

/** So often, and for so long, a group is left again that has just been handed over. */
const HANDED_OVER = { everyMs: 500, forMs: 30_000 } as const;

/** Whoever leads a group cannot leave it. */
export function mustHandOver(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'owner_must_transfer';
}

/**
 * Leaves a group this person has just handed over: by its keys they lead it until their device has signed
 * that, which comes a moment after the room knows it.
 */
export async function onceHandedOver(leave: () => Promise<unknown>): Promise<unknown> {
  const until = Date.now() + HANDED_OVER.forMs;
  for (;;) {
    try {
      return await leave();
    } catch (error) {
      if (!mustHandOver(error) || Date.now() >= until) throw error;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, HANDED_OVER.everyMs);
    });
  }
}

/** Asks the room once more for each group this person is leaving, until the device says that it is done. */
export function useStillLeaving(list: readonly ChatView[] | undefined): void {
  const rooms = (list ?? []).flatMap((chat) =>
    chat.room !== null && groupOfChat(chat)?.stand.is === 'leaving' ? [chat.room] : [],
  );
  useQueries({
    queries: rooms.map((room) => ({
      queryKey: ['private-groups', 'leaving', room],
      queryFn: ({ signal }: { signal: AbortSignal }) => leaveAgain(room, signal),
      retry: false,
      refetchInterval: AGAIN_MS,
    })),
  });
}

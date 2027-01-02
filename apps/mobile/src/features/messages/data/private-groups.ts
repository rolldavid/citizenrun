import { ApiError } from '@citizenrun/shared';
import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { GroupAct, GroupPeople, GroupView } from '@/lib/private-groups';
import type { ChatsOfGroups, OpenGroups } from '@/lib/private-groups-here';
import { groupOfChat } from '@/lib/private-groups-here';
import type { ChatOnScreen, ChatView } from '@/lib/protected-chats';

import { roomRequests } from './room-requests';
import { KEY, LOCAL, refreshSealed } from './use-sealed-chats';

// What this device answers of a private group, and the order in which something of one is changed: the
// device hears of a press first, then the room, and then the device how that went.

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

/** Whether the server has answered, and with a no. Where that is not known, nothing is said of it. */
function isRefused(error: unknown): boolean {
  return error instanceof ApiError && error.status < 500;
}

/** The choice of a press, and then what it asks of the room. */
export async function chosen<Answer>(
  chats: ChatsOfGroups,
  choice: GroupAct,
  ask: () => Promise<Answer>,
): Promise<Answer> {
  const { act } = await chats.act(choice);
  const tell = async (isTaken: boolean): Promise<void> => {
    // It counts for a day without that.
    await chats.acted({ act, isTaken }).catch(() => undefined);
  };
  try {
    const answer = await ask();
    await tell(true);
    return answer;
  } catch (error) {
    if (isRefused(error)) await tell(false);
    throw error;
  }
}

export type Chosen = <Answer>(choice: GroupAct, ask: () => Promise<Answer>) => Promise<Answer>;

/**
 * As `chosen`. What is on screen is read again after it, whichever way it went. Where groups are not private
 * it is the request alone.
 */
export function useChosen(open: OpenGroups | null): Chosen {
  const client = useQueryClient();
  const chats = open?.chats ?? null;
  return useCallback(
    async (choice, ask) => {
      if (chats === null) return ask();
      try {
        return await chosen(chats, choice, ask);
      } finally {
        void refreshSealed(client);
      }
    },
    [chats, client],
  );
}

const AGAIN_MS = 60_000;

/** Leaves the room of a group whose others have been told already. Out of it is out of it. */
async function leaveAgain(room: string, signal: AbortSignal): Promise<null> {
  try {
    const answer = await roomRequests.room(room, signal);
    if (answer.access === 'member') await roomRequests.leave(room, answer.room.epoch);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'not_found') throw error;
  }
  return null;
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

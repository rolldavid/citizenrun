import { ApiError } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import type { GroupAct } from '@/lib/private-groups';
import type { ChatsOfGroups, OpenGroups } from '@/lib/private-groups-here';

import { refreshSealed } from './sealed-list';

// The order in which something of a private group is changed: the device hears of a press first, then the
// room, and then the device how that went.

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

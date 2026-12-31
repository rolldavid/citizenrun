import type { DiscussionDoor, RoomAccess } from '@citizenrun/shared';
import { getGetDiscussionQueryKey } from '@citizenrun/shared/api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryKey, UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { refreshAfterJoin } from '@/lib/realtime/refresh';
import { whenFree } from '@/lib/when-free';

import { pressed, pressedUntilDecided } from './pressed';
import { roomRequests } from './room-requests';
import type { SubjectRef } from './room-requests';
import { withRemoved } from './room-window';
import { ASK_RULES, changeChat, chatsKeys, dropChat } from './use-chats';
import { changeRoom, changeWindow, forgetRoom, roomKeys } from './room-store';

function doorKey({ kind, id }: SubjectRef): QueryKey {
  return getGetDiscussionQueryKey(kind, id);
}

/** A chat that is being added is asked for again after this. */
const PENDING_EVERY_MS = 4_000;
/** Whether discussions have opened is asked as often as the list of chats is read. */
const PAUSED_EVERY_MS = 60_000;

/** Whether somebody who is not in a discussion may come in, asked once its subject is known. */
export function useDiscussionDoor(subject: SubjectRef | null): UseQueryResult<DiscussionDoor> {
  const asked: SubjectRef = subject ?? { kind: 'office', id: '' };
  return useQuery<DiscussionDoor>({
    queryKey: doorKey(asked),
    queryFn: ({ signal }) =>
      whenFree(
        () => roomRequests.door(asked, signal),
        () => !signal.aborted,
      ),
    enabled: subject !== null,
    refetchInterval: ({ state }) => {
      if (state.data?.state === 'pending') return PENDING_EVERY_MS;
      return state.data?.state === 'paused' ? PAUSED_EVERY_MS : false;
    },
    ...ASK_RULES,
  });
}

export type RoomActions = {
  setMuted: (muted: boolean) => Promise<void>;
  /** Takes back one's own message, or one of a group one runs. */
  removeMessage: (messageId: string) => Promise<void>;
  /** Leaves the membership of `epoch`; the messages go from the device with it. */
  leave: (epoch: number) => Promise<void>;
  rejoin: (epoch: number) => Promise<DiscussionDoor>;
  join: (subject: SubjectRef) => Promise<DiscussionDoor>;
};

/** What a person does in a room besides writing. A call that fails rejects with its error. */
export function useRoomActions(roomId: string): RoomActions {
  const client = useQueryClient();
  return useMemo(() => {
    // Asked again only for the person who pressed.
    const press = <T>(ask: () => Promise<T>): Promise<T> => pressed(client, ask);
    // Campaigns says of each subject whether the person is in its chat.
    const renewCampaigns = (): void => {
      void client.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
    };
    const entered = (door: DiscussionDoor): DiscussionDoor => {
      client.setQueryData<DiscussionDoor>(doorKey(door.subject), door);
      refreshAfterJoin(client);
      renewCampaigns();
      return door;
    };
    return {
      setMuted: async (muted) => {
        const room = await press(() => roomRequests.setMuted(roomId, muted));
        changeRoom(client, roomId, () => room);
        changeChat(client, room.kind, roomId, { muted: room.muted });
        void client.invalidateQueries({ queryKey: chatsKeys.unread() });
      },
      removeMessage: async (messageId) => {
        await press(() => roomRequests.remove(messageId));
        changeWindow(client, roomId, (window) => withRemoved(window, messageId));
        void client.invalidateQueries({ queryKey: chatsKeys.lists(), refetchType: 'active' });
      },
      leave: async (epoch) => {
        await press(() => roomRequests.leave(roomId, epoch));
        const held = client.getQueryData<RoomAccess>(roomKeys.access(roomId));
        const room = held?.access === 'member' ? held.room : null;
        forgetRoom(client, roomId);
        dropChat(client, room?.kind ?? 'discussion', roomId);
        // Of a group nothing is left to show to somebody who is not in it.
        if (room?.subject != null) {
          const { kind, id, slug, name, place } = room.subject;
          const outside: RoomAccess = {
            access: 'none',
            subject: { kind, id, slug, name, place },
          };
          void client.invalidateQueries({ queryKey: doorKey(outside.subject) });
          client.setQueryData<RoomAccess>(roomKeys.access(roomId), outside);
        } else {
          void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
        }
        void client.invalidateQueries({ queryKey: chatsKeys.unread() });
        renewCampaigns();
      },
      rejoin: async (epoch) => {
        const door = entered(
          await pressedUntilDecided(client, () => roomRequests.rejoin(roomId, epoch)),
        );
        await client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
        return door;
      },
      join: async (subject) => {
        const door = entered(await pressedUntilDecided(client, () => roomRequests.join(subject)));
        if (door.roomId !== null) {
          await client.invalidateQueries({ queryKey: roomKeys.access(door.roomId) });
        }
        return door;
      },
    };
  }, [client, roomId]);
}

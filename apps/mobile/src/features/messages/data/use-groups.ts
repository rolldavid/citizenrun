import { ApiError } from '@citizenrun/shared';
import type {
  AcceptInvitationResponse,
  CreateGroupBody,
  GroupMember,
  GroupMembersPage,
  InvitationsPage,
  RoomAccess,
  RoomView,
  SentInvitations,
} from '@citizenrun/shared';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  InfiniteData,
  QueryKey,
  UseInfiniteQueryResult,
  UseQueryResult,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import { refreshChatsNow } from '@/lib/realtime/refresh';
import { whenFree } from '@/lib/when-free';

import { groupRequests } from './group-requests';
import { pressed } from './pressed';
import { roomKeys } from './room-store';
import { ASK_RULES, chatsKeys } from './use-chats';

export const groupKeys = {
  invitations: (): QueryKey => ['/v1/invitations'],
  members: (roomId: string): QueryKey => ['/v1/rooms', roomId, 'members'],
  sent: (roomId: string): QueryKey => ['/v1/rooms', roomId, 'invitations'],
};

type Pages<P> = InfiniteData<P, string | null>;

/** The groups that invited this person, the newest first. */
export function useInvitations(enabled: boolean): UseInfiniteQueryResult<Pages<InvitationsPage>> {
  return useInfiniteQuery({
    queryKey: groupKeys.invitations(),
    queryFn: ({ pageParam, signal }) =>
      whenFree(
        () => groupRequests.invitations(pageParam, signal),
        () => !signal.aborted,
      ),
    initialPageParam: null as string | null, // the first page has no cursor
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    ...ASK_RULES,
  });
}

/** Who is in a group. Only its members may ask. */
export function useMembers(
  roomId: string,
  enabled: boolean,
): UseInfiniteQueryResult<Pages<GroupMembersPage>> {
  return useInfiniteQuery({
    queryKey: groupKeys.members(roomId),
    queryFn: ({ pageParam, signal }) =>
      whenFree(
        () => groupRequests.members(roomId, pageParam, signal),
        () => !signal.aborted,
      ),
    initialPageParam: null as string | null, // the first page has no cursor
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    ...ASK_RULES,
  });
}

/** Who was invited and has not answered, for those who run the group. */
export function useSentInvitations(
  roomId: string,
  enabled: boolean,
): UseQueryResult<SentInvitations> {
  return useQuery<SentInvitations>({
    queryKey: groupKeys.sent(roomId),
    queryFn: ({ signal }) =>
      whenFree(
        () => groupRequests.sent(roomId, signal),
        () => !signal.aborted,
      ),
    enabled,
    ...ASK_RULES,
  });
}

export type GroupActions = {
  create: (body: CreateGroupBody) => Promise<RoomView>;
  accept: (invitationId: string) => Promise<RoomView>;
  decline: (invitationId: string) => Promise<void>;
  rename: (roomId: string, name: string) => Promise<void>;
  setRole: (
    roomId: string,
    ref: GroupMember['ref'],
    role: Exclude<GroupMember['role'], 'owner'>,
  ) => Promise<void>;
  transfer: (roomId: string, toRef: GroupMember['ref']) => Promise<void>;
  removeMember: (roomId: string, ref: GroupMember['ref']) => Promise<void>;
  invite: (roomId: string, inviteeIds: readonly string[]) => Promise<void>;
  withdraw: (roomId: string, invitationId: string) => Promise<void>;
};

/** What a person does with groups. A call that fails rejects with its error. */
export function useGroupActions(): GroupActions {
  const client = useQueryClient();
  return useMemo(() => {
    const press = <T>(ask: () => Promise<T>): Promise<T> => pressed(client, ask);
    /** A room this person is in now, known before its screen opens. */
    const entered = (room: RoomView): RoomView => {
      client.setQueryData<RoomAccess>(roomKeys.access(room.id), () => ({ access: 'member', room }));
      refreshChatsNow(client);
      return room;
    };
    const dropInvitation = (invitationId: string): void => {
      client.setQueryData<Pages<InvitationsPage>>(groupKeys.invitations(), (held) =>
        held === undefined
          ? held
          : {
              ...held,
              pages: held.pages.map((page) => ({
                ...page,
                invitations: page.invitations.filter(({ id }) => id !== invitationId),
              })),
            },
      );
      void client.invalidateQueries({ queryKey: chatsKeys.unread() });
    };
    /** An answer to an invitation. One that is closed by now goes, and counts as new no more. */
    const answered = async <T>(invitationId: string, ask: () => Promise<T>): Promise<T> => {
      try {
        const answer = await press(ask);
        dropInvitation(invitationId);
        return answer;
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.code === 'invitation_closed' || error.code === 'not_found')
        ) {
          dropInvitation(invitationId);
        }
        throw error;
      }
    };
    /** A change of the group. One that is refused may mean that one's own part in it has changed. */
    const change = async <T>(roomId: string, ask: () => Promise<T>): Promise<T> => {
      try {
        return await press(ask);
      } catch (error) {
        void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
        throw error;
      }
    };
    const membersChanged = (roomId: string): void => {
      void client.invalidateQueries({ queryKey: groupKeys.members(roomId) });
      void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
    };
    return {
      create: async (body) => entered((await press(() => groupRequests.create(body))).room),
      accept: async (invitationId) => {
        const { room }: AcceptInvitationResponse = await answered(invitationId, () =>
          groupRequests.accept(invitationId),
        );
        return entered(room);
      },
      decline: async (invitationId) => {
        await answered(invitationId, () => groupRequests.decline(invitationId));
      },
      rename: async (roomId, name) => {
        entered(await change(roomId, () => groupRequests.rename(roomId, name)));
      },
      setRole: async (roomId, ref, role) => {
        await change(roomId, () => groupRequests.setRole(roomId, ref, role));
        membersChanged(roomId);
      },
      transfer: async (roomId, toRef) => {
        await change(roomId, () => groupRequests.transfer(roomId, toRef));
        // What one may do now differs: the caller goes on once it is known.
        await client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
        void client.invalidateQueries({ queryKey: groupKeys.members(roomId) });
      },
      removeMember: async (roomId, ref) => {
        await change(roomId, () => groupRequests.removeMember(roomId, ref));
        membersChanged(roomId);
      },
      invite: async (roomId, inviteeIds) => {
        await change(roomId, () => groupRequests.invite(roomId, inviteeIds));
        void client.invalidateQueries({ queryKey: groupKeys.sent(roomId) });
      },
      withdraw: async (roomId, invitationId) => {
        await change(roomId, () => groupRequests.withdraw(invitationId));
        void client.invalidateQueries({ queryKey: groupKeys.sent(roomId) });
      },
    };
  }, [client]);
}

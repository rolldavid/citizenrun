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

import { refreshChats } from '@/lib/realtime/refresh';

import { whenFree } from './busy';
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
      refreshChats(client);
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
    const membersChanged = (roomId: string): void => {
      void client.invalidateQueries({ queryKey: groupKeys.members(roomId) });
      void client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
    };
    return {
      create: async (body) => entered((await press(() => groupRequests.create(body))).room),
      accept: async (invitationId) => {
        const { room }: AcceptInvitationResponse = await press(() =>
          groupRequests.accept(invitationId),
        );
        dropInvitation(invitationId);
        return entered(room);
      },
      decline: async (invitationId) => {
        await press(() => groupRequests.decline(invitationId));
        dropInvitation(invitationId);
      },
      rename: async (roomId, name) => {
        entered(await press(() => groupRequests.rename(roomId, name)));
      },
      setRole: async (roomId, ref, role) => {
        await press(() => groupRequests.setRole(roomId, ref, role));
        membersChanged(roomId);
      },
      transfer: async (roomId, toRef) => {
        await press(() => groupRequests.transfer(roomId, toRef));
        // What one may do now differs: the caller goes on once it is known.
        await client.invalidateQueries({ queryKey: roomKeys.access(roomId) });
        void client.invalidateQueries({ queryKey: groupKeys.members(roomId) });
      },
      removeMember: async (roomId, ref) => {
        await press(() => groupRequests.removeMember(roomId, ref));
        membersChanged(roomId);
      },
      invite: async (roomId, inviteeIds) => {
        await press(() => groupRequests.invite(roomId, inviteeIds));
        void client.invalidateQueries({ queryKey: groupKeys.sent(roomId) });
      },
      withdraw: async (roomId, invitationId) => {
        await press(() => groupRequests.withdraw(invitationId));
        void client.invalidateQueries({ queryKey: groupKeys.sent(roomId) });
      },
    };
  }, [client]);
}

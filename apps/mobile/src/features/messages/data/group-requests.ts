import { apiFetch } from '@citizenrun/shared';
import type {
  AcceptInvitationResponse,
  CreateGroupBody,
  CreateGroupResponse,
  GroupMember,
  GroupMembersPage,
  InvitationsPage,
  RoomView,
  SentInvitations,
} from '@citizenrun/shared';

import { sends } from './room-requests';

function cursorOf(cursor: string | null): string {
  return cursor === null ? '' : `?${new URLSearchParams({ cursor }).toString()}`;
}

function reads(signal: AbortSignal): RequestInit {
  return { method: 'GET', signal };
}

// The requests of groups. They come with the screens of groups alone, so no other page carries them.

export const groupRequests = {
  /** `createKey` stays the same for every try: one group is made. */
  create(body: CreateGroupBody): Promise<CreateGroupResponse> {
    return apiFetch<CreateGroupResponse>('/v1/groups', sends('POST', body));
  },
  rename(roomId: string, name: string): Promise<RoomView> {
    return apiFetch<RoomView>(`/v1/rooms/${roomId}`, sends('PATCH', { name }));
  },
  members(roomId: string, cursor: string | null, signal: AbortSignal): Promise<GroupMembersPage> {
    return apiFetch<GroupMembersPage>(
      `/v1/rooms/${roomId}/members${cursorOf(cursor)}`,
      reads(signal),
    );
  },
  /** A member is named by `ref`, never by an account. */
  setRole(
    roomId: string,
    ref: GroupMember['ref'],
    role: Exclude<GroupMember['role'], 'owner'>,
  ): Promise<void> {
    return apiFetch<undefined>(`/v1/rooms/${roomId}/members/${ref}/role`, sends('PUT', { role }));
  },
  transfer(roomId: string, toRef: GroupMember['ref']): Promise<void> {
    return apiFetch<undefined>(`/v1/rooms/${roomId}/transfer`, sends('POST', { toRef }));
  },
  removeMember(roomId: string, ref: GroupMember['ref']): Promise<void> {
    return apiFetch<undefined>(`/v1/rooms/${roomId}/members/${ref}`, sends('DELETE'));
  },
  invite(roomId: string, inviteeIds: readonly string[]): Promise<SentInvitations> {
    return apiFetch<SentInvitations>(
      `/v1/rooms/${roomId}/invitations`,
      sends('POST', { inviteeIds }),
    );
  },
  sent(roomId: string, signal: AbortSignal): Promise<SentInvitations> {
    return apiFetch<SentInvitations>(`/v1/rooms/${roomId}/invitations`, reads(signal));
  },
  withdraw(invitationId: string): Promise<void> {
    return apiFetch<undefined>(`/v1/invitations/${invitationId}`, sends('DELETE'));
  },
  invitations(cursor: string | null, signal: AbortSignal): Promise<InvitationsPage> {
    return apiFetch<InvitationsPage>(`/v1/invitations${cursorOf(cursor)}`, reads(signal));
  },
  accept(invitationId: string): Promise<AcceptInvitationResponse> {
    return apiFetch<AcceptInvitationResponse>(
      `/v1/invitations/${invitationId}/accept`,
      sends('POST'),
    );
  },
  decline(invitationId: string): Promise<void> {
    return apiFetch<undefined>(`/v1/invitations/${invitationId}/decline`, sends('POST'));
  },
};

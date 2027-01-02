import type { GroupMember, InvitationView, SentInvitation } from '@citizenrun/shared';

// What the server tells of a group because it is private. Of an ordinary group it tells null.

/** What a private group tells of itself before a yes: which room it is, and how many are in it. */
export type PrivateInvitation = { room: string; people: number; isFull: boolean };

export function privateInvitation({
  roomId,
  people,
  isFull,
}: InvitationView): PrivateInvitation | null {
  return roomId === null ? null : { room: roomId, people: people ?? 0, isFull: isFull === true };
}

/** Whose membership or invitation it is, also where the two do not see each other. */
export function accountOf(one: GroupMember | SentInvitation): string | null {
  const user = 'invitee' in one ? one.invitee : one.user;
  return one.account ?? user?.id ?? null;
}

import type { UserSummary } from '@citizenrun/shared';

import type { GroupQuestion, GroupStand, GroupWaits } from '@/lib/private-groups';
import { outOf } from '@/lib/private-groups-here';
import type { GroupOut } from '@/lib/private-groups-here';

import type { GroupChanges, GroupSomebody, RoomQuestion } from './room.types';

// What the client says of a private group, as the screens draw it. No React, no clock, no wording.

/** Who the accounts are, as the server names them: null for somebody who is not shown to this person. */
export type PeopleHere = { viewer: UserSummary; of: (account: string) => UserSummary | null };

const NO_CHANGES: GroupChanges = { comeIn: [], admins: [], noAdmins: [], gone: [], back: [] };

/** The question in the place of the bar, with people where the client has accounts. */
export function askedOf(
  { key, lead, comeIn, admins, noAdmins, gone, back }: GroupQuestion,
  { viewer, of }: PeopleHere,
): Pick<RoomQuestion, 'key' | 'viewer' | 'lead' | 'changes'> {
  const somebody = (account: string): GroupSomebody =>
    account === viewer.id ? 'viewer' : of(account);
  const person = (account: string): UserSummary | null =>
    account === viewer.id ? viewer : of(account);
  // Nobody can say yes to a lead without a name: then nothing of it is asked.
  if (lead?.next === null) return { key, viewer, lead: null, changes: NO_CHANGES };
  return {
    key,
    viewer,
    lead:
      lead === null
        ? null
        : { now: lead.now === null ? 'nobody' : somebody(lead.now), next: somebody(lead.next) },
    changes: {
      comeIn: comeIn.map(person),
      admins: admins.map(somebody),
      noAdmins: noAdmins.map(somebody),
      gone: gone.map(person),
      back: back.map(({ account, devices }) => ({
        somebody: somebody(account),
        devices: devices.map(({ name }) => name),
      })),
    },
  };
}

/** Whom a question is about. */
function accountsIn({ lead, comeIn, admins, noAdmins, gone, back }: GroupQuestion): string[] {
  return [
    ...[lead?.now, lead?.next].filter((account) => account != null),
    ...comeIn,
    ...admins,
    ...noAdmins,
    ...gone,
    ...back.map(({ account }) => account),
  ];
}

/** Everybody a stand names, whose names and faces a page needs. */
export function accountsOf(stand: GroupStand): string[] {
  if (stand.is === 'asked' || stand.is === 'unanswered') return accountsIn(stand.question);
  return stand.is === 'open' ? stand.declined.flatMap(accountsIn) : [];
}

/** The questions that were answered with no and can still be answered with yes. */
function declinedIn(stand: GroupStand | GroupWaits): readonly GroupQuestion[] {
  if (stand.is === 'unanswered') return [stand.question];
  return stand.is === 'open' ? stand.declined : [];
}

/** The question a no was given to that names this person; null where there is none. */
export function declinedAbout(
  stand: GroupStand | GroupWaits,
  account: string,
): GroupQuestion | null {
  return declinedIn(stand).find((question) => accountsIn(question).includes(account)) ?? null;
}

/** What a page of a group shows, by how the group stands on this device. */
export type GroupPlace =
  | { page: 'invited' }
  /** Its owner's device begins the encrypted group by itself. */
  | { page: 'begins' }
  | {
      page: 'chat';
      /** Of somebody who is out, how they went: what was written up to then is still here. */
      shut: GroupOut | 'leaving' | 'joining' | 'waiting' | 'noRoom' | 'undecided' | null;
      question: GroupQuestion | null;
    };

/**
 * `isOwner`: by the room. `again`: the question, answered with no, that the person has opened once more; it
 * counts only while it still stands.
 */
export function placeOf(
  stand: GroupStand | GroupWaits,
  { isOwner, again }: { isOwner: boolean; again: string | null },
): GroupPlace {
  const chat = (
    shut: Extract<GroupPlace, { page: 'chat' }>['shut'],
    question: GroupQuestion | null = null,
  ): GroupPlace => ({ page: 'chat', shut, question });
  const reopened = declinedIn(stand).find(({ key }) => key === again) ?? null;
  switch (stand.is) {
    case 'invited':
      return { page: 'invited' };
    case 'out':
      return chat(outOf(stand));
    case 'notBegun':
      return isOwner ? { page: 'begins' } : chat('joining');
    case 'leaving':
    case 'joining':
    case 'waiting':
    case 'noRoom':
      return chat(stand.is);
    case 'asked':
      return chat(null, stand.question);
    case 'unanswered':
      return reopened === null ? chat('undecided') : chat(null, reopened);
    case 'open':
      return chat(null, reopened);
  }
}

import type { GroupMember, UserSummary } from '@citizenrun/shared';

import type { GroupPeople, GroupQuestion, GroupStand, GroupWaits } from '@/lib/private-groups';
import { outOf } from '@/lib/private-groups-here';
import type { GroupOut } from '@/lib/private-groups-here';
import { accountOf } from '@/lib/private-rooms';

import type { KnownMember } from './group.build';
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
export function accountsIn({
  lead,
  comeIn,
  admins,
  noAdmins,
  gone,
  back,
}: GroupQuestion): string[] {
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

/**
 * The members of a private group: whom the room names, with the role they have by the keys. Once the room
 * has named all it tells, whoever is in the group beside them stands there without a name.
 * `stand`: how the group stands here, for the questions that were answered with no.
 */
export function membersByKeys(
  members: readonly GroupMember[],
  { people }: GroupPeople,
  { isWhole, stand }: { isWhole: boolean; stand: GroupStand | GroupWaits | null },
): KnownMember[] {
  const askedAbout = (account: string | null): Pick<KnownMember, 'isDeclined' | 'asks'> => {
    const question = account === null || stand === null ? null : declinedAbout(stand, account);
    if (question === null || account === null) return {};
    return { asks: question.key, isDeclined: question.comeIn.includes(account) };
  };
  const byAccount = new Map(people.map((one) => [one.account, one] as const));
  const named = members.map((one): KnownMember => {
    const account = accountOf(one);
    const held = account === null ? undefined : byAccount.get(account);
    if (account !== null) byAccount.delete(account);
    const about = askedAbout(account);
    if (held === undefined) return { ...one, ...about };
    const { role, isLeaving, isJoining } = held;
    return { ...one, role, isLeaving, isJoining, ...about };
  });
  if (!isWhole) return named;
  const unnamed = [...byAccount.values()].map(
    ({ account, role, isLeaving, isJoining }): KnownMember => ({
      ref: account,
      user: null,
      role,
      isLeaving,
      isJoining,
      ...askedAbout(account),
      isUnnamed: true,
    }),
  );
  return [...named, ...unnamed];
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

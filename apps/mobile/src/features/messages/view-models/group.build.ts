import type { GroupMember } from '@citizenrun/shared';

import type { GroupPeople } from '@/lib/private-groups';
import { accountOf } from '@/lib/private-rooms';

import type { GroupPerson } from './group.types';

const RANK: Readonly<Record<GroupMember['role'], number>> = { owner: 0, admin: 1, member: 2 };
const NOTHING = { setRole: false, makeOwner: false, remove: false } as const;

/** A member of the room, and in a private group what its keys say of them. */
export type KnownMember = Pick<GroupMember, 'ref' | 'user' | 'role'> & {
  isLeaving?: boolean;
  isDeclined?: boolean;
  /** The room does not name them to this person: nothing can be asked about them. */
  isUnnamed?: boolean;
};

/**
 * The members of a private group: whom the room names, with the role they have by the keys. Once the room
 * has named all it tells, whoever is in the group beside them stands there without a name.
 */
export function membersByKeys(
  members: readonly GroupMember[],
  { people }: GroupPeople,
  isWhole: boolean,
): KnownMember[] {
  const byAccount = new Map(people.map((one) => [one.account, one] as const));
  const named = members.map((one): KnownMember => {
    const account = accountOf(one);
    const held = account === null ? undefined : byAccount.get(account);
    if (account !== null) byAccount.delete(account);
    if (held === undefined) return one;
    const { role, isLeaving, isDeclined } = held;
    return { ...one, role, isLeaving, isDeclined };
  });
  if (!isWhole) return named;
  const unnamed = [...byAccount.values()].map(
    ({ account, role, isLeaving, isDeclined }): KnownMember => ({
      ref: account,
      user: null,
      role,
      isLeaving,
      isDeclined,
      isUnnamed: true,
    }),
  );
  return [...named, ...unnamed];
}

/**
 * Who is in the group, those who run it first, each with what the viewer may do. The server decides
 * by the same rules: the owner names admins and the next owner, and an admin removes members alone.
 */
export function groupPeople(
  members: readonly KnownMember[],
  viewer: { id: string | null; role: GroupMember['role'] },
): GroupPerson[] {
  const isOwner = viewer.role === 'owner';
  return members
    .map(({ ref, user, role, isLeaving, isDeclined, isUnnamed }): GroupPerson => {
      const isViewer = user !== null && user.id === viewer.id;
      const isUnderOwner = isOwner && !isViewer && role !== 'owner';
      return {
        ref,
        user,
        role,
        isViewer,
        ...(isLeaving === undefined ? {} : { isLeaving }),
        ...(isDeclined === undefined ? {} : { isDeclined }),
        can:
          isUnnamed === true
            ? NOTHING
            : {
                setRole: isUnderOwner,
                // Nobody hands a group to a person they cannot see.
                makeOwner: isUnderOwner && user !== null,
                remove: isUnderOwner || (viewer.role === 'admin' && !isViewer && role === 'member'),
              },
      };
    })
    .sort((a, b) => RANK[a.role] - RANK[b.role]);
}

export function canChange({ can }: GroupPerson): boolean {
  return can.setRole || can.makeOwner || can.remove;
}

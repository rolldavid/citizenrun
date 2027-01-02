import type { GroupMember } from '@citizenrun/shared';

import type { GroupPerson } from './group.types';

const RANK: Readonly<Record<GroupMember['role'], number>> = { owner: 0, admin: 1, member: 2 };
const NOTHING = { setRole: false, makeOwner: false, remove: false } as const;

/** A member of the room, and in a private group what its keys say of them. */
export type KnownMember = Pick<GroupMember, 'ref' | 'user' | 'role'> & {
  isLeaving?: boolean;
  isJoining?: boolean;
  isDeclined?: boolean;
  asks?: string;
  /** The room does not name them to this person: nothing can be asked about them. */
  isUnnamed?: boolean;
};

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
    .map(({ ref, user, role, isLeaving, isJoining, isDeclined, asks, isUnnamed }): GroupPerson => {
      const isViewer = user !== null && user.id === viewer.id;
      const isUnderOwner = isOwner && !isViewer && role !== 'owner';
      // Whoever is not in the group yet can only be let in, or taken out.
      const isInside = isJoining !== true && isDeclined !== true;
      return {
        ref,
        user,
        role,
        isViewer,
        ...(isLeaving === undefined ? {} : { isLeaving }),
        ...(isJoining === undefined ? {} : { isJoining }),
        ...(isDeclined === undefined ? {} : { isDeclined }),
        ...(asks === undefined ? {} : { asks }),
        can:
          isUnnamed === true
            ? NOTHING
            : {
                setRole: isUnderOwner && isInside,
                // Nobody hands a group to a person they cannot see.
                makeOwner: isUnderOwner && isInside && user !== null,
                remove: isUnderOwner || (viewer.role === 'admin' && !isViewer && role === 'member'),
              },
      };
    })
    .sort((a, b) => RANK[a.role] - RANK[b.role]);
}

export function canChange({ can }: GroupPerson): boolean {
  return can.setRole || can.makeOwner || can.remove;
}

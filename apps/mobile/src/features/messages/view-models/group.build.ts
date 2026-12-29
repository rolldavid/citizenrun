import type { GroupMember } from '@citizenrun/shared';

import type { GroupPerson } from './group.types';

const RANK: Readonly<Record<GroupMember['role'], number>> = { owner: 0, admin: 1, member: 2 };

/**
 * Who is in the group, those who run it first, each with what the viewer may do. The server decides
 * by the same rules: the owner names admins and the next owner, and an admin removes members alone.
 */
export function groupPeople(
  members: readonly GroupMember[],
  viewer: { id: string | null; role: GroupMember['role'] },
): GroupPerson[] {
  const isOwner = viewer.role === 'owner';
  return members
    .map(({ ref, user, role }): GroupPerson => {
      const isViewer = user !== null && user.id === viewer.id;
      const isUnderOwner = isOwner && !isViewer && role !== 'owner';
      return {
        ref,
        user,
        role,
        isViewer,
        can: {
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

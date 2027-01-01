import type { GroupMember } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { canChange, groupPeople } from './group.build';

function member(n: number, role: GroupMember['role'], hidden = false): GroupMember {
  const id = `01890000-0000-7000-8000-00000000480${String(n)}`;
  return {
    ref: `ref-${String(n)}`,
    role,
    account: null,
    user: hidden ? null : fixtureUser({ id }),
  };
}
const idOf = (n: number): string => `01890000-0000-7000-8000-00000000480${String(n)}`;

/** What the viewer may do, by the member's place: r role, o owner, x remove. */
function powers(viewer: { id: string; role: GroupMember['role'] }): string[] {
  const members = [
    member(1, 'member'),
    member(2, 'admin'),
    member(3, 'owner'),
    member(4, 'member', true),
  ];
  return groupPeople(members, viewer).map(
    ({ ref, can }) =>
      `${ref} ${can.setRole ? 'r' : ''}${can.makeOwner ? 'o' : ''}${can.remove ? 'x' : ''}`,
  );
}

describe('groupPeople', () => {
  it('puts those who run the group first, and tells the viewer what the server will allow', () => {
    expect(powers({ id: idOf(3), role: 'owner' })).toEqual([
      'ref-3 ',
      'ref-2 rox',
      'ref-1 rox',
      // Nobody hands a group to a person they cannot see.
      'ref-4 rx',
    ]);
    // An admin removes members, and nobody else.
    expect(powers({ id: idOf(2), role: 'admin' })).toEqual([
      'ref-3 ',
      'ref-2 ',
      'ref-1 x',
      'ref-4 x',
    ]);
    expect(powers({ id: idOf(1), role: 'member' })).toEqual([
      'ref-3 ',
      'ref-2 ',
      'ref-1 ',
      'ref-4 ',
    ]);
  });

  it('knows the viewer, who changes nothing about themselves', () => {
    const [owner] = groupPeople([member(3, 'owner')], { id: idOf(3), role: 'owner' });
    expect(owner?.isViewer).toBe(true);
    expect(owner === undefined || canChange(owner)).toBe(false);
  });
});

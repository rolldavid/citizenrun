import type { UserSummary } from '@citizenrun/shared';

import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { groupPeople } from './group.build';
import type { GroupViewModel } from './group.types';
import { newChatChosen, newChatPeople } from './new-chat.fixtures';

// An invented group and its people. No real person appears.

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(4700 + n).padStart(12, '0')}`;
}

function person(n: number, handle: string, name: string | null): UserSummary {
  return fixtureUser({ id: fixtureId(n), handle, name, avatar: null });
}

const VIEWER = person(0, 'test_viewer', 'Morgan Fixture');
const MEMBERS = [
  { ref: fixtureId(50), account: null, user: VIEWER, role: 'owner' },
  {
    ref: fixtureId(51),
    account: null,
    user: person(1, 'dana.okafor', 'Dana Okafor'),
    role: 'admin',
  },
  {
    ref: fixtureId(52),
    account: null,
    user: person(2, 'carol.wynn', 'Carol Wynn'),
    role: 'member',
  },
  { ref: fixtureId(53), account: null, user: person(3, 'test_river', null), role: 'member' },
  {
    ref: fixtureId(54),
    account: null,
    user: person(4, 'test_long', LONG_TEXT.personName),
    role: 'member',
  },
  { ref: fixtureId(55), account: null, user: null, role: 'member' },
] as const;

const noop = (): void => undefined;

const OWNED: GroupViewModel = {
  open: true,
  step: 'members',
  status: 'ready',
  people: groupPeople(MEMBERS, { id: VIEWER.id, role: 'owner' }),
  invited: [
    { id: fixtureId(80), user: person(5, 'test_jo', 'Jo Fixture') },
    { id: fixtureId(81), user: null },
  ],
  runs: true,
  person: null,
  question: null,
  search: newChatPeople.people,
  chosen: newChatPeople.chosen,
  name: 'Neighbors for Cedar Bend',
  nameError: null,
  busy: false,
  onRetry: noop,
  onPerson: noop,
  onProfile: noop,
  onSetAdmin: noop,
  onAsk: noop,
  onConfirm: noop,
  onInvite: noop,
  onSendInvitations: noop,
  onTakeBack: noop,
  onRename: noop,
  onName: noop,
  onSaveName: noop,
  onBack: null,
  onClose: noop,
  toast: null,
};
const ADMIN = OWNED.people[1] ?? null;
const MEMBER = OWNED.people[2] ?? null;
const CONFIRM: GroupViewModel = {
  ...OWNED,
  step: 'confirm',
  person: MEMBER,
  question: 'remove',
  onBack: noop,
};

export const group = OWNED;
/** So many people that they are searched. */
export const groupMany: GroupViewModel = {
  ...OWNED,
  people: groupPeople(
    Array.from({ length: 40 }, (_person, n) => ({
      ref: fixtureId(1_000 + n),
      account: null,
      user: n === 0 ? VIEWER : person(2_000 + n, `test_${String(n)}`, `Neighbor ${String(n)}`),
      role: n === 0 ? 'owner' : 'member',
    })),
    { id: VIEWER.id, role: 'owner' },
  ),
};
/** As somebody sees it who does not run it. */
export const groupAsMember: GroupViewModel = {
  ...OWNED,
  runs: false,
  invited: [],
  people: groupPeople(
    MEMBERS.map((each) => ({ ...each, role: each.role === 'owner' ? 'member' : each.role })),
    { id: VIEWER.id, role: 'member' },
  ),
};
export const groupLoading: GroupViewModel = {
  ...OWNED,
  status: 'loading',
  people: [],
  invited: [],
};
export const groupFailed: GroupViewModel = { ...OWNED, status: 'failed', people: [], invited: [] };
export const groupPerson: GroupViewModel = {
  ...OWNED,
  step: 'person',
  person: MEMBER,
  onBack: noop,
};
export const groupSealedPerson: GroupViewModel = { ...groupPerson, onReport: noop };
/** Somebody has left, and the devices of the others have not all taken it in. */
export const groupSealedLeaving: GroupViewModel = {
  ...OWNED,
  people: OWNED.people.map((one, at) => (at === 2 ? { ...one, isLeaving: true } : one)),
};
/** Somebody was not let in, and somebody has said yes and is not in the group yet. */
export const groupSealedNotIn: GroupViewModel = {
  ...OWNED,
  people: OWNED.people.map((one, at) =>
    at === 2
      ? { ...one, isDeclined: true, asks: 'not-in' }
      : at === 3
        ? { ...one, isJoining: true }
        : one,
  ),
};
/** What can be done about somebody who was not let in. */
export const groupSealedNotInPerson: GroupViewModel = {
  ...groupSealedPerson,
  person:
    MEMBER === null
      ? null
      : {
          ...MEMBER,
          isDeclined: true,
          asks: 'not-in',
          can: { setRole: false, makeOwner: false, remove: true },
        },
  onAnswer: noop,
};
/** A member who leads nothing sees who is in it, and nobody who is only invited. */
export const groupSealedMember: GroupViewModel = {
  ...groupSealedLeaving,
  runs: false,
  invited: [],
};
export const groupSealedDayFull: GroupViewModel = {
  ...OWNED,
  step: 'invite',
  chosen: { ...newChatChosen.chosen, isFull: true, dayMost: 50 },
  onBack: noop,
};
export const groupAdmin: GroupViewModel = { ...groupPerson, person: ADMIN };
export const groupRemove = CONFIRM;
export const groupSealedRemove: GroupViewModel = { ...CONFIRM, isSealed: true };
export const groupNewOwner: GroupViewModel = { ...CONFIRM, question: 'owner' };
export const groupHandOver: GroupViewModel = { ...CONFIRM, question: 'handOver' };
export const groupSuccessor: GroupViewModel = { ...OWNED, step: 'successor' };
export const groupInvite: GroupViewModel = {
  ...OWNED,
  step: 'invite',
  chosen: newChatChosen.chosen,
  onBack: noop,
};
export const groupRename: GroupViewModel = { ...OWNED, step: 'name', onBack: noop };

import type { GroupMember, RoomView } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { ROOM_ID, roomServer } from '../data/__fixtures__/room-server';

import type { GroupEntry } from './group.types';
import { useGroupViewModel } from './use-group-view-model';

// The system feature's index loads its screens: the web builds of these two libraries, as its own
// tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const ME = fixtureMe();
const AT = `/v1/rooms/${ROOM_ID}`;
const DANA = fixtureUser({ id: '01890000-0000-7000-8000-000000004901', handle: 'dana.okafor' });
const JO = fixtureUser({ id: '01890000-0000-7000-8000-000000004902', handle: 'test_jo' });
const DANA_REF = '01890000-0000-7000-8000-000000004911';
const SENT = {
  id: '01890000-0000-7000-8000-000000004921',
  invitee: JO,
  account: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  expiresAt: '2027-01-11T10:00:00.000Z',
};
const NO_CONTENT: StubReply = { kind: 'empty', status: 204 };

let stub: ApiStub;
let members: GroupMember[];
let onClose: ReturnType<typeof vi.fn<() => void>>;
let onLeave: ReturnType<typeof vi.fn<() => void>>;

function group(role: RoomView['role']): RoomView {
  return roomServer(0, { kind: 'group', subject: null, title: 'Neighbors', role, memberCount: 2 })
    .room;
}

function answer(more: Record<string, StubReply> = {}): void {
  const reply = (key: string, usual: StubReply): StubReply => more[key] ?? usual;
  stub.use([
    {
      method: 'GET',
      path: `${AT}/members`,
      reply: () => reply('members', json(200, { members, nextCursor: null })),
    },
    { method: 'GET', path: `${AT}/invitations`, reply: json(200, { invitations: [SENT] }) },
    {
      method: 'POST',
      path: `${AT}/invitations`,
      reply: reply('invite', json(201, { invitations: [SENT] })),
    },
    { method: 'PUT', path: `${AT}/members/${DANA_REF}/role`, reply: reply('role', NO_CONTENT) },
    { method: 'DELETE', path: `${AT}/members/${DANA_REF}`, reply: reply('remove', NO_CONTENT) },
    { method: 'POST', path: `${AT}/transfer`, reply: reply('transfer', NO_CONTENT) },
    { method: 'DELETE', path: `/v1/invitations/${SENT.id}`, reply: reply('withdraw', NO_CONTENT) },
    {
      method: 'PATCH',
      path: AT,
      reply: reply('rename', json(200, { ...group('owner'), title: 'New name' })),
    },
    {
      method: 'GET',
      path: '/v1/conversations',
      reply: json(200, {
        items: [
          {
            id: '01890000-0000-7000-8000-000000004931',
            other: JO,
            state: 'active',
            muted: false,
            unread: false,
            lastReadId: null,
            otherLastReadId: null,
            canSend: true,
            requestMessagesLeft: null,
            linksClickable: true,
            unverifiedCandidate: false,
            lastMessage: null,
            createdAt: '2026-12-01T12:00:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    },
  ]);
}

const sent = (): string[] =>
  stub.requests
    .filter(({ method }) => method !== 'GET')
    .map(
      ({ method, path, body }) =>
        `${method} ${path}${body == null ? '' : ` ${JSON.stringify(body)}`}`,
    );

const reads = (what: 'members' | 'invitations'): number =>
  stub.requests.filter(({ method, path }) => method === 'GET' && path === `${AT}/${what}`).length;

async function settle(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function run(action: () => void): Promise<void> {
  act(action);
  await settle();
}

async function open(role: RoomView['role'] = 'owner', entry: GroupEntry = 'members') {
  writeMeToCache(queryClient.get(), ME);
  members = [
    {
      ref: '01890000-0000-7000-8000-000000004910',
      user: fixtureUser({ id: ME.id }),
      account: null,
      role,
    },
    { ref: DANA_REF, user: DANA, account: null, role: 'member' },
  ];
  let room = group(role);
  const hook = renderHookWithClient(() =>
    useGroupViewModel({ room, open: true, entry, onClose, onLeave }),
  );
  await settle();
  return Object.assign(() => hook.result.current, {
    /** The person has another part in the group now. */
    as: async (next: RoomView['role']) => {
      room = group(next);
      hook.rerender();
      await settle();
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  onClose = vi.fn<() => void>();
  onLeave = vi.fn<() => void>();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
});

describe('useGroupViewModel', () => {
  it('reads the members, and what was sent only for those who run the group', async () => {
    answer();
    const vm = await open();
    expect(vm()).toMatchObject({ step: 'members', status: 'ready', runs: true, onBack: null });
    expect(vm().people.map(({ role, isViewer }) => [role, isViewer])).toEqual([
      ['owner', true],
      ['member', false],
    ]);
    expect(vm().invited).toEqual([{ id: SENT.id, user: JO }]);
    stub.requests.splice(0);
    queryClient.get().clear();
    const asMember = await open('member');
    expect(asMember()).toMatchObject({ runs: false, invited: [] });
    expect(stub.requests.map(({ path }) => path)).not.toContain(`${AT}/invitations`);
  });

  it('names a member by the ref alone, and asks before a removal', async () => {
    answer();
    const vm = await open();
    await run(() => {
      vm().onPerson(DANA_REF);
    });
    expect(vm()).toMatchObject({ step: 'person', person: { user: { id: DANA.id } } });
    await run(() => {
      vm().onAsk('remove');
    });
    expect(vm()).toMatchObject({ step: 'confirm', question: 'remove' });
    expect(sent()).toEqual([]);
    members = members.slice(0, 1);
    await run(() => {
      vm().onConfirm();
      vm().onConfirm();
    });
    expect(sent()).toEqual([`DELETE ${AT}/members/${DANA_REF}`]);
    expect(vm()).toMatchObject({ step: 'members', busy: false });
    expect(vm().people).toHaveLength(1);
  });

  it('goes back one step at a time', async () => {
    answer();
    const vm = await open();
    await run(() => {
      vm().onPerson(DANA_REF);
    });
    await run(() => {
      vm().onAsk('owner');
    });
    for (const step of ['person', 'members']) {
      await run(() => {
        vm().onBack?.();
      });
      expect(vm().step).toBe(step);
    }
    expect(vm().onBack).toBeNull();
  });

  it('makes an admin', async () => {
    answer();
    const vm = await open();
    await run(() => {
      vm().onPerson(DANA_REF);
    });
    await run(() => {
      vm().onSetAdmin(true);
    });
    expect(sent()).toEqual([`PUT ${AT}/members/${DANA_REF}/role {"role":"admin"}`]);
    expect(vm().step).toBe('members');
    // The list says so once it is read again.
    expect(reads('members')).toBe(2);
  });

  it('hands the group over before its owner leaves, and leaves only then', async () => {
    answer({ transfer: apiError(503, 'unavailable') });
    const vm = await open('owner', 'successor');
    expect(vm()).toMatchObject({ step: 'successor', onBack: null });
    await run(() => {
      vm().onPerson(DANA_REF);
    });
    expect(vm()).toMatchObject({ step: 'confirm', question: 'handOver' });
    await run(() => {
      vm().onConfirm();
    });
    // It failed: nobody left, and it can be asked again.
    expect(onLeave).not.toHaveBeenCalled();
    expect(vm()).toMatchObject({ step: 'confirm', busy: false, toast: { code: 'unavailable' } });
    answer();
    await run(() => {
      vm().onConfirm();
    });
    expect(sent().at(-1)).toBe(`POST ${AT}/transfer {"toRef":"${DANA_REF}"}`);
    expect([onClose, onLeave].map(({ mock }) => mock.calls.length)).toEqual([1, 1]);
  });

  it('opens the page of somebody one may do nothing about', async () => {
    answer();
    const vm = await open('member');
    await run(() => {
      vm().onPerson(DANA_REF);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/u/dana.okafor' }]);
  });

  it('invites, and marks who cannot be invited', async () => {
    answer({
      invite: apiError(422, 'invite_not_allowed', { fields: { 'inviteeIds.0': 'not_allowed' } }),
    });
    const vm = await open();
    await run(() => {
      vm().onInvite();
    });
    await run(() => {
      vm().chosen.onToggle(JO.id);
    });
    await run(() => {
      vm().onSendInvitations();
    });
    expect(vm()).toMatchObject({ step: 'invite', toast: null, chosen: { refused: [JO.id] } });
    answer();
    await run(() => {
      vm().chosen.onDropRefused();
    });
    await run(() => {
      vm().chosen.onToggle(JO.id);
    });
    await run(() => {
      vm().onSendInvitations();
    });
    expect(sent().at(-1)).toBe(`POST ${AT}/invitations {"inviteeIds":["${JO.id}"]}`);
    expect(vm()).toMatchObject({ step: 'members', chosen: { entries: [] } });
  });

  it('takes an invitation back', async () => {
    answer();
    const vm = await open();
    await run(() => {
      vm().onTakeBack(SENT.id);
    });
    expect(sent()).toEqual([`DELETE /v1/invitations/${SENT.id}`]);
    expect(reads('invitations')).toBe(2);
  });

  it('offers nothing of an admin to somebody who is none any more', async () => {
    answer();
    const vm = await open('admin');
    expect(vm().invited).toHaveLength(1);
    await run(() => {
      vm().onInvite();
    });
    expect(vm().step).toBe('invite');
    await vm.as('member');
    expect(vm()).toMatchObject({ step: 'members', runs: false, invited: [], onBack: null });
  });

  it('renames, begins with the name there is, and says what is wrong with the new one', async () => {
    answer();
    const vm = await open();
    await run(() => {
      vm().onRename();
    });
    expect(vm()).toMatchObject({ step: 'name', name: 'Neighbors' });
    await run(() => {
      vm().onName('  ');
    });
    await run(() => {
      vm().onSaveName();
    });
    expect(vm().nameError).toBe('required');
    expect(sent()).toEqual([]);
    await run(() => {
      vm().onName('New name');
    });
    await run(() => {
      vm().onSaveName();
    });
    expect(sent()).toEqual([`PATCH ${AT} {"name":"New name"}`]);
    expect(vm().step).toBe('members');
  });

  it('says that the members did not come, and asks again', async () => {
    answer({ members: apiError(404, 'not_found') });
    const vm = await open();
    expect(vm().status).toBe('failed');
    answer();
    await run(() => {
      vm().onRetry();
    });
    expect(vm().status).toBe('ready');
  });
});

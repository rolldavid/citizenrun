import type { InvitationView, Me, RoomView } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { showPrivateChats } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { endSession } from '@/lib/session-generation';
import { FIXTURE_USER_ID, fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { privateGroups } from '@/test/private-groups';
import type { PrivateGroupsStub } from '@/test/private-groups';
import { renderWithProviders, setViewport } from '@/test/render';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { loadChatParts } from '../components/ready-parts';
import { ROOM_ID, roomServer } from '../data/__fixtures__/room-server';
import { RoomScreen } from '../screens/room-screen';

import { useInvitationsViewModel } from './use-invitations-view-model';
import { useNewChatViewModel } from './use-new-chat-view-model';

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
vi.mock('expo-image', () => ({ Image: () => <div /> }));

// Private groups are closed: each group is what it was, and the encryption hears of none.

const INVITATION = '01890000-0000-7000-8000-000000006b21';
const room: RoomView = roomServer(0, {
  kind: 'group',
  subject: null,
  title: 'Library hours',
  role: 'owner',
  memberCount: 1,
}).room;
const invited: InvitationView = {
  id: INVITATION,
  groupName: room.title,
  inviter: fixtureUser(),
  roomId: null,
  people: null,
  isFull: null,
  createdAt: '2026-12-28T10:00:00.000Z',
  expiresAt: '2027-01-11T10:00:00.000Z',
};

const GROUPS = ['beginGroup', 'act', 'acted', 'leaveGroup', 'answerGroup', 'peopleOfGroup'];
let stub: ApiStub;
let held: PrivateGroupsStub;

/** A client of the version before groups. */
function withoutGroups(open: PrivateGroupsStub): OpenChats {
  const chats = Object.fromEntries(
    Object.entries(open.chats).filter(([name]) => ![...GROUPS, 'groupOf'].includes(name)),
  );
  return { ...open, chats: chats as OpenChats['chats'] };
}
function meWith(protectedGroups: Me['flags']['protectedGroups'] | null): Me {
  const me = fixtureMe();
  const { protectedGroups: _before, ...flags } = me.flags;
  const open = { ...flags, protectedChats: { enabled: true, message: null } };
  // A server of the version before says nothing of them.
  return {
    ...me,
    flags: protectedGroups === null ? (open as Me['flags']) : { ...open, protectedGroups },
  };
}
const off = { enabled: false, message: null };
const on = { enabled: true, message: null };

beforeAll(loadChatParts);
beforeEach(() => {
  setViewport(390, 844);
  stub = installApiStub([]);
  configureTestApiClient();
  stub.use([
    ...roomServer(1, room).routes(),
    {
      method: 'GET',
      path: '/v1/invitations',
      reply: () => json(200, { invitations: [invited], nextCursor: null }),
    },
    {
      method: 'GET',
      path: '/v1/conversations',
      reply: () => json(200, { items: [], nextCursor: null }),
    },
    {
      method: 'POST',
      path: '/v1/groups',
      reply: () => json(201, { room, invitations: [] }),
    },
    {
      method: 'POST',
      path: `/v1/invitations/${INVITATION}/accept`,
      reply: () => json(200, { room }),
    },
  ]);
  held = privateGroups(FIXTURE_USER_ID);
});
afterEach(() => {
  cleanup();
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
  resetRouterMock();
});

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

describe.each<[string, Me, (open: PrivateGroupsStub) => OpenChats]>([
  ['the server has not opened them', meWith(off), (open) => open],
  ['the server is of a version before them', meWith(null), (open) => open],
  ['the encryption is of a version before them', meWith(on), withoutGroups],
])('where %s', (_why, me, clientOf) => {
  beforeEach(() => {
    writeMeToCache(queryClient.get(), me);
    act(() => {
      showPrivateChats({ status: 'open', open: clientOf(held) });
    });
  });
  const posts = (): string[] =>
    stub.requests.filter(({ method }) => method === 'POST').map(({ path }) => path);
  const hearsNothing = (): void => {
    expect(held.asked).toEqual([]);
    expect(held.chats.groupOf).not.toHaveBeenCalled();
    expect(held.chats.peopleOfGroup).not.toHaveBeenCalled();
  };

  it('opens a group with its readable messages and its bar', async () => {
    renderWithProviders(
      <QueryClientProvider client={queryClient.get()}>
        <RoomScreen kind="group" routeId={ROOM_ID} />
      </QueryClientProvider>,
    );
    await settle();
    expect(await screen.findByTestId('messages.composer')).toBeTruthy();
    expect(screen.getAllByTestId('messages.bubble')).toHaveLength(1);
    expect(screen.queryByTestId('messages.encrypted')).toBeNull();
    hearsNothing();
  });

  it('draws an invitation as before, and joins with the request alone', async () => {
    const hook = renderHookWithClient(() => useInvitationsViewModel());
    await settle();
    expect(hook.result.current.items).toEqual([invited]);
    act(() => {
      hook.result.current.onAccept(INVITATION);
    });
    await settle();
    expect(posts()).toEqual([`/v1/invitations/${INVITATION}/accept`]);
    hearsNothing();
  });

  it('makes a group with the request alone', async () => {
    const hook = renderHookWithClient(() =>
      useNewChatViewModel({ open: true, sharing: null, onClose: () => undefined }),
    );
    await settle();
    act(() => {
      hook.result.current.onGroup();
    });
    act(() => {
      hook.result.current.onName('Library hours');
    });
    act(hook.result.current.onCreate);
    await settle();
    expect(posts()).toEqual(['/v1/groups']);
    hearsNothing();
  });
});

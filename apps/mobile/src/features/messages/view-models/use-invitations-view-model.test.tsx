import type { InvitationView } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { setScreenFocused } from '@/test/router';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { ROOM_ID, roomServer } from '../data/__fixtures__/room-server';
import { chatsKeys } from '../data/use-chats';

import { useInvitationsViewModel } from './use-invitations-view-model';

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

const invitation = (n: number): InvitationView => ({
  id: `01890000-0000-7000-8000-00000000500${String(n)}`,
  groupName: `Group ${String(n)}`,
  inviter: fixtureUser(),
  ...{ roomId: null, people: null, isFull: null },
  createdAt: '2026-12-28T10:00:00.000Z',
  expiresAt: '2027-01-11T10:00:00.000Z',
});
const [ONE, TWO, THREE] = [invitation(1), invitation(2), invitation(3)];

let stub: ApiStub;
let open: InvitationView[];

function answer(more: { accept?: StubReply; decline?: StubReply; list?: StubReply } = {}): void {
  stub.use([
    {
      method: 'GET',
      path: '/v1/invitations',
      reply: ({ query }) =>
        more.list ??
        (query['cursor'] === 'next'
          ? json(200, { invitations: [THREE], nextCursor: null })
          : json(200, { invitations: open, nextCursor: open.length > 1 ? 'next' : null })),
    },
    ...[ONE, TWO].flatMap(({ id }) => [
      {
        method: 'POST' as const,
        path: `/v1/invitations/${id}/accept`,
        reply:
          more.accept ??
          json(200, { room: roomServer(0, { kind: 'group', subject: null, title: 'Group' }).room }),
      },
      {
        method: 'POST' as const,
        path: `/v1/invitations/${id}/decline`,
        reply: more.decline ?? { kind: 'empty' as const, status: 204 },
      },
    ]),
  ]);
}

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

async function draw() {
  const hook = renderHookWithClient(() => useInvitationsViewModel());
  await settle();
  return () => hook.result.current;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  open = [ONE, TWO];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
});

describe('useInvitationsViewModel', () => {
  it('lists what waits, and more when it is asked for', async () => {
    answer();
    const vm = await draw();
    expect(vm().items.map(({ groupName }) => groupName)).toEqual(['Group 1', 'Group 2']);
    expect(vm()).toMatchObject({ status: 'ready', more: 'idle' });
    await run(() => {
      vm().onMore();
    });
    expect(vm().items).toHaveLength(3);
    expect(vm().more).toBeNull();
  });

  it('opens the group once it is accepted, asks once, and drops the row', async () => {
    answer();
    const vm = await draw();
    open = [TWO];
    await run(() => {
      vm().onAccept(ONE.id);
      vm().onAccept(ONE.id);
      vm().onDecline(TWO.id);
    });
    expect(stub.requests.filter(({ method }) => method === 'POST').map(({ path }) => path)).toEqual(
      [`/v1/invitations/${ONE.id}/accept`],
    );
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/group/${ROOM_ID}` }]);
    expect(vm().items.map(({ id }) => id)).not.toContain(ONE.id);
    expect(vm().answering).toBeNull();
  });

  it('opens nothing for somebody who went on to another page', async () => {
    answer();
    const vm = await draw();
    await run(() => {
      vm().onAccept(ONE.id);
      setScreenFocused(false);
    });
    setScreenFocused(true);
    expect(stub.requests.filter(({ method }) => method === 'POST')).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('declines without going anywhere', async () => {
    answer();
    const vm = await draw();
    open = [TWO];
    await run(() => {
      vm().onDecline(ONE.id);
    });
    expect(vm().items.map(({ id }) => id)).not.toContain(ONE.id);
    expect(routerCalls).toEqual([]);
  });

  it('says that one is no longer open, and takes it away', async () => {
    answer({ accept: apiError(409, 'invitation_closed') });
    const vm = await draw();
    queryClient.get().setQueryData(chatsKeys.unread(), { count: 1 });
    open = [TWO];
    await run(() => {
      vm().onAccept(ONE.id);
    });
    expect(vm().toast).toEqual({ seq: 1, code: 'invitation_closed' });
    expect(vm().items.map(({ id }) => id)).toEqual([TWO.id]);
    // It counts as new no more.
    expect(queryClient.get().getQueryState(chatsKeys.unread())?.isInvalidated).toBe(true);
    expect(routerCalls).toEqual([]);
  });

  it('keeps one that is refused for another reason', async () => {
    answer({ accept: apiError(409, 'chat_limit') });
    const vm = await draw();
    await run(() => {
      vm().onAccept(ONE.id);
    });
    expect(vm().toast?.code).toBe('chat_limit');
    expect(vm().items).toHaveLength(2);
  });

  it('says that they did not come', async () => {
    answer({ list: apiError(404, 'not_found') });
    const vm = await draw();
    expect(vm().status).toBe('failed');
  });
});

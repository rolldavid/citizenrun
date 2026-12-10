import type { Me, NotificationView, NotificationsPage } from '@citizenrun/shared';
import { getListNotificationsInfiniteQueryKey } from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { meQueryKey, writeMeToCache } from '@/features/system';
import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { pushFake } from '@/test/platform/push';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, setScreenFocused } from '@/test/router-mock';

import { ACTIVITY_PAGE_SIZE } from '../data/notification-pages';

import type { ActivityViewModel } from './activity.types';
import { useActivityViewModel } from './use-activity-view-model';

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

const LIST = '/v1/notifications';
const READ = '/v1/notifications/read';
const OFFICE = {
  id: '01890000-0000-7000-8000-000000001960',
  slug: 'fixture-county-treasurer',
  title: 'Fixture County Treasurer',
  jurisdictionName: 'Fixture County',
  officeTypeId: 'county-treasurer',
};
const ACTOR = {
  id: '01890000-0000-7000-8000-000000001961',
  handle: 'test_ames',
  name: 'Ames Fixture',
  avatar: null,
  claimedPerson: null,
  viewer: { following: false },
};

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(1900 + n).padStart(12, '0')}`;
}

function declared(n: number, read: boolean): NotificationView {
  return {
    id: id(n),
    createdAt: `2027-03-05T${String(10 + (n % 10)).padStart(2, '0')}:00:00.000Z`,
    read,
    pinned: false,
    count: 1,
    actors: [ACTOR],
    actorCount: 1,
    type: 'public_declaration',
    office: OFFICE,
    declarationId: id(100 + n),
  };
}

function changed(n: number): NotificationView {
  return {
    id: id(n),
    createdAt: '2027-03-05T09:00:00.000Z',
    read: false,
    pinned: true,
    count: 1,
    actors: [],
    actorCount: 0,
    type: 'deadline_changed',
    office: OFFICE,
    electionId: null,
    declarationId: id(100 + n),
    changedFields: ['closes_on'],
  };
}

const UNREAD_A = declared(1, false);
const UNREAD_B = declared(2, false);
const READ_C = declared(3, true);
const PINNED = changed(4);

const FIRST: NotificationsPage = {
  items: [UNREAD_A, UNREAD_B, READ_C],
  pinned: [PINNED],
  nextCursor: null,
};

let stub: ApiStub;

type Pages = Readonly<Record<string, StubReply>>;

/** Answers E-NOTIF-01 by cursor ('' for the first page) and E-NOTIF-02 with `read`. */
function answer(pages: Pages | ((request: RecordedRequest) => StubReply), read: StubReply): void {
  stub.use([
    {
      method: 'GET',
      path: LIST,
      reply: (request) =>
        typeof pages === 'function'
          ? pages(request)
          : (pages[request.query.cursor ?? ''] ?? apiError(400, 'invalid_cursor')),
    },
    { method: 'POST', path: READ, reply: read },
  ]);
}

function requestsTo(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

function readBodies(): unknown[] {
  return requestsTo('POST', READ).map((request) => request.body);
}

/** Lets the answers, the query's notifications and the effects arrive without moving the clock. */
async function flush(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}

async function focus(focused: boolean): Promise<void> {
  act(() => {
    setScreenFocused(focused);
  });
  await flush();
}

function readyData(vm: ActivityViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function render(me: Me = fixtureMe({ unreadNotifications: 3 })) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useActivityViewModel());
  await flush();
  return hook;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Denied: the device state registers nothing, so every request here is the list's or the read's.
  pushFake.scriptPermission('denied');
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetPushRegistration();
  resetRouterMock();
  resetNavigationState();
  queryClientFake.setOnline(true);
});

describe('useActivityViewModel', () => {
  it('marks the loaded unread heads one second after focus', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    expect(hook.result.current.status).toBe('ready');
    expect(requestsTo('GET', LIST)[0]?.query).toEqual({ limit: String(ACTIVITY_PAGE_SIZE) });

    await advance(999);
    expect(readBodies()).toEqual([]);

    await advance(1);
    expect(readBodies()).toEqual([{ ids: [UNREAD_A.id, UNREAD_B.id] }]);
    expect(queryClient.get().getQueryData<Me>(meQueryKey())?.unreadNotifications).toBe(1);
    // The dots stay for this visit: the rows keep read: false.
    const rows = readyData(hook.result.current).days.flatMap((day) => day.rows);
    expect(rows.filter((row) => !row.notification.read)).toHaveLength(2);
  });

  it('does not mark while another screen covers it', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    await render();
    await advance(500);
    await focus(false);
    await advance(2000);
    expect(readBodies()).toEqual([]);

    await focus(true);
    await advance(999);
    expect(readBodies()).toEqual([]);
    await advance(1);
    expect(readBodies()).toEqual([{ ids: [UNREAD_A.id, UNREAD_B.id] }]);
  });

  it('does not send an id twice', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    await advance(1000);
    expect(readBodies()).toHaveLength(1);

    act(() => {
      readyData(hook.result.current).onRefresh();
    });
    await flush();
    expect(requestsTo('GET', LIST)).toHaveLength(2);
    await advance(3000);
    expect(readBodies()).toHaveLength(1);
  });

  it('retries a failed id at the next focus', async () => {
    answer({ '': json(200, FIRST) }, apiError(500, 'internal'));
    await render();
    await advance(1000);
    expect(readBodies()).toEqual([{ ids: [UNREAD_A.id, UNREAD_B.id] }]);

    await focus(false);
    await focus(true);
    await advance(1000);
    expect(readBodies()).toEqual([
      { ids: [UNREAD_A.id, UNREAD_B.id] },
      { ids: [UNREAD_A.id, UNREAD_B.id] },
    ]);
  });

  it('marks a pinned row only when pressed', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    await advance(1000);
    expect(readBodies()).toHaveLength(1);
    expect(JSON.stringify(readBodies())).not.toContain(PINNED.id);

    const pinnedRow = readyData(hook.result.current).pinned[0];
    expect(pinnedRow?.notification.id).toBe(PINNED.id);
    act(() => {
      pinnedRow?.onOpen();
    });
    await flush();
    expect(readBodies()[1]).toEqual({ ids: [PINNED.id] });
    expect(requestsTo('GET', LIST)).toHaveLength(2);
    expect(routerCalls).toEqual([]);
  });

  it('marks an ordinary row when pressed and does not navigate', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    const row = readyData(hook.result.current).days[0]?.rows[2];
    expect(row?.notification.id).toBe(READ_C.id);
    expect(row?.href).toBe('/office/fixture-county-treasurer');
    act(() => {
      row?.onOpen();
    });
    await flush();
    expect(readBodies()).toEqual([{ ids: [READ_C.id] }]);
    // An unpinned row needs no refetch.
    expect(requestsTo('GET', LIST)).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('refetches when the tab regains focus', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    await render();
    expect(requestsTo('GET', LIST)).toHaveLength(1);
    await focus(false);
    expect(requestsTo('GET', LIST)).toHaveLength(1);
    await focus(true);
    expect(requestsTo('GET', LIST)).toHaveLength(2);
  });

  it('pages', async () => {
    const second = { items: [declared(5, true)], pinned: [], nextCursor: null };
    let secondFails = true;
    answer(
      (request) => {
        const cursor = request.query.cursor ?? '';
        if (cursor === '') return json(200, { ...FIRST, nextCursor: 'c1' });
        if (cursor === 'c1') return secondFails ? apiError(500, 'internal') : json(200, second);
        return apiError(400, 'invalid_cursor');
      },
      json(200, { unread: 1 }),
    );
    const hook = await render();
    expect(readyData(hook.result.current).list.status).toBe('ready');

    act(() => {
      readyData(hook.result.current).list.onEndReached();
    });
    await flush();
    expect(requestsTo('GET', LIST).map((request) => request.query.cursor)).toEqual([
      undefined,
      'c1',
    ]);
    expect(readyData(hook.result.current).list.status).toBe('moreFailed');

    secondFails = false;
    act(() => {
      readyData(hook.result.current).list.onRetryMore();
    });
    await flush();
    expect(requestsTo('GET', LIST).map((request) => request.query.cursor)).toEqual([
      undefined,
      'c1',
      'c1',
    ]);
    expect(readyData(hook.result.current).list.status).toBe('end');
    expect(
      readyData(hook.result.current).days.flatMap((day) => day.rows.map((r) => r.notification.id)),
    ).toContain(id(5));

    act(() => {
      readyData(hook.result.current).list.onEndReached();
    });
    await flush();
    expect(requestsTo('GET', LIST)).toHaveLength(3);
  });

  it("carries the device's zone", async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    expect(readyData(hook.result.current).zone).toBe('America/Chicago');
    expect(readyData(hook.result.current).exploreHref).toBe('/explore');
    expect(readyData(hook.result.current).push).toMatchObject({
      supported: true,
      permission: 'denied',
    });
  });

  it('waits for the permission', async () => {
    vi.spyOn(push, 'getPermission').mockReturnValue(new Promise(() => undefined));
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    expect(requestsTo('GET', LIST)).toHaveLength(1);
    expect(hook.result.current.status).toBe('loading');
    await advance(2000);
    expect(readBodies()).toEqual([]);
  });

  describe('generic states', () => {
    it('a failed first load is an error', async () => {
      answer({ '': apiError(500, 'internal') }, json(200, { unread: 1 }));
      const hook = await render();
      expect(hook.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });

    it('no cache offline is offline', async () => {
      queryClientFake.setOnline(false);
      answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
      const hook = await render();
      expect(hook.result.current.status).toBe('offline');
      expect(requestsTo('GET', LIST)).toEqual([]);
    });

    it('cached offline is stale and marks nothing', async () => {
      queryClient
        .get()
        .setQueryData(getListNotificationsInfiniteQueryKey({ limit: ACTIVITY_PAGE_SIZE }), {
          pages: [FIRST],
          pageParams: [undefined],
        });
      queryClientFake.setOnline(false);
      answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
      const hook = await render();
      expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
      await advance(1000);
      expect(readBodies()).toEqual([]);
      // A writing callback does nothing while offline.
      act(() => {
        readyData(hook.result.current).pinned[0]?.onOpen();
      });
      await flush();
      expect(readBodies()).toEqual([]);
    });
  });

  it('following back from Activity is optimistic', async () => {
    const follower = { ...ACTOR, id: id(60), handle: 'test_bell', name: 'Bell Fixture' };
    const followPath = `/v1/users/${follower.id}/follow`;
    let followedOnServer = false;
    const followRow = (): NotificationView => ({
      id: id(61),
      createdAt: '2027-03-05T12:00:00.000Z',
      read: true,
      pinned: false,
      count: 1,
      actors: [{ ...follower, viewer: { following: followedOnServer } }],
      actorCount: 1,
      type: 'follow',
    });
    stub.use([
      {
        method: 'GET',
        path: LIST,
        reply: () => json(200, { items: [followRow()], pinned: [], nextCursor: null }),
      },
      { method: 'POST', path: READ, reply: json(200, { unread: 0 }) },
      {
        method: 'POST',
        path: followPath,
        reply: () => {
          followedOnServer = true;
          return json(200, { following: true, followerCount: 1 });
        },
      },
    ]);
    // The follow is held until released; every other request goes straight through.
    const stubbed = globalThis.fetch;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(followPath)) await gate;
      return stubbed(input, init);
    });

    const hook = await render();
    const action = () => readyData(hook.result.current).days[0]?.rows[0]?.action ?? null;
    expect(readyData(hook.result.current).days[0]?.rows[0]?.href).toBe('/u/test_bell');
    expect(action()).toMatchObject({ kind: 'follow', following: false });

    act(() => {
      const current = action();
      if (current?.kind !== 'follow') throw new Error('expected a follow action');
      current.onToggle();
    });
    await flush();
    // The button flips before the server answers.
    expect(requestsTo('POST', followPath)).toEqual([]);
    expect(action()).toMatchObject({ kind: 'follow', following: true });

    release();
    await flush();
    expect(requestsTo('POST', followPath)).toHaveLength(1);
    expect(action()).toMatchObject({ kind: 'follow', following: true });
  });
});

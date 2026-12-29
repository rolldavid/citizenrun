import type { Me, NotificationView, NotificationsPage, PersonSummary } from '@citizenrun/shared';
import { getListNotificationsInfiniteQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { meQueryKey, writeMeToCache } from '@/features/system';
import {
  markNavigationReady,
  resetNavigationState,
  takeClaimDialogRequest,
} from '@/lib/navigation';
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

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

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

/** The unread rows of the screen, the pinned ones first. */
function unreadIds(vm: ActivityViewModel): string[] {
  const { pinned, days } = readyData(vm);
  return [...pinned, ...days.flatMap((day) => day.rows)]
    .filter((row) => !row.notification.read)
    .map((row) => row.notification.id);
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
  it('reads no row by being looked at', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    expect(hook.result.current.status).toBe('ready');
    expect(requestsTo('GET', LIST)[0]?.query).toEqual({ limit: String(ACTIVITY_PAGE_SIZE) });
    await advance(60_000);
    expect(readBodies()).toEqual([]);
    expect(unreadIds(hook.result.current)).toEqual([PINNED.id, UNREAD_A.id, UNREAD_B.id]);
  });

  it('a row is read when it is opened, and its mark goes at once', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 2 }));
    const hook = await render();
    const row = readyData(hook.result.current).days[0]?.rows[0];
    expect(row?.notification.id).toBe(UNREAD_A.id);
    act(() => {
      row?.onOpen();
    });
    await flush();
    expect(readBodies()).toEqual([{ ids: [UNREAD_A.id] }]);
    expect(unreadIds(hook.result.current)).toEqual([PINNED.id, UNREAD_B.id]);
    expect(queryClient.get().getQueryData<Me>(meQueryKey())?.unreadNotifications).toBe(2);
    // An unpinned row needs no new read of the list, and the link itself opens the page.
    expect(requestsTo('GET', LIST)).toHaveLength(1);
    expect(routerCalls).toEqual([]);
  });

  it('an opened pinned row is read, and the list asked again for its place', async () => {
    answer({ '': json(200, FIRST) }, json(200, { unread: 1 }));
    const hook = await render();
    const pinnedRow = readyData(hook.result.current).pinned[0];
    expect(pinnedRow?.notification.id).toBe(PINNED.id);
    act(() => {
      pinnedRow?.onOpen();
    });
    await flush();
    expect(readBodies()).toEqual([{ ids: [PINNED.id] }]);
    expect(requestsTo('GET', LIST)).toHaveLength(2);
    expect(routerCalls).toEqual([]);
  });

  it('marks all as read up to the newest row shown, once, and then offers it no more', async () => {
    let served = FIRST;
    stub.use([
      { method: 'GET', path: LIST, reply: () => json(200, served) },
      { method: 'POST', path: READ, reply: json(200, { unread: 0 }) },
    ]);
    const hook = await render();
    const onMarkAllRead = readyData(hook.result.current).onMarkAllRead;
    const read = (n: NotificationView): NotificationView => ({ ...n, read: true });
    served = { ...FIRST, items: [...FIRST.pinned, ...FIRST.items].map(read), pinned: [] };
    act(() => {
      onMarkAllRead?.();
    });
    // Gone at the press, before the server answers.
    expect(readyData(hook.result.current).onMarkAllRead).toBeNull();
    expect(unreadIds(hook.result.current)).toEqual([]);
    await flush();
    const newest = [PINNED, UNREAD_A, UNREAD_B, READ_C]
      .map((n) => n.id)
      .sort()
      .at(-1);
    expect(readBodies()).toEqual([{ upTo: newest }]);
    expect(queryClient.get().getQueryData<Me>(meQueryKey())?.unreadNotifications).toBe(0);
    expect(readyData(hook.result.current).onMarkAllRead).toBeNull();
    expect(readyData(hook.result.current).pinned).toEqual([]);
  });

  it('offers mark all as read again when it failed', async () => {
    answer({ '': json(200, FIRST) }, apiError(500, 'internal'));
    const hook = await render();
    act(() => {
      readyData(hook.result.current).onMarkAllRead?.();
    });
    await flush();
    expect(unreadIds(hook.result.current)).toEqual([PINNED.id, UNREAD_A.id, UNREAD_B.id]);
    expect(readyData(hook.result.current).onMarkAllRead).not.toBeNull();
  });

  it('offers it while the count of the menu is not zero, though no row shown is unread', async () => {
    const quiet = { items: [READ_C], pinned: [], nextCursor: 'more' };
    answer({ '': json(200, quiet) }, json(200, { unread: 0 }));
    const hook = await render(fixtureMe({ unreadNotifications: 2 }));
    expect(readyData(hook.result.current).onMarkAllRead).not.toBeNull();
    act(() => {
      readyData(hook.result.current).onMarkAllRead?.();
    });
    await flush();
    expect(readyData(hook.result.current).onMarkAllRead).toBeNull();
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
      expect(readyData(hook.result.current).onMarkAllRead).toBeNull();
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

  describe('the claim prompt', () => {
    const PERSON: PersonSummary = {
      id: id(70),
      slug: 'fixture-candidate-ortiz',
      name: 'Fixture Candidate Ortiz',
      party: null,
      partyLabel: {
        kind: 'unknown',
        key: null,
        name: null,
        lines: [],
        sourceUrl: null,
        asOf: null,
        stale: false,
        conflict: false,
      },
      photo: null,
      photoCredit: null,
      claimed: false,
      rosterOnly: false,
      retiredAt: null,
      viewer: { following: false },
    };
    const PERSON_PATH = `/v1/people/${PERSON.id}`;
    const CLAIM_PATH = `/v1/people/${PERSON.id}/claims`;
    const PROMPT: NotificationView = {
      id: id(71),
      createdAt: '2027-03-05T11:00:00.000Z',
      read: false,
      pinned: true,
      count: 1,
      actors: [],
      actorCount: 0,
      type: 'claim_prompt',
      office: OFFICE,
      person: PERSON,
      candidacyId: id(72),
    };

    /** The person page's read (E-PPL-01): only the parts the claim action reads are kept. */
    function personDetail(fields: {
      claimStatus: 'pending' | 'approved' | 'rejected' | 'revoked' | null;
      claims: boolean;
    }): StubReply {
      return json(200, {
        ...PERSON,
        tools: { claims: fields.claims, links: true, help: true },
        viewer: {
          following: false,
          isOwner: false,
          claimStatus: fields.claimStatus,
          photoPending: false,
          pendingClaim: null,
        },
      });
    }

    function answerWithPrompt(person: StubReply): void {
      stub.use([
        {
          method: 'GET',
          path: LIST,
          reply: json(200, { items: [], pinned: [PROMPT], nextCursor: null }),
        },
        { method: 'POST', path: READ, reply: json(200, { unread: 0 }) },
        { method: 'GET', path: PERSON_PATH, reply: person },
      ]);
    }

    function pinnedAction(vm: ActivityViewModel) {
      return readyData(vm).pinned[0]?.action ?? null;
    }

    // Real timers: the person read answers after the list, and the wait polls for it.
    beforeEach(() => {
      vi.useRealTimers();
    });

    async function renderReady() {
      writeMeToCache(queryClient.get(), fixtureMe({ unreadNotifications: 1 }));
      const hook = renderHookWithClient(() => useActivityViewModel());
      await waitFor(() => {
        expect(requestsTo('GET', PERSON_PATH)).toHaveLength(1);
        expect(hook.result.current.status).toBe('ready');
      });
      return hook;
    }

    it("This is me opens the person page's dialog", async () => {
      answerWithPrompt(personDetail({ claimStatus: null, claims: true }));
      markNavigationReady();
      const hook = await renderReady();
      const action = pinnedAction(hook.result.current);
      expect(action).toMatchObject({ kind: 'claim', status: 'idle' });

      act(() => {
        if (action?.kind !== 'claim') throw new Error('expected a claim action');
        action.onPress();
      });
      // The person page is asked for its dialog, then opened.
      expect(takeClaimDialogRequest(PERSON.id)).toBe(true);
      expect(routerCalls).toEqual([{ op: 'push', path: '/c/fixture-candidate-ortiz' }]);
      // Nothing is sent: no claim, and the prompt is not marked read by the press.
      expect(stub.requests.filter((request) => request.path === CLAIM_PATH)).toEqual([]);
      expect(requestsTo('POST', READ)).toEqual([]);
      const vm = hook.result.current;
      expect(readyData(vm).pinned.map((row) => row.notification.id)).toEqual([PROMPT.id]);
      expect(pinnedAction(vm)).toMatchObject({ kind: 'claim', status: 'idle' });
    });

    it('shows a pending claim as sent', async () => {
      answerWithPrompt(personDetail({ claimStatus: 'pending', claims: true }));
      markNavigationReady();
      const hook = await renderReady();
      await waitFor(() => {
        expect(pinnedAction(hook.result.current)).toMatchObject({ kind: 'claim', status: 'sent' });
      });
      act(() => {
        const action = pinnedAction(hook.result.current);
        if (action?.kind !== 'claim') throw new Error('expected a claim action');
        action.onPress();
      });
      // A sent action does nothing.
      expect(takeClaimDialogRequest(PERSON.id)).toBe(false);
      expect(routerCalls).toEqual([]);
    });

    it('hides the action when the profile cannot be claimed', async () => {
      answerWithPrompt(personDetail({ claimStatus: null, claims: false }));
      const hook = await renderReady();
      await waitFor(() => {
        expect(pinnedAction(hook.result.current)).toBeNull();
      });
      expect(readyData(hook.result.current).pinned[0]?.notification.id).toBe(PROMPT.id);
    });

    it('starts idle while the person has not answered', async () => {
      answerWithPrompt({ kind: 'hang' });
      const hook = await renderReady();
      expect(pinnedAction(hook.result.current)).toMatchObject({ kind: 'claim', status: 'idle' });
    });
  });
});

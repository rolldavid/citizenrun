import type { BlockedUserView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ViewState } from '@/lib/view-state';
import {
  FIXTURE_AMES_ID,
  FIXTURE_BELL_ID,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useSettingsBlockedViewModel } from './use-settings-blocked-view-model';

// The safety feature's index also exports its overlays. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the
// module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const BLOCKED_AT = '2027-01-10T12:00:00.000Z';
const AMES: BlockedUserView = { user: fixtureUser(), blockedAt: BLOCKED_AT };
const BELL: BlockedUserView = {
  user: fixtureUser({ id: FIXTURE_BELL_ID, handle: 'test_bell', name: 'Bell Fixture' }),
  blockedAt: BLOCKED_AT,
};

let stub: ApiStub;
let listed: readonly BlockedUserView[];

function answerUnblock(userId: string, reply: StubReply): void {
  stub.use([
    {
      method: 'GET',
      path: '/v1/me/blocks',
      reply: () => json(200, { items: listed, nextCursor: null }),
    },
    { method: 'DELETE', path: `/v1/users/${userId}/block`, reply },
    {
      method: 'DELETE',
      path: `/v1/users/${FIXTURE_AMES_ID}/block`,
      reply: json(200, { blocked: false }),
    },
  ]);
}

function listRequests() {
  return stub.requests.filter((request) => request.method === 'GET');
}

function writes() {
  return stub.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => [request.method, request.path]);
}

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

async function mount() {
  const hook = renderHookWithClient(() => useSettingsBlockedViewModel());
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

type Hook = Awaited<ReturnType<typeof mount>>;

function rows(hook: Hook) {
  return dataOf(hook.result.current).blocked.items;
}

beforeEach(() => {
  listed = [AMES, BELL];
  stub = installApiStub([]);
  answerUnblock(FIXTURE_BELL_ID, json(200, { blocked: false }));
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useSettingsBlockedViewModel', () => {
  it("lists the viewer's blocks", async () => {
    const hook = await mount();
    expect(listRequests().map((request) => [request.path, request.query])).toEqual([
      ['/v1/me/blocks', { limit: '50' }],
    ]);
    expect(rows(hook).map((row) => [row.view.user.handle, row.unblocking])).toEqual([
      ['test_ames', false],
      ['test_bell', false],
    ]);
    expect(dataOf(hook.result.current)).toMatchObject({
      blocked: { status: 'end' },
      errorCode: null,
    });
  });

  it('unblocks one row', async () => {
    const hook = await mount();
    listed = [AMES];

    act(() => {
      rows(hook)[1]?.onUnblock();
    });
    // Not optimistic: the row stays, marked, until the list is read again.
    expect(rows(hook).map((row) => row.unblocking)).toEqual([false, true]);

    await waitFor(() => {
      expect(rows(hook).map((row) => row.view.user.handle)).toEqual(['test_ames']);
    });
    expect(writes()).toEqual([['DELETE', `/v1/users/${FIXTURE_BELL_ID}/block`]]);
    expect(listRequests()).toHaveLength(2);
    expect(rows(hook)[0]?.unblocking).toBe(false);
    expect(dataOf(hook.result.current).errorCode).toBeNull();
  });

  it('a failed unblock keeps the row and raises the error', async () => {
    answerUnblock(FIXTURE_BELL_ID, apiError(500, 'internal'));
    const hook = await mount();

    act(() => {
      rows(hook)[1]?.onUnblock();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).errorCode).toBe('internal');
    });
    expect(rows(hook).map((row) => [row.view.user.handle, row.unblocking])).toEqual([
      ['test_ames', false],
      ['test_bell', false],
    ]);
    expect(listRequests()).toHaveLength(1);

    // The next attempt clears it.
    answerUnblock(FIXTURE_BELL_ID, json(200, { blocked: false }));
    act(() => {
      rows(hook)[1]?.onUnblock();
    });
    expect(dataOf(hook.result.current).errorCode).toBeNull();
    await waitFor(() => {
      expect(listRequests()).toHaveLength(2);
    });
  });

  it('one unblock at a time', async () => {
    const hook = await mount();

    act(() => {
      rows(hook)[1]?.onUnblock();
      rows(hook)[0]?.onUnblock();
    });
    expect(rows(hook).map((row) => row.unblocking)).toEqual([false, true]);
    // A press on another row while one is in flight sends nothing.
    act(() => {
      rows(hook)[0]?.onUnblock();
    });
    await waitFor(() => {
      expect(rows(hook)[1]?.unblocking).toBe(false);
    });
    expect(writes()).toEqual([['DELETE', `/v1/users/${FIXTURE_BELL_ID}/block`]]);
    expect(dataOf(hook.result.current).errorCode).toBeNull();
  });

  it('nothing offline', async () => {
    const hook = await mount();
    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });

    act(() => {
      rows(hook)[1]?.onUnblock();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(writes()).toEqual([]);
    expect(rows(hook).map((row) => row.unblocking)).toEqual([false, false]);
  });
});

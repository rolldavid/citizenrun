import { getGetCalendarTokenQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { calendarFake } from '@/test/platform/calendar';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, setScreenFocused } from '@/test/router-mock';

import type { SettingsCalendarViewModel } from './settings-calendar.types';
import { useSettingsCalendarViewModel } from './use-settings-calendar-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index loads its screens: the web builds of these two libraries, as its own
// tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

type CalendarData = Extract<SettingsCalendarViewModel, { status: 'ready' }>['data'];

const PATH = '/v1/me/calendar-token';
// An obviously fake token on a reserved test domain.
const TOKEN = 'k'.repeat(43);
const FEED = {
  url: `https://example.test/v1/calendar/${TOKEN}.ics`,
  webcalUrl: `webcal://example.test/v1/calendar/${TOKEN}.ics`,
};
const NEW_TOKEN = 'n'.repeat(43);
const NEW_FEED = {
  url: `https://example.test/v1/calendar/${NEW_TOKEN}.ics`,
  webcalUrl: `webcal://example.test/v1/calendar/${NEW_TOKEN}.ics`,
};

let stub: ApiStub;

function answer(routes: {
  status?: StubReply;
  create?: StubReply | ((request: RecordedRequest, index: number) => StubReply);
  disable?: StubReply;
}): void {
  stub.use([
    { method: 'GET', path: PATH, reply: routes.status ?? json(200, { enabled: false }) },
    { method: 'POST', path: PATH, reply: routes.create ?? json(201, FEED) },
    { method: 'DELETE', path: PATH, reply: routes.disable ?? { kind: 'empty', status: 204 } },
  ]);
}

function requestsTo(method: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === PATH);
}

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

async function mount() {
  writeMeToCache(queryClient.get(), fixtureMe());
  const hook = renderHookWithClient(() => useSettingsCalendarViewModel());
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

type Hook = Awaited<ReturnType<typeof mount>>;

function press(hook: Hook, call: (data: CalendarData) => void): void {
  act(() => {
    call(dataOf(hook.result.current));
  });
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  queryClientFake.setOnline(true);
});

describe('useSettingsCalendarViewModel', () => {
  it('off', async () => {
    answer({ status: json(200, { enabled: false }) });
    const hook = await mount();

    expect(dataOf(hook.result.current)).toMatchObject({
      enabled: false,
      feed: null,
      working: null,
      openStatus: 'idle',
      errorCode: null,
    });
    expect(requestsTo('GET')).toHaveLength(1);
  });

  it('creating shows the link once', async () => {
    answer({});
    const hook = await mount();

    press(hook, (data) => {
      data.onCreate();
    });
    expect(dataOf(hook.result.current).working).toBe('create');

    await waitFor(() => {
      expect(dataOf(hook.result.current).working).toBeNull();
    });
    expect(requestsTo('POST')).toHaveLength(1);
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, feed: FEED });
    expect(hook.client.getQueryData(getGetCalendarTokenQueryKey())).toEqual({ enabled: true });
    expect(readMeFromCache(hook.client)?.calendarFeedEnabled).toBe(true);
  });

  it('the link is never cached', async () => {
    answer({});
    const hook = await mount();

    press(hook, (data) => {
      data.onCreate();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).feed).toEqual(FEED);
    });

    const cached = hook.client
      .getQueryCache()
      .getAll()
      .map((query) => JSON.stringify(query.state.data ?? null));
    expect(cached.length).toBeGreaterThan(0);
    for (const data of cached) {
      expect(data).not.toContain(TOKEN);
    }
    expect(hook.client.getMutationCache().getAll()).toEqual([]);
  });

  it('leaving clears the link', async () => {
    answer({});
    const hook = await mount();
    press(hook, (data) => {
      data.onCreate();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).feed).toEqual(FEED);
    });

    act(() => {
      setScreenFocused(false);
    });
    expect(dataOf(hook.result.current).feed).toBeNull();

    act(() => {
      setScreenFocused(true);
    });
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, feed: null });
  });

  it('an answer that comes after leaving is not shown on return', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    answer({});
    // The first fetch answers; the create waits until released.
    const realFetch = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (init?.method === 'POST') await held;
      return realFetch === undefined
        ? Promise.reject(new Error('no stub'))
        : realFetch(input, init);
    });
    const hook = await mount();
    press(hook, (data) => {
      data.onCreate();
    });

    act(() => {
      setScreenFocused(false);
    });
    await act(async () => {
      release();
      await held;
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).working).toBeNull();
    });
    act(() => {
      setScreenFocused(true);
    });

    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, feed: null });
  });

  it('rotating', async () => {
    answer({ status: json(200, { enabled: true }), create: json(201, NEW_FEED) });
    const hook = await mount();
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, feed: null });

    press(hook, (data) => {
      data.onRotate();
    });
    expect(dataOf(hook.result.current).working).toBe('rotate');

    await waitFor(() => {
      expect(dataOf(hook.result.current).working).toBeNull();
    });
    expect(requestsTo('POST')).toHaveLength(1);
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, feed: NEW_FEED });
  });

  it('turning off', async () => {
    answer({ status: json(200, { enabled: true }) });
    writeMeToCache(queryClient.get(), fixtureMe({ calendarFeedEnabled: true }));
    const hook = renderHookWithClient(() => useSettingsCalendarViewModel());
    await waitFor(() => {
      expect(hook.result.current.status).toBe('ready');
    });

    press(hook, (data) => {
      data.onDisable();
    });
    expect(dataOf(hook.result.current).working).toBe('disable');

    await waitFor(() => {
      expect(dataOf(hook.result.current).working).toBeNull();
    });
    expect(requestsTo('DELETE')).toHaveLength(1);
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: false, feed: null });
    expect(readMeFromCache(hook.client)?.calendarFeedEnabled).toBe(false);
  });

  it('subscribing hands the link to the system', async () => {
    answer({});
    calendarFake.scriptOpenSubscribeLink('copied');
    const hook = await mount();

    press(hook, (data) => {
      data.onSubscribe();
    });
    expect(calendarFake.calls).toEqual([]);

    press(hook, (data) => {
      data.onCreate();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).feed).toEqual(FEED);
    });
    press(hook, (data) => {
      data.onSubscribe();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).openStatus).toBe('copied');
    });
    expect(calendarFake.calls).toEqual([{ op: 'openSubscribeLink', scheme: 'webcal' }]);
  });

  it('subscribing uses the https link where one tap is not supported', async () => {
    answer({});
    calendarFake.setCapabilities({ oneTapSupported: false });
    calendarFake.scriptOpenSubscribeLink('failed');
    const hook = await mount();
    press(hook, (data) => {
      data.onCreate();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).feed).toEqual(FEED);
    });

    press(hook, (data) => {
      data.onSubscribe();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).openStatus).toBe('failed');
    });
    expect(calendarFake.calls).toEqual([{ op: 'openSubscribeLink', scheme: 'https' }]);
  });

  it('a failure keeps the state and reports its code', async () => {
    let calls = 0;
    answer({
      create: () => {
        calls += 1;
        return calls === 1
          ? apiError(429, 'rate_limited', { retryAfterSeconds: 60 })
          : { kind: 'hang' };
      },
    });
    const hook = await mount();

    press(hook, (data) => {
      data.onCreate();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).errorCode).toBe('rate_limited');
    });
    expect(dataOf(hook.result.current)).toMatchObject({
      enabled: false,
      feed: null,
      working: null,
    });
    expect(readMeFromCache(hook.client)?.calendarFeedEnabled).toBe(false);

    press(hook, (data) => {
      data.onCreate();
    });
    expect(dataOf(hook.result.current)).toMatchObject({ errorCode: null, working: 'create' });
  });

  it('a failed turn-off keeps the feed on', async () => {
    answer({ status: json(200, { enabled: true }), disable: apiError(500, 'internal') });
    const hook = await mount();

    press(hook, (data) => {
      data.onDisable();
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).errorCode).toBe('internal');
    });
    expect(dataOf(hook.result.current)).toMatchObject({ enabled: true, working: null });
  });

  it('one request at a time', async () => {
    answer({ create: { kind: 'hang' } });
    const hook = await mount();

    press(hook, (data) => {
      data.onCreate();
    });
    expect(dataOf(hook.result.current).working).toBe('create');
    press(hook, (data) => {
      data.onCreate();
      data.onRotate();
      data.onDisable();
    });

    expect(requestsTo('POST')).toHaveLength(1);
    expect(requestsTo('DELETE')).toEqual([]);
    expect(dataOf(hook.result.current).working).toBe('create');
  });

  it('generic states', async () => {
    answer({ status: apiError(500, 'internal') });
    const failed = renderHookWithClient(() => useSettingsCalendarViewModel());
    await waitFor(() => {
      expect(failed.result.current).toMatchObject({ status: 'error', code: 'internal' });
    });
    failed.unmount();

    queryClient.get().setQueryData(getGetCalendarTokenQueryKey(), { enabled: false });
    queryClientFake.setOnline(false);
    const stale = renderHookWithClient(() => useSettingsCalendarViewModel());
    expect(stale.result.current).toMatchObject({ status: 'ready', stale: true });

    act(() => {
      dataOf(stale.result.current).onCreate();
    });

    expect(requestsTo('POST')).toEqual([]);
    expect(dataOf(stale.result.current).working).toBeNull();
  });
});

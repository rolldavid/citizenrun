import { getGetMeQueryKey } from '@citizenrun/shared/api';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { PushData } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { pushFake } from '@/test/platform/push';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  holdRunPlanSheet,
  markNavigationReady,
  resetNavigationState,
  trackCurrentPath,
} from './navigation';
import {
  lastPushRegistration,
  resetPushRegistration,
  usePushRegistration,
} from './push-registration';
import { resetPushWiring, usePushWiring } from './push-wiring';
import type { PushWiringInput } from './push-wiring';
import { resetSessionPresence, setSessionPresence } from './session-state';

const appState = vi.hoisted(() => {
  const state: { listeners: Set<(next: string) => void> } = { listeners: new Set() };
  return state;
});

vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  AppState: {
    addEventListener: (_type: 'change', listener: (next: string) => void) => {
      appState.listeners.add(listener);
      return {
        remove: () => {
          appState.listeners.delete(listener);
        },
      };
    },
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const TOKENS = '/v1/me/push-tokens';
const READ = '/v1/notifications/read';
const NID = '5d2c9b1e-7a4f-4e3b-8c6d-1f0a2b3c4d5e';
const CHANNELS = ['social', 'messages', 'civic', 'deadlines', 'account'];

let stub: ApiStub;
let routerCallsAtRead: number[];

function routes(readReply: StubReply = json(200, { unread: 4 })) {
  return [
    { method: 'POST' as const, path: TOKENS, reply: { kind: 'empty' as const, status: 204 } },
    {
      method: 'POST' as const,
      path: READ,
      reply: () => {
        routerCallsAtRead.push(routerCalls.length);
        return readReply;
      },
    },
  ];
}

beforeEach(() => {
  routerCallsAtRead = [];
  appState.listeners.clear();
  stub = installApiStub(routes());
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetPushWiring();
  resetNavigationState();
  resetPushRegistration();
  resetSessionPresence();
});

function requestsTo(path: string) {
  return stub.requests.filter((request) => request.method === 'POST' && request.path === path);
}

function callsOf(op: 'initialize' | 'register' | 'requestPermission') {
  return pushFake.calls.filter((call) => call.op === op);
}

/** Lets pending promise callbacks run inside act. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
  });
}

function emitAppState(next: string): void {
  act(() => {
    for (const listener of [...appState.listeners]) listener(next);
  });
}

function renderWiring(overrides: Partial<PushWiringInput> = {}) {
  const onUnreadChanged = vi.fn<(unread: number) => void>();
  const initialProps: PushWiringInput = {
    boot: 'ready',
    navigatorReady: true,
    signedIn: true,
    onUnreadChanged,
    ...overrides,
  };
  const hook = renderHook(
    (props: PushWiringInput) => {
      usePushWiring(props);
    },
    { initialProps },
  );
  return { ...hook, onUnreadChanged, props: initialProps };
}

async function initialized(): Promise<void> {
  await waitFor(() => {
    expect(callsOf('initialize')).toHaveLength(1);
  });
  await settle();
}

describe('usePushRegistration', () => {
  it('registers after initialisation when signed in', async () => {
    const { rerender } = renderHook(
      (props: { signedIn: boolean; initialized: boolean }) => {
        usePushRegistration(props);
      },
      { initialProps: { signedIn: true, initialized: false } },
    );
    await settle();
    expect(callsOf('register')).toEqual([]);
    rerender({ signedIn: true, initialized: true });
    await settle();
    expect(callsOf('register')).toHaveLength(1);
    expect(requestsTo(TOKENS)).toHaveLength(1);
  });

  it('not signed in, nothing', async () => {
    renderHook(() => {
      usePushRegistration({ signedIn: false, initialized: true });
    });
    await settle();
    emitAppState('active');
    await settle();
    expect(callsOf('register')).toEqual([]);
    expect(stub.requests).toEqual([]);
  });

  it('every return to the foreground', async () => {
    const { unmount } = renderHook(() => {
      usePushRegistration({ signedIn: true, initialized: true });
    });
    await settle();
    expect(callsOf('register')).toHaveLength(1);
    emitAppState('background');
    await settle();
    emitAppState('active');
    await settle();
    emitAppState('active');
    await settle();
    expect(callsOf('register')).toHaveLength(3);
    expect(requestsTo(TOKENS)).toHaveLength(3);

    unmount();
    expect(appState.listeners.size).toBe(0);
  });
});

describe('usePushWiring', () => {
  it('channels only after boot', async () => {
    const { rerender, props } = renderWiring({ boot: 'starting' });
    await settle();
    expect(callsOf('initialize')).toEqual([]);
    rerender({ ...props, boot: 'ready' });
    await initialized();
    expect(callsOf('initialize')).toEqual([{ op: 'initialize', channelIds: CHANNELS }]);

    // A remount in the same process creates no channel again.
    rerender({ ...props, boot: 'ready' });
    await settle();
    expect(callsOf('initialize')).toHaveLength(1);
  });

  it('no admin channel, also for an admin', async () => {
    // The wiring reads no role: an admin's signed-in session gets the same five channels (D-801).
    renderWiring({ signedIn: true });
    await initialized();
    expect(
      pushFake.calls.filter((call) => call.op !== 'register' && call.op !== 'getToken'),
    ).toEqual([{ op: 'initialize', channelIds: CHANNELS }]);
    expect(callsOf('requestPermission')).toEqual([]);
  });

  it('an admin session makes no admin channel', async () => {
    // Signed in as an account whose Me.role is admin: an admin_alert is delivered by email only (D-801).
    queryClient.get().setQueryData(getGetMeQueryKey(), fixtureMe({ role: 'admin' }));
    act(() => {
      setSessionPresence('present');
    });
    const { rerender, props } = renderWiring({ signedIn: true });
    await initialized();
    rerender({ ...props });
    await settle();

    expect(callsOf('initialize')).toEqual([{ op: 'initialize', channelIds: CHANNELS }]);
    expect(
      pushFake.calls.flatMap((call) => (call.op === 'initialize' ? call.channelIds : [])),
    ).not.toContain('admin');
    // No other channel call: what remains is this device's registration alone.
    expect(
      pushFake.calls.filter((call) => call.op !== 'register' && call.op !== 'getToken'),
    ).toEqual([{ op: 'initialize', channelIds: CHANNELS }]);
  });

  it('registration follows sign-in', async () => {
    const { rerender, props } = renderWiring({ signedIn: false });
    await initialized();
    expect(callsOf('register')).toEqual([]);
    rerender({ ...props, signedIn: true });
    await settle();
    expect(callsOf('register')).toHaveLength(1);
    expect(requestsTo(TOKENS)).toHaveLength(1);
  });

  it("the next account registers while the last one's call is still out", async () => {
    stub.use([
      {
        method: 'POST',
        path: TOKENS,
        reply: (_request, index) =>
          index === 0 ? { kind: 'hang' } : { kind: 'empty', status: 204 },
      },
    ]);
    const { rerender, props } = renderWiring();
    await initialized();
    expect(requestsTo(TOKENS)).toHaveLength(1);

    rerender({ ...props, signedIn: false });
    await settle();
    rerender({ ...props, signedIn: true });
    await settle();
    expect(requestsTo(TOKENS)).toHaveLength(2);
    expect(lastPushRegistration()).toEqual({ kind: 'sent' });
  });

  it('a tap opens its deep link and marks it read', async () => {
    const { onUnreadChanged } = renderWiring();
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await waitFor(() => {
      expect(onUnreadChanged).toHaveBeenCalledWith(4);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    expect(requestsTo(READ)).toHaveLength(1);
    expect(requestsTo(READ)[0]?.body).toStrictEqual({ ids: [NID] });
    // The navigation came before the request.
    expect(routerCallsAtRead).toEqual([1]);
    expect(onUnreadChanged).toHaveBeenCalledTimes(1);
  });

  it('a tap over the plan closes its sheet first', async () => {
    renderWiring();
    await initialized();
    markNavigationReady();
    trackCurrentPath('/office/county-treasurer/run');
    holdRunPlanSheet('/office/county-treasurer');
    act(() => {
      pushFake.emitOpen({ url: '/messages', nid: null, t: 'message' });
    });
    await settle();
    expect(routerCalls).toEqual([
      { op: 'dismissTo', path: '/office/county-treasurer' },
      { op: 'push', path: '/chats' },
    ]);
  });

  it('a failed mark leaves the count alone', async () => {
    stub.use(routes({ kind: 'network_error' }));
    const { onUnreadChanged } = renderWiring();
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await waitFor(() => {
      expect(requestsTo(READ)).toHaveLength(1);
    });
    await settle();
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    expect(onUnreadChanged).not.toHaveBeenCalled();
  });

  it('a tap with no id posts nothing', async () => {
    renderWiring();
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: null, t: 'deadline_changed' });
    });
    await settle();
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    expect(requestsTo(READ)).toEqual([]);
  });

  it('a tap while signed out posts nothing', async () => {
    const { onUnreadChanged } = renderWiring({ signedIn: false });
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await settle();
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    expect(requestsTo(READ)).toEqual([]);
    expect(onUnreadChanged).not.toHaveBeenCalled();
  });

  it("a tap on the push of an account that left opens the page and takes nothing of the next one's", async () => {
    // The server marks no row that is not the reader's own, and answers the reader's own count.
    stub.use(routes(json(200, { unread: 6 })));
    const { onUnreadChanged } = renderWiring();
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/chats/group/r1', nid: NID, t: 'room_reply' });
    });
    await waitFor(() => {
      expect(onUnreadChanged).toHaveBeenCalledWith(6);
    });
    // The page asks the server, which does not know this chat for the reader.
    expect(routerCalls).toEqual([{ op: 'push', path: '/chats/group/r1' }]);
    expect(requestsTo(READ).map((request) => request.body)).toEqual([{ ids: [NID] }]);
  });

  it('an unsafe url opens the start', async () => {
    renderWiring({ signedIn: false });
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/\\evil.example', nid: null, t: 'deadline_changed' });
    });
    await settle();
    expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);
  });

  it('the cold-start tap waits for the navigator', async () => {
    const data: PushData = { url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' };
    pushFake.scriptLaunchData(data);
    const { rerender, props, onUnreadChanged } = renderWiring({ navigatorReady: false });
    await initialized();
    expect(routerCalls).toEqual([]);

    rerender({ ...props, navigatorReady: true });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    });
    await waitFor(() => {
      expect(onUnreadChanged).toHaveBeenCalledWith(4);
    });

    // Scripted again, the launch tap is still taken only once per process.
    pushFake.scriptLaunchData(data);
    rerender({ ...props, navigatorReady: false });
    rerender({ ...props, navigatorReady: true });
    await settle();
    expect(routerCalls).toHaveLength(1);
  });

  it('a cold-start tap while Me loads is marked read once Me is loaded', async () => {
    // The real order: a session exists, boot is ready, and the launch tap is taken before Me answers.
    act(() => {
      setSessionPresence('present');
    });
    pushFake.scriptLaunchData({
      url: '/office/county-treasurer/run',
      nid: NID,
      t: 'deadline_changed',
    });
    const { rerender, props, onUnreadChanged } = renderWiring({ signedIn: false });
    await initialized();
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    });
    await settle();
    expect(requestsTo(READ)).toEqual([]);

    rerender({ ...props, signedIn: true });
    await waitFor(() => {
      expect(onUnreadChanged).toHaveBeenCalledWith(4);
    });
    expect(requestsTo(READ)).toHaveLength(1);
    expect(requestsTo(READ)[0]?.body).toStrictEqual({ ids: [NID] });

    // Posted once: later renders send nothing more.
    rerender({ ...props, signedIn: true, navigatorReady: false });
    await settle();
    expect(requestsTo(READ)).toHaveLength(1);
    expect(onUnreadChanged).toHaveBeenCalledTimes(1);
  });

  it('a tap held while Me loads is dropped when the session ends', async () => {
    act(() => {
      setSessionPresence('present');
    });
    const { rerender, props, onUnreadChanged } = renderWiring({ signedIn: false });
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await settle();
    act(() => {
      setSessionPresence('absent');
    });
    await settle();
    act(() => {
      setSessionPresence('present');
    });
    rerender({ ...props, signedIn: true });
    await settle();
    expect(routerCalls).toEqual([{ op: 'push', path: '/office/county-treasurer/run' }]);
    expect(requestsTo(READ)).toEqual([]);
    expect(onUnreadChanged).not.toHaveBeenCalled();
  });

  it('a tap with no session is not held for a later sign-in', async () => {
    act(() => {
      setSessionPresence('absent');
    });
    const { rerender, props } = renderWiring({ signedIn: false });
    await initialized();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await settle();
    act(() => {
      setSessionPresence('present');
    });
    rerender({ ...props, signedIn: true });
    await settle();
    expect(requestsTo(READ)).toEqual([]);
  });

  it('stops listening for taps when unmounted', async () => {
    const { unmount } = renderWiring();
    await initialized();
    unmount();
    act(() => {
      pushFake.emitOpen({ url: '/office/county-treasurer/run', nid: NID, t: 'deadline_changed' });
    });
    await settle();
    expect(routerCalls).toEqual([]);
  });
});

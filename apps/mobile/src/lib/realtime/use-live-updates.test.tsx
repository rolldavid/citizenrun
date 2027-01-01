import type { Me } from '@citizenrun/shared';
import {
  getListConversationsQueryKey,
  getListMessagesQueryKey,
  getListNotificationsQueryKey,
} from '@citizenrun/shared/api';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { duringSignIn } from '@/lib/session-generation';
import { resetSessionPresence, setSessionEnding } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import type { FakeWebSocket } from '@/test/platform/fake-web-socket';
import { pushFake } from '@/test/platform/push';
import { queryClientFake } from '@/test/platform/query-client';
import { sessionFake } from '@/test/platform/session';

import { liveRooms } from './live-rooms';
import { holdLive } from './live-session';
import { liveThread } from './live-thread';
import { liveKeys } from './query-keys';
import { useLiveUpdates } from './use-live-updates';

const C1 = '01890000-0000-7000-8000-0000000000c1';
const C2 = '01890000-0000-7000-8000-0000000000c2';
const FRAME = 16;
const TEN_MINUTES = 600_000;
const PAGE = { items: [], nextCursor: null };

type Probe = 'counts' | 'inbox' | 'requests' | 'me' | 'notifications' | 'conversation' | 'messages';
const PROBES: readonly Probe[] = [
  'counts',
  'inbox',
  'requests',
  'me',
  'notifications',
  'conversation',
  'messages',
];

const calls = new Map<Probe, number>();
let meFails = false;
let client: QueryClient;

function count(name: Probe): void {
  calls.set(name, (calls.get(name) ?? 0) + 1);
}

function callsOf(name: Probe): number {
  return calls.get(name) ?? 0;
}

function resetCalls(): void {
  calls.clear();
}

function useCounting(name: Probe, queryKey: QueryKey, answer: () => unknown): void {
  useQuery({
    queryKey,
    queryFn: () => {
      count(name);
      return answer();
    },
  });
}

/** The queries a signed-in screen holds: counts, both inbox boxes, Me, notifications and thread c1. */
function Probes(): null {
  useCounting('counts', liveKeys.unreadCounts(), () => ({ messages: 0, requests: 0 }));
  useCounting('inbox', getListConversationsQueryKey({ box: 'inbox' }), () => PAGE);
  useCounting('requests', getListConversationsQueryKey({ box: 'requests' }), () => PAGE);
  useCounting('me', liveKeys.me(), () => {
    if (meFails) throw new Error('unauthorized');
    return fixtureMe();
  });
  useCounting('notifications', getListNotificationsQueryKey(), () => PAGE);
  useCounting('conversation', liveKeys.conversation(C1), () => ({ id: C1 }));
  useCounting('messages', getListMessagesQueryKey(C1), () => PAGE);
  return null;
}

function Wrapper({ children }: { children: ReactNode }): JSX.Element {
  return (
    <QueryClientProvider client={client}>
      <Probes />
      {children}
    </QueryClientProvider>
  );
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** The server accepts the socket and answers every ping it sends with the same id. */
async function accept(socket: FakeWebSocket): Promise<void> {
  const send = socket.send.bind(socket);
  socket.send = (data: string) => {
    send(data);
    const frame = JSON.parse(data) as { id: number };
    queueMicrotask(() => {
      socket.serverSend({ type: 'pong', id: frame.id });
    });
  };
  await act(async () => {
    socket.serverOpen();
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function serverSend(socket: FakeWebSocket, frame: unknown): Promise<void> {
  await act(async () => {
    socket.serverSend(frame);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function serverClose(socket: FakeWebSocket, code: number): Promise<void> {
  await act(async () => {
    socket.serverClose(code);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function socketAt(index: number): FakeWebSocket {
  const socket = sessionFake.sockets[index];
  if (socket === undefined) throw new Error(`no socket ${String(index)}`);
  return socket;
}

function openCalls(): number {
  return sessionFake.calls.filter((call) => call.op === 'openRealtimeSocket').length;
}

/** Signed in, painted and connected: the first socket open. */
async function renderConnected(): Promise<ReturnType<typeof renderHook>> {
  client.setQueryData<Me>(liveKeys.me(), fixtureMe());
  const rendered = renderHook(
    () => {
      useLiveUpdates();
    },
    { wrapper: Wrapper },
  );
  await advance(FRAME);
  await accept(socketAt(0));
  resetCalls();
  return rendered;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  client = queryClient.get();
  meFails = false;
  resetCalls();
});

afterEach(() => {
  liveThread.set(null);
  resetSessionPresence();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('useLiveUpdates', () => {
  it('opens no socket before the first paint and none while signed out', async () => {
    meFails = true;
    const { unmount } = renderHook(
      () => {
        useLiveUpdates();
      },
      { wrapper: Wrapper },
    );
    expect(openCalls()).toBe(0);
    await advance(TEN_MINUTES);
    expect(openCalls()).toBe(0);
    unmount();

    meFails = false;
    client.setQueryData<Me>(liveKeys.me(), fixtureMe());
    renderHook(
      () => {
        useLiveUpdates();
      },
      { wrapper: Wrapper },
    );
    expect(openCalls()).toBe(0);
    await advance(FRAME);
    expect(openCalls()).toBe(1);
  });

  it("opens one socket after the first paint, with the session's client header", async () => {
    client.setQueryData<Me>(liveKeys.me(), fixtureMe());
    renderHook(
      () => {
        useLiveUpdates();
      },
      { wrapper: Wrapper },
    );
    await advance(FRAME);
    expect(sessionFake.calls.filter((call) => call.op === 'openRealtimeSocket')).toEqual([
      { op: 'openRealtimeSocket', clientHeader: 'ios/1.0.0' },
    ]);
    expect(sessionFake.sockets).toHaveLength(1);
  });

  it('registers the open-thread filter', async () => {
    await renderConnected();
    liveThread.set(C1);
    expect(
      pushFake.deliverForeground({ url: `/messages/${C1}`, nid: null, t: 'message' })
        .shouldShowBanner,
    ).toBe(false);
    expect(
      pushFake.deliverForeground({ url: `/messages/${C2}`, nid: null, t: 'message' })
        .shouldShowBanner,
    ).toBe(true);
  });

  it('every open resyncs', async () => {
    liveThread.set(C1);
    client.setQueryData<Me>(liveKeys.me(), fixtureMe());
    renderHook(
      () => {
        useLiveUpdates();
      },
      { wrapper: Wrapper },
    );
    await advance(FRAME);
    resetCalls();
    await accept(socketAt(0));
    for (const name of PROBES) {
      expect(callsOf(name), name).toBe(1);
    }
  });

  it('polls when the socket drops', async () => {
    liveThread.set(C1);
    await renderConnected();
    await serverClose(socketAt(0), 1006);
    await advance(4_999);
    expect(callsOf('conversation')).toBe(0);
    expect(callsOf('messages')).toBe(0);
    await advance(1);
    expect(callsOf('conversation')).toBe(1);
    expect(callsOf('messages')).toBe(1);
    await advance(5_000);
    expect(callsOf('conversation')).toBe(2);
    expect(callsOf('messages')).toBe(2);
    expect(callsOf('counts')).toBe(0);
    await advance(20_000);
    expect(callsOf('counts')).toBe(1);
  });

  it('stops polling on reconnect', async () => {
    liveThread.set(C1);
    await renderConnected();
    await serverClose(socketAt(0), 1006);
    // A jittered backoff: half of the first delay with random 0.
    await advance(499);
    expect(sessionFake.sockets).toHaveLength(1);
    await advance(1);
    expect(sessionFake.sockets).toHaveLength(2);
    await accept(socketAt(1));
    resetCalls();
    await advance(60_000);
    expect(callsOf('conversation')).toBe(0);
    expect(callsOf('messages')).toBe(0);
    expect(callsOf('counts')).toBe(0);
  });

  it('refetches on reconnect and resync', async () => {
    liveThread.set(C1);
    await renderConnected();
    await serverSend(socketAt(0), { type: 'resync' });
    for (const name of ['conversation', 'messages', 'counts'] as const) {
      expect(callsOf(name), name).toBe(1);
    }
    resetCalls();
    await serverClose(socketAt(0), 1006);
    await advance(500);
    await accept(socketAt(1));
    for (const name of ['conversation', 'messages', 'counts'] as const) {
      expect(callsOf(name), name).toBe(1);
    }
  });

  it('reads everything again at a moment of its own where every app was told to', async () => {
    liveThread.set(C1);
    await renderConnected();
    vi.mocked(Math.random).mockReturnValue(0.5);
    const all = (): number[] =>
      (['conversation', 'messages', 'counts', 'me'] as const).map((name) => callsOf(name));
    await serverSend(socketAt(0), { type: 'resync' });
    // Told twice, it reads once.
    await serverSend(socketAt(0), { type: 'resync' });
    await advance(2_400);
    expect(all()).toEqual([0, 0, 0, 0]);
    await advance(200);
    expect(all()).toEqual([1, 1, 1, 1]);
    await advance(10_000);
    expect(all()).toEqual([1, 1, 1, 1]);

    // A deploy: the socket is back, and what was missed is asked for a little later.
    resetCalls();
    await serverClose(socketAt(0), 1001);
    await advance(2_500);
    await accept(socketAt(1));
    expect(callsOf('counts')).toBe(0);
    await advance(2_600);
    expect(callsOf('counts')).toBe(1);

    // Back in the app after a while, one person alone reads at once.
    act(() => {
      queryClientFake.setFocused(false);
    });
    await advance(61_000);
    act(() => {
      queryClientFake.setFocused(true);
    });
    await advance(0);
    resetCalls();
    await accept(socketAt(2));
    expect(callsOf('counts')).toBe(1);
  });

  it('reads nothing for a session that ended meanwhile', async () => {
    const { unmount } = await renderConnected();
    vi.mocked(Math.random).mockReturnValue(0.5);
    await serverSend(socketAt(0), { type: 'resync' });
    unmount();
    resetCalls();
    const reads = vi.spyOn(client, 'invalidateQueries');
    await advance(10_000);
    expect(reads).not.toHaveBeenCalled();
  });

  it('an unread frame sets the Messages counts and a notification frame sets the Activity count', async () => {
    await renderConnected();
    await serverSend(socketAt(0), { type: 'unread', messages: 3, requests: 1 });
    expect(client.getQueryData(liveKeys.unreadCounts())).toEqual({ messages: 3, requests: 1 });
    await serverSend(socketAt(0), { type: 'notification', unreadNotifications: 120 });
    expect(client.getQueryData<Me>(liveKeys.me())?.unreadNotifications).toBe(120);
  });

  it('carries the chats on the one socket, and tells them of each gap', async () => {
    await renderConnected();
    const heard: unknown[] = [];
    liveRooms.read({
      opened: () => heard.push('opened'),
      closed: (code) => heard.push(code),
      frame: (raw) => heard.push(raw),
    });
    expect(liveRooms.send('{"type":"watch","id":1}')).toBe(true);
    expect(socketAt(0).sent).toContain('{"type":"watch","id":1}');
    await serverSend(socketAt(0), { type: 'rooms_reset' });
    await serverSend(socketAt(0), { type: 'resync' });
    await serverClose(socketAt(0), 1006);
    expect(liveRooms.send('{}')).toBe(false);
    await advance(500);
    await accept(socketAt(1));
    expect(heard).toEqual([{ type: 'rooms_reset' }, 'opened', 1006, 'opened']);
    // With nobody to hear it a frame of the chats is dropped.
    liveRooms.read(null);
    await serverSend(socketAt(1), { type: 'rooms_reset' });
    expect(heard).toHaveLength(4);
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it('4401 refetches Me and reconnects while a session exists', async () => {
    await renderConnected();
    await serverClose(socketAt(0), 4401);
    await advance(0);
    expect(callsOf('me')).toBe(1);
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it('4401 checks nothing while this device ends its own session', async () => {
    await renderConnected();
    setSessionEnding(true);
    await serverClose(socketAt(0), 4401);
    await advance(TEN_MINUTES);
    expect(callsOf('me')).toBe(0);
    expect(sessionFake.sockets).toHaveLength(1);
  });

  it('4401 asks for Me only once a sign-in under way has its answer', async () => {
    await renderConnected();
    let answer: () => void = () => undefined;
    void duringSignIn(
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );
    await serverClose(socketAt(0), 4401);
    await advance(1000);
    expect(callsOf('me')).toBe(0);
    answer();
    await advance(1);
    expect(callsOf('me')).toBe(1);
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it.each([
    ['comes', 0, 1],
    ['is refused', 1, 2],
  ])(
    '4401 during a sign-in leaves an end that it was made for alone, which %s',
    async (how, asked, sockets) => {
      await renderConnected();
      let answer: () => void = () => undefined;
      void duringSignIn(
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
      );
      await serverClose(socketAt(0), 4401);
      answer();
      setSessionEnding(true);
      await advance(1000);
      expect(callsOf('me')).toBe(0);
      if (how === 'comes') {
        act(() => {
          client.removeQueries({ queryKey: liveKeys.me() });
        });
      }
      setSessionEnding(false);
      await advance(1);
      expect(callsOf('me')).toBe(asked);
      expect(sessionFake.sockets).toHaveLength(sockets);
    },
  );

  it('4401 opens no socket when Me fails', async () => {
    await renderConnected();
    meFails = true;
    await serverClose(socketAt(0), 4401);
    await advance(TEN_MINUTES);
    expect(callsOf('me')).toBeGreaterThanOrEqual(1);
    expect(sessionFake.sockets).toHaveLength(1);
  });

  it('signing out closes the socket with 1000 and stops polling', async () => {
    liveThread.set(C1);
    await renderConnected();
    await serverClose(socketAt(0), 1006);
    await advance(500);
    const connecting = socketAt(1);
    await act(async () => {
      client.removeQueries({ queryKey: liveKeys.me() });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(connecting.closedWith).toBe(1000);
    resetCalls();
    await advance(TEN_MINUTES);
    expect(callsOf('conversation')).toBe(0);
    expect(callsOf('messages')).toBe(0);
    expect(callsOf('counts')).toBe(0);
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it('the live session ends with Me, also when another person comes in the same turn', async () => {
    await renderConnected();
    const first = holdLive(client);
    act(() => {
      client.setQueryData<Me>(liveKeys.me(), (me) => (me === undefined ? me : { ...me }));
    });
    expect(first()).toBe(true);
    act(() => {
      client.clear();
      client.setQueryData<Me>(liveKeys.me(), fixtureMe());
    });
    expect(first()).toBe(false);
  });

  it('focus lost for 60 seconds parks and focus regained reconnects', async () => {
    await renderConnected();
    act(() => {
      queryClientFake.setFocused(false);
    });
    await advance(59_999);
    expect(socketAt(0).closeCalled).toBe(false);
    await advance(1);
    expect(socketAt(0).closedWith).toBe(1000);
    await advance(TEN_MINUTES);
    expect(sessionFake.sockets).toHaveLength(1);
    act(() => {
      queryClientFake.setFocused(true);
    });
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it('offline holds reconnects until online', async () => {
    await renderConnected();
    await serverClose(socketAt(0), 1006);
    act(() => {
      queryClientFake.setOnline(false);
    });
    await advance(TEN_MINUTES);
    expect(sessionFake.sockets).toHaveLength(1);
    act(() => {
      queryClientFake.setOnline(true);
    });
    expect(sessionFake.sockets).toHaveLength(2);
  });

  it('unmount stops everything and restores the always-true filter', async () => {
    liveThread.set(C1);
    const { unmount } = await renderConnected();
    // An open socket says once that this app knows the frames of rooms.
    const sent = [...socketAt(0).sent];
    expect(sent).toEqual(['{"type":"watch","roomId":null,"seq":0}']);
    unmount();
    expect(socketAt(0).closedWith).toBe(1000);
    expect(
      pushFake.deliverForeground({ url: `/messages/${C1}`, nid: null, t: 'message' })
        .shouldShowBanner,
    ).toBe(true);
    await advance(TEN_MINUTES);
    expect(socketAt(0).sent).toEqual(sent);
    expect(sessionFake.sockets).toHaveLength(1);
  });
});

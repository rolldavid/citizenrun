import { WS_CLOSE } from '@citizenrun/shared';
import type { ChatsUnread, RoomView } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { createDispatcher } from '@/lib/realtime/dispatch';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveSocket, liveThread } from '@/lib/realtime/live-thread';
import { createRoomsElsewhere } from '@/lib/realtime/rooms-elsewhere';
import { endSession } from '@/lib/session-generation';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { ROOM_ID, SUBJECT, roomMessage, roomServer } from './__fixtures__/room-server';
import type { RoomServer } from './__fixtures__/room-server';
import { roomKeys } from './room-store';
import type { RoomWindow } from './room-window';
import { chatsKeys, useChatsUnread } from './use-chats';
import { useConversationActions } from './use-conversation-actions';
import { useRoomActions } from './use-room-actions';
import { useRoomRead } from './use-room-read';

// The number on Chats in the menu, by everything that moves it. The menu's own reader has the same key.

const DM = '01890000-0000-7000-8000-00000000d001';
const MESSAGE = '01890000-0000-7000-8000-00000000d002';
const COUNTS = '/v1/chats/unread';

let stub: ApiStub;
let server: RoomServer;
/** What the server counts now. */
let threads: number;

const counts: StubRoute = {
  method: 'GET',
  path: COUNTS,
  reply: () =>
    json(200, {
      dms: 0,
      groups: 0,
      discussions: threads,
      requests: 0,
      invitations: 0,
      threads,
      refreshSeconds: 300,
    }),
};
/** A write after which the server counts one chat less. */
const less = (method: StubRoute['method'], path: string, body: unknown): StubRoute => ({
  method,
  path,
  reply: () => {
    threads -= 1;
    return body === null ? { kind: 'empty', status: 204 } : json(200, body);
  },
});

beforeEach(() => {
  threads = 3;
  server = roomServer(5, { lastReadPosition: 2 });
  stub = installApiStub([counts]);
  configureTestApiClient();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  liveRooms.carry(() => false);
  liveSocket.follow(() => false);
});

const asked = (): number => stub.requests.filter(({ path }) => path === COUNTS).length;

async function menu<T>(use: () => T) {
  const { result, client, rerender } = renderHookWithClient(() => ({
    count: useChatsUnread()?.threads ?? 0,
    it: use(),
  }));
  await waitFor(() => {
    expect(result.current.count).toBe(3);
  });
  return {
    client,
    rerender,
    it: () => result.current.it,
    becomes: (count: number) =>
      waitFor(
        () => {
          expect(result.current.count).toBe(count);
        },
        { timeout: 2_000 },
      ),
  };
}

describe('the number on Chats follows at once', () => {
  it('a message between two people', async () => {
    const { client, becomes } = await menu(() => null);
    threads = 4;
    act(() => {
      createDispatcher(client, liveThread).dispatch({
        type: 'message',
        conversationId: DM,
        messageId: MESSAGE,
      });
    });
    await becomes(4);
  });

  it('a message in a group, on whatever page the person is', async () => {
    const { client, becomes } = await menu(() => null);
    const sent: string[] = [];
    liveRooms.carry((text) => sent.push(text) > 0);
    const elsewhere = createRoomsElsewhere(client);
    elsewhere.opened();
    // The server tells of groups only an app that has said that it knows their frames.
    expect(sent.map((text) => JSON.parse(text) as unknown)).toEqual([
      { type: 'watch', roomId: null, seq: 0 },
    ]);
    threads = 4;
    act(() => {
      elsewhere.frame({ type: 'room', roomId: ROOM_ID, revision: 9, spreadMs: 0 });
    });
    await becomes(4);
    // A crowded group does not have it read at every message.
    act(() => {
      elsewhere.frame({ type: 'room', roomId: ROOM_ID, revision: 10, spreadMs: 0 });
      elsewhere.frame({ type: 'room', roomId: ROOM_ID, revision: 11, spreadMs: 0 });
    });
    expect(stub.requests.filter(({ path }) => path === COUNTS)).toHaveLength(2);
    elsewhere.stop();
  });

  it('a room and a conversation that were read', async () => {
    stub.use([
      counts,
      less('POST', `/v1/rooms/${ROOM_ID}/read`, { position: 5 }),
      less('POST', `/v1/conversations/${DM}/read`, null),
    ]);
    const { it: now, becomes } = await menu(() => ({
      room: useRoomRead(server.room),
      dm: useConversationActions(DM),
    }));
    act(() => {
      now().room.seen(5);
    });
    await becomes(2);
    // It is taken off here: the server is not asked for it.
    expect(asked()).toBe(1);
    await act(() => now().dm.markRead(MESSAGE));
    await becomes(1);
  });

  it('a conversation that was read, with one question beside its own event', async () => {
    stub.use([counts, less('POST', `/v1/conversations/${DM}/read`, null)]);
    const { client, it: now, becomes } = await menu(() => useConversationActions(DM));
    liveSocket.follow(() => true);
    await act(async () => {
      const marked = now().markRead(MESSAGE);
      await vi.waitFor(() => {
        expect(threads).toBe(2);
      });
      createDispatcher(client, liveThread).dispatch({ type: 'unread', messages: 0, requests: 0 });
      await marked;
    });
    await becomes(2);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect(asked()).toBe(2);
  });

  it('a chat that was muted', async () => {
    stub.use([counts, less('PATCH', `/v1/rooms/${ROOM_ID}/me`, { ...server.room, muted: true })]);
    const { it: now, becomes } = await menu(() => useRoomActions(ROOM_ID));
    await act(() => now().setMuted(true));
    await becomes(2);
  });

  it('a chat that was left, which Campaigns hears of too, as it does of one that was joined', async () => {
    stub.use([
      counts,
      less('POST', `/v1/rooms/${ROOM_ID}/leave`, { epoch: 1 }),
      less('POST', `/v1/rooms/${ROOM_ID}/rejoin`, server.door),
      less('POST', `/v1/discussions/office/${SUBJECT.id}/join`, server.door),
    ]);
    const { client, it: now, becomes } = await menu(() => useRoomActions(ROOM_ID));
    const campaigns = [...CAMPAIGNS_KEY, 'as read'];
    const isRenewed = (): boolean => client.getQueryState(campaigns)?.isInvalidated === true;
    for (const [at, act_] of [
      () => now().leave(1),
      () => now().rejoin(1),
      () => now().join(SUBJECT),
    ].entries()) {
      client.setQueryData(campaigns, {});
      await act(async () => {
        await act_();
      });
      await becomes(2 - at);
      expect(isRenewed()).toBe(true);
    }
  });
});

const EMPTY: RoomWindow = {
  messages: [],
  pending: [],
  hasBefore: false,
  hasAfter: false,
  revision: 1,
  arrived: [],
};

describe('a room that is read', () => {
  const READ = `/v1/rooms/${ROOM_ID}/read`;
  const marks = (): number => stub.requests.filter(({ path }) => path === READ).length;
  const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  async function reading(room: Partial<RoomView> = {}) {
    server = roomServer(40, { lastReadPosition: 2, latestPosition: 5, ...room });
    stub.use([counts, ...server.routes()]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'));
    const page = await menu(() => useRoomRead(server.room));
    const see = (position: number): void => {
      page.rerender();
      act(() => {
        page.it().seen(position);
      });
    };
    return { ...page, see };
  }

  it('asks for no count at its marks, however many follow each other', async () => {
    const { see, becomes } = await reading();
    for (let position = 5; position < 15; position += 1) {
      server.room = { ...server.room, latestPosition: position };
      see(position);
      await step(10_000);
    }
    expect(marks()).toBe(10);
    expect(asked()).toBe(1);
    // It is one chat, however much of it was read.
    await becomes(2);
  });

  it('is counted by the next regular read, whatever was taken off here', async () => {
    const { see, becomes } = await reading();
    see(5);
    await becomes(2);
    // The server knows better: it was read on another device before, and another chat has something new.
    await step(300_000 * 1.2);
    expect(asked()).toBe(2);
    await becomes(3);
  });

  it('is not taken off for a message that came after the count', async () => {
    const { client, see, becomes } = await reading({ lastReadPosition: 4 });
    const came = new Date(Date.now() + 5_000).toISOString();
    client.setQueryData<RoomWindow>(roomKeys.messages(ROOM_ID), {
      ...EMPTY,
      messages: [roomMessage(4), roomMessage(5, { sentAt: came })],
    });
    see(5);
    await step(20);
    expect(marks()).toBe(1);
    await becomes(3);
  });

  it('is taken off once for what waited, though it is read in parts', async () => {
    const { client, see, becomes } = await reading({ latestPosition: 6 });
    const came = new Date(Date.now() + 5_000).toISOString();
    client.setQueryData<RoomWindow>(roomKeys.messages(ROOM_ID), {
      ...EMPTY,
      messages: [3, 4, 5].map((n) => roomMessage(n)).concat(roomMessage(6, { sentAt: came })),
    });
    see(4);
    await step(20);
    await becomes(3);
    server.room = { ...server.room, lastReadPosition: 4 };
    see(6);
    await becomes(2);
  });

  it('is put back while the server has not heard of it, and is gone once it has', async () => {
    const { see, becomes } = await reading();
    server.instead[`POST ${READ}`] = apiError(500, 'internal');
    see(5);
    await step(50);
    await becomes(3);
    server.instead[`POST ${READ}`] = null;
    await step(11_000);
    expect(marks()).toBe(2);
    await becomes(2);
    expect(asked()).toBe(1);
  });

  it('takes nothing off the count of the next person here', async () => {
    const { client, see } = await reading();
    let answer: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      answer = resolve;
    });
    server.instead[`POST ${READ}`] = { kind: 'held', ready, reply: json(200, { position: 5 }) };
    see(5);
    await step(20);
    endSession();
    client.setQueryData<ChatsUnread>(chatsKeys.unread(), {
      dms: 0,
      groups: 0,
      discussions: 7,
      requests: 0,
      invitations: 0,
      threads: 7,
      waiting: false,
      refreshSeconds: 300,
    });
    answer();
    await step(50);
    expect(client.getQueryData<ChatsUnread>(chatsKeys.unread())?.threads).toBe(7);
  });

  it('is never counted where it is muted, and nothing is counted below none', async () => {
    const muted = await reading({ muted: true });
    muted.see(5);
    await step(20);
    await muted.becomes(3);
    muted.client.setQueryData<ChatsUnread>(chatsKeys.unread(), (held) =>
      held === undefined ? held : { ...held, discussions: 0, threads: 0 },
    );
    server.room = { ...server.room, muted: false, latestPosition: 9 };
    muted.see(9);
    await step(20);
    await muted.becomes(0);
  });
});

it('a server that does not know the frames of rooms is told of them once', () => {
  const sent: string[] = [];
  liveRooms.carry((text) => sent.push(text) > 0);
  const elsewhere = createRoomsElsewhere(queryClient.get());
  elsewhere.opened();
  elsewhere.closed(1006);
  elsewhere.opened();
  expect(sent).toHaveLength(2);
  elsewhere.closed(WS_CLOSE.badFrame);
  elsewhere.opened();
  expect(sent).toHaveLength(2);
});

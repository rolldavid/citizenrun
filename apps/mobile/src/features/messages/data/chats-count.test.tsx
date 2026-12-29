import { WS_CLOSE } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { createDispatcher } from '@/lib/realtime/dispatch';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveThread } from '@/lib/realtime/live-thread';
import { createRoomsElsewhere } from '@/lib/realtime/rooms-elsewhere';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { ROOM_ID, SUBJECT, roomServer } from './__fixtures__/room-server';
import type { RoomServer } from './__fixtures__/room-server';
import { useChatsUnread } from './use-chats';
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
});

async function menu<T>(use: () => T) {
  const { result, client } = renderHookWithClient(() => ({
    count: useChatsUnread()?.threads ?? 0,
    it: use(),
  }));
  await waitFor(() => {
    expect(result.current.count).toBe(3);
  });
  return {
    client,
    it: () => result.current.it,
    becomes: (count: number) =>
      waitFor(() => {
        expect(result.current.count).toBe(count);
      }),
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
    await act(() => now().dm.markRead(MESSAGE));
    await becomes(1);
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

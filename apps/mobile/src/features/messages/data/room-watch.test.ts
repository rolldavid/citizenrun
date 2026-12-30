import { WS_CLOSE } from '@citizenrun/shared';
import { focusManager, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveSocket } from '@/lib/realtime/live-thread';

import { roomKeys } from './room-store';
import type * as RoomWatch from './room-watch';
import { chatsKeys } from './use-chats';

const A = '01890000-0000-4000-8000-00000000000a';
const B = '01890000-0000-4000-8000-00000000000b';
const MINUTE = 60_000;

let watching: typeof RoomWatch;
let client: QueryClient;
let isOpen: boolean;
let sent: { type: string; roomId: string | null; seq: number }[];
let chance: number;

type Room = RoomWatch.WatchedRoom & { asks: number; renewals: number; known: number | null };

function room(id: string, known: number | null = 10): Room {
  const mine: Room = {
    id,
    asks: 0,
    renewals: 0,
    known,
    revision: () => mine.known,
    ask: () => {
      mine.asks += 1;
    },
    renew: () => {
      mine.renewals += 1;
    },
  };
  return mine;
}

const run = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const hear = (frame: Record<string, unknown>): void => {
  liveRooms.reader()?.frame(frame);
};
const last = () => sent.at(-1) ?? { type: '', roomId: null, seq: -1 };
/** The server takes the last watch. */
function confirm(revision = 10, spreadMs = 4_000): void {
  const { roomId, seq } = last();
  hear({ type: 'watching', roomId, seq, revision, spreadMs });
}
function drop(code: number): void {
  isOpen = false;
  liveRooms.reader()?.closed(code);
}
function reopen(): void {
  isOpen = true;
  liveRooms.reader()?.opened();
}
/** How often the lists and the counts were asked to be read again. */
const listReads = (spy: { mock: { calls: unknown[][] } }): number =>
  spy.mock.calls.filter(([filters]) => {
    const { queryKey, refetchType } = filters as { queryKey?: unknown[]; refetchType?: string };
    return queryKey?.[0] === chatsKeys.lists()[0] && refetchType === 'active';
  }).length;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'));
  vi.resetModules();
  // The socket's holders have to be the ones the fresh module reads.
  vi.doMock('@/lib/realtime/live-rooms', () => ({ liveRooms }));
  vi.doMock('@/lib/realtime/live-thread', () => ({ liveSocket }));
  chance = 0.5;
  vi.spyOn(Math, 'random').mockImplementation(() => chance);
  watching = await import('./room-watch');
  client = new QueryClient();
  isOpen = true;
  sent = [];
  liveSocket.follow(() => isOpen);
  liveRooms.carry((text) => {
    if (!isOpen) return false;
    sent.push(JSON.parse(text) as (typeof sent)[number]);
    return true;
  });
  focusManager.setFocused(true);
});

afterEach(() => {
  liveRooms.read(null);
  focusManager.setFocused(undefined);
  client.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('what the server is told', () => {
  it('names the one room in front, and none once no chat is on screen', async () => {
    const list = watching.watchChats(client);
    await run();
    expect(sent.map(({ roomId }) => roomId)).toEqual([null]);
    const first = watching.watchRoom(client, room(A));
    await run();
    // From one room to the next nothing is told but the next.
    first();
    const second = watching.watchRoom(client, room(B));
    await run(5_000);
    expect(sent.map(({ roomId }) => roomId)).toEqual([null, A, B]);
    expect(new Set(sent.map(({ seq }) => seq)).size).toBe(3);
    second();
    list();
    expect(sent).toHaveLength(3);
    await run(1_000);
    expect(last().roomId).toBeNull();
    // Off the chats nobody hears of rooms.
    expect(liveRooms.reader()).toBeNull();
    await run(MINUTE);
    expect(sent).toHaveLength(4);
  });

  it('stays far under what the server takes in a minute, and tells the newest room then', async () => {
    for (let at = 0; at < 40; at += 1) {
      const leave = watching.watchRoom(client, room(at % 2 === 0 ? A : B));
      await run(100);
      if (at < 39) leave();
    }
    expect(sent).toHaveLength(20);
    await run(MINUTE);
    expect(sent.length).toBeLessThanOrEqual(22);
    expect(last().roomId).toBe(B);
  });

  it('waits for a socket, and tells it again after each one', async () => {
    isOpen = false;
    watching.watchRoom(client, room(A));
    await run(MINUTE);
    expect(sent).toHaveLength(0);
    reopen();
    await run(1_000);
    confirm();
    expect(watching.isWatched(A)).toBe(true);
    drop(WS_CLOSE.goingAway);
    expect(watching.isWatched(A)).toBe(false);
    reopen();
    expect(watching.isWatched(A)).toBe(false);
    await run(1_000);
    expect(sent.map(({ roomId }) => roomId)).toEqual([A, A]);
  });

  it('leaves an old server alone, each time longer, and hears of it once a new one is there', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    for (const minutes of [5, 10, 20]) {
      drop(WS_CLOSE.badFrame);
      reopen();
      const before = sent.length;
      // Half of the pause is certain, half is chance.
      await run(minutes * MINUTE * 0.75 - 1_000);
      expect(sent).toHaveLength(before);
      await run(2_000);
      expect(sent).toHaveLength(before + 1);
    }
    confirm();
    drop(WS_CLOSE.badFrame);
    reopen();
    await run(5 * MINUTE);
    expect(sent).toHaveLength(5);
  });

  it('another end of the socket makes nothing wait', async () => {
    watching.watchRoom(client, room(A));
    await run();
    drop(WS_CLOSE.internalError);
    reopen();
    await run(1_000);
    expect(sent).toHaveLength(2);
  });
});

describe('what the open room does with a word of the socket', () => {
  it('asks once for all that is said, at a time of its own within the spread', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm();
    await run(5_000);
    expect(open.asks).toBe(0);
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: 4_000 });
    hear({ type: 'room', roomId: A, revision: 12, spreadMs: 4_000 });
    await run(1_999);
    expect(open.asks).toBe(0);
    await run(1);
    expect(open.asks).toBe(1);
    // What it knows already, its own message, asks nothing.
    open.known = 12;
    hear({ type: 'room', roomId: A, revision: 12, spreadMs: 4_000 });
    await run(4_000);
    expect(open.asks).toBe(1);
  });

  it('an answer to the person is asked for at once, whatever waits for the crowd', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm();
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: MINUTE });
    await run(1_000);
    hear({ type: 'room', roomId: A, revision: 12, spreadMs: 0 });
    await run();
    expect(open.asks).toBe(1);
    // It took the place of the one that waited, and a later notice puts none off.
    open.known = 12;
    await run(MINUTE);
    expect(open.asks).toBe(1);
    hear({ type: 'room', roomId: A, revision: 13, spreadMs: 4_000 });
    hear({ type: 'room', roomId: A, revision: 14, spreadMs: MINUTE });
    await run(2_000);
    expect(open.asks).toBe(2);
  });

  it('what is out of date stays so where an earlier notice takes its place', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm();
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: MINUTE, reset: true });
    hear({ type: 'room', roomId: A, revision: 12, spreadMs: 0 });
    await run();
    expect(open).toMatchObject({ asks: 0, renewals: 1 });
  });

  it('asks for what it missed after a gap, spread, and at once as it is opened', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm(12);
    await run();
    expect(open.asks).toBe(1);
    open.known = 12;
    drop(WS_CLOSE.goingAway);
    reopen();
    await run(1_000);
    confirm(15);
    await run(1_999);
    expect(open.asks).toBe(1);
    await run(1);
    expect(open.asks).toBe(2);
    // The server says it may have missed something: the same without a new socket.
    open.known = 15;
    const before = sent.length;
    liveRooms.reader()?.opened();
    await run(1_000);
    expect(sent.slice(before)).toMatchObject([{ type: 'watch', roomId: A }]);
    confirm(15);
    await run(4_000);
    expect(open.asks).toBe(2);
  });

  it('reads its part anew where what was read is out of date', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm();
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: 4_000 });
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: 4_000, reset: true });
    await run(2_000);
    expect(open).toMatchObject({ asks: 0, renewals: 1 });
  });

  it('an answer to an older watch, a refusal and nonsense confirm nothing', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    hear({ type: 'watching', roomId: A, seq: last().seq + 1, revision: 99, spreadMs: 0 });
    hear({ type: 'watching', roomId: 'x' });
    hear({ type: 'something else' });
    await run(1_000);
    expect(watching.isWatched(A)).toBe(false);
    expect(open.asks).toBe(0);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    hear({ type: 'watch_refused', seq: last().seq });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: roomKeys.access(A) });
    expect(watching.isWatched(A)).toBe(false);
    // Tried again much later.
    await run(MINUTE);
    expect(sent).toHaveLength(1);
    await run(MINUTE);
    expect(sent).toHaveLength(2);
  });

  it('says nothing to a room that was left', async () => {
    const open = room(A);
    const leave = watching.watchRoom(client, open);
    watching.watchChats(client);
    await run();
    confirm();
    hear({ type: 'room', roomId: A, revision: 11, spreadMs: 4_000 });
    leave();
    await run(MINUTE);
    expect(open.asks).toBe(0);
  });
});

describe('the lists and the other rooms', () => {
  it('reads the lists for other rooms at most every five seconds, and not in the background', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    watching.watchChats(client);
    await run();
    for (let at = 0; at < 20; at += 1) {
      hear({ type: 'room', roomId: B, revision: at, spreadMs: 400 });
      await run(500);
    }
    expect(listReads(invalidate)).toBeGreaterThan(0);
    expect(listReads(invalidate)).toBeLessThanOrEqual(3);
    await run(10_000);
    focusManager.setFocused(false);
    const before = listReads(invalidate);
    hear({ type: 'room', roomId: B, revision: 30, spreadMs: 400 });
    await run(10_000);
    expect(listReads(invalidate)).toBe(before);
  });

  it('a crowded room does not hold up what a small one tells the lists', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    watching.watchChats(client);
    await run(10_000);
    const before = listReads(invalidate);
    hear({ type: 'room', roomId: A, revision: 3, spreadMs: MINUTE });
    hear({ type: 'room', roomId: B, revision: 4, spreadMs: 250 });
    await run(250);
    const read = listReads(invalidate);
    expect(read).toBeGreaterThan(before);
    await run(MINUTE);
    expect(listReads(invalidate)).toBe(read);
  });

  it('keeps nothing of a room the person is out of, or of any after a block', async () => {
    const open = room(A);
    watching.watchRoom(client, open);
    await run();
    confirm();
    client.setQueryData(roomKeys.messages(A), { messages: [] });
    client.setQueryData(roomKeys.messages(B), { messages: [] });
    hear({ type: 'rooms_reset' });
    expect(client.getQueryData(roomKeys.messages(B))).toBeUndefined();
    expect(client.getQueryData(roomKeys.messages(A))).toBeDefined();
    expect(open.renewals).toBe(1);
    hear({ type: 'room_out', roomId: A });
    expect(client.getQueryData(roomKeys.messages(A))).toBeUndefined();
    expect(watching.isWatched(A)).toBe(false);
  });
});

it('keeps nothing past the end of the session', async () => {
  const open = room(A);
  const leave = watching.watchRoom(client, open);
  await run();
  confirm();
  hear({ type: 'room', roomId: A, revision: 11, spreadMs: 4_000 });
  hear({ type: 'room', roomId: B, revision: 11, spreadMs: 4_000 });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  (await import('@/lib/session-generation')).endSession();
  expect(liveRooms.reader()).toBeNull();
  expect(watching.isWatched(A)).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  leave();
  await run(MINUTE);
  expect(open.asks).toBe(0);
  expect(invalidate).not.toHaveBeenCalled();
  expect(sent).toHaveLength(1);
});

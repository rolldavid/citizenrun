import type { Me } from '@citizenrun/shared';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { createDispatcher } from './dispatch';
import { liveThread } from './live-thread';
import { liveKeys } from './query-keys';
import { refreshChats, refreshCounts } from './refresh';

// How often events have the list of chats and its counts read. The server allows a person so many a
// minute, and a message, its count and the mark that it was read come within one moment.

const ID = 'c1';

let client: QueryClient;
let stops: (() => void)[] = [];
/** How long the server takes. */
let answersIn = 20;

type Read = { at: number; ended: 'answered' | 'cancelled' | null };

/** What a page on screen asks for, each time with its start and its end. */
function onScreen(queryKey: QueryKey): Read[] {
  const reads: Read[] = [];
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: ({ signal }) => {
      const read: Read = { at: Date.now(), ended: null };
      reads.push(read);
      return new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          read.ended = 'answered';
          resolve(reads.length);
        }, answersIn);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          read.ended ??= 'cancelled';
          reject(new Error('cancelled'));
        });
      });
    },
  });
  stops.push(observer.subscribe(() => undefined));
  return reads;
}

async function page() {
  const lists = onScreen([...liveKeys.chats(), { filter: 'all' }]);
  const counts = onScreen(liveKeys.chatsUnread());
  await pass(5_000);
  // What the page itself asked for as it opened.
  lists.length = 0;
  counts.length = 0;
  return { lists, counts, both: () => [lists.length, counts.length] };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const message = (at: number, conversationId = ID) =>
  ({ type: 'message', conversationId, messageId: `m${String(at)}` }) as const;
const counted = { type: 'unread', messages: 1, requests: 0 } as const;

beforeEach(() => {
  vi.useFakeTimers();
  answersIn = 20;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  client.setQueryData<Me>(liveKeys.me(), fixtureMe());
});
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  client.clear();
  liveThread.set(null);
  vi.useRealTimers();
});

it('reads once at the first of twenty messages in a second, and once after the last', async () => {
  const { lists, counts, both } = await page();
  const dispatcher = createDispatcher(client, liveThread);
  const began = Date.now();
  for (let at = 0; at < 20; at += 1) {
    dispatcher.dispatch(message(at));
    dispatcher.dispatch(counted);
    if (at === 0) await pass(0);
    expect(both()).toEqual([1, 1]);
    await pass(50);
  }
  const last = began + 19 * 50;
  await pass(5_000);
  expect(both()).toEqual([2, 2]);
  for (const reads of [lists, counts]) {
    expect(reads[0]?.at).toBe(began);
    expect(reads[1]?.at).toBeGreaterThanOrEqual(last);
    expect(reads[1]?.at).toBeLessThanOrEqual(began + answersIn + 1_000);
    expect(reads.map(({ ended }) => ended)).toEqual(['answered', 'answered']);
  }
});

it('reads at once again when nothing was said for a second', async () => {
  const { both } = await page();
  const dispatcher = createDispatcher(client, liveThread);
  dispatcher.dispatch(message(1));
  await pass(1_100);
  expect(both()).toEqual([1, 1]);
  dispatcher.dispatch(message(2));
  await pass(0);
  expect(both()).toEqual([2, 2]);
});

it('an event during a slow read is read after it, and ends none', async () => {
  const { counts } = await page();
  answersIn = 3_000;
  const dispatcher = createDispatcher(client, liveThread);
  const began = Date.now();
  for (let at = 0; at < 8; at += 1) {
    dispatcher.dispatch(message(at));
    await pass(500);
  }
  // The last came at 3.5 seconds, during the second read or just before it.
  await pass(20_000);
  expect(counts.length).toBeLessThanOrEqual(3);
  expect(counts.at(-1)?.at).toBeGreaterThan(began + 3_500);
  expect(counts.every(({ ended }) => ended === 'answered')).toBe(true);
});

it('a read that never answers holds back the next for ten seconds at most', async () => {
  const { counts } = await page();
  answersIn = 10 * 60_000;
  refreshChats(client);
  await pass(100);
  refreshChats(client);
  await pass(9_800);
  expect(counts).toHaveLength(1);
  answersIn = 20;
  await pass(500);
  expect(counts.map(({ ended }) => ended)).toEqual(['cancelled', 'answered']);
});

it('a message in the chat on screen, its count and its read mark are one read', async () => {
  liveThread.set(ID);
  const { both } = await page();
  const dispatcher = createDispatcher(client, liveThread);
  dispatcher.dispatch(message(1));
  dispatcher.dispatch(counted);
  await pass(200);
  // The mark is answered, and the server says what is counted since.
  refreshCounts(client);
  dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
  await pass(5_000);
  expect(both()).toEqual([1, 1]);
  // One in another chat is counted at once.
  dispatcher.dispatch(message(2, 'c2'));
  await pass(0);
  expect(both()).toEqual([2, 2]);
});

it('a read that waits ends with the session, and holds back none of the next', async () => {
  const { both } = await page();
  refreshChats(client);
  await pass(100);
  refreshChats(client);
  client.removeQueries({ queryKey: liveKeys.me() });
  await pass(300);
  client.setQueryData<Me>(liveKeys.me(), fixtureMe());
  await pass(5_000);
  expect(both()).toEqual([1, 1]);
  refreshChats(client);
  await pass(100);
  refreshChats(client);
  client.removeQueries({ queryKey: liveKeys.me() });
  client.setQueryData<Me>(liveKeys.me(), fixtureMe());
  refreshChats(client);
  await pass(5_000);
  expect(both()).toEqual([3, 3]);
});

it('a clock that was set back delays nothing', async () => {
  const { both } = await page();
  refreshChats(client);
  await pass(100);
  vi.setSystemTime(Date.now() - 3_600_000);
  refreshChats(client);
  await pass(1_100);
  expect(both()).toEqual([2, 2]);
});

it('a page that opens and its socket are two reads, and a second page within a moment none', async () => {
  answersIn = 40;
  const counts = onScreen(liveKeys.chatsUnread());
  await pass(10);
  createDispatcher(client, liveThread).resync();
  await pass(40);
  createDispatcher(client, liveThread).dispatch(message(1));
  await pass(5_000);
  expect(counts).toHaveLength(2);
  expect(counts[1]?.at).toBeGreaterThan(counts[0]?.at ?? Infinity);
});

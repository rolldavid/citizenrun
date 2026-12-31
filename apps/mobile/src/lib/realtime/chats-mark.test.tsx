import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { storage } from '@/platform/storage';

import { chatsMark, useChatsMark } from './chats-mark';
import { liveKeys } from './query-keys';

const QUEUE = { type: 'chat_queue', chat: '01890000-0000-4000-8000-00000000000a', head: 4 };

let client: QueryClient;
let waiting: boolean | undefined;
const read = vi.fn(() => Promise.resolve({ threads: 0, waiting }));
let stopReading: () => void;

function isLit(): boolean {
  const { result, unmount } = renderHook(() => useChatsMark());
  const lit = result.current;
  unmount();
  return lit;
}
const pass = (ms: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(async () => {
  vi.useFakeTimers();
  client = new QueryClient();
  waiting = true;
  stopReading = new QueryObserver(client, {
    queryKey: liveKeys.chatsUnread(),
    queryFn: read,
    retry: false,
    staleTime: Infinity,
  }).subscribe(() => undefined);
  // Whatever an earlier case asked is long ago.
  await pass(10_000);
  read.mockClear();
});

afterEach(() => {
  stopReading();
  chatsMark.setInChats(false);
  chatsMark.forget();
  client.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('asks the server for a frame, and lights only where something waits', async () => {
  // A muted chat, a request, somebody blocked.
  for (const answer of [false, undefined]) {
    waiting = answer;
    chatsMark.heard(QUEUE, client);
    await pass(5_000);
    expect(isLit()).toBe(false);
  }
  expect(read).toHaveBeenCalledTimes(2);
  waiting = true;
  chatsMark.heard(QUEUE, client);
  await pass(5_000);
  expect(isLit()).toBe(true);
});

it('asks nothing for what the person did elsewhere, and for other frames', async () => {
  for (const frame of [{ ...QUEUE, own: true }, { type: 'chat_devices' }, 'chat_queue', null]) {
    chatsMark.heard(frame, client);
  }
  await pass(5_000);
  expect(read).not.toHaveBeenCalled();
  expect(isLit()).toBe(false);
});

it('asks once in three seconds, however many frames come', async () => {
  for (let n = 0; n < 20; n += 1) {
    chatsMark.heard(QUEUE, client);
    await pass(100);
  }
  expect(read).toHaveBeenCalledTimes(1);
  await pass(1_100);
  expect(read).toHaveBeenCalledTimes(2);
  await pass(20_000);
  expect(read).toHaveBeenCalledTimes(2);
});

it('takes no light from an answer that did not come', async () => {
  client.setQueryData(liveKeys.chatsUnread(), { threads: 0, waiting: true });
  await pass(1);
  read.mockRejectedValueOnce(new Error('no answer'));
  chatsMark.heard(QUEUE, client);
  await pass(1_000);
  expect(isLit()).toBe(false);
});

it('has the chats of this device wait for the answer outside of Chats, and not for long', async () => {
  const fetched = vi.fn();
  void chatsMark.beforeFetch(client).then(fetched);
  chatsMark.heard(QUEUE, client);
  expect(fetched).not.toHaveBeenCalled();
  await pass(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(fetched).toHaveBeenCalledTimes(1);
  // A server that does not answer holds nothing up.
  await pass(5_000);
  read.mockReturnValueOnce(new Promise(() => undefined));
  void chatsMark.beforeFetch(client).then(fetched);
  await pass(4_900);
  expect(fetched).toHaveBeenCalledTimes(1);
  await pass(200);
  expect(fetched).toHaveBeenCalledTimes(2);
  // In Chats nothing waits, and nothing is asked.
  chatsMark.setInChats(true);
  read.mockClear();
  void chatsMark.beforeFetch(client).then(fetched);
  chatsMark.heard(QUEUE, client);
  await pass(0);
  expect(fetched).toHaveBeenCalledTimes(3);
  expect(read).not.toHaveBeenCalled();
});

it('drops the question of the person before, and asks the next one at once', async () => {
  chatsMark.heard(QUEUE, client);
  await pass(1);
  // This one waits for its turn as the session ends.
  chatsMark.heard(QUEUE, client);
  chatsMark.forget();
  read.mockClear();
  const fetched = vi.fn();
  void chatsMark.beforeFetch(client).then(fetched);
  await pass(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(fetched).toHaveBeenCalledTimes(1);
  await pass(10_000);
  expect(read).toHaveBeenCalledTimes(1);
  // Nor does an answer for them light anything for whoever comes next.
  let answer: () => void = () => undefined;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = () => {
        resolve({ threads: 0, waiting: true });
      };
    }),
  );
  chatsMark.forget();
  chatsMark.heard(QUEUE, client);
  await pass(1);
  chatsMark.forget();
  answer();
  await pass(1);
  expect(isLit()).toBe(false);
});

it('goes out with the way to Chats, stays out there, and says so to the other tabs', async () => {
  const told = vi.spyOn(storage, 'announceChatsSeen');
  chatsMark.answered(true);
  expect(isLit()).toBe(true);
  chatsMark.heard(QUEUE, client);
  chatsMark.setInChats(true);
  expect(isLit()).toBe(false);
  expect(told).toHaveBeenCalledTimes(1);
  await pass(5_000);
  chatsMark.setInChats(false);
  expect(isLit()).toBe(false);
  // What comes after that is new again.
  chatsMark.heard(QUEUE, client);
  await pass(5_000);
  expect(isLit()).toBe(true);
});

it('goes out when another tab has been in Chats', () => {
  let elsewhere: () => void = () => undefined;
  vi.spyOn(storage, 'onChatsSeenElsewhere').mockImplementation((listener) => {
    elsewhere = listener;
    return () => undefined;
  });
  chatsMark.follow();
  chatsMark.answered(true);
  act(elsewhere);
  expect(isLit()).toBe(false);
});

it('takes a word that the server only repeats once', () => {
  chatsMark.answered(true);
  chatsMark.setInChats(true);
  chatsMark.setInChats(false);
  chatsMark.answered(true);
  expect(isLit()).toBe(false);
  chatsMark.answered(false);
  chatsMark.answered(true);
  expect(isLit()).toBe(true);
  // Nothing of it is there for the next person.
  chatsMark.forget();
  expect(isLit()).toBe(false);
});

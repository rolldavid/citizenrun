import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { liveKeys } from './query-keys';
import { refreshAfterJoin, refreshCounts } from './refresh';

let client: QueryClient;
let counted: number;
let stop: () => void;

beforeEach(async () => {
  vi.useFakeTimers();
  client = new QueryClient();
  client.setQueryData(liveKeys.me(), { id: 'one' });
  counted = 0;
  const watched = new QueryObserver(client, {
    queryKey: liveKeys.chatsUnread(),
    queryFn: () => {
      counted += 1;
      return Promise.resolve({ all: 0 });
    },
  });
  stop = watched.subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(counted).toBe(1);
});

afterEach(() => {
  stop();
  client.clear();
  vi.useRealTimers();
});

it('the count is read some time in the minutes after a join, not at once', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  refreshAfterJoin(client);
  await vi.advanceTimersByTimeAsync(89_000);
  expect(counted).toBe(1);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(counted).toBe(2);
});

it('an event in that time is not kept waiting, and nothing is read twice', async () => {
  refreshAfterJoin(client);
  refreshCounts(client);
  await vi.advanceTimersByTimeAsync(100);
  expect(counted).toBe(2);
  await vi.advanceTimersByTimeAsync(181_000);
  expect(counted).toBe(2);
});

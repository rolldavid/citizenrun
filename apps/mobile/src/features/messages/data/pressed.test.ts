import { ApiError } from '@citizenrun/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveKeys } from '@/lib/realtime/query-keys';

import { pressed } from './pressed';

let client: QueryClient;

beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient();
  client.setQueryData(liveKeys.me(), { id: 'one' });
});

afterEach(() => {
  client.clear();
  vi.useRealTimers();
});

/** What came of a press, as far as the caller was told. */
function follow(press: Promise<string>): { told: string[] } {
  const seen = { told: [] as string[] };
  press.then(
    (answer) => seen.told.push(answer),
    () => seen.told.push('refused'),
  );
  return seen;
}

describe('what a person pressed', () => {
  it('answers, or says that it was refused', async () => {
    const done = follow(pressed(client, () => Promise.resolve('made')));
    const refused = follow(pressed(client, () => Promise.reject(new ApiError('group_full'))));
    await vi.runAllTimersAsync();
    expect([done.told, refused.told]).toEqual([['made'], ['refused']]);
  });

  it('waits for its turn where many ask at once', async () => {
    const ask = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ApiError('unavailable', { retryAfterSeconds: 2 }))
      .mockResolvedValue('made');
    const seen = follow(pressed(client, ask));
    await vi.advanceTimersByTimeAsync(1_900);
    expect(seen.told).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(seen.told).toEqual(['made']);
  });

  it('tells nobody once that person has signed out, and asks no more', async () => {
    const answers = [
      () => Promise.resolve('made'),
      () => Promise.reject(new ApiError('group_full')),
      () => Promise.reject(new ApiError('unavailable', { retryAfterSeconds: 2 })),
    ];
    for (const answer of answers) {
      client.setQueryData(liveKeys.me(), { id: 'one' });
      const ask = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return answer();
      });
      const seen = follow(pressed(client, ask));
      client.clear();
      client.setQueryData(liveKeys.me(), { id: 'two' });
      await vi.runAllTimersAsync();
      expect(seen.told).toEqual([]);
      expect(ask).toHaveBeenCalledTimes(1);
    }
  });
});

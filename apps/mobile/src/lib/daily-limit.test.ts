import { ApiError } from '@citizenrun/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dailyLimit, noteDailyLimit, resetDailyLimit, watchDailyLimit } from './daily-limit';
import { resetSessionPresence, setSessionPresence } from './session-state';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const USED_UP = new ApiError('daily_limit_reached', { retryAfterSeconds: 43_200 });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setSessionPresence('absent');
});

afterEach(() => {
  resetDailyLimit();
  resetSessionPresence();
  vi.useRealTimers();
});

describe('the daily limit', () => {
  it('is kept from a failed read until the next day begins', async () => {
    const client = new QueryClient();
    const stop = watchDailyLimit(client);
    await client
      .query({ queryKey: ['fixture'], queryFn: () => Promise.reject(USED_UP), retry: false })
      .catch(() => undefined);
    expect(dailyLimit()).toEqual({ isVisitor: true, until: new Date('2027-03-11T00:00:00.000Z') });
    vi.advanceTimersByTime(43_200_000);
    expect(dailyLimit()).toBeNull();
    stop();
  });

  it('a visitor who signs in is not held by it', () => {
    noteDailyLimit(USED_UP);
    setSessionPresence('present');
    expect(dailyLimit()).toBeNull();
    noteDailyLimit(USED_UP);
    expect(dailyLimit()?.isVisitor).toBe(false);
  });

  it('another failure is not one', () => {
    noteDailyLimit(new ApiError('rate_limited', { retryAfterSeconds: 10 }));
    noteDailyLimit(new Error('fixture'));
    expect(dailyLimit()).toBeNull();
  });
});

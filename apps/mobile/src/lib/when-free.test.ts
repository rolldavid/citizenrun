import { ApiError } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PRESS_LASTS_MS, untilDecided } from './when-free';

const full = (retryAfterSeconds = 3): ApiError =>
  new ApiError('unavailable', { retryAfterSeconds });
const lost = (): TypeError => new TypeError('Failed to fetch');

/** A press that is refused with each of `errors` and then made, and the moments it was sent at. */
function press(errors: readonly Error[], last: 'made' | Error = 'made') {
  const start = Date.now();
  const sent: number[] = [];
  const told: unknown[] = [];
  let isWanted = true;
  void untilDecided(
    () => {
      const error = errors[sent.length] ?? last;
      sent.push(Date.now() - start);
      return error instanceof Error ? Promise.reject(error) : Promise.resolve(error);
    },
    () => isWanted,
  ).then(
    (answer) => told.push(answer),
    (error: unknown) => told.push(error),
  );
  return {
    sent,
    told,
    stop: () => {
      isWanted = false;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a press that is sent until it is decided', () => {
  it('goes on past eight refusals, slower and slower, and says nothing of them', async () => {
    const { sent, told } = press(Array.from({ length: 11 }, () => full()));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toEqual([0, 3_000]);
    await vi.advanceTimersByTimeAsync(PRESS_LASTS_MS);
    expect(told).toEqual(['made']);
    expect(sent).toHaveLength(12);
    const pauses = sent.slice(1).map((at, n) => at - (sent[n] ?? 0));
    expect(Math.min(...pauses)).toBeGreaterThanOrEqual(3_000);
    expect(pauses.at(-1)).toBeGreaterThanOrEqual(30_000);
    expect(Math.max(...pauses)).toBeLessThanOrEqual(45_000);
  });

  it('does not come back at the same moment as the others', async () => {
    const many = Array.from({ length: 20 }, () => press([full(), full(), full()]));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(new Set(many.map(({ sent }) => sent.at(-1))).size).toBeGreaterThan(15);
  });

  it('is told that it failed after five minutes and not before', async () => {
    const { told } = press([], full());
    await vi.advanceTimersByTimeAsync(PRESS_LASTS_MS - 50_000);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(told).toEqual([expect.objectContaining({ code: 'unavailable' })]);
  });

  it.each([
    'daily_limit_reached',
    'rate_limited',
    'forbidden',
    'account_suspended',
    'internal',
  ] as const)('ends at once with a real no: %s', async (code) => {
    const { sent, told } = press([new ApiError(code)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([expect.objectContaining({ code })]);
    expect(sent).toHaveLength(1);
  });

  it('is sent again when the server went away under it', async () => {
    const { told } = press([lost(), lost()]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(told).toEqual(['made']);
  });

  it('says so when no server answers, and at once when the device is offline', async () => {
    const away = press([], lost());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(away.sent).toHaveLength(6);
    expect(away.told).toEqual([expect.any(TypeError)]);
    onlineManager.setOnline(false);
    const offline = press([lost()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(offline.told).toEqual([expect.any(TypeError)]);
  });

  it('ends with the session it was made in', async () => {
    const { sent, stop } = press([], full());
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
  });
});

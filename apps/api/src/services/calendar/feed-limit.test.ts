import { describe, expect, it } from 'vitest';
import { ApiError } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { createUnitDeps } from '../../testing/unit-deps.ts';
import { calendarTokenHash, newCalendarToken } from './calendar-token.ts';
import {
  CALENDAR_FEED_PER_TOKEN_PER_HOUR,
  checkFeedTokenLimit,
  feedTokenKey,
} from './feed-limit.ts';

// The per-token limit of E-CAL-02: 60 an hour, held in memory at half per replica (D-240, D-481).
const PER_REPLICA = 30;
// 39 minutes 29.5 seconds before the end of the UTC hour: Retry-After rounds up to 2,370 seconds.
const START = '2027-01-10T15:20:30.500Z';
const SECONDS_LEFT = 2370;

function refusal(run: () => void): ApiError {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('The request was not refused.');
}

describe('the per-token feed limit', () => {
  it('thirty pass on one replica, the thirty-first is refused', () => {
    expect(Math.floor(CALENDAR_FEED_PER_TOKEN_PER_HOUR / 2)).toBe(PER_REPLICA);
    const clock = new FakeClock(START);
    const deps = createUnitDeps({ clock });
    const hash = calendarTokenHash(newCalendarToken());
    for (let call = 0; call < PER_REPLICA; call += 1) {
      expect(() => {
        checkFeedTokenLimit(deps, hash, clock.now());
      }).not.toThrow();
    }
    const error = refusal(() => {
      checkFeedTokenLimit(deps, hash, clock.now());
    });
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(SECONDS_LEFT);
    // Another token on the same replica keeps its own count.
    expect(() => {
      checkFeedTokenLimit(deps, calendarTokenHash(newCalendarToken()), clock.now());
    }).not.toThrow();
  });

  it('two apps count apart', () => {
    const clock = new FakeClock(START);
    const first = createUnitDeps({ clock });
    const second = createUnitDeps({ clock });
    const hash = calendarTokenHash(newCalendarToken());
    for (let call = 0; call < PER_REPLICA; call += 1) {
      checkFeedTokenLimit(first, hash, clock.now());
    }
    expect(
      refusal(() => {
        checkFeedTokenLimit(first, hash, clock.now());
      }).code,
    ).toBe('rate_limited');
    for (let call = 0; call < PER_REPLICA; call += 1) {
      expect(() => {
        checkFeedTokenLimit(second, hash, clock.now());
      }).not.toThrow();
    }
  });

  it('a new hour starts again', () => {
    const clock = new FakeClock(START);
    const deps = createUnitDeps({ clock });
    const hash = calendarTokenHash(newCalendarToken());
    for (let call = 0; call < PER_REPLICA; call += 1) {
      checkFeedTokenLimit(deps, hash, clock.now());
    }
    expect(
      refusal(() => {
        checkFeedTokenLimit(deps, hash, clock.now());
      }).code,
    ).toBe('rate_limited');
    clock.set(new Date('2027-01-10T16:00:00.000Z'));
    expect(() => {
      checkFeedTokenLimit(deps, hash, clock.now());
    }).not.toThrow();
  });

  it('the key holds a prefix of the hash, never the token', () => {
    const token = newCalendarToken();
    const hash = calendarTokenHash(token);
    const key = feedTokenKey(hash);
    expect(key).toBe(`cal:${hash.slice(0, 16)}:feed:1h`);
    expect(key).not.toContain(token);
    expect(key).not.toContain(hash);
  });
});

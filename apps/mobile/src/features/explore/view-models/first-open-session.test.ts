import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearFirstOpenSession,
  hasPlayedFirstOpen,
  markFirstOpenPlayed,
  subscribeFirstOpen,
} from './first-open-session';

beforeEach(() => {
  clearFirstOpenSession();
});

describe('the first-open session memory', () => {
  it('the first open is owed once per user in a session', () => {
    expect(hasPlayedFirstOpen('fixture-user-1')).toBe(false);
    markFirstOpenPlayed('fixture-user-1');
    expect(hasPlayedFirstOpen('fixture-user-1')).toBe(true);
    expect(hasPlayedFirstOpen('fixture-user-2')).toBe(false);
  });

  it('subscribers hear the first mark only', () => {
    const listener = vi.fn();
    const stop = subscribeFirstOpen(listener);
    markFirstOpenPlayed('fixture-user-1');
    expect(listener).toHaveBeenCalledTimes(1);
    markFirstOpenPlayed('fixture-user-1');
    expect(listener).toHaveBeenCalledTimes(1);
    markFirstOpenPlayed('fixture-user-2');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    markFirstOpenPlayed('fixture-user-3');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

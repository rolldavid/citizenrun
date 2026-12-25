import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getAssumedPresence,
  getSessionPresence,
  resetSessionPresence,
  setSessionCheckFailed,
  setSessionPresence,
  subscribeSessionPresence,
} from './session-state';

afterEach(() => {
  resetSessionPresence();
});

describe('session presence', () => {
  it('starts unknown', () => {
    expect(getSessionPresence()).toBe('unknown');
  });

  it('notifies subscribers of a change', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionPresence(listener);
    setSessionPresence('present');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getSessionPresence()).toBe('present');
    setSessionPresence('present');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('draws as for a visitor while nobody can say who is here, and by the answer once it comes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionPresence(listener);
    expect(getAssumedPresence()).toBe('unknown');
    setSessionCheckFailed(true);
    setSessionCheckFailed(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getAssumedPresence()).toBe('absent');
    // What is known does not change: no session has ended.
    expect(getSessionPresence()).toBe('unknown');
    setSessionPresence('present');
    expect(getAssumedPresence()).toBe('present');
    unsubscribe();
  });

  it('stops notifying after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSessionPresence(listener);
    unsubscribe();
    setSessionPresence('absent');
    expect(listener).not.toHaveBeenCalled();
    expect(getSessionPresence()).toBe('absent');
  });
});

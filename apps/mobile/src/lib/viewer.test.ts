import { beforeEach, describe, expect, it } from 'vitest';

import {
  getViewerPresence,
  resetViewerPresenceForTests,
  setViewerPresence,
  subscribeViewerPresenceForTests,
} from './viewer';

beforeEach(() => {
  resetViewerPresenceForTests();
});

describe('viewer presence', () => {
  it('starts unknown', () => {
    expect(getViewerPresence()).toBe('unknown');
  });

  it('set and get', () => {
    setViewerPresence('signedOut');
    expect(getViewerPresence()).toBe('signedOut');
    setViewerPresence('signedIn');
    expect(getViewerPresence()).toBe('signedIn');
    setViewerPresence('unknown');
    expect(getViewerPresence()).toBe('unknown');
  });

  it('listeners hear a change once', () => {
    let heard = 0;
    const stop = subscribeViewerPresenceForTests(() => {
      heard += 1;
    });
    setViewerPresence('signedIn');
    setViewerPresence('signedIn');
    expect(heard).toBe(1);
    setViewerPresence('signedOut');
    expect(heard).toBe(2);
    stop();
    setViewerPresence('signedIn');
    expect(heard).toBe(2);
  });

  it('setting the current value notifies nobody', () => {
    let heard = 0;
    subscribeViewerPresenceForTests(() => {
      heard += 1;
    });
    setViewerPresence('unknown');
    expect(heard).toBe(0);
  });
});

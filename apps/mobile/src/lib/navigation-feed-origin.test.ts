import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FEED_ORIGIN_CLAIM_MS,
  originPathKey,
  peekFeedOrigin,
  releaseFeedOrigin,
  rememberFeedOrigin,
  reportFeedOriginEvent,
  resetNavigationState,
  setFeedEventSink,
} from './navigation';
import type { FeedOrigin, FeedOriginEvent } from './navigation';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

// Fixture ids: version 7 uuids made up for these tests.
const SNAPSHOT = '01900000-0000-7000-8000-000000000001';
const T = 1_900_000_000_000;

function origin(position: number): FeedOrigin {
  return {
    snapshotId: SNAPSHOT,
    position,
    itemKey: `office:01900000-0000-7000-8000-00000000000${String(position)}`,
  };
}

let unregister: (() => void) | null = null;

afterEach(() => {
  unregister?.();
  unregister = null;
  resetNavigationState();
});

describe('the feed origin', () => {
  it('peeks a remembered origin within the window', () => {
    const remembered = origin(1);
    rememberFeedOrigin(remembered, '/office/wren-county-treasurer', T);
    expect(FEED_ORIGIN_CLAIM_MS).toBe(10_000);
    expect(peekFeedOrigin('/office/wren-county-treasurer', T + 10_000)).toBe(remembered);
    expect(peekFeedOrigin('/office/wren-county-treasurer', T + 10_001)).toBeNull();
  });

  it('matches without the hash and the query', () => {
    const remembered = origin(1);
    rememberFeedOrigin(remembered, '/office/x#filing', T);
    expect(peekFeedOrigin('/office/x', T)).toBe(remembered);
    expect(peekFeedOrigin('/office/x?view=1', T)).toBe(remembered);
    expect(peekFeedOrigin('/office/x/', T)).toBe(remembered);
    expect(peekFeedOrigin('/office/y', T)).toBeNull();
  });

  it('keys a path without its hash, query and trailing slash', () => {
    expect(originPathKey('/office/x#filing')).toBe('/office/x');
    expect(originPathKey('/office/x?view=1#filing')).toBe('/office/x');
    expect(originPathKey('/office/x/')).toBe('/office/x');
    expect(originPathKey('/')).toBe('/');
  });

  it('an origin remembered without a path is claimed by any page', () => {
    const remembered = origin(1);
    rememberFeedOrigin(remembered, undefined, T);
    expect(peekFeedOrigin('/u/test_ann', T + 1)).toBe(remembered);
  });

  it('peeking does not claim', () => {
    const remembered = origin(1);
    rememberFeedOrigin(remembered, '/p/abc', T);
    peekFeedOrigin('/p/abc', T);
    expect(peekFeedOrigin('/p/abc', T)).toBe(remembered);
  });

  it('release clears only the same origin', () => {
    const remembered = origin(1);
    rememberFeedOrigin(remembered, '/p/abc', T);
    releaseFeedOrigin({ ...remembered });
    expect(peekFeedOrigin('/p/abc', T)).toBe(remembered);
    releaseFeedOrigin(remembered);
    expect(peekFeedOrigin('/p/abc', T)).toBeNull();
  });

  it('a newer origin replaces an older one', () => {
    const older = origin(1);
    const newer = origin(2);
    rememberFeedOrigin(older, '/office/a', T);
    rememberFeedOrigin(newer, '/office/b', T + 1);
    expect(peekFeedOrigin('/office/a', T + 1)).toBeNull();
    expect(peekFeedOrigin('/office/b', T + 1)).toBe(newer);
    releaseFeedOrigin(older);
    expect(peekFeedOrigin('/office/b', T + 1)).toBe(newer);
  });

  it('reports through the sink', () => {
    const remembered = origin(3);
    reportFeedOriginEvent(remembered, 'follow');

    const calls: [FeedOrigin, FeedOriginEvent][] = [];
    const older = setFeedEventSink(() => {
      throw new Error('the older sink was replaced');
    });
    unregister = setFeedEventSink((received, event) => {
      calls.push([received, event]);
    });
    older();

    reportFeedOriginEvent(remembered, 'share');
    reportFeedOriginEvent(null, 'like');
    expect(calls).toEqual([[remembered, 'share']]);

    unregister();
    reportFeedOriginEvent(remembered, 'bookmark');
    expect(calls).toHaveLength(1);
  });
});

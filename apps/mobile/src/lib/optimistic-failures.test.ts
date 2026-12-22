import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  reportActionFailure,
  reportOptimisticFailure,
  subscribeOptimisticFailures,
} from './optimistic-failures';
import type { OptimisticFailure } from './optimistic-failures';

const subscriptions: (() => void)[] = [];

function listen(listener: (failure: OptimisticFailure) => void): () => void {
  const unsubscribe = subscribeOptimisticFailures(listener);
  subscriptions.push(unsubscribe);
  return unsubscribe;
}

afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) {
    unsubscribe();
  }
});

describe('the optimistic failure store', () => {
  it('delivers to every subscriber with a rising seq', async () => {
    // A module instance of its own, so the seq starts at 0 whichever case ran before.
    vi.resetModules();
    const fresh = await import('./optimistic-failures');
    const first: OptimisticFailure[] = [];
    const second: OptimisticFailure[] = [];
    subscriptions.push(fresh.subscribeOptimisticFailures((failure) => first.push(failure)));
    subscriptions.push(fresh.subscribeOptimisticFailures((failure) => second.push(failure)));

    fresh.reportOptimisticFailure({ action: 'follow', code: 'daily_limit_reached' });
    fresh.reportOptimisticFailure({ action: 'unbookmark', code: 'unavailable' });

    for (const received of [first, second]) {
      expect(received).toHaveLength(2);
      expect(received[0]).toMatchObject({ action: 'follow', code: 'daily_limit_reached' });
      expect(received[1]).toMatchObject({ action: 'unbookmark', code: 'unavailable' });
      // The first reports of this module instance.
      expect(received.map((each) => each.seq)).toEqual([1, 2]);
    }
  });

  it('unsubscribe stops delivery', () => {
    const kept: OptimisticFailure[] = [];
    const dropped: OptimisticFailure[] = [];
    listen((failure) => kept.push(failure));
    const unsubscribe = listen((failure) => dropped.push(failure));

    unsubscribe();
    reportOptimisticFailure({ action: 'bookmark', code: 'internal' });

    expect(kept).toHaveLength(1);
    expect(dropped).toEqual([]);
  });

  it('a throwing listener is removed', () => {
    let thrown = 0;
    const received: OptimisticFailure[] = [];
    listen(() => {
      thrown += 1;
      throw new Error('a broken listener');
    });
    listen((failure) => received.push(failure));

    reportOptimisticFailure({ action: 'follow', code: 'internal' });
    expect(received).toHaveLength(1);
    expect(thrown).toBe(1);

    reportOptimisticFailure({ action: 'unfollow', code: 'internal' });
    expect(received).toHaveLength(2);
    expect(thrown).toBe(1);
  });

  it('like failures reach subscribers', () => {
    const received: OptimisticFailure[] = [];
    listen((failure) => received.push(failure));

    reportOptimisticFailure({ action: 'like', code: 'unavailable' });
    reportOptimisticFailure({ action: 'unlike', code: 'internal' });

    expect(received).toHaveLength(2);
    expect(received[0]).toMatchObject({ action: 'like', code: 'unavailable' });
    expect(received[1]).toMatchObject({ action: 'unlike', code: 'internal' });
  });

  it('reports a failure as the toggles do', () => {
    const received: OptimisticFailure[] = [];
    listen((failure) => received.push(failure));

    reportActionFailure('daily_limit_reached');

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ action: 'run', code: 'daily_limit_reached' });
  });

  it('accepts the metrics refresh action', () => {
    const received: OptimisticFailure[] = [];
    listen((failure) => received.push(failure));

    reportOptimisticFailure({ action: 'metricsRefresh', code: 'internal' });

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ action: 'metricsRefresh', code: 'internal' });
  });
});

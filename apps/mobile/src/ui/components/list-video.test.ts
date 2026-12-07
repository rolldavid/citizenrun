import { describe, expect, it } from 'vitest';

import { createListVideoTracker, SCROLL_SETTLE_MS } from './list-video';
import type { ListVideo, ListVideoState } from './list-video';

/** A tracker driven by a manual timer: the test runs the pending callback itself. */
function harness(): {
  tracker: ReturnType<typeof createListVideoTracker>;
  changes: ListVideoState[];
  timers: { run: () => void; ms: number; cancelled: boolean }[];
  runTimer: () => void;
} {
  const changes: ListVideoState[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  const tracker = createListVideoTracker({
    setTimer: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    onChange: (state) => changes.push(state),
  });
  return {
    tracker,
    changes,
    timers,
    runTimer: () => {
      const pending = timers.filter((timer) => !timer.cancelled);
      const last = pending.at(-1);
      if (last === undefined) throw new Error('no timer is pending');
      last.cancelled = true;
      last.run();
    },
  };
}

function clip(key: string): ListVideo {
  return { key, url: `https://media.example.test/${key}.mp4` };
}

/** One entry per item: a video at each given index, null elsewhere. */
function videosAt(count: number, at: Record<number, string>): (ListVideo | null)[] {
  return Array.from({ length: count }, (_, index) => {
    const key = at[index];
    return key === undefined ? null : clip(key);
  });
}

describe('the list video tracker', () => {
  it('the first report activates at once', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(4, { 0: 'v0', 2: 'v2' }));
    tracker.viewableChanged([0, 1]);
    expect(changes.at(-1)).toEqual({ activeKey: 'v0', preload: clip('v2') });
  });

  it('the first viewable video wins', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(6, { 3: 'v3', 4: 'v4' }));
    tracker.viewableChanged([4, 2, 3]);
    expect(changes.at(-1)).toEqual({ activeKey: 'v3', preload: clip('v4') });
  });

  it('non-video items are skipped', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(6, { 5: 'v5' }));
    tracker.viewableChanged([0, 1, 2]);
    expect(changes).toEqual([]);
  });

  it('the preload may be out of view', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(9, { 1: 'v1', 7: 'v7' }));
    tracker.viewableChanged([1]);
    expect(changes.at(-1)).toEqual({ activeKey: 'v1', preload: clip('v7') });
  });

  it('scrolling waits for the settle', () => {
    const { tracker, changes, timers, runTimer } = harness();
    tracker.setVideos(videosAt(7, { 5: 'v5' }));
    tracker.scrolled();
    tracker.viewableChanged([5]);
    expect(changes).toEqual([]);
    expect(timers.at(-1)?.ms).toBe(SCROLL_SETTLE_MS);
    runTimer();
    expect(changes).toEqual([{ activeKey: 'v5', preload: null }]);
  });

  it('momentum end settles at once', () => {
    const { tracker, changes, timers } = harness();
    tracker.setVideos(videosAt(7, { 5: 'v5' }));
    tracker.scrolled();
    tracker.viewableChanged([5]);
    tracker.momentumEnded();
    expect(changes).toEqual([{ activeKey: 'v5', preload: null }]);
    expect(timers.map((timer) => timer.cancelled)).toEqual([true]);
  });

  it('a new scroll restarts the wait', () => {
    const { tracker, changes, timers, runTimer } = harness();
    tracker.setVideos(videosAt(3, { 1: 'v1' }));
    tracker.scrolled();
    tracker.viewableChanged([1]);
    tracker.scrolled();
    expect(timers.map((timer) => timer.cancelled)).toEqual([true, false]);
    runTimer();
    expect(changes).toEqual([{ activeKey: 'v1', preload: null }]);
  });

  it('leaving deactivates at once', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(6, { 3: 'v3', 5: 'v5' }));
    tracker.viewableChanged([3]);
    expect(changes.at(-1)).toEqual({ activeKey: 'v3', preload: clip('v5') });
    tracker.scrolled();
    tracker.viewableChanged([4, 5]);
    // Before any settle: the active one stops, the one loaded ahead stays.
    expect(changes.at(-1)).toEqual({ activeKey: null, preload: clip('v5') });
  });

  it('a removed item drops its activation', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(3, { 0: 'v0' }));
    tracker.viewableChanged([0, 1]);
    expect(changes.at(-1)?.activeKey).toBe('v0');
    tracker.setVideos(videosAt(3, {}));
    expect(changes.at(-1)).toEqual({ activeKey: null, preload: null });
  });

  it('a removed item drops its activation while the list moves', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(3, { 0: 'v0', 2: 'v2' }));
    tracker.viewableChanged([0]);
    tracker.scrolled();
    tracker.setVideos(videosAt(3, { 2: 'v2' }));
    expect(changes.at(-1)).toEqual({ activeKey: null, preload: clip('v2') });
  });

  it('no change, no call', () => {
    const { tracker, changes } = harness();
    tracker.setVideos(videosAt(3, { 1: 'v1' }));
    tracker.viewableChanged([1, 2]);
    tracker.viewableChanged([1, 2]);
    tracker.setVideos(videosAt(3, { 1: 'v1' }));
    expect(changes).toEqual([{ activeKey: 'v1', preload: null }]);
  });

  it('dispose cancels the timer', () => {
    const { tracker, timers } = harness();
    tracker.scrolled();
    tracker.dispose();
    expect(timers.map((timer) => timer.cancelled)).toEqual([true]);
  });
});

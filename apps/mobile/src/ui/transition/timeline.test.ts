import { ReduceMotion } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { landHeroFlight, playHeroFlight, playOpacity, setOpacityNow } from '@/ui/motion';
import type { HeroTimeline } from '@/ui/motion';

type Timing = {
  kind: 'timing';
  to: number;
  config: { duration: number; easing: unknown; reduceMotion: unknown };
  callback: ((finished?: boolean) => void) | undefined;
};
type Delay = { kind: 'delay'; ms: number; animation: unknown; reduceMotion: unknown };

// What the animation builders were asked for, in order.
const recorded = vi.hoisted(() => {
  const state: {
    timings: Timing[];
    delays: Delay[];
    cancelled: unknown[];
    beziers: { points: number[]; curve: object }[];
    scheduled: unknown[][];
  } = { timings: [], delays: [], cancelled: [], beziers: [], scheduled: [] };
  return state;
});

// This project runs in Node, where the animation library does not load: these stand in for the
// names the motion module reads, and the builders under test record what they were asked for.
vi.mock('react-native-reanimated', () => ({
  withTiming: (to: number, config: Timing['config'], callback: Timing['callback']): Timing => {
    const timing: Timing = { kind: 'timing', to, config, callback };
    recorded.timings.push(timing);
    return timing;
  },
  withDelay: (ms: number, animation: unknown, reduceMotion: unknown): Delay => {
    const delay: Delay = { kind: 'delay', ms, animation, reduceMotion };
    recorded.delays.push(delay);
    return delay;
  },
  cancelAnimation: (value: unknown): void => {
    recorded.cancelled.push(value);
  },
  Easing: {
    bezier: (...points: number[]): object => {
      const curve = { points };
      recorded.beziers.push({ points, curve });
      return curve;
    },
    bezierFn: (): (() => number) => () => 0,
    linear: (): number => 0,
  },
  ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
  cubicBezier: (...points: number[]): object => ({ points }),
  makeMutable: (value: number): object => ({ value }),
}));

vi.mock('react-native-worklets', () => ({
  isWorkletFunction: (): boolean => false,
  scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]): void => {
    recorded.scheduled.push(args);
    run(...args);
  },
}));

/** A value that records every write, in order: numbers set at once and the animations started. */
type FakeValue = { writes: unknown[]; value: SharedValue<number> };

function fakeValue(): FakeValue {
  const writes: unknown[] = [];
  const value = {
    set: (next: unknown): void => {
      writes.push(next);
    },
  };
  // Only `set` is read by the helpers under test.
  return { writes, value: value as unknown as SharedValue<number> };
}

function fakeTimeline(): { progress: FakeValue; rest: FakeValue; timeline: HeroTimeline } {
  const progress = fakeValue();
  const rest = fakeValue();
  return { progress, rest, timeline: { progress: progress.value, rest: rest.value } };
}

/** The curve the module built from the easeOut control points when it loaded. */
function easeOutCurve(): object {
  const built = recorded.beziers.find(
    (bezier) => bezier.points.join(',') === [0.2, 0, 0, 1].join(','),
  );
  if (built === undefined) throw new Error('the easeOut curve was never built');
  return built.curve;
}

beforeEach(() => {
  recorded.timings.length = 0;
  recorded.delays.length = 0;
  recorded.cancelled.length = 0;
  recorded.scheduled.length = 0;
});

describe('the flight helpers', () => {
  it('forward flight values', () => {
    const { progress, rest, timeline } = fakeTimeline();
    playHeroFlight(timeline, 'cardToPage', 'forward', () => undefined);

    // Progress starts at 0 and runs to 1 over the move, on easeOut.
    expect(progress.writes[0]).toBe(0);
    expect(progress.writes[1]).toMatchObject({ kind: 'timing', to: 1 });
    const move = progress.writes[1] as Timing;
    expect(move.config.duration).toBe(280);
    expect(move.config.easing).toBe(easeOutCurve());
    expect(progress.writes).toHaveLength(2);

    // The rest starts at 1 and fades out at once: no delay.
    expect(rest.writes[0]).toBe(1);
    expect(rest.writes[1]).toMatchObject({ kind: 'timing', to: 0 });
    const fade = rest.writes[1] as Timing;
    expect(fade.config.duration).toBe(120);
    expect(fade.config.easing).toBe(easeOutCurve());
    expect(rest.writes).toHaveLength(2);
    expect(recorded.delays).toEqual([]);
  });

  it('reverse flight values', () => {
    const { progress, rest, timeline } = fakeTimeline();
    playHeroFlight(timeline, 'cardToPage', 'reverse', () => undefined);

    expect(progress.writes[0]).toBe(1);
    expect(progress.writes[1]).toMatchObject({ kind: 'timing', to: 0 });
    expect((progress.writes[1] as Timing).config.duration).toBe(280);
    expect((progress.writes[1] as Timing).config.easing).toBe(easeOutCurve());

    // The rest fades back in over the last 120 ms of the move: it starts 160 ms in.
    expect(rest.writes[0]).toBe(0);
    expect(rest.writes[1]).toMatchObject({ kind: 'delay', ms: 160 });
    const delayed = (rest.writes[1] as Delay).animation as Timing;
    expect(delayed).toMatchObject({ kind: 'timing', to: 1 });
    expect(delayed.config.duration).toBe(120);
    expect(delayed.config.easing).toBe(easeOutCurve());
  });

  it('the grid move reads gridToPost', () => {
    const { progress, rest, timeline } = fakeTimeline();
    playHeroFlight(timeline, 'gridToPost', 'reverse', () => undefined);
    expect((progress.writes[1] as Timing).config.duration).toBe(280);
    expect((rest.writes[1] as Delay).ms).toBe(160);
  });

  it('landing sets the end values at once', () => {
    const forward = fakeTimeline();
    landHeroFlight(forward.timeline, 'forward');
    expect(recorded.cancelled).toEqual([forward.timeline.progress, forward.timeline.rest]);
    expect(forward.progress.writes).toEqual([1]);
    expect(forward.rest.writes).toEqual([0]);

    recorded.cancelled.length = 0;
    const reverse = fakeTimeline();
    landHeroFlight(reverse.timeline, 'reverse');
    expect(recorded.cancelled).toEqual([reverse.timeline.progress, reverse.timeline.rest]);
    expect(reverse.progress.writes).toEqual([0]);
    expect(reverse.rest.writes).toEqual([1]);
    // A cut: nothing was timed.
    expect(recorded.timings).toEqual([]);
  });

  it('onLanded runs on the JS thread with finished', () => {
    const { progress, rest, timeline } = fakeTimeline();
    const landings: boolean[] = [];
    playHeroFlight(timeline, 'cardToPage', 'forward', (finished) => {
      landings.push(finished);
    });
    // Only the move reports: the fade of the rest has no callback.
    expect((rest.writes[1] as Timing).callback).toBeUndefined();
    const report = (progress.writes[1] as Timing).callback;
    expect(landings).toEqual([]);

    report?.(true);
    expect(landings).toEqual([true]);
    expect(recorded.scheduled).toEqual([[true]]);

    // A flight that was cancelled reports that it did not finish.
    report?.(false);
    expect(landings).toEqual([true, false]);
    expect(recorded.scheduled).toEqual([[true], [false]]);
  });

  it('the timings ignore the system setting', () => {
    const { timeline } = fakeTimeline();
    playHeroFlight(timeline, 'cardToPage', 'forward', () => undefined);
    playHeroFlight(timeline, 'gridToPost', 'reverse', () => undefined);
    playOpacity(fakeValue().value, 0, 'fade');
    playOpacity(fakeValue().value, 1, 'cardToPage', () => undefined);
    expect(recorded.timings).toHaveLength(6);
    for (const timing of recorded.timings) {
      expect(timing.config.reduceMotion).toBe(ReduceMotion.Never);
    }
    // The rest of the flight home, and the fade in.
    expect(recorded.delays.map((delay) => delay.reduceMotion)).toEqual([
      ReduceMotion.Never,
      ReduceMotion.Never,
    ]);
  });

  it('an opacity run takes one of the three lengths, on easeOut', () => {
    const fade = fakeValue();
    playOpacity(fade.value, 0, 'fade');
    expect(fade.writes).toHaveLength(1);
    expect(fade.writes[0]).toMatchObject({ kind: 'timing', to: 0, callback: undefined });
    expect((fade.writes[0] as Timing).config.duration).toBe(120);
    expect((fade.writes[0] as Timing).config.easing).toBe(easeOutCurve());

    const withPage = fakeValue();
    const ended: boolean[] = [];
    playOpacity(withPage.value, 1, 'gridToPost', (finished) => {
      ended.push(finished);
    });
    // What fades in starts with its first frame, however long that takes to come.
    expect(withPage.writes).toHaveLength(1);
    const wait = withPage.writes[0] as Delay;
    expect(wait).toMatchObject({ kind: 'delay', ms: 1 });
    const run = wait.animation as Timing;
    expect(run).toMatchObject({ kind: 'timing', to: 1 });
    expect(run.config.duration).toBe(280);
    run.callback?.(true);
    run.callback?.(undefined);
    expect(ended).toEqual([true, false]);
  });

  it('a cut cancels what was running and sets the value', () => {
    const { writes, value } = fakeValue();
    setOpacityNow(value, 1);
    expect(recorded.cancelled).toEqual([value]);
    expect(writes).toEqual([1]);
    expect(recorded.timings).toEqual([]);
  });
});

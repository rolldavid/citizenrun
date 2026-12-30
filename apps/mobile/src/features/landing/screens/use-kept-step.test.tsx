import { renderHook } from '@testing-library/react';
import type { ScrollViewInstance } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { describe, expect, it, vi } from 'vitest';

import { routeOf, stopOf } from '../scene/layout';
import type { Route } from '../scene/layout';
import { widePlanOf, wideRouteOf } from '../scene/wide/plan';
import type { LandingStepId } from '../view-models/landing.types';

import { useKeptStep } from './use-kept-step';

const STEPS: readonly LandingStepId[] = ['explore', 'offices', 'campaigns', 'chats', 'activity'];
const ROUTE = routeOf({ dms: true, rooms: true, activity: true });
/** Where a step stands in the upright scene, in windows. */
const at = (step: LandingStepId): number => stopOf(ROUTE, step);
type Window = { route: Route | null; height: number; width: number };

function setup(first: Window, start: number, startsAt: LandingStepId | null = null) {
  let now = start;
  const offset = { get: () => now, set: (next: number) => (now = next) };
  const scrollTo = vi.fn();
  const scroll = { current: { scrollTo } as unknown as ScrollViewInstance };
  const hook = renderHook(
    (window: Window) =>
      useKeptStep({
        scroll,
        offset: offset as unknown as SharedValue<number>,
        steps: STEPS,
        startsAt,
        ...window,
      }),
    { initialProps: first },
  );
  return { ...hook, scrollTo, where: () => now, scrollBy: (by: number) => (now += by) };
}

const twoFrames = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });

describe('useKeptStep', () => {
  it('keeps the place in the scene when a window is pulled', () => {
    const { rerender, scrollTo } = setup({ route: ROUTE, height: 800, width: 390 }, 1600);
    rerender({ route: ROUTE, height: 1000, width: 600 });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 2000, animated: false });
  });

  it('goes from the scene to the same step of the still page, once it stands', () => {
    const { rerender, result, scrollTo, where } = setup(
      { route: ROUTE, height: 800, width: 390 },
      at('campaigns') * 800,
    );
    rerender({ route: null, height: 390, width: 844 });
    expect(scrollTo).not.toHaveBeenCalled();
    result.current.onSteps(700);
    result.current.onStep('offices', 900);
    result.current.onStep('campaigns', 2400);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 3100, animated: false });
    expect(where()).toBe(3100);
  });

  it('starts at the step a reader had reached before the page stood, and keeps it in the scene', () => {
    const { rerender, result, scrollTo } = setup(
      { route: null, height: 800, width: 390 },
      0,
      'campaigns',
    );
    result.current.onSteps(700);
    result.current.onStep('explore', 0);
    result.current.onStep('offices', 900);
    expect(scrollTo).not.toHaveBeenCalled();
    result.current.onStep('campaigns', 2400);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 3100, animated: false });
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: at('campaigns') * 800, animated: false });
  });

  it('and from the still page to the step in the scene', () => {
    const { rerender, result, scrollTo } = setup({ route: null, height: 390, width: 844 }, 3100);
    result.current.onSteps(700);
    result.current.onStep('explore', 0);
    result.current.onStep('offices', 900);
    result.current.onStep('campaigns', 2400);
    result.current.onStep('chats', 3600);
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: at('campaigns') * 800, animated: false });
  });

  it('and from the upright scene to the same step of a wide window', () => {
    const wide = wideRouteOf(widePlanOf({ dms: true, rooms: true, activity: true }));
    const { rerender, scrollTo } = setup(
      { route: ROUTE, height: 1180, width: 820 },
      at('chats') * 1180,
    );
    rerender({ route: wide, height: 820, width: 1180 });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
      y: stopOf(wide, 'chats') * 820,
      animated: false,
    });
    rerender({ route: ROUTE, height: 1180, width: 820 });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: at('chats') * 1180, animated: false });
  });

  it('keeps the step when the still page is laid out anew before the scene comes', () => {
    const { rerender, result, scrollTo, scrollBy } = setup(
      { route: null, height: 390, width: 844 },
      0,
    );
    const lay = (all: number, tops: readonly number[]): void => {
      result.current.onSteps(all);
      STEPS.forEach((id, index) => {
        result.current.onStep(id, tops[index] ?? 0);
      });
    };
    lay(400, [0, 900, 1900, 2800, 3600]);
    scrollBy(3250);
    lay(700, [0, 500, 1100, 1700, 2300]);
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: at('chats') * 800, animated: false });
  });

  it('stays at the step when what is over it gets another height, until someone scrolls', async () => {
    const { result, rerender, scrollTo, where, scrollBy } = setup(
      { route: ROUTE, height: 844, width: 390 },
      at('offices') * 844,
    );
    rerender({ route: null, height: 390, width: 844 });
    result.current.onSteps(844);
    result.current.onStep('explore', 0);
    result.current.onStep('offices', 756);
    expect(where()).toBe(1600);
    result.current.onSteps(786);
    expect(where()).toBe(1542);
    // The page is too short yet and stops before the step; it goes on once there is room.
    scrollBy(-300);
    await twoFrames();
    result.current.onStep('offices', 800);
    expect(where()).toBe(1586);
    await twoFrames();
    scrollBy(200);
    scrollTo.mockClear();
    result.current.onSteps(800);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('leaves a page at its top alone', () => {
    const { rerender, scrollTo } = setup({ route: null, height: 800, width: 390 }, 0);
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

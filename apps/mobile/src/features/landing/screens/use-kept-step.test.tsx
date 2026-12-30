import { renderHook } from '@testing-library/react';
import type { ScrollViewInstance } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { describe, expect, it, vi } from 'vitest';

import { routeOf } from '../scene/layout';
import type { Route } from '../scene/layout';
import type { LandingStepId } from '../view-models/landing.types';

import { useKeptStep } from './use-kept-step';

const STEPS: readonly LandingStepId[] = ['explore', 'offices', 'campaigns', 'chats', 'activity'];
const ROUTE = routeOf({ dms: true, rooms: true, activity: true });
type Window = { route: Route | null; height: number; width: number };

function setup(first: Window, at: number) {
  let now = at;
  const offset = { get: () => now, set: (next: number) => (now = next) };
  const scrollTo = vi.fn();
  const scroll = { current: { scrollTo } as unknown as ScrollViewInstance };
  const hook = renderHook(
    (window: Window) =>
      useKeptStep({
        scroll,
        offset: offset as unknown as SharedValue<number>,
        steps: STEPS,
        ...window,
      }),
    { initialProps: first },
  );
  return { ...hook, scrollTo, where: () => now };
}

describe('useKeptStep', () => {
  it('keeps the place in the scene when a window is pulled', () => {
    const { rerender, scrollTo } = setup({ route: ROUTE, height: 800, width: 390 }, 1600);
    rerender({ route: ROUTE, height: 1000, width: 600 });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 2000, animated: false });
  });

  it('goes from the scene to the same step of the still page, once it stands', () => {
    const { rerender, result, scrollTo, where } = setup(
      { route: ROUTE, height: 800, width: 390 },
      3.35 * 800,
    );
    rerender({ route: null, height: 390, width: 844 });
    expect(scrollTo).not.toHaveBeenCalled();
    result.current.onSteps(700);
    result.current.onStep('offices', 900);
    result.current.onStep('campaigns', 2400);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 3100, animated: false });
    expect(where()).toBe(3100);
  });

  it('and from the still page to the step in the scene', () => {
    const { rerender, result, scrollTo } = setup({ route: null, height: 390, width: 844 }, 3100);
    result.current.onSteps(700);
    result.current.onStep('explore', 0);
    result.current.onStep('offices', 900);
    result.current.onStep('campaigns', 2400);
    result.current.onStep('chats', 3600);
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 3.35 * 800, animated: false });
  });

  it('leaves a page at its top alone', () => {
    const { rerender, scrollTo } = setup({ route: null, height: 800, width: 390 }, 0);
    rerender({ route: ROUTE, height: 800, width: 390 });
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

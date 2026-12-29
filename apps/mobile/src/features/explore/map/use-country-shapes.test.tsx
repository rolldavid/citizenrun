import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCountryShapes } from './use-country-shapes';

const store = vi.hoisted(() => ({ paths: null as Record<string, string> | null, asked: 0 }));

vi.mock('@citizenrun/cards', () => ({
  loadStatePaths: () => {
    store.asked += 1;
    return Promise.resolve();
  },
  useStatePaths: (wanted: boolean) => (wanted ? store.paths : null),
}));

type Props = { wanted: boolean; isOffline: boolean };
const shapes = (initialProps: Props) =>
  renderHook(({ wanted, isOffline }: Props) => useCountryShapes(wanted, isOffline), {
    initialProps,
  });
const pass = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('useCountryShapes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store.paths = null;
    store.asked = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks again every few seconds until the shapes are here, and then no more', () => {
    const { result, rerender } = shapes({ wanted: true, isOffline: false });
    expect(store.asked).toBe(1);
    pass(4999);
    expect(store.asked).toBe(1);
    pass(5001);
    expect(store.asked).toBe(3);
    store.paths = { CO: 'M0 0l9 9 0 9z' };
    rerender({ wanted: true, isOffline: false });
    expect(result.current).toBe(store.paths);
    pass(20_000);
    expect(store.asked).toBe(3);
  });

  it('asks nothing without a network, and at once when it is back', () => {
    const { rerender } = shapes({ wanted: true, isOffline: true });
    pass(20_000);
    expect(store.asked).toBe(0);
    rerender({ wanted: true, isOffline: false });
    expect(store.asked).toBe(1);
  });

  it('keeps the shapes when the network goes, and asks for none that nobody wants', () => {
    store.paths = { CO: 'M0 0l9 9 0 9z' };
    const { result, rerender } = shapes({ wanted: true, isOffline: false });
    rerender({ wanted: true, isOffline: true });
    expect(result.current).toBe(store.paths);
    rerender({ wanted: false, isOffline: false });
    pass(20_000);
    expect(store.asked).toBe(0);
  });

  it('stops with the map', () => {
    const { unmount } = shapes({ wanted: true, isOffline: false });
    unmount();
    pass(20_000);
    expect(store.asked).toBe(1);
  });
});

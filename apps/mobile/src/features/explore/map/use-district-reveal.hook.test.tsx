import type { Level } from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import type { JSX, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_REVEAL_DISTRICTS,
  FIXTURE_REVEAL_ORDER,
} from './__fixtures__/district-reveal.fixtures';
import type { MapViewerDistrict } from './office-map.types';
import { DistrictRevealPin, useDistrictReveal } from './use-district-reveal';
import type { DistrictReveal } from './use-district-reveal';

const STEP = 240;
const DEADLINE = 1200;

const LEVELS: readonly Level[] = ['local', 'county', 'special', 'state', 'federal'];

/**
 * Fourteen exact fixture districts, each a square one kilometre wider than the one before. The
 * largest is of no state level and lies around the state's, so none covers a whole state.
 */
const FOURTEEN: readonly MapViewerDistrict[] = Array.from({ length: 14 }, (_, index) => {
  const half = (index + 1) * 500;
  return {
    districtId: `d_fixture_step_${String(index + 1)}`,
    tileId: 400 + index,
    name: `Fixture District ${String(index + 1).padStart(2, '0')}`,
    level: LEVELS[(index + 2) % LEVELS.length] ?? 'local',
    exact: true,
    outline: {
      svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
      bbox: [-8_900_000 - half, 4_235_000 - half, -8_900_000 + half, 4_235_000 + half],
    },
    labelPoint: null,
  };
});

type Asked = { sequence: boolean; ready: boolean };

function reveal(districts: readonly MapViewerDistrict[], asked: Asked) {
  return renderHook((props: Asked) => useDistrictReveal(districts, props.sequence, props.ready), {
    initialProps: asked,
  });
}

function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function stateOf(answer: DistrictReveal): Omit<DistrictReveal, 'order'> {
  return {
    shown: answer.shown,
    done: answer.done,
    settled: answer.settled,
    stepMs: answer.stepMs,
  };
}

const ALL_AT_ONCE = { shown: 14, done: true, settled: true, stepMs: 0 };

describe('useDistrictReveal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('without the sequence every district is drawn at once', () => {
    for (const ready of [false, true]) {
      const { result, rerender, unmount } = reveal(FOURTEEN, { sequence: false, ready });
      expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
      expect(result.current.order).toEqual(FOURTEEN);
      expect(vi.getTimerCount()).toBe(0);
      rerender({ sequence: false, ready: !ready });
      pass(5000);
      expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
      unmount();
    }
    // The order is the reveal's own, whatever order the caller holds the districts in.
    const { result } = reveal(FIXTURE_REVEAL_DISTRICTS, { sequence: false, ready: true });
    expect(result.current.order).toEqual(FIXTURE_REVEAL_ORDER);
  });

  it('nothing is drawn before the map is ready', () => {
    const { result } = reveal(FOURTEEN, { sequence: true, ready: false });
    expect(stateOf(result.current)).toEqual({
      shown: 0,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    pass(DEADLINE - 1);
    expect(stateOf(result.current)).toEqual({
      shown: 0,
      done: false,
      settled: false,
      stepMs: STEP,
    });
  });

  it('the first district is drawn when the map is ready', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: true, ready: false });
    pass(500);
    rerender({ sequence: true, ready: true });
    expect(stateOf(result.current)).toEqual({
      shown: 1,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    // The deadline is gone: the time it would have fired at changes nothing.
    pass(DEADLINE - 500 - STEP + 1);
    expect(result.current.shown).toBeLessThan(14);
    expect(result.current.stepMs).toBe(STEP);

    // A map that is ready from the start draws the first at once.
    const fromStart = reveal(FOURTEEN, { sequence: true, ready: true });
    expect(stateOf(fromStart.result.current)).toEqual({
      shown: 1,
      done: false,
      settled: false,
      stepMs: STEP,
    });
  });

  it('one more district every reveal step', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: true, ready: false });
    rerender({ sequence: true, ready: true });
    expect(result.current.shown).toBe(1);
    pass(STEP - 1);
    expect(result.current.shown).toBe(1);
    pass(1);
    expect(result.current.shown).toBe(2);
    // The map reporting that it is loading again does not hold the reveal.
    rerender({ sequence: true, ready: false });
    pass(STEP);
    expect(stateOf(result.current)).toEqual({
      shown: 3,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    pass(10 * STEP - 1);
    expect(stateOf(result.current)).toEqual({
      shown: 12,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    pass(1);
    expect(result.current.shown).toBe(13);
    pass(STEP);
    // 3,120 ms after the first: the last district, and the camera still steps to it.
    expect(stateOf(result.current)).toEqual({ shown: 14, done: true, settled: true, stepMs: STEP });
    expect(vi.getTimerCount()).toBe(0);
    pass(10 * STEP);
    expect(stateOf(result.current)).toEqual({ shown: 14, done: true, settled: true, stepMs: STEP });
  });

  it('one district is done as soon as the map is ready', () => {
    const { result, rerender } = reveal(FOURTEEN.slice(0, 1), { sequence: true, ready: false });
    expect(stateOf(result.current)).toEqual({
      shown: 0,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    rerender({ sequence: true, ready: true });
    expect(stateOf(result.current)).toEqual({ shown: 1, done: true, settled: true, stepMs: STEP });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an empty list is done at once', () => {
    for (const sequence of [false, true]) {
      const { result, rerender } = reveal([], { sequence, ready: false });
      expect(stateOf(result.current)).toEqual({ shown: 0, done: true, settled: true, stepMs: 0 });
      expect(vi.getTimerCount()).toBe(0);
      rerender({ sequence, ready: true });
      expect(stateOf(result.current)).toEqual({ shown: 0, done: true, settled: true, stepMs: 0 });
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('a map that is not ready in time shows everything at once', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: true, ready: false });
    expect(vi.getTimerCount()).toBe(1);
    pass(DEADLINE - 1);
    expect(stateOf(result.current)).toEqual({
      shown: 0,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    pass(1);
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    // The map arriving afterwards starts nothing.
    rerender({ sequence: true, ready: true });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    pass(5000);
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
  });

  it('turning the sequence off midway shows everything at once', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: true, ready: true });
    pass(2 * STEP);
    expect(stateOf(result.current)).toEqual({
      shown: 3,
      done: false,
      settled: false,
      stepMs: STEP,
    });
    expect(vi.getTimerCount()).toBe(1);
    rerender({ sequence: false, ready: true });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    // A sequence never starts twice.
    rerender({ sequence: true, ready: true });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    pass(5000);
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
  });

  it('turning the sequence off while it waits for the map shows everything at once', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: true, ready: false });
    pass(300);
    rerender({ sequence: false, ready: false });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    rerender({ sequence: true, ready: true });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a reveal that began with every district drawn never starts a sequence', () => {
    const { result, rerender } = reveal(FOURTEEN, { sequence: false, ready: false });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    // What has been drawn is not taken back to be drawn again.
    rerender({ sequence: true, ready: false });
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
    rerender({ sequence: true, ready: true });
    pass(5000);
    expect(stateOf(result.current)).toEqual(ALL_AT_ONCE);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a pin freezes the reveal', () => {
    function pinnedAt(shown: number) {
      function Pinned({ children }: { children: ReactNode }): JSX.Element {
        return <DistrictRevealPin shown={shown}>{children}</DistrictRevealPin>;
      }
      return renderHook(
        (props: Asked) => useDistrictReveal(FOURTEEN, props.sequence, props.ready),
        { initialProps: { sequence: true, ready: false }, wrapper: Pinned },
      );
    }
    const six = pinnedAt(6);
    expect(stateOf(six.result.current)).toEqual({
      shown: 6,
      done: false,
      settled: false,
      stepMs: 0,
    });
    expect(six.result.current.order).toEqual(FOURTEEN);
    expect(vi.getTimerCount()).toBe(0);
    // Neither the map nor the time moves it.
    six.rerender({ sequence: true, ready: true });
    pass(5000);
    expect(stateOf(six.result.current)).toEqual({
      shown: 6,
      done: false,
      settled: false,
      stepMs: 0,
    });
    six.rerender({ sequence: false, ready: true });
    expect(stateOf(six.result.current)).toEqual({
      shown: 6,
      done: false,
      settled: false,
      stepMs: 0,
    });
    expect(vi.getTimerCount()).toBe(0);

    expect(stateOf(pinnedAt(20).result.current)).toEqual(ALL_AT_ONCE);
    expect(stateOf(pinnedAt(14).result.current)).toEqual(ALL_AT_ONCE);
    expect(stateOf(pinnedAt(-3).result.current)).toEqual({
      shown: 0,
      done: false,
      settled: false,
      stepMs: 0,
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unmounting clears the timers', () => {
    const waiting = reveal(FOURTEEN, { sequence: true, ready: false });
    expect(vi.getTimerCount()).toBe(1);
    waiting.unmount();
    expect(vi.getTimerCount()).toBe(0);

    const stepping = reveal(FOURTEEN, { sequence: true, ready: true });
    pass(STEP);
    expect(stepping.result.current.shown).toBe(2);
    expect(vi.getTimerCount()).toBe(1);
    stepping.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a reveal with a statewide district steps out to it, then settles, in the same time', () => {
    const state: MapViewerDistrict = {
      ...FIXTURE_REVEAL_ORDER[2],
      districtId: 'd_fixture_reveal_state',
      name: 'Fixture State',
      level: 'state',
      outline: {
        svg: 'M0 0 L1000 0 L1000 500 L0 500 Z',
        bbox: [-9_300_000, 4_000_000, -8_300_000, 4_500_000],
      },
    } as MapViewerDistrict;
    const four = [...FIXTURE_REVEAL_ORDER, state];
    const { result } = reveal(four, { sequence: true, ready: true });
    // Three quarters of a step each, so the four and the settling move last four steps in all.
    const pace = (STEP * 3) / 4;
    expect(stateOf(result.current)).toEqual({
      shown: 1,
      done: false,
      settled: false,
      stepMs: pace,
    });
    pass(3 * pace);
    expect(stateOf(result.current)).toEqual({ shown: 4, done: true, settled: false, stepMs: pace });
    pass(pace - 1);
    expect(result.current.settled).toBe(false);
    pass(1);
    expect(stateOf(result.current)).toEqual({ shown: 4, done: true, settled: true, stepMs: STEP });
    expect(4 * pace + STEP).toBe(4 * STEP);
    expect(vi.getTimerCount()).toBe(0);
    // At once, it is settled at once.
    const still = reveal(four, { sequence: false, ready: true });
    expect(stateOf(still.result.current)).toEqual({
      shown: 4,
      done: true,
      settled: true,
      stepMs: 0,
    });
  });
});

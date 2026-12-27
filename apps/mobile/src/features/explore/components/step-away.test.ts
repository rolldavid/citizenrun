import { describe, expect, it } from 'vitest';

import { stepAway } from './step-away';
import type { Away } from './step-away';

/** What a run of places leaves behind, from a top that stands. */
function run(...places: readonly (readonly [number, number])[]): boolean[] {
  let state: Away = { away: false, turn: { x: 0, y: 0 } };
  return places.map(([x, y]) => {
    state = stepAway(state, { x, y });
    return state.away;
  });
}

describe('stepAway', () => {
  it('moves the top away after a little way on, and back after a small pull back', () => {
    expect(run([0, 10], [0, 23], [0, 24], [0, 400])).toEqual([false, false, true, true]);
    expect(run([0, 400], [0, 390], [0, 376])).toEqual([true, true, false]);
  });

  it('counts from where the finger last turned round', () => {
    // A tremble is no change of direction: the way back is measured from the farthest point.
    expect(run([0, 100], [0, 90], [0, 130], [0, 110], [0, 106])).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    // Pulled back first, then on again.
    expect(run([0, -200], [0, -180], [0, -176])).toEqual([false, false, true]);
  });

  it('a drag sideways moves it away, also one that sinks a little, and a pull does not', () => {
    expect(run([12, 0], [24, 0])).toEqual([false, true]);
    expect(run([-10, -4], [-24, -9])).toEqual([false, true]);
    expect(run([4, -20], [10, -60], [16, -120])).toEqual([false, false, false]);
  });
});

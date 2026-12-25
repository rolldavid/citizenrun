import { describe, expect, it } from 'vitest';
import { undoGroups } from './revert-order.ts';
import type { UndoBundle } from './revert-order.ts';

const bundle = (id: string, first: number | null, last: number | null): UndoBundle => ({
  id,
  status: 'loaded',
  lost: false,
  first: first === null ? null : BigInt(first),
  last: last === null ? null : BigInt(last),
});

describe('undoGroups', () => {
  it('undoes bundles that wrote one after the other one by one, the newest first', () => {
    expect(undoGroups([bundle('c', 21, 30), bundle('b', 11, 20), bundle('asked', 1, 10)])).toEqual([
      ['c'],
      ['b'],
      ['asked'],
    ]);
  });

  it('puts bundles that took turns in one group, through a third one too', () => {
    expect(
      undoGroups([
        bundle('d', 41, 50),
        bundle('c', 25, 35),
        bundle('b', 11, 20),
        bundle('asked', 1, 30),
      ]),
    ).toEqual([['d'], ['c', 'asked', 'b']]);
  });

  it('orders by what was written last, not by age', () => {
    expect(undoGroups([bundle('c', 11, 20), bundle('b', 21, 30), bundle('asked', 1, 10)])).toEqual([
      ['b'],
      ['c'],
      ['asked'],
    ]);
  });

  it('undoes an older bundle that wrote before the one asked for with it, never after it', () => {
    // One attempt can stop between two groups, and a retry stops at an asked bundle already reverted.
    expect(
      undoGroups([bundle('c', 31, 40), bundle('held', 1, 10), bundle('asked', 11, 30)]),
    ).toEqual([['c'], ['asked', 'held']]);
    expect(
      undoGroups([
        bundle('older', 1, 5),
        bundle('held', 6, 10),
        bundle('same', null, null),
        bundle('asked', 11, 30),
      ]),
    ).toEqual([['same'], ['asked', 'held', 'older']]);
  });

  it('ends with the bundle asked for when bundles changed nothing', () => {
    expect(undoGroups([bundle('b', null, null), bundle('asked', 1, 10)])).toEqual([
      ['b'],
      ['asked'],
    ]);
    expect(
      undoGroups([bundle('c', null, null), bundle('b', 1, 10), bundle('asked', null, null)]),
    ).toEqual([['c'], ['b'], ['asked']]);
    expect(undoGroups([bundle('asked', null, null)])).toEqual([['asked']]);
  });
});

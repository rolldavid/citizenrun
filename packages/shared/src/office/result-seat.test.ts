import { describe, expect, it } from 'vitest';
import { resultSeatOf } from './result-seat.ts';

describe('resultSeatOf', () => {
  it('reads a part of the board, at large and a short term', () => {
    const part = (kind: string, label: string, shortTerm = false) => ({
      part: { kind, label },
      shortTerm,
    });
    expect(resultSeatOf('ward-1')).toEqual(part('ward', '1'));
    expect(resultSeatOf('district-03')).toEqual(part('district', '3'));
    expect(resultSeatOf('seat-b')).toEqual(part('seat', 'B'));
    expect(resultSeatOf('position-3a')).toEqual(part('position', '3A'));
    expect(resultSeatOf('place-10')).toEqual(part('place', '10'));
    expect(resultSeatOf('post-2')).toEqual(part('post', '2'));
    expect(resultSeatOf('seat-2-short-term')).toEqual(part('seat', '2', true));
    expect(resultSeatOf('at-large')).toEqual({ part: 'at_large', shortTerm: false });
    expect(resultSeatOf('short-term')).toEqual({ part: null, shortTerm: true });
  });

  it.each([
    null,
    '',
    'chancellor',
    'unexpired',
    '2-year',
    'seat-2-year',
    'ward',
    'ward-0',
    'ward-one',
    'chancellor-short-term',
    'Ward 1',
  ])('knows nothing of %s', (seat) => {
    expect(resultSeatOf(seat)).toBeNull();
  });
});

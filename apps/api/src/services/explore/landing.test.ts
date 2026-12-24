import { describe, expect, it } from 'vitest';
import { variedPicks } from './landing.ts';

const row = (id: string, state: string, officeTypeId: string) => ({ id, state, officeTypeId });

describe('variedPicks', () => {
  it('prefers another state and another type, and keeps the deadline order', () => {
    const rows = [
      row('a', 'ZX', 'mayor'),
      row('b', 'ZX', 'school-board'),
      row('c', 'ZY', 'mayor'),
      row('d', 'ZZ', 'city-council'),
      row('e', 'ZY', 'state-house'),
    ];
    expect(variedPicks(rows, 3)).toEqual(['a', 'd', 'e']);
    expect(variedPicks(rows, 4)).toEqual(['a', 'b', 'd', 'e']);
  });

  it('fills up from one state when there is no other, and never past the most', () => {
    const rows = [row('a', 'ZX', 'mayor'), row('b', 'ZX', 'mayor'), row('c', 'ZX', 'mayor')];
    expect(variedPicks(rows, 2)).toEqual(['a', 'b']);
    expect(variedPicks([], 4)).toEqual([]);
  });
});

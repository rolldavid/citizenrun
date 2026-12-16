import { describe, expect, it } from 'vitest';
import { middleConflict, suffixConflict } from './conflicts.ts';
import type { Suffix } from './parse.ts';

const SUFFIX_TABLE: readonly (readonly [Suffix | null, Suffix | null, boolean])[] = [
  [null, null, false],
  ['jr', 'sr', true],
  [null, 'iii', true],
  [null, 'jr', false],
  ['ii', 'ii', false],
];

describe('suffixConflict', () => {
  for (const [a, b, expected] of SUFFIX_TABLE) {
    it(`${String(a)} against ${String(b)} is ${String(expected)}`, () => {
      expect(suffixConflict(a, b)).toBe(expected);
      expect(suffixConflict(b, a)).toBe(expected);
    });
  }
});

describe('middleConflict', () => {
  it('two middle names with different first letters conflict', () => {
    expect(middleConflict('A', 'B')).toBe(true);
  });

  it('an initial and the name it starts do not conflict', () => {
    expect(middleConflict('A.', 'Allen')).toBe(false);
    expect(middleConflict('Ánn', 'anne')).toBe(false);
  });

  it('a missing middle name never conflicts', () => {
    expect(middleConflict(null, 'A')).toBe(false);
    expect(middleConflict('A', null)).toBe(false);
  });
});

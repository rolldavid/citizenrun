import { describe, expect, it } from 'vitest';

import { linesIn } from './text-lines.ts';

describe('linesIn', () => {
  it('counts the lines a name takes, and more of them in a narrower column', () => {
    expect(linesIn('Ana Reyes', 300, 'title', 1)).toBe(1);
    expect(linesIn('Marisol Vandermeer', 220, 'title', 1)).toBe(2);
    expect(linesIn('Marisol Ines Vandermeer', 172, 'title', 1)).toBe(3);
  });

  it('says of a word wider than the column that it would break', () => {
    expect(linesIn('Vandermeersch', 120, 'title', 1)).toBeNull();
    expect(linesIn('Vandermeersch', 320, 'title', 1)).toBe(1);
    // The same column at larger text.
    expect(linesIn('Vandermeer', 200, 'title', 1)).toBe(1);
    expect(linesIn('Vandermeer', 200, 'title', 1.3)).toBeNull();
  });

  it('breaks a double name after its hyphen, and never drops a letter of another alphabet', () => {
    expect(linesIn('Featherstonehaugh-Villanueva', 320, 'title', 1)).toBe(2);
    expect(linesIn('Þórunn Ægisdóttir', 170, 'title', 1)).toBe(2);
    expect(linesIn('', 100, 'title', 1)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';

import { numeralWidth } from './numeral-width';

describe('the width of a figure', () => {
  it('grows with its characters and the text scale, a mark being narrower than a digit', () => {
    expect(numeralWidth('', 1)).toBe(0);
    expect(numeralWidth('$1,243,500,000', 1)).toBeGreaterThan(numeralWidth('$1,243,500', 1));
    expect(numeralWidth('1,1', 1)).toBeLessThan(numeralWidth('111', 1));
    expect(numeralWidth('$4,123', 2)).toBeGreaterThan(1.9 * numeralWidth('$4,123', 1));
  });
});

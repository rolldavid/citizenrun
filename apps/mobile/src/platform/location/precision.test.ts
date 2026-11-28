import { describe, expect, it } from 'vitest';

import { precisionOf } from './precision';

describe('precisionOf', () => {
  it('a full grant within 500 metres is exact', () => {
    expect(precisionOf('granted', 400)).toBe('exact');
    expect(precisionOf('granted', 500)).toBe('exact');
  });

  it('a fix worse than 500 metres is approximate', () => {
    expect(precisionOf('granted', 600)).toBe('approx');
    expect(precisionOf('granted', 500.5)).toBe('approx');
  });

  it('a reduced grant is always approximate', () => {
    expect(precisionOf('limited', 10)).toBe('approx');
    expect(precisionOf('limited', null)).toBe('approx');
  });

  it('an unknown accuracy on a full grant is exact', () => {
    expect(precisionOf('granted', null)).toBe('exact');
  });
});

import { describe, expect, it } from 'vitest';
import { sheetsToPrint } from './petition.ts';

describe('sheetsToPrint', () => {
  it('500 signatures at 10 rows print 63', () => {
    expect(sheetsToPrint(500, 10)).toBe(63);
  });

  it('100 at 20 print 7', () => {
    expect(sheetsToPrint(100, 20)).toBe(7);
  });

  it('0 prints 0', () => {
    expect(sheetsToPrint(0, 10)).toBe(0);
  });

  it('either null gives null', () => {
    expect(sheetsToPrint(null, 10)).toBeNull();
    expect(sheetsToPrint(500, null)).toBeNull();
    expect(sheetsToPrint(null, null)).toBeNull();
  });

  it('1 at 1 prints 2', () => {
    expect(sheetsToPrint(1, 1)).toBe(2);
  });

  it('an exact multiple prints no extra sheet', () => {
    // 40 × 1.25 = 50, exactly 5 sheets of 10.
    expect(sheetsToPrint(40, 10)).toBe(5);
  });
});

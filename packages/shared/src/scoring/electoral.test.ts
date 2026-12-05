import { describe, expect, it } from 'vitest';
import { electoralVotesToWin, isElectoralOfficeType } from './electoral.ts';

describe('electoralVotesToWin', () => {
  it.each([
    [538, 270],
    [537, 269],
    [3, 2],
    [2, 2],
    [1, 1],
  ] as const)('%i electors need %i', (total, expected) => {
    expect(electoralVotesToWin(total)).toBe(expected);
  });

  it.each([0, -3, 2.5, Number.NaN])('%s electors throws', (total) => {
    expect(() => electoralVotesToWin(total)).toThrow(RangeError);
  });
});

describe('isElectoralOfficeType', () => {
  it('names the two national offices only', () => {
    expect(isElectoralOfficeType('us-president')).toBe(true);
    expect(isElectoralOfficeType('us-vice-president')).toBe(true);
    expect(isElectoralOfficeType('us-senator')).toBe(false);
    expect(isElectoralOfficeType('governor')).toBe(false);
  });
});

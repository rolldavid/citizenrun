import { describe, expect, it } from 'vitest';
import { decidedIn, dominantParty, PRIMARY_DECIDES_MIN_POINTS } from './decided-in.ts';

describe('decidedIn and dominantParty', () => {
  it.each([
    [true, 17.0, 'primary', 'democratic'],
    [true, -12.75, 'general', null],
    [true, -15.0, 'primary', 'republican'],
    [true, 14.6, 'primary', 'democratic'],
    [true, 14.49, 'general', null],
    [false, 30.0, 'general', null],
    [null, 20.0, 'general', null],
    [true, null, 'general', null],
    [true, 0.4, 'general', null],
  ] as const)('partisan %s, lean %s', (partisan, lean, decided, dominant) => {
    expect(decidedIn(partisan, lean)).toBe(decided);
    expect(dominantParty(partisan, lean)).toBe(dominant);
  });

  it('15.0 decides on the primary', () => {
    expect(decidedIn(true, 15.0)).toBe('primary');
    expect(dominantParty(true, 15.0)).toBe('democratic');
  });

  it('14.49 decides on the general', () => {
    expect(decidedIn(true, 14.49)).toBe('general');
    expect(dominantParty(true, 14.49)).toBeNull();
  });

  it('-14.5 rounds away from zero to the primary', () => {
    expect(decidedIn(true, -14.5)).toBe('primary');
    expect(dominantParty(true, -14.5)).toBe('republican');
  });

  it('the threshold is 15 points', () => {
    expect(PRIMARY_DECIDES_MIN_POINTS).toBe(15);
  });
});

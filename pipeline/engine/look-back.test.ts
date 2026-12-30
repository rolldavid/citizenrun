import { describe, expect, it } from 'vitest';
import { missedSince } from '../env.ts';
import { lookBack } from './look-back.ts';

const at = (text: string): Date => new Date(`${text}:00.000Z`);
// A Wednesday.
const NOW = at('2026-12-30T12:00');

describe('a job that looks back', () => {
  it('gets the usual answer on a regular run', () => {
    expect(lookBack(['days', '2'], null, NOW)).toBe('2');
    expect(lookBack(['since', '1'], null, NOW)).toBe('2026-12-29');
    expect(lookBack(['weekday', '1'], null, NOW)).toBe('3');
    expect(lookBack(['day-of-month', '19 8 * * 3'], null, NOW)).toBe('30');
    expect(lookBack(['fired', '29 9 * * *'], null, NOW)).toBe('false');
    expect(lookBack(['last', '17 23 31 12 *'], null, NOW)).toBe('2025-12-31');
    expect(lookBack(['last', '17 23 31 12 *'], null, at('2027-01-01T00:30'))).toBe('2026-12-31');
  });

  it('gets the time the engine was off on a run that catches up', () => {
    const since = at('2026-12-20T09:00');
    expect(lookBack(['days', '2'], since, NOW)).toBe('11');
    expect(lookBack(['days', '2', '7'], since, NOW)).toBe('7');
    expect(lookBack(['since', '1'], since, NOW)).toBe('2026-12-20');
    expect(lookBack(['weekday', '1'], since, NOW)).toBe('1');
    expect(lookBack(['weekday', '1'], at('2026-12-28T09:00'), NOW)).toBe('3');
    expect(lookBack(['day-of-month', '19 8 * * 3'], at('2026-11-30T00:00'), NOW)).toBe('2');
    expect(lookBack(['fired', '29 9 * * *'], at('2026-12-30T09:29'), NOW)).toBe('false');
    expect(lookBack(['fired', '29 9 * * *'], at('2026-12-30T08:29'), NOW)).toBe('true');
  });

  it('refuses a question or a time it does not understand', () => {
    for (const args of [[], ['days'], ['days', 'x'], ['weekday', '8'], ['when', '1']]) {
      expect(lookBack(args, null, NOW)).toBeNull();
    }
    expect(missedSince({ MISSED_SINCE: '' })).toBeNull();
    expect(missedSince({ MISSED_SINCE: '2026-12-20T09:00:00.000Z' })).toEqual(
      at('2026-12-20T09:00'),
    );
    expect(() => missedSince({ MISSED_SINCE: 'yesterday' })).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import { eachZone } from '../testing/zones.ts';
import { entrenched } from './entrenched.ts';
import type { HolderUpNext } from './holders.ts';

function upNext(since: string | null): HolderUpNext {
  return {
    personId: `fixture-holder-${since ?? 'unknown'}`,
    since,
    until: null,
    seatUpNext: null,
    termLimited: null,
    notRunning: null,
    cashOnHandCents: null,
    cashAsOf: null,
    cashSourceUrl: null,
  };
}

describe('entrenched', () => {
  it.each([
    ['in office since 2014', 1, [upNext('2014-01-06')], '2027-11-15', true],
    ['exactly 8 years', 1, [upNext('2019-11-15')], '2027-11-15', true],
    ['a day short of 8 years', 1, [upNext('2019-11-16')], '2027-11-15', false],
    ['one of two uncontested', 0.5, [upNext('2010-01-01')], '2027-11-15', false],
    ['uncontested not known', null, [upNext('2010-01-01')], '2027-11-15', null],
    ['since not known', 1, [upNext(null)], '2027-11-15', null],
    ['nobody up next', 1, [], '2027-11-15', null],
    ['a leap day cut-off', 1, [upNext('2008-02-29')], '2016-02-29', true],
    ['a leap day in a year without one', 1, [upNext('2100-02-28')], '2108-02-29', true],
    ['the day after that cut-off', 1, [upNext('2100-03-01')], '2108-02-29', false],
  ] as const)('%s', async (_name, uncontested, holders, today, expected) => {
    await eachZone(() => {
      expect(entrenched(uncontested, holders, today)).toBe(expected);
    });
  });

  it('in office 8 years is entrenched', async () => {
    await eachZone(() => {
      expect(entrenched(1, [upNext('2019-11-15')], '2027-11-15')).toBe(true);
    });
  });

  it('7 years 364 days is not', async () => {
    await eachZone(() => {
      expect(entrenched(1, [upNext('2019-11-16')], '2027-11-15')).toBe(false);
    });
  });

  it('uncontested 0.5 is not', async () => {
    await eachZone(() => {
      expect(entrenched(0.5, [upNext('2000-01-01')], '2027-11-15')).toBe(false);
    });
  });

  it('one long-serving holder among several is enough', async () => {
    await eachZone(() => {
      expect(entrenched(1, [upNext(null), upNext('2001-01-01')], '2027-11-15')).toBe(true);
    });
  });

  it('a recent holder beside one of unknown tenure is not known', async () => {
    await eachZone(() => {
      expect(entrenched(1, [upNext('2025-01-01'), upNext(null)], '2027-11-15')).toBeNull();
    });
  });
});

import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { disputedTurnoutWords, wholePercentBp } from './disputed-turnout.ts';

const t = englishT();
const said = (ballots: number, first: number, second: number): string =>
  disputedTurnoutWords(ballots, [first, second], t).replace(
    ' of registered voters. Sources differ on how many there are.',
    '',
  );

describe('disputedTurnoutWords', () => {
  it('says about a whole percent of the first count while the two are near each other', () => {
    expect(said(7700, 31000, 32000)).toBe('About 25%');
    expect(said(7700, 32000, 31000)).toBe('About 24%');
    // 31.0% and 29.01%: 1.99 points apart.
    expect(said(3100, 10000, 10686)).toBe('About 31%');
  });

  it('says both ends from two points apart on, the lower first', () => {
    expect(said(3000, 10000, 9375)).toBe('Between 30% and 32%');
    expect(said(7700, 48000, 24840)).toBe('Between 16% and 31%');
    expect(said(7700, 24840, 48000)).toBe('Between 16% and 31%');
  });

  it('says a tiny turnout as under 1%, and never 0%', () => {
    expect(said(30, 10000, 10500)).toBe('Under 1%');
    expect(said(50, 10000, 10500)).toBe('About 1%');
    expect(said(40, 10000, 1000)).toBe('Up to 4%');
  });

  it('never says more than everybody', () => {
    expect(said(1000, 1000, 900)).toBe('About 100%');
    expect(said(1000, 1100, 900)).toBe('Between 91% and 100%');
  });
});

describe('wholePercentBp', () => {
  it('rounds a share to whole percents', () => {
    expect([1840, 1850, 49, 0].map(wholePercentBp)).toEqual([1800, 1900, 0, 0]);
  });
});

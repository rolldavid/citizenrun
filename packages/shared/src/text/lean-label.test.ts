import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { leanLabel } from './lean-label.ts';

const t = englishT();

describe('leanLabel', () => {
  it.each([
    [12, 'precinct', 'D+12', false],
    [17.0, 'precinct_2020_county_swing', 'D+17', true],
    [-12.75, 'county', 'R+13', true],
    [-15, 'precinct', 'R+15', false],
    [0.4, 'precinct', 'Even', false],
    [-0.5, 'precinct', 'R+1', false],
    [15, 'county', 'D+15', true],
  ] as const)('%s points, %s', (points, basis, text, approximate) => {
    expect(leanLabel(points, basis, t)).toEqual({ text, approximate });
  });

  it('null points give no label', () => {
    expect(leanLabel(null, null, t)).toBeNull();
  });

  it('a known lean with no basis is approximate', () => {
    expect(leanLabel(3, null, t)).toEqual({ text: 'D+3', approximate: true });
  });

  it('the approximate word', () => {
    expect(t('common:lean.approximate')).toBe('Approximate');
  });
});

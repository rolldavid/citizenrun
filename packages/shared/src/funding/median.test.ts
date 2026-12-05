import { describe, expect, it } from 'vitest';
import { medianCents, medianLine } from './median.ts';

const steps = (n: number): number[] => Array.from({ length: n }, (_, i) => (i + 1) * 100_000);

describe('medianCents', () => {
  it('is null under ten amounts', () => {
    expect(medianCents(steps(9))).toBeNull();
    expect(medianCents([])).toBeNull();
  });

  it('is the mean of the middle pair for an even count', () => {
    expect(medianCents(steps(10))).toBe(550_000);
  });

  it('is the middle value for an odd count', () => {
    expect(medianCents(steps(11))).toBe(600_000);
  });

  it('rounds the middle pair half up', () => {
    const amounts = [1, 2, 3, 4, 100_000, 100_001, 200_000, 300_000, 400_000, 500_000];
    expect(medianCents(amounts)).toBe(100_001);
  });

  it('does not depend on input order', () => {
    const amounts = steps(11);
    const shuffled = [...amounts].reverse();
    shuffled.push(...shuffled.splice(0, 4));
    expect(medianCents(shuffled)).toBe(medianCents(amounts));
    expect(medianCents([...steps(10)].reverse())).toBe(550_000);
  });

  it('sorts numerically, not as text', () => {
    const amounts = [9, 10, 100, 1_000, 2, 3, 4, 5, 6, 7, 8];
    expect(medianCents(amounts)).toBe(7);
  });

  it('does not change its input', () => {
    const amounts = [...steps(10)].reverse();
    const copy = [...amounts];
    medianCents(amounts);
    expect(amounts).toEqual(copy);
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('throws RangeError for %s', (bad) => {
    expect(() => medianCents([...steps(9), bad])).toThrow(RangeError);
    expect(() => medianCents([bad])).toThrow(RangeError);
  });
});

const ROW = {
  channel: 'earmarked_through',
  recipientKind: 'campaign',
  amountShown: true,
  cycle: 2026,
  committeeName: 'NORPAC',
};
const TEN = { campaigns: 10, medianCents: 250_000 };

describe('medianLine', () => {
  it('needs ten campaigns', () => {
    expect(medianLine(ROW, 'house', { campaigns: 9, medianCents: 250_000 })).toBeNull();
    expect(medianLine(ROW, 'house', TEN)).not.toBeNull();
  });

  it('gives each group its template', () => {
    expect(medianLine(ROW, 'house', TEN)).toEqual({
      template: 'money.earmark_median_house',
      values: { cycle: 2026, floorCents: 100_000, committee: 'NORPAC', medianCents: 250_000 },
    });
    expect(medianLine(ROW, 'senate_2028', TEN)).toEqual({
      template: 'money.earmark_median_senate_year',
      values: {
        cycle: 2026,
        floorCents: 100_000,
        committee: 'NORPAC',
        medianCents: 250_000,
        year: 2028,
      },
    });
    expect(medianLine(ROW, 'senate_later', TEN)?.template).toBe(
      'money.earmark_median_senate_later',
    );
  });

  it('gives no line for an unknown group', () => {
    expect(medianLine(ROW, 'senate_xx', TEN)).toBeNull();
    expect(medianLine(ROW, 'senate_20288', TEN)).toBeNull();
    expect(medianLine(ROW, 'governor', TEN)).toBeNull();
    expect(medianLine(ROW, null, TEN)).toBeNull();
  });

  it('gives no line without a comparison or a median', () => {
    expect(medianLine(ROW, 'house', null)).toBeNull();
    expect(medianLine(ROW, 'house', { campaigns: 12, medianCents: null })).toBeNull();
  });

  it('gives no line beside a small group', () => {
    expect(medianLine({ ...ROW, amountShown: false }, 'house', TEN)).toBeNull();
  });

  it('gives no line beside a direct row', () => {
    expect(medianLine({ ...ROW, channel: 'direct' }, 'house', TEN)).toBeNull();
  });

  it('gives no line beside a leadership PAC', () => {
    expect(medianLine({ ...ROW, recipientKind: 'leadership_pac' }, 'house', TEN)).toBeNull();
  });

  it('prints the House median of 282 campaigns', () => {
    const line = medianLine(ROW, 'house', { campaigns: 282, medianCents: 3_357_700 });
    expect(line?.template).toBe('money.earmark_median_house');
    expect(line?.values.medianCents).toBe(3_357_700);
    expect(line?.values.floorCents).toBe(100_000);
  });
});

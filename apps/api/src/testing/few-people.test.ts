import { describe, expect, it } from 'vitest';
import { amountsInPage, waysToWorkOut } from './few-people.ts';

const SECRET = { 'three people': 10_701 };

describe('waysToWorkOut', () => {
  it('finds the amount itself', () => {
    expect(waysToWorkOut({ people: { amountCents: 10_701 } }, SECRET)).toEqual([
      'three people: .people.amountCents',
    ]);
  });

  it('finds a total less one part', () => {
    expect(waysToWorkOut({ totalCents: 60_701, orgCents: 50_000 }, SECRET)).toHaveLength(1);
  });

  it('finds a total less the rows of a list, at any depth', () => {
    const answer = {
      purposes: [
        { rows: [{ values: { amountCents: 20_000 } }, { values: { amountCents: 17_000 } }] },
        { rows: [{ values: { amountCents: 13_000 } }] },
      ],
      own: { totalCents: 60_701 },
    };
    expect(waysToWorkOut(answer, SECRET)).toEqual([
      'three people: .own.totalCents less the sum of .purposes.rows.values.amountCents',
    ]);
  });

  it('finds a total less four parts', () => {
    const answer = {
      totalCents: 110_701,
      aCents: 40_003,
      bCents: 30_011,
      cCents: 20_017,
      dCents: 9_969,
    };
    expect(waysToWorkOut(answer, SECRET)).toHaveLength(1);
    expect(waysToWorkOut({ ...answer, dCents: null }, SECRET)).toEqual([]);
  });

  it('finds nothing where the rest is joined with others', () => {
    expect(waysToWorkOut({ totalCents: 97_501, orgCents: 50_000 }, SECRET)).toEqual([]);
    expect(waysToWorkOut({}, SECRET)).toEqual([]);
  });

  it('reads the amounts a page prints', () => {
    expect(amountsInPage('<p>$1,234.56 of $7,000 and $12</p>')).toEqual([
      { cents: 123_456 },
      { cents: 700_000 },
      { cents: 1_200 },
    ]);
  });
});

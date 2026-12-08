import { describe, expect, it } from 'vitest';
import { coverageRow, coverageRows } from './coverage-rows.ts';

describe('coverageRows', () => {
  it('reads the offices, the families, the deadlines and the values past target', () => {
    expect(
      coverageRows({
        TN: {
          offices: { total: 40 },
          by_office_type: { mayor: { deadline_known: 3 }, sheriff: { deadline_known: 2 } },
          freshness: {
            holders: { fields: 30, past_target: 4 },
            results: { fields: 12, past_target: 1 },
            money: { fields: 8, past_target: 0 },
            reference: { fields: 5, past_target: 2 },
          },
        },
        AL: { offices: { total: 1 }, by_office_type: {}, freshness: {} },
      }),
    ).toEqual([
      {
        state: 'AL',
        offices: 1,
        holders: null,
        deadlines_known: 0,
        results: null,
        money: null,
        past_target: null,
      },
      {
        state: 'TN',
        offices: 40,
        holders: 30,
        deadlines_known: 5,
        results: 12,
        money: 8,
        past_target: 7,
      },
    ]);
  });

  it('not known yet', () => {
    const row = coverageRow('WY', {
      offices: { total: 3 },
      freshness: { holders: { fields: 2, past_target: 0 } },
    });
    expect(row.money).toBeNull();
    expect(row.results).toBeNull();
    expect(row.holders).toBe(2);
    expect(row.deadlines_known).toBeNull();
    expect(coverageRow('WY', {})).toEqual({
      state: 'WY',
      offices: null,
      holders: null,
      deadlines_known: null,
      results: null,
      money: null,
      past_target: null,
    });
  });
});

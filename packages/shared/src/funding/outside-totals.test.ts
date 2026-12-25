import { describe, expect, it } from 'vitest';
import { outsideTotalLine, outsideTotals, type OutsideRowInput } from './outside-totals.ts';
import { buildMoneyChanges, NO_CHANGES } from './recompute.ts';

function row(
  key: string,
  channel: string,
  amountNetCents: number | null,
  position: string | null = null,
): OutsideRowInput {
  return {
    key,
    entityKey: `entity-${key}`,
    financeLinkKey: 'link',
    channel,
    cycle: 2026,
    countKind: 'none',
    smallGroup: false,
    amountNetCents,
    count: null,
    position,
  };
}

const ROWS = [
  row('a', 'ie_oppose', 700),
  row('b', 'ie_support', 100),
  row('c', 'ie_support', 200),
  row('d', 'comm_cost_support', 1_000),
  row('e', 'ec', 5_000),
];

describe('outsideTotals', () => {
  it('sums each kind and side on its own, in the channel order', () => {
    expect(outsideTotals(ROWS, NO_CHANGES)).toEqual({
      totals: [
        { channel: 'ie_support', position: 'support', cents: 300 },
        { channel: 'ie_oppose', position: 'oppose', cents: 700 },
        { channel: 'comm_cost_support', position: 'support', cents: 1_000 },
        { channel: 'ec', position: null, cents: 5_000 },
      ],
      listedRows: 5,
      heldRows: 0,
    });
  });

  it("a state's two sides are never added, and a row with no side counts for neither", () => {
    const rows = [
      row('a', 'state_ie', 400, 'support'),
      row('b', 'state_ie', 600, 'oppose'),
      row('c', 'state_ie', 50, 'support'),
      row('d', 'state_ie', 9_999, null),
      row('e', 'state_direct', 8_888),
      row('f', 'direct', 7_777),
    ];
    expect(outsideTotals(rows, NO_CHANGES)).toEqual({
      totals: [
        { channel: 'state_ie', position: 'support', cents: 450 },
        { channel: 'state_ie', position: 'oppose', cents: 600 },
      ],
      listedRows: 3,
      heldRows: 0,
    });
  });

  it('a held or withdrawn row is left out and a corrected one counts as corrected', () => {
    const changes = buildMoneyChanges(
      [{ targetType: 'money_row', targetKey: 'a' }],
      [
        {
          targetType: 'money_row',
          targetKey: 'b',
          value: { targetType: 'money_row', action: 'withdraw' },
        },
        {
          targetType: 'money_row',
          targetKey: 'c',
          value: { targetType: 'money_row', action: 'set', amountNetCents: 250, count: null },
        },
      ],
    );
    expect(outsideTotals(ROWS.slice(0, 3), changes)).toEqual({
      totals: [{ channel: 'ie_support', position: 'support', cents: 250 }],
      listedRows: 1,
      heldRows: 1,
    });
  });

  it('a row with nothing net is not listed', () => {
    expect(outsideTotals([row('a', 'ie_support', 0), row('b', 'ec', -5)], NO_CHANGES)).toEqual({
      totals: [],
      listedRows: 0,
      heldRows: 0,
    });
  });

  it('every kind and side has a line of its own', () => {
    const templates = [
      ...ROWS,
      row('g', 'comm_cost_oppose', 1),
      row('h', 'state_ie', 1, 'support'),
      row('i', 'state_ie', 1, 'oppose'),
    ].flatMap((one) =>
      outsideTotals([one], NO_CHANGES).totals.map(
        (total) => outsideTotalLine(total, 'Fixture Person', 2026).template,
      ),
    );
    expect(new Set(templates).size).toBe(7);
  });
});

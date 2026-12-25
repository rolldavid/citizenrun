import { describe, expect, it } from 'vitest';
import { line } from '../record/templates.ts';
import { stateSummaryLine, stateTotalLine, type StateSummaryInput } from './state-summary.ts';

const BASE: StateSummaryInput = {
  personName: 'Fixture Person',
  agency: 'Fixture State Ethics Agency',
  windowFrom: '2025-01-01',
  windowTo: '2026-06-30',
  totalReceiptsCents: 1_000_000,
  committeeMoneyCents: 600_000,
  individualItemisedCents: 300_000,
  typeBreakdown: [{ fecKind: 'party', cents: 100_000 }],
};

const summary = (over: Partial<StateSummaryInput>) => stateSummaryLine({ ...BASE, ...over });

function expected(totalCents: number, orgBp: number, partyBp: number, individualsBp: number) {
  return line('money.state_summary', {
    from: '2025-01-01',
    to: '2026-06-30',
    name: 'Fixture Person',
    totalCents,
    agency: 'Fixture State Ethics Agency',
    orgBp,
    partyBp,
    individualsBp,
    floorCents: 100_000,
  });
}

describe('stateSummaryLine', () => {
  it('the shares follow the filed categories', () => {
    expect(stateSummaryLine(BASE)).toEqual(expected(1_000_000, 5_000, 1_000, 3_000));
  });

  it('a share rounds to the nearest basis point', () => {
    const result = summary({
      totalReceiptsCents: 300_000,
      committeeMoneyCents: 100_000,
      typeBreakdown: [{ fecKind: 'party', cents: 100_000 }],
      individualItemisedCents: 200_000,
    });
    expect(result).toEqual(expected(300_000, 0, 3_333, 6_667));
  });

  it('an exact half rounds away from zero', () => {
    const at = (total: number) =>
      summary({
        totalReceiptsCents: total,
        committeeMoneyCents: 1,
        typeBreakdown: [{ fecKind: 'party', cents: 1 }],
        individualItemisedCents: 0,
      })?.values.partyBp;
    // 1 cent of 400,000 is 0.025 basis points; of 20,000 exactly 0.5.
    expect(at(400_000)).toBe(0);
    expect(at(20_000)).toBe(1);
  });

  it('a scope whose state files no party category sends no summary', () => {
    expect(summary({ typeBreakdown: null })).toBeNull();
  });

  it('a breakdown with no party entry sends no summary', () => {
    expect(summary({ typeBreakdown: [] })).toBeNull();
    expect(summary({ typeBreakdown: [{ fecKind: 'pac_corporation', cents: 100_000 }] })).toBeNull();
  });

  it('a filed party category of zero prints 0%', () => {
    expect(summary({ typeBreakdown: [{ fecKind: 'party', cents: 0 }] })).toEqual(
      expected(1_000_000, 6_000, 0, 3_000),
    );
  });

  it('two party entries are one party share', () => {
    const result = summary({
      typeBreakdown: [
        { fecKind: 'party', cents: 60_000 },
        { fecKind: 'other', cents: 1 },
        { fecKind: 'party', cents: 40_000 },
      ],
    });
    expect(result).toEqual(expected(1_000_000, 5_000, 1_000, 3_000));
  });

  it('a missing window, agency or total gives no line', () => {
    for (const over of [
      { agency: null },
      { windowFrom: null },
      { windowTo: null },
      { totalReceiptsCents: null },
      { committeeMoneyCents: null },
      { individualItemisedCents: null },
    ]) {
      expect(summary(over)).toBeNull();
    }
  });

  it('a negative category gives no line', () => {
    // Organisations: committee money below the party share.
    expect(summary({ committeeMoneyCents: 50_000 })).toBeNull();
    expect(summary({ typeBreakdown: [{ fecKind: 'party', cents: -1 }] })).toBeNull();
    expect(summary({ individualItemisedCents: -1 })).toBeNull();
  });

  it('a total of zero gives no line', () => {
    expect(summary({ totalReceiptsCents: 0 })).toBeNull();
    expect(summary({ totalReceiptsCents: -100 })).toBeNull();
  });
});

describe('stateTotalLine', () => {
  it('says the total alone where the state files no party category', () => {
    expect(summary({ typeBreakdown: null })).toBeNull();
    expect(stateTotalLine(BASE)).toEqual(
      line('money.state_total', {
        from: '2025-01-01',
        to: '2026-06-30',
        name: 'Fixture Person',
        totalCents: 1_000_000,
        agency: 'Fixture State Ethics Agency',
      }),
    );
  });

  it('a missing fact, or a total of zero, gives no line', () => {
    for (const over of [
      { agency: null },
      { windowFrom: null },
      { windowTo: null },
      { totalReceiptsCents: null },
      { totalReceiptsCents: 0 },
      { totalReceiptsCents: -1 },
    ]) {
      expect(stateTotalLine({ ...BASE, ...over })).toBeNull();
    }
  });
});

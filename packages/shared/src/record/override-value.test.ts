import { describe, expect, it } from 'vitest';
import type { OverrideValue } from '../schemas/record.ts';
import { overrideValueFromStored, overrideValueToStored } from './override-value.ts';

const PAIRS: ReadonlyArray<[OverrideValue, Record<string, unknown>]> = [
  [
    { targetType: 'money_row', action: 'withdraw' },
    { target_type: 'money_row', action: 'withdraw' },
  ],
  [
    { targetType: 'money_row', action: 'set', amountNetCents: 2500000, count: 41 },
    { target_type: 'money_row', action: 'set', amount_net_cents: 2500000, count: 41 },
  ],
  [
    { targetType: 'money_row', action: 'set', amountNetCents: 0, count: null },
    { target_type: 'money_row', action: 'set', amount_net_cents: 0, count: null },
  ],
  [
    { targetType: 'funding_none', action: 'under_review' },
    { target_type: 'funding_none', action: 'under_review' },
  ],
  [
    { targetType: 'entity_link', action: 'withdraw' },
    { target_type: 'entity_link', action: 'withdraw' },
  ],
  [
    { targetType: 'entity_platform', action: 'set_platform' },
    { target_type: 'entity_platform', action: 'set_platform' },
  ],
  [
    { targetType: 'finance_link', action: 'withdraw' },
    { target_type: 'finance_link', action: 'withdraw' },
  ],
];

describe('override value forms', () => {
  it('each money override round-trips', () => {
    for (const [wire, stored] of PAIRS) {
      expect(overrideValueToStored(wire)).toEqual(stored);
      expect(overrideValueFromStored(stored)).toEqual(wire);
      expect(overrideValueFromStored(overrideValueToStored(wire))).toEqual(wire);
    }
  });

  it('a stored label override throws', () => {
    expect(() =>
      overrideValueFromStored({
        target_type: 'measure_label',
        action: 'set',
        yes_means: 'reverses',
        family_id: 'rent-housing.limit-rent-increases',
        clean: 'clean',
      }),
    ).toThrow(RangeError);
    expect(() =>
      overrideValueFromStored({ target_type: 'topic_line', action: 'under_review' }),
    ).toThrow(RangeError);
  });

  it('a stored value with a wrong action, an extra key or a negative amount throws', () => {
    expect(() =>
      overrideValueFromStored({ target_type: 'funding_none', action: 'withdraw' }),
    ).toThrow(RangeError);
    expect(() =>
      overrideValueFromStored({ target_type: 'money_row', action: 'withdraw', note: 'x' }),
    ).toThrow(RangeError);
    expect(() =>
      overrideValueFromStored({
        target_type: 'money_row',
        action: 'set',
        amount_net_cents: -1,
        count: null,
      }),
    ).toThrow(RangeError);
    expect(() => overrideValueFromStored(null)).toThrow(RangeError);
  });

  it('a wire value outside the union throws', () => {
    expect(() =>
      overrideValueToStored({
        targetType: 'money_row',
        action: 'under_review',
      } as unknown as OverrideValue),
    ).toThrow(RangeError);
  });
});

import { describe, expect, it } from 'vitest';
import type { OverrideValue } from '../schemas/record.ts';
import { overrideValueFromStored, overrideValueToStored } from './override-value.ts';

const RECORD_PAIRS: ReadonlyArray<[OverrideValue, Record<string, unknown>]> = [
  [
    { targetType: 'measure_label', action: 'withdraw' },
    { target_type: 'measure_label', action: 'withdraw' },
  ],
  [
    {
      targetType: 'measure_label',
      action: 'set',
      yesMeans: 'reverses',
      familyId: 'rent-housing.limit-rent-increases',
      clean: 'clean',
    },
    {
      target_type: 'measure_label',
      action: 'set',
      yes_means: 'reverses',
      family_id: 'rent-housing.limit-rent-increases',
      clean: 'clean',
    },
  ],
  [
    { targetType: 'measure_label', action: 'set', yesMeans: null, familyId: null, clean: 'mixed' },
    {
      target_type: 'measure_label',
      action: 'set',
      yes_means: null,
      family_id: null,
      clean: 'mixed',
    },
  ],
  [
    { targetType: 'member_vote', action: 'set', option: 'not_voting' },
    { target_type: 'member_vote', action: 'set', option: 'not_voting' },
  ],
  [
    { targetType: 'member_vote', action: 'withdraw' },
    { target_type: 'member_vote', action: 'withdraw' },
  ],
  [
    { targetType: 'person_quote', action: 'withdraw' },
    { target_type: 'person_quote', action: 'withdraw' },
  ],
  [
    { targetType: 'topic_line', action: 'under_review' },
    { target_type: 'topic_line', action: 'under_review' },
  ],
  [
    { targetType: 'entity_topic_link', action: 'withdraw' },
    { target_type: 'entity_topic_link', action: 'withdraw' },
  ],
];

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

  it('each record override round-trips', () => {
    for (const [wire, stored] of RECORD_PAIRS) {
      expect(overrideValueToStored(wire)).toEqual(stored);
      expect(overrideValueFromStored(stored)).toEqual(wire);
    }
  });

  it('a stored claim override throws', () => {
    expect(() => overrideValueFromStored({ target_type: 'claim', action: 'withdraw' })).toThrow(
      RangeError,
    );
    expect(() =>
      overrideValueFromStored({ target_type: 'member_vote', action: 'set', option: 'maybe' }),
    ).toThrow(RangeError);
    expect(() => overrideValueFromStored({ target_type: 'member_vote', action: 'set' })).toThrow(
      RangeError,
    );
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

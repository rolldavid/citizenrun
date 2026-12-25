import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { payFactor, paySort } from '../scoring/pay-rank.ts';
import { payMinimum, payMinimumSentence } from './pay-minimum.ts';
import type { PayMinimumInput } from './pay-minimum.ts';

const t = englishT();

/** An office whose pay is known only as the law's minimum of $30,000 a year. */
const AT_LEAST: PayMinimumInput = {
  payKind: null,
  payAnnualCents: null,
  payAmountCents: null,
  payMaxCents: null,
  payMinCents: 3_000_000,
  payMinPeriod: 'year',
};

describe('payMinimum', () => {
  it('is said where neither the pay nor a maximum is known', () => {
    expect(payMinimum(AT_LEAST)).toEqual({ cents: 3_000_000, period: 'year' });
    // A kind of pay with no amount is no pay.
    expect(payMinimum({ ...AT_LEAST, payKind: 'salary' })).not.toBeNull();
  });

  it.each<[string, Partial<PayMinimumInput>]>([
    ['a yearly pay', { payAnnualCents: 4_000_000 }],
    ['a pay per period', { payAmountCents: 10_000 }],
    ['an unpaid seat', { payKind: 'none' }],
    ['a maximum', { payMaxCents: 5_000_000 }],
  ])('%s wins over it', (_, known) => {
    expect(payMinimum({ ...AT_LEAST, ...known })).toBeNull();
  });

  it('says nothing with no amount, no period or an amount of nothing', () => {
    expect(payMinimum({ ...AT_LEAST, payMinCents: null })).toBeNull();
    expect(payMinimum({ ...AT_LEAST, payMinPeriod: null })).toBeNull();
    expect(payMinimum({ ...AT_LEAST, payMinCents: 0 })).toBeNull();
  });

  it('says nothing for an answer that does not have the fields', () => {
    const older: PayMinimumInput = {
      payKind: null,
      payAnnualCents: null,
      payAmountCents: null,
      payMaxCents: null,
    };
    expect(payMinimum(older)).toBeNull();
    expect(payMinimum({ ...older, payMinCents: 3_000_000 })).toBeNull();
    expect(payMinimum({ ...older, payMinPeriod: 'year' })).toBeNull();
  });

  it('is never what a sort or the rank reads', () => {
    const sort = paySort(AT_LEAST.payAnnualCents, AT_LEAST.payKind, AT_LEAST.payMaxCents);
    expect(sort).toEqual({ cents: null, basis: null });
    expect(payFactor(sort)).toBe(0.6);
  });
});

describe('payMinimumSentence', () => {
  it.each([
    ['year', 'By law, the pay is at least $30,000 a year.'],
    ['month', 'By law, the pay is at least $30,000 a month.'],
    ['meeting', 'By law, the pay is at least $30,000 per meeting.'],
    ['day', 'By law, the pay is at least $30,000 per day of service.'],
  ] as const)('says a minimum per %s', (period, sentence) => {
    expect(payMinimumSentence({ cents: 3_000_000, period }, t, 'en')).toBe(sentence);
  });
});

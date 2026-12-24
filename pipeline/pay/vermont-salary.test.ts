import { describe, expect, it } from 'vitest';
import { vtRules } from '@citizenrun/rules/states/vt';
import { VT_SALARIES } from '@citizenrun/rules/states/vt/salary';
import type { OfficeRef } from '@citizenrun/rules';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { countyPayOn } from './county-period.ts';
import { vermontExecutive } from './vermont-salary.ts';

const sheriff: OfficeRef = {
  state: 'VT',
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  countyGeoid: '50001',
  partisan: true,
  schedule: 'vt_county_four_year',
  trackSet: 'vt_county_partisan',
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const header = 'July 12, 2026 January 10, 2027 July 11, 2027';
const row = '(2) Lieutenant Governor $103,369 $105,436 $110,602';
const executive = {
  source_url: VT_SALARIES,
  amount_cents: 10_336_900,
  citation: '32 V.S.A. § 1003(a)(2)',
  quote: header + ' (1) Governor $243,520 $248,390 $260,561 ' + row,
};
const rate = (date: string, grounded = true, pay = executive) =>
  vermontExecutive(pay, date, 'statewide-executive-other', 'lieutenant-governor', grounded);

describe('Vermont annual rate columns', () => {
  it.each([
    ['2026-07-12', 11_390_200, 12_053_900, 10_336_900],
    ['2027-01-09', 11_390_200, 12_053_900, 10_336_900],
    ['2027-01-10', 11_618_000, 12_295_000, 10_543_600],
    ['2027-07-10', 11_618_000, 12_295_000, 10_543_600],
    ['2027-07-11', 12_287_300, 12_897_500, 11_060_200],
    ['2027-12-31', 12_287_300, 12_897_500, 11_060_200],
  ] as const)('uses the rate in force on %s', (date, ordinary, chittenden, lieutenant) => {
    expect(countyPayOn(vtRules, sheriff, date)?.value.amountCents).toBe(ordinary);
    expect(
      countyPayOn(vtRules, { ...sheriff, countyGeoid: '50007' }, date)?.value.amountCents,
    ).toBe(chittenden);
    expect(rate(date)?.amount).toBe(lieutenant);
  });

  it('requires the exact office and grounded dated row to change executive salary', () => {
    const day = '2027-01-10';
    expect(rate(day, false)).toBeNull();
    expect(rate(day, true, { ...executive, quote: row })).toBeNull();
    expect(rate('2026-12-20', false, { ...executive, quote: row })?.amount).toBe(
      executive.amount_cents,
    );
    expect(rate(day, true, { ...executive, amount_cents: 123 })).toBeNull();
    expect(rate(day, true, { ...executive, quote: executive.quote + ' $123,456' })).toBeNull();
    expect(
      vermontExecutive(executive, day, 'statewide-executive-other', 'auditor-of-accounts', true),
    ).toBeNull();
    expect(rate(day, true, { ...executive, citation: '32 V.S.A. § 1003(a)(5)' })).toBeNull();
    expect(payForRules(10_336_900, VT_SALARIES)).toBeNull();
  });

  it('does not extend a cached salary into another column or show it early', () => {
    const first = { ...executive, rule_citation: executive.citation };
    const second = { ...executive, rule_citation: '32 V.S.A. § 1003(a)(2) effective 2027-01-10' };
    const third = {
      source_url: VT_SALARIES,
      quote: countyPayOn(vtRules, sheriff, '2027-07-11')?.citation.quote ?? null,
      rule_citation: '32 V.S.A. § 1182(a) effective 2027-07-11',
    };
    expect(cachedPayInForce(first, '2027-01-09', 10_336_900)).toBe(true);
    expect(cachedPayInForce(first, '2027-01-10', 10_336_900)).toBe(false);
    expect(cachedPayInForce(second, '2027-01-10', 11_060_200)).toBe(false);
    expect(cachedPayInForce(third, '2027-07-11', 11_618_000)).toBe(false);
    expect(cachedPayInForce(second, '2027-01-09', 10_543_600)).toBe(false);
    expect(cachedPayInForce(second, '2027-01-10', 10_543_600)).toBe(true);
    expect(cachedPayInForce(second, '2027-07-11', 10_543_600)).toBe(false);
    expect(cachedPayInForce(third, '2027-07-11', 12_287_300)).toBe(true);
    expect(cachedPayInForce(executive, '2027-07-11', 11_060_200)).toBe(false);
    expect(cachedPayInForce(third, '2026-07-11', 12_287_300)).toBe(false);
    expect(countyPayOn(vtRules, sheriff, '2026-07-11')).toBeNull();
    expect(rate('2026-07-11')).toBeNull();
    // The final July 11, 2027 column has no statutory end date.
    expect(cachedPayInForce(third, '2028-01-01', 12_287_300)).toBe(true);
    expect(countyPayOn(vtRules, sheriff, '2028-01-01')?.value.amountCents).toBe(12_287_300);
  });
});

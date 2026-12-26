import { describe, expect, it } from 'vitest';
import { rulesFor } from '@citizenrun/rules';
import type { OfficeRef } from '@citizenrun/rules';
import { flEdrUrl } from '../sources/pay/fl-edr.ts';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { countyPayOn } from './county-period.ts';
import type { PayRegisterRow } from './schema.ts';

function rate(state: string, type: string, date: string) {
  const rules = rulesFor(state);
  if (!rules) throw Error('Missing rules');
  const office: OfficeRef = {
    state,
    templateKey: state === 'VA' ? 'county-commissioner-of-revenue' : type,
    officeTypeId: type,
    jurisdictionKind: type === 'school-superintendent' ? 'school_district' : 'county',
    countyGeoid:
      state === 'CO' ? '08065' : state === 'FL' ? '12003' : state === 'NV' ? '32003' : '51001',
    partisan: null,
    schedule: 'fixture',
    trackSet: 'fixture',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: 30000,
    derivedCycle: null,
  };
  const answer = countyPayOn(rules, office, date);
  if (!answer) return null;
  const { sourceUrl, citation, quote } = answer.citation;
  const meta = { source_url: sourceUrl, rule_citation: citation, quote };
  return {
    annual: answer.value.amountCents,
    filingBasis: payForRules(answer.value.amountCents, sourceUrl),
    current: (on: string) => cachedPayInForce(meta, on, answer.value.amountCents, type),
  };
}

describe('county salary periods', () => {
  it('uses the post-amendment schedule only on or after August 12 in Lake County', () => {
    const sheriff = (date: string) => rate('CO', 'sheriff', date);
    expect(sheriff('2026-08-11')).toBeNull();
    for (const day of ['2026-08-12', '2026-12-31', '2027-01-01', '2027-12-31']) {
      const answer = sheriff(day);
      expect(answer?.annual).toBe(12_104_600);
      expect(answer?.filingBasis).toBeNull();
      expect(answer?.current(day)).toBe(true);
      expect(answer?.current('2028-01-01')).toBe(true);
      expect(answer?.current('2029-01-01')).toBe(false);
    }
    expect(sheriff('2029-01-01')).toBeNull();
  });

  it('keeps Florida county and school salaries through their separate year ends', () => {
    for (const [type, from, through, after] of [
      ['sheriff', '2026-10-01', '2027-09-30', '2027-10-01'],
      ['school-superintendent', '2026-07-01', '2027-06-30', '2027-07-01'],
    ] as const) {
      const first = rate('FL', type, from);
      expect(first?.annual).toBeGreaterThan(0);
      for (const day of [from, '2027-01-01', through]) {
        expect(rate('FL', type, day)?.annual).toEqual(first?.annual);
        expect(first?.current(day)).toBe(true);
      }
      expect(first?.current(after)).toBe(false);
      expect(rate('FL', type, after)).toBeNull();
    }
  });

  it('keeps Florida fiscal salaries separate from the July 1 qualifying fee basis', () => {
    for (const type of ['school-superintendent', 'sheriff']) {
      const active = rate('FL', type, '2026-12-20');
      expect(active?.annual).toBeGreaterThan(0);
      expect(active?.filingBasis).toBeNull();
    }
    expect(payForRules(8_500_000, flEdrUrl(2026))).toBeNull();
    expect(payForRules(8_500_000, flEdrUrl(2025))).toBeNull();
    expect(payForRules(8_500_000, 'https://example.test/fixture')).toBe(8_500_000);
  });

  it('uses the July effective date for the second Virginia column, leaving other items alone', () => {
    const va = (date: string) => rate('VA', 'county-assessor', date);
    expect(va('2026-07-31')).toBeNull();
    const first = va('2026-08-01');
    expect(first?.annual).toBe(10_308_500);
    expect(va('2027-01-01')?.annual).toBe(first?.annual);
    expect(first?.current('2027-06-30')).toBe(true);
    expect(first?.current('2027-07-01')).toBe(false);
    const second = va('2027-07-01');
    expect(second?.annual).toBe(10_669_300);
    expect(second?.current('2027-06-30')).toBe(false);
    expect(va('2028-06-30')?.annual).toBe(second?.annual);
    expect(va('2028-07-01')).toBeNull();
    const old = {
      source_url: 'https://budget.lis.virginia.gov/get/budget/5311/HB30/',
      rule_citation: 'Appropriation Act, 2026 Va. Acts Spec. Sess. I, ch. 1, Item 63 A',
      quote: null,
    };
    expect(cachedPayInForce(old, '2027-07-01', 10_308_500)).toBe(false);
    expect(
      cachedPayInForce(
        { ...old, rule_citation: old.rule_citation.replace('63 A', '50 A.1') },
        '2027-07-01',
        null,
      ),
    ).toBe(true);
  });

  it('does not assume Nevada boards funded a new raise or retained the old amount', () => {
    const old = rate('NV', 'county-commission', '2026-06-30');
    expect(old?.annual).toBe(12_100_000);
    expect(old?.current('2026-07-01')).toBe(false);
    expect(rate('NV', 'county-commission', '2026-07-01')).toBeNull();
  });

  it('selects the in-force report before choosing the newest row and retains the series', () => {
    const office = {
      source_key: 'fixture',
      jurisdiction_key: 'census:120003',
      jurisdiction_kind: 'county',
      unit_name: 'Fixture County',
      office_type_id: 'sheriff',
      title: 'Sheriff',
      placeholder: false,
      special_district_function: null,
      population: null,
    } as const;
    const register: PayRegisterRow[] = [2025, 2026].map((year) => ({
      register: 'fl-edr-county-salaries',
      year,
      jurisdiction_key: office.jurisdiction_key,
      office_type_id: 'sheriff',
      title_contains: null,
      position: 'Sheriff',
      rows_reported: 1,
      pay: { kind: 'salary', period: 'year', amount_cents: year === 2025 ? 8_000_000 : 8_500_000 },
      benefits: null,
      source_url: flEdrUrl(year),
      quote: 'Fixture pay',
      checked_at: '2026-09-12T19:00:00.000Z',
    }));
    const read = (date: string) =>
      officePay({
        office,
        template: [],
        county: null,
        inputs: { register, statute: [] },
        now: new Date(date),
      });
    expect(read('2026-09-30').columns.pay_annual_cents).toBe(8_000_000);
    const active = read('2026-10-01');
    expect(active.columns.pay_annual_cents).toBe(8_500_000);
    expect(
      cachedPayInForce(active.meta['pay_annual_cents'], '2027-07-01', 8_500_000, 'sheriff'),
    ).toBe(true);
    expect(
      cachedPayInForce(
        active.meta['pay_annual_cents'],
        '2027-07-01',
        8_500_000,
        'school-superintendent',
      ),
    ).toBe(false);
    expect(read('2027-10-01').columns.pay_annual_cents).toBeNull();
    expect(read('2027-10-01').years).toHaveLength(2);
  });

  it('keeps Ohio county commissioner pay active on January 1, 2027 with both statutory term schedules', () => {
    const ohRules = rulesFor('OH');
    expect(ohRules).not.toBeNull();
    if (!ohRules) return;
    const commissioner: OfficeRef = {
      state: 'OH',
      templateKey: 'county-commissioner',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county',
      countyGeoid: '39001',
      partisan: true,
      schedule: 'oh_general',
      trackSet: 'oh_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    const jan1 = countyPayOn(ohRules, commissioner, '2027-01-01');
    expect(jan1?.value.amountCents).toBe(6_096_600);
    expect(jan1?.value.maxAmountCents).toBe(6_492_200);
    expect(
      cachedPayInForce(
        {
          source_url: jan1?.citation.sourceUrl ?? null,
          rule_citation: jan1?.citation.citation,
          quote: jan1?.citation.quote ?? null,
        },
        '2027-01-01',
        jan1?.value.amountCents ?? null,
        'county-commission',
      ),
    ).toBe(true);
    expect(
      cachedPayInForce(
        {
          source_url: jan1?.citation.sourceUrl ?? null,
          rule_citation: jan1?.citation.citation,
          quote: jan1?.citation.quote ?? null,
        },
        '2028-01-01',
        jan1?.value.amountCents ?? null,
        'county-commission',
      ),
    ).toBe(false);
  });
});

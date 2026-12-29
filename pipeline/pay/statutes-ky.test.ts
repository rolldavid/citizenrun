import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('KY');
  if (!file) throw new Error('Missing Kentucky schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'KY',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(template: string, county: string | null, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:KY' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'Kentucky',
      population: null,
      office_type_id: /^(?:supreme-court|court-of-appeals)-/.test(template)
        ? 'state-appellate-judge'
        : 'trial-judge',
      template_key: template,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Kentucky FY2027 judicial rates', () => {
  it('uses the FY2027 column for ordinary judicial offices', () => {
    for (const [prefix, count, expected] of [
      ['supreme-court-justice-district-', 7, 17_865_400],
      ['court-of-appeals-judge-district-', 7, 17_155_400],
      ['circuit-judge-circuit-', 57, 16_448_700],
      ['district-judge-district-', 59, 14_893_500],
    ] as const) {
      for (let i = 1; i <= count; i++) {
        const key = prefix + String(i);
        const result = rate(key, null);
        expect(result.columns.pay_annual_cents, key).toBe(expected);
        expect(result.conflicts).toEqual([]);
        const proof = result.meta['pay_annual_cents'];
        expect(proof?.quote).toMatch(/\| \$[0-9]{3},[0-9]{3}$/);
        expect(proof?.source_url).toBe(
          'https://www.kycourts.gov/Courts/Pages/Judicial_Salaries.aspx',
        );
        expect(payForRules(expected, proof?.source_url)).toBeNull();
      }
      expect(rate(prefix + String(count + 1), null).columns.pay_kind).toBeNull();
    }
  });
  it('excludes chiefs, county executives and mismatched scopes', () => {
    for (const [key, county] of [
      ['supreme-court-chief-justice-district-1', null],
      ['chief-regional-judge-district-1', null],
      ['county-judge-executive', 'Boone County'],
      ['district-judge-district-1', 'Boone County'],
      ['circuit-judge-circuit-01', null],
      ['circuit-judge-circuit-0', null],
    ] as const)
      expect(rate(key, county).columns.pay_kind, key).toBeNull();
  });
  it('requires proof and observes both ends of the fiscal schedule including reused rows', () => {
    expect(
      rate(
        'supreme-court-justice-district-1',
        null,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const meta = rate('supreme-court-justice-district-1', null).meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate('supreme-court-justice-district-1', null, day).columns.pay_annual_cents).toBe(
        active ? 17_865_400 : null,
      );
      expect(cachedPayInForce(meta, day, 17_865_400)).toBe(active);
    }
  });

  it('applies 2026 statutory maximums (never salaries) to magistrates, county attorneys, and cities excluding Lexington and Louisville council', () => {
    const withMaxGrounded = rows.map((entry) => ({
      ...entry,
      grounded: {
        ...entry.grounded,
        pay_max: {
          grounded: true,
          reason: 'grounded' as const,
          checked_at: '2026-12-28T00:00:00.000Z',
        },
      },
    }));
    const checkCap = (
      jurisdictionKind: 'county' | 'city',
      officeTypeId: string,
      templateKey: string,
      unitName: string,
    ) =>
      officePay({
        office: {
          source_key: 'fixture',
          jurisdiction_key: 'census:fixture',
          jurisdiction_kind: jurisdictionKind,
          special_district_function: null,
          unit_name: unitName,
          population: null,
          office_type_id: officeTypeId,
          template_key: templateKey,
          title: 'Fixture',
          placeholder: false,
        },
        template: [],
        county: null,
        inputs: { register: [], statute: withMaxGrounded },
        now: new Date('2026-12-28'),
      }).columns;

    const magistrate = checkCap('county', 'county-commission', 'magistrates', 'Boone County');
    expect(magistrate.pay_kind).toBeNull();
    expect(magistrate.pay_max_annual_cents).toBe(9_788_793);

    const countyAttorney = checkCap(
      'county',
      'district-attorney',
      'county-attorney',
      'Boone County',
    );
    expect(countyAttorney.pay_kind).toBeNull();
    expect(countyAttorney.pay_max_annual_cents).toBe(16_314_655);

    const cityMayor = checkCap('city', 'mayor', 'ky-muni-mayor', 'Frankfort city');
    expect(cityMayor.pay_kind).toBeNull();
    expect(cityMayor.pay_max_annual_cents).toBe(9_788_793);

    const louisvilleMayor = checkCap(
      'city',
      'mayor',
      'ky-muni-louisville-mayor',
      'Louisville/Jefferson County metro government',
    );
    expect(louisvilleMayor.pay_kind).toBeNull();
    expect(louisvilleMayor.pay_max_annual_cents).toBe(16_314_655);

    // Lexington and Louisville Metro Council must NOT receive the KRS 83A.075 city cap.
    expect(
      checkCap('city', 'mayor', 'ky-muni-lexington-mayor', 'Lexington-Fayette urban county')
        .pay_max_annual_cents,
    ).toBeNull();
    expect(
      checkCap(
        'city',
        'city-council',
        'ky-muni-louisville-council',
        'Louisville/Jefferson County metro government',
      ).pay_max_annual_cents,
    ).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import type { OfficeRef } from '../../types.ts';
import { ohRules } from '../oh.ts';
import { OHIO_COUNTY_CENSUS } from './county-census.ts';

const office: OfficeRef = {
  state: 'OH',
  templateKey: 'county-auditor',
  officeTypeId: 'county-clerk',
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

function pay(year: number, overrides: Partial<OfficeRef> = {}) {
  return ohRules.countyPay({ year, office: { ...office, ...overrides } });
}

describe('Ohio regular-term county base salaries', () => {
  it('uses the decennial county class even when a newer estimate crossed a threshold', () => {
    expect(OHIO_COUNTY_CENSUS.size).toBe(88);
    expect([...OHIO_COUNTY_CENSUS.values()].reduce((sum, population) => sum + population, 0)).toBe(
      11_799_448,
    );
    expect(OHIO_COUNTY_CENSUS.get('39147')).toBe(55_069);
    const seneca = pay(2026, { countyGeoid: '39147', population: 54_999 });
    expect(seneca?.value.amountCents).toBe(9_224_800);
    expect(seneca?.citation.citation).toContain('2020 Census 39147, class 2');
  });

  it('matches the six classes in CCAO 2025-14 tables 1, 2, 4, 5, 9 and 10, excluding supplements', () => {
    const examples = ['39001', '39009', '39003', '39017', '39061', '39049'];
    for (const [templateKey, officeTypeId, dollars] of [
      [
        'county-commissioner',
        'county-commission',
        [59_917, 74_894, 88_510, 103_829, 117_451, 124_732],
      ],
      ['county-auditor', 'county-clerk', [78_412, 92_248, 103_530, 116_149, 123_081, 126_771]],
      ['county-recorder', 'county-row-other', [58_234, 67_718, 77_197, 88_027, 96_155, 100_386]],
      ['county-treasurer', 'county-treasurer', [60_943, 71_776, 82_613, 92_093, 98_862, 102_326]],
      ['sheriff', 'sheriff', [72_633, 84_633, 103_114, 115_520, 122_409, 125_955]],
      ['clerk-of-courts', 'county-row-other', [60_943, 71_776, 82_613, 92_093, 98_862, 102_326]],
    ] as const) {
      for (const [i, countyGeoid] of examples.entries()) {
        const result = pay(2026, { templateKey, officeTypeId, countyGeoid });
        expect(result?.value.amountCents, templateKey).toBe(Number(dollars[i]) * 100);
        expect(result?.citation).toMatchObject({
          validFrom: '2026-01-01',
          validTo: '2026-12-31',
          sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018',
        });
      }
    }
  });

  it('observes new terms, returning both statutory schedules for county commissioners and withholding prorated transitions', () => {
    const amounts = (templateKey: string, officeTypeId: string) =>
      [2026, 2027, 2028, 2029].map((year) => {
        const result = pay(year, { templateKey, officeTypeId });
        return result === null ? null : result.value.amountCents / 100;
      });
    // County commissioners: 2026 uniform 1.75%, 2027-2028 both statutory schedules (prior 1.75%
    // for 2025-term seats & 5% for 2027-term seat), 2029 uniform 5% from Jan 3.
    expect(amounts('county-commissioner', 'county-commission')).toEqual([
      59_917, 60_966, 62_033, 71_576,
    ]);
    const comm2027 = pay(2027, {
      templateKey: 'county-commissioner',
      officeTypeId: 'county-commission',
    });
    expect(comm2027?.value.amountCents).toBe(6_096_600);
    expect(comm2027?.value.maxAmountCents).toBe(6_492_200);
    expect(comm2027?.value.schedules?.map((s) => s.amountCents)).toEqual([6_096_600, 6_492_200]);
    expect(comm2027?.citation).toMatchObject({
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
      sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-325.18',
    });
    expect(comm2027?.citation.citation).toContain('tables 1a & 1b');
    const comm2028 = pay(2028, {
      templateKey: 'county-commissioner',
      officeTypeId: 'county-commission',
    });
    expect(comm2028?.value.amountCents).toBe(6_203_300);
    expect(comm2028?.value.maxAmountCents).toBe(6_816_800);
    const comm2029Early = ohRules.countyPay({
      year: 2029,
      asOf: '2029-01-02',
      office: { ...office, templateKey: 'county-commissioner', officeTypeId: 'county-commission' },
    });
    expect(comm2029Early?.value.amountCents).toBe(6_311_900);
    expect(comm2029Early?.value.maxAmountCents).toBe(7_157_600);
    const comm2029New = ohRules.countyPay({
      year: 2029,
      asOf: '2029-01-03',
      office: { ...office, templateKey: 'county-commissioner', officeTypeId: 'county-commission' },
    });
    expect(comm2029New?.value.amountCents).toBe(7_157_600);
    expect(comm2029New?.value.maxAmountCents).toBeUndefined();
    expect(amounts('county-auditor', 'county-clerk')).toEqual([78_412, 79_784, 89_210, 93_671]);
    expect(pay(2027)?.citation).toMatchObject({
      validFrom: '2027-01-01',
      validTo: '2027-03-07',
    });
    expect(ohRules.countyPay({ year: 2027, asOf: '2027-03-07', office })?.value.amountCents).toBe(
      7_978_400,
    );
    expect(ohRules.countyPay({ year: 2027, asOf: '2027-03-08', office })).toBeNull();
    expect(amounts('county-recorder', 'county-row-other')).toEqual([
      58_234, 59_253, 60_290, 69_567,
    ]);
    expect(amounts('county-treasurer', 'county-treasurer')).toEqual([60_943, 62_010, 63_095, null]);
    expect(amounts('clerk-of-courts', 'county-row-other')).toEqual([
      60_943, 62_010, 63_095, 72_804,
    ]);
    expect(amounts('sheriff', 'sheriff')).toEqual([72_633, 73_904, 75_197, 86_768]);
    expect(pay(2028)?.citation).toMatchObject({
      sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-325.18',
      validFrom: '2028-01-01',
      validTo: '2028-12-31',
    });
    expect(pay(2030)).toBeNull();
  });

  it('requires an identified statutory county, its exact office and the right state', () => {
    for (const countyGeoid of [null, '00001', '39035', '39153', '39178'])
      expect(pay(2026, { countyGeoid, population: 40_000 })).toBeNull();
    expect(pay(2026, { state: 'PA' })).toBeNull();
    expect(pay(2026, { jurisdictionKind: 'city' })).toBeNull();
    expect(pay(2026, { officeTypeId: 'county-row-other' })).toBeNull();
    expect(pay(2026, { templateKey: 'county-engineer' })).toBeNull();
  });
});

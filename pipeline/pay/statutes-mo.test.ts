import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('MO');
  if (!file) throw new Error('missing Missouri schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'MO',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-01T00:00:00.000Z' },
    },
  }));
});

function rate(
  template: string,
  type: string,
  county: string | null,
  today = '2026-12-01',
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:MO' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'Missouri',
      population: null,
      office_type_id: type,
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

describe('Missouri Register, FY27 Appendix D', () => {
  it('distinguishes each regular judicial office and the three named elected clerk rates', () => {
    // RSMo 478.625.1 establishes all four judges. The seat suffix is an election year.
    for (const [template, type, county, cents] of [
      ['supreme-court-judge', 'state-appellate-judge', null, 21_155_400],
      ['court-of-appeals-eastern-district-judge', 'state-appellate-judge', null, 19_337_700],
      ['circuit-1-judge', 'trial-judge', null, 18_242_700],
      ['circuit-13-judge-division-13', 'trial-judge', null, 18_242_700],
      ['circuit-19-judge-seat-2030', 'trial-judge', null, 18_242_700],
      ['circuit-31-judge-retention', 'trial-judge', null, 18_242_700],
      ['associate-circuit-judge-st-louis-city', 'trial-judge', null, 16_783_300],
      ['associate-circuit-judge-1', 'trial-judge', 'Jasper County', 16_783_300],
      [
        'associate-circuit-judge-st-charles-treatment-court',
        'trial-judge',
        'St. Charles County',
        16_783_300,
      ],
      ['circuit-clerk', 'county-row-other', 'Jasper County', 9_467_400],
      ['circuit-clerk', 'county-row-other', 'Cape Girardeau County', 9_467_400],
      ['circuit-clerk', 'county-row-other', 'Randolph County', 7_706_700],
    ] as const) {
      const result = rate(template, type, county);
      expect(result.columns.pay_annual_cents, template).toBe(cents);
      expect(result.meta['pay_annual_cents']?.source_url).toBe(
        'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf',
      );
      expect(result.conflicts).toEqual([]);
    }
  });
  it('avoids inferring county classes, unrelated clerks and other judges', () => {
    for (const [template, type, county] of [
      ['supreme-court-chief-justice', 'state-appellate-judge', null],
      ['circuit-19-judge-seat-2040', 'trial-judge', null],
      ['circuit-1-judge', 'trial-judge', 'Jasper County'],
      ['municipal-judge', 'trial-judge', 'Jasper County'],
      ['associate-circuit-judge-1', 'trial-judge', null],
      ['county-clerk', 'county-row-other', 'Randolph County'],
      ['circuit-clerk', 'county-row-other', 'Cole County'],
      ['circuit-clerk', 'county-row-other', 'Jackson County'],
    ] as const)
      expect(rate(template, type, county).columns.pay_annual_cents, template).toBeNull();
  });
  it('requires grounded evidence and expires live and cached pay together', () => {
    const args = ['circuit-1-judge', 'trial-judge', null] as const;
    expect(
      rate(
        ...args,
        '2026-12-01',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_annual_cents,
    ).toBeNull();
    const proof = rate(...args).meta['pay_annual_cents'];
    for (const [today, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(...args, today).columns.pay_annual_cents, today).toBe(active ? 18_242_700 : null);
      expect(cachedPayInForce(proof, today, 18_242_700), today).toBe(active);
    }
  });
});

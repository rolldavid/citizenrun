import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('WI');
  if (!file) throw new Error('Missing Wisconsin compensation schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'WI',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(key: string, type: string, today = '2026-12-20', scope = 'state:WI', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      template_key: key,
      jurisdiction_key: scope,
      jurisdiction_kind: 'state',
      unit_name: 'Wisconsin',
      office_type_id: type,
      special_district_function: null,
      population: null,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('Wisconsin judicial rates', () => {
  it('matches all three court levels to the last column, including combined circuits', async () => {
    const { template } = await fragmentTemplateForTest(
      join(repoRoot(), 'data', 'templates', 'wi', 'courts.yaml'),
    );
    let seats = 0;
    const courts = template.statewide.filter(
      (o) =>
        (o.office_type === 'trial-judge' && !o.key.startsWith('municipal-judge')) ||
        o.office_type === 'state-appellate-judge',
    );
    expect(courts).toHaveLength(74);
    for (const office of courts) {
      const result = rate(office.key, office.office_type);
      const expected =
        office.key === 'supreme-court-justice'
          ? 20_601_600
          : office.office_type === 'trial-judge'
            ? 18_335_200
            : 19_435_400;
      expect(result.columns.pay_annual_cents, office.key).toBe(expected);
      expect(result.conflicts).toHaveLength(0);
      const proof = result.meta['pay_annual_cents'];
      expect(proof?.source_url).toBe(
        'https://dpm.wi.gov/Documents/BCER/Compensation/Section%20B.pdf#page=3',
      );
      expect(payForRules(expected, proof?.source_url)).toBeNull();
      seats += office.seats.count?.value ?? 0;
    }
    expect(seats).toBe(284);
  });
  it('requires the specific Wisconsin key, scope, type and verified text', () => {
    for (const key of [
      'municipal-judge',
      'circuit-judge-chief',
      'circuit-judge-pepin',
      'circuit-judge-menominee',
      'circuit-judge-milwaukee-extra',
    ])
      expect(rate(key, 'trial-judge').columns.pay_kind).toBeNull();
    expect(
      rate('court-of-appeals-judge-district-5', 'state-appellate-judge').columns.pay_kind,
    ).toBeNull();
    expect(rate('circuit-judge-milwaukee', 'state-appellate-judge').columns.pay_kind).toBeNull();
    expect(
      rate('circuit-judge-milwaukee', 'trial-judge', undefined, 'state:MN').columns.pay_kind,
    ).toBeNull();
    expect(
      rate(
        'circuit-judge-milwaukee',
        'trial-judge',
        undefined,
        undefined,
        rows.map((row) => ({ ...row, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
  });
  it('observes the new term and fiscal horizon on fresh and cached offices', () => {
    const proof = rate('circuit-judge-dane', 'trial-judge').meta['pay_annual_cents'];
    for (const [today, active] of [
      ['2026-07-31', false],
      ['2026-08-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate('circuit-judge-dane', 'trial-judge', today).columns.pay_annual_cents).toBe(
        active ? 18_335_200 : null,
      );
      expect(cachedPayInForce(proof, today, 18_335_200)).toBe(active);
    }
  });
});

describe('Wisconsin district attorney salaries during the 2025 term', () => {
  function da(name: string | null, today = '2026-12-20', statute = rows, templateKey?: string) {
    return officePay({
      office: {
        source_key: 'fixture',
        template_key:
          templateKey ??
          (name === null ? 'district-attorney-shawano-menominee' : 'district-attorney'),
        jurisdiction_key: name === null ? 'state:WI' : 'census:fixture',
        jurisdiction_kind: name === null ? 'state' : 'county',
        special_district_function: null,
        unit_name: name ?? 'Wisconsin',
        office_type_id: 'district-attorney',
        title: 'Fixture',
        placeholder: false,
        // Neither the live estimate nor an individual county's population determines a new rate.
        population: 999_999,
      },
      template: [],
      county: null,
      inputs: { register: [], statute },
      now: new Date(today),
    });
  }

  it('covers 70 single counties and one joint unit on the October 2024 DOA population', () => {
    // DOA final 1/1/24 estimates, total population column, published October 2024.
    const counties: Record<string, number> = {
      Adams: 20733,
      Ashland: 15851,
      Barron: 46856,
      Bayfield: 16174,
      Brown: 274899,
      Buffalo: 13234,
      Burnett: 16550,
      Calumet: 56203,
      Chippewa: 67801,
      Clark: 35001,
      Columbia: 58360,
      Crawford: 16197,
      Dane: 599930,
      Dodge: 89003,
      Door: 30885,
      Douglas: 44435,
      Dunn: 45693,
      'Eau Claire': 110871,
      Florence: 4560,
      'Fond du Lac': 103699,
      Forest: 9229,
      Grant: 51699,
      Green: 37364,
      'Green Lake': 18994,
      Iowa: 23977,
      Iron: 6103,
      Jackson: 21337,
      Jefferson: 86855,
      Juneau: 26947,
      Kenosha: 170693,
      Kewaunee: 20578,
      'La Crosse': 123232,
      Lafayette: 16668,
      Langlade: 19354,
      Lincoln: 28517,
      Manitowoc: 80932,
      Marathon: 139874,
      Marinette: 41690,
      Marquette: 15558,
      Menominee: 4272,
      Milwaukee: 941139,
      Monroe: 46574,
      Oconto: 39266,
      Oneida: 37912,
      Outagamie: 195388,
      Ozaukee: 93111,
      Pepin: 7360,
      Pierce: 42605,
      Polk: 45575,
      Portage: 72139,
      Price: 13932,
      Racine: 198781,
      Richland: 17179,
      Rock: 165156,
      Rusk: 14171,
      'St. Croix': 98849,
      Sauk: 67022,
      Sawyer: 18286,
      Shawano: 41109,
      Sheboygan: 118465,
      Taylor: 20150,
      Trempealeau: 30912,
      Vernon: 31140,
      Vilas: 23176,
      Walworth: 106571,
      Washburn: 16644,
      Washington: 138819,
      Waukesha: 413728,
      Waupaca: 51950,
      Waushara: 24550,
      Winnebago: 172943,
      Wood: 73846,
    };
    expect(Object.keys(counties)).toHaveLength(72);
    let single = 0;
    for (const [county, pop] of Object.entries(counties)) {
      const result = da(county + ' County');
      if (county === 'Shawano' || county === 'Menominee') {
        expect(result.columns.pay_kind).toBeNull();
        continue;
      }
      const expected = pop > 750_000 ? 14_528_800 : pop > 75_000 ? 16_246_900 : 14_911_600;
      expect(result.columns.pay_annual_cents, county).toBe(expected);
      const proof = result.meta['pay_annual_cents'];
      const low = [750_000, 250_000, 100_000, 75_000, 50_000, 35_000, 20_000].find((n) => pop > n);
      expect(
        proof?.quote?.startsWith(
          low === undefined ? 'Not more than 20,000' : 'More than ' + low.toLocaleString('en-US'),
        ),
        county,
      ).toBe(true);
      expect(payForRules(expected, proof?.source_url)).toBeNull();
      expect(result.conflicts).toHaveLength(0);
      single++;
    }
    expect(single).toBe(70);
    const joint = da(null);
    expect(joint.columns.pay_annual_cents).toBe(14_911_600);
    expect(joint.meta['pay_annual_cents']?.quote).toContain(
      'More than 35,000 but not more than 50,000',
    );
    for (const other of ['Milwaukee', 'StX Croix County', 'Unknown County'])
      expect(da(other).columns.pay_kind).toBeNull();
    expect(
      da('Sauk County', undefined, rows, 'district-attorney-shawano-menominee').columns.pay_kind,
    ).toBeNull();
    expect(da(null, undefined, rows, 'district-attorney').columns.pay_kind).toBeNull();
  });

  it('withholds an unverified rate and expires it before the next term', () => {
    expect(
      da(
        'Dane County',
        undefined,
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const proof = da('Dane County').meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2025-01-05', false],
      ['2025-01-06', true],
      ['2028-12-31', true],
      ['2029-01-01', false],
    ] as const) {
      expect(da('Dane County', day).columns.pay_annual_cents).toBe(active ? 16_246_900 : null);
      expect(cachedPayInForce(proof, day, 16_246_900)).toBe(active);
    }
  });
});

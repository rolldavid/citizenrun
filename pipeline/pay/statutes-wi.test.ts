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
      (o) => o.office_type === 'trial-judge' || o.office_type === 'state-appellate-judge',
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

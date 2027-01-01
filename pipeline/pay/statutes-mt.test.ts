import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked = '2026-12-21T06:00:00.000Z';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('MT');
  if (!file) throw new Error('Missing Montana salary schedule');
  rows = file.entries
    .filter((r) => r.pay !== null && r.pay.kind === 'salary')
    .map((entry) => ({
      ...entry,
      state: 'MT',
      grounded: { pay: { grounded: true, reason: 'grounded', checked_at: checked } },
    }));
});

function rate(
  template: string,
  type: string,
  today = checked,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:MT',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Montana',
      population: null,
      office_type_id: type,
      template_key: template,
      title: 'Fixture',
      placeholder: false,
      ...extra,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

const individual = new Map([
  ['supreme-court-chief-justice', 175236],
  ['clerk-of-the-supreme-court', 118325],
  ['lieutenant-governor', 114204],
  ['attorney-general', 164627],
  ['secretary-of-state', 121748],
  ['superintendent-of-public-instruction', 126108],
  ['state-auditor', 121701],
]);

describe('Montana July 2025 to June 2027 published salaries', () => {
  it('reads the New MT Salaries column and independently checks each role against its template', async () => {
    expect(rows).toHaveLength(9);
    for (const row of rows) {
      const amounts = row.pay?.quote.match(/\$[0-9,]+/g) ?? [];
      expect(amounts).toHaveLength(8);
      // The seventh amount follows five old salaries and a survey average.
      const published = Number(amounts[6]?.replace(/[$,]/g, ''));
      expect(row.pay?.amount_cents).toBe(published * 100);
      expect(row.pay?.source_url).toContain('/Elected_Officials_Salary_Table%20_07-2024.pdf');
    }
    let covered = 0;
    for (const file of ['courts.yaml', 'statewide.yaml', 'schools.yaml']) {
      const { template } = await fragmentTemplateForTest(
        join(import.meta.dirname, '../../data/templates/mt', file),
        { stubKinds: { municipality: 'city' } },
      );
      for (const office of template.statewide) {
        const base = office.key.startsWith('district-court-judge-')
          ? 159813
          : office.key.startsWith('supreme-court-justice-')
            ? 173759
            : individual.get(office.key);
        const { columns, meta, conflicts } = rate(office.key, office.office_type);
        expect(conflicts).toEqual([]);
        if (base === undefined) {
          expect(columns.pay_kind, office.key).toBeNull();
          continue;
        }
        expect(columns, office.key).toMatchObject({
          pay_kind: 'salary',
          pay_period: 'year',
          pay_annual_cents: base * 100,
          pay_max_cents: null,
        });
        const proof = meta['pay_annual_cents'];
        expect(proof?.rule_citation).toContain('New MT Salaries column');
        expect(proof?.checked_at).toBe(checked);
        expect(payForRules(columns.pay_annual_cents, proof?.source_url)).toBeNull();
        covered++;
      }
    }
    expect(covered).toBe(66);
  });

  it('rejects future or old surveys, including cached evidence', () => {
    const role = 'district-court-judge-13-10';
    for (const [date, active] of [
      ['2025-06-30', false],
      ['2025-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      const proof = rate(role, 'trial-judge').meta['pay_annual_cents'];
      expect(cachedPayInForce(proof, date, 15_981_300, 'trial-judge')).toBe(active);
      expect(rate(role, 'trial-judge', date).columns.pay_annual_cents).toBe(
        active ? 15_981_300 : null,
      );
    }
  });

  it('leaves mismatched or unverified rows out', () => {
    const role = 'district-court-judge-13-10';
    for (const key of [
      'justice-of-the-peace',
      'district-court-judge-13-11',
      'district-court-judge-1-5',
      'district-court-judge-23-1',
      'supreme-court-justice-1',
    ]) {
      expect(rate(key, 'trial-judge').columns.pay_kind).toBeNull();
    }
    for (const extra of [
      { jurisdiction_key: 'state:WY' },
      { placeholder: true },
      { jurisdiction_key: 'census:fixture', jurisdiction_kind: 'county' },
    ] as const) {
      expect(rate(role, 'trial-judge', checked, extra).columns.pay_kind).toBeNull();
    }
    expect(
      rate(
        role,
        'trial-judge',
        checked,
        {},
        rows.map((row) => ({ ...row, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    expect(
      rate('public-service-commissioner-district-1', 'utility-commission').columns.pay_kind,
    ).toBeNull();
  });
});

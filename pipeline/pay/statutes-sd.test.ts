import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const checked = '2026-12-21T06:00:00.000Z';
const mark = { grounded: true, reason: 'grounded', checked_at: checked } as const;
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('SD');
  if (!file) throw new Error('Missing South Dakota salary schedule');
  rows = file.entries
    .filter((r) => r.pay !== null)
    .map((entry) => ({
      ...entry,
      state: 'SD',
      grounded: entry.full_time === null ? { pay: mark } : { pay: mark, full_time: mark },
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
      jurisdiction_key: 'state:SD',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'South Dakota',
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
  ['governor', 14_852_292],
  ['attorney-general', 14_281_050],
  ['secretary-of-state', 12_910_069],
  ['state-auditor', 12_910_069],
  ['state-treasurer', 12_910_069],
  ['commissioner-of-school-and-public-lands', 12_910_069],
  ['public-utilities-commissioner', 13_725_936],
]);

describe('Open SD published salaries', () => {
  it('matches each table amount and exact office, independently of the full-time duty', async () => {
    expect(rows).toHaveLength(9);
    for (const { pay } of rows) {
      const amount = pay?.quote.split(' | $')[1];
      expect(amount).toMatch(/^\d{3},\d{3}\.\d{2}$/);
      expect(pay?.amount_cents).toBe(Number(amount?.replace(/[,.]/g, '')));
    }
    let covered = 0;
    for (const file of ['courts.yaml', 'statewide.yaml']) {
      const { template } = await fragmentTemplateForTest(
        join(import.meta.dirname, '../../data/templates/sd', file),
      );
      for (const office of template.statewide) {
        const base = office.key.startsWith('circuit-court-')
          ? 18_626_585
          : office.key.startsWith('supreme-court-district-')
            ? 19_942_196
            : individual.get(office.key);
        const { columns, meta, conflicts } = rate(office.key, office.office_type);
        expect(conflicts).toEqual([]);
        if (base === undefined) {
          expect(columns.pay_kind, office.key).toBeNull();
          expect(columns.full_time).toBeNull();
          continue;
        }
        expect(columns, office.key).toMatchObject({
          pay_kind: 'salary',
          pay_period: 'year',
          pay_annual_cents: base,
          pay_max_cents: null,
          full_time: office.key === 'public-utilities-commissioner' ? null : true,
          hours_per_week: null,
        });
        const proof = meta['pay_annual_cents'];
        expect(proof?.source_url).toBe('https://open.sd.gov/executive_salaries.aspx');
        expect(proof?.checked_at).toBe(checked);
        expect(payForRules(columns.pay_annual_cents, proof?.source_url)).toBeNull();
        if (columns.full_time)
          expect(meta['full_time']?.source_url).toBe(
            'https://sdlegislature.gov/api/Statutes/3-8-1.html',
          );
        covered++;
      }
    }
    expect(covered).toBe(19);
  });
  it('does not backdate the rate or reuse it next fiscal year, including from cache', () => {
    const role = 'circuit-court-7';
    const proof = rate(role, 'trial-judge').meta['pay_annual_cents'];
    for (const [date, active] of [
      ['2026-12-20', false],
      ['2026-12-21', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(cachedPayInForce(proof, date, 18_626_585, 'trial-judge')).toBe(active);
      expect(rate(role, 'trial-judge', date).columns.pay_annual_cents).toBe(
        active ? 18_626_585 : null,
      );
    }
  });
  it('rejects wrong courts, types, jurisdictions, placeholders and unverified claims', () => {
    const role = 'circuit-court-7';
    for (const office of ['circuit-court-8', 'supreme-court-district-1', 'circuit-court-7-clerk']) {
      expect(rate(office, 'trial-judge').columns.pay_kind).toBeNull();
    }
    for (const extra of [
      { jurisdiction_key: 'state:WY' },
      { placeholder: true },
      { jurisdiction_key: 'census:fixture', jurisdiction_kind: 'county' },
    ] as const) {
      expect(rate(role, 'trial-judge', checked, extra).columns.pay_kind).toBeNull();
    }
    const apply = (grounded: StatutePayRow['grounded']) =>
      rate(
        role,
        'trial-judge',
        checked,
        {},
        rows.map((r) => ({ ...r, grounded })),
      ).columns;
    expect(apply({})).toMatchObject({ pay_annual_cents: null, full_time: null });
    expect(apply({ full_time: mark })).toMatchObject({ pay_annual_cents: null, full_time: true });
    expect(apply({ pay: mark })).toMatchObject({ pay_annual_cents: 18_626_585, full_time: null });
  });
});

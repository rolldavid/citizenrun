import { UT_BUDGET, UT_JUDGES, roundedUtahCents } from './utah-salary.ts';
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
  const file = await loadStatutePayFile('UT');
  if (!file) throw new Error('Missing Utah salary schedule');
  rows = file.entries
    .filter((r) => r.pay !== null)
    .map((entry) => ({
      ...entry,
      state: 'UT',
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
      jurisdiction_key: 'state:UT',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Utah',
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

describe('Utah fiscal 2027 judges', () => {
  it('applies the signed district amount and only the explicit percentages to the relevant courts', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/ut/courts.yaml'),
    );
    let count = 0,
      seats = 0;
    for (const entry of template.statewide) {
      const y = rate(entry.key, entry.office_type);
      if (entry.key === 'supreme-court-justice') {
        expect(y.columns.pay_kind).toBeNull();
        continue;
      }
      const cents = entry.key === 'court-of-appeals-judge' ? 23_600_000 : 22_475_000;
      expect(y.columns, entry.key).toMatchObject({
        pay_kind: 'salary',
        pay_period: 'year',
        pay_amount_cents: cents,
        pay_annual_cents: cents,
        pay_max_cents: null,
      });
      const proof = y.meta['pay_annual_cents'];
      expect(payForRules(cents, proof?.source_url)).toBeNull();
      if (entry.key.startsWith('district-court-')) expect(proof?.source_url).toBe(UT_BUDGET);
      else {
        expect(proof?.source_url).toBe(UT_JUDGES);
        expect(proof?.rule_citation).toContain(UT_BUDGET);
      }
      count++;
      seats += entry.seats.count?.value ?? 0;
    }
    expect([count, seats]).toEqual([18, 124]);
  });
  it('rounds once to $50 and leaves a half-step unresolved', () => {
    expect(roundedUtahCents(22_475_000, 100)).toBe(22_475_000);
    expect(roundedUtahCents(22_475_000, 105)).toBe(23_600_000);
    expect(roundedUtahCents(22_475_000, 110)).toBeNull();
    expect(roundedUtahCents(1_002_499, 100)).toBe(1_000_000);
    expect(roundedUtahCents(1_002_501, 100)).toBe(1_005_000);
  });
  it('withholds derivatives for missing, conflicting, incorrect or stale proofs', () => {
    const appeals = (statute: StatutePayRow[]) =>
      rate('court-of-appeals-judge', 'state-appellate-judge', checked, {}, statute);
    const base = rows.find((e) => e.key === 'district-court');
    if (!base?.pay) throw Error('missing base');
    const noBase = rows.filter((e) => e !== base);
    for (const bad of [
      noBase,
      [...rows, base],
      [...noBase, { ...base, grounded: {} }],
      [...noBase, { ...base, pay: { ...base.pay, amount_cents: 22_475_001 } }],
      [...noBase, { ...base, pay: { ...base.pay, quote: 'No date or rounding direction' } }],
      rows.map((r) => (r.key === 'court-of-appeals' ? { ...r, grounded: {} } : r)),
      rows.map((r) =>
        r.key === 'court-of-appeals' && r.pay
          ? { ...r, pay: { ...r.pay, amount_cents: 23_598_750 } }
          : r,
      ),
    ])
      expect(appeals(bad).columns.pay_kind).toBeNull();
    const older = '2026-12-16T00:00:00.000Z';
    const dated = {
      ...base,
      grounded: { pay: { grounded: true, reason: 'grounded', checked_at: older } },
    } as const;
    expect(appeals([...noBase, dated]).meta['pay_annual_cents']?.checked_at).toBe(older);
    expect(rate('juvenile-court-judge-9', 'trial-judge').columns.pay_kind).toBeNull();
    expect(
      rate('district-court-judge-1', 'trial-judge', checked, { placeholder: true }).columns
        .pay_kind,
    ).toBeNull();
  });
  it('starts and expires the base and derived schedules together, including cached rates', () => {
    for (const role of ['district-court-judge-1', 'juvenile-court-judge-8']) {
      const proof = rate(role, 'trial-judge').meta['pay_annual_cents'];
      for (const [date, active] of [
        ['2026-06-30', false],
        ['2026-07-01', true],
        ['2027-06-30', true],
        ['2027-07-01', false],
      ] as const) {
        expect(rate(role, 'trial-judge', date).columns.pay_annual_cents).toBe(
          active ? 22_475_000 : null,
        );
        expect(cachedPayInForce(proof, date, 22_475_000, 'trial-judge')).toBe(active);
      }
    }
  });
});

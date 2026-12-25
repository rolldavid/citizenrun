import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import { KS_BRIEF, KS_JUDICIARY } from './kansas-salary.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('KS');
  if (!file) throw Error('Missing Kansas schedules');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'KS',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T12:00:00.000Z' },
    },
  }));
});

function rate(
  template: string,
  type: string,
  day: string,
  extra: Partial<DraftOfficeForPay> = {},
  statute = rows,
) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'state:KS',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Kansas',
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
    now: new Date(day),
  });
}

describe('Kansas 2026 salaries reported by KLRD in December', () => {
  it.each([
    ['governor', 'governor', 174000],
    ['secretary-of-state', 'secretary-of-state', 160950],
    ['attorney-general', 'attorney-general', 169650],
    ['state-treasurer', 'state-treasurer', 160950],
    ['commissioner-of-insurance', 'insurance-commissioner', 160950],
    ['district-judge-district-1', 'trial-judge', 187425],
    ['district-judge-district-31', 'trial-judge', 187425],
    ['supreme-court-justice', 'state-appellate-judge', 224910],
    ['court-of-appeals-judge', 'state-appellate-judge', 206168],
  ] as const)('grounds %s only in calendar 2026', (key, type, dollars) => {
    const result = rate(key, type, '2026-12-20');
    const proof = result.meta['pay_annual_cents'];
    expect(result.columns.pay_annual_cents).toBe(dollars * 100);
    expect(proof?.source_url).toBe(key === 'court-of-appeals-judge' ? KS_JUDICIARY : KS_BRIEF);
    expect(payForRules(dollars * 100, proof?.source_url)).toBeNull();
    for (const [day, valid] of [
      ['2025-12-31', false],
      ['2026-01-01', true],
      ['2026-12-31', true],
      ['2027-01-01', true],
      ['2027-01-19', true],
      ['2027-03-31', true],
      ['2027-04-01', false],
    ] as const) {
      expect(rate(key, type, day).columns.pay_annual_cents).toBe(valid ? dollars * 100 : null);
      expect(cachedPayInForce(proof, day, dollars * 100, type)).toBe(valid);
    }
  });
  it('distinguishes the 23 magistrate district scopes, Greeley and the ordinary district bench', () => {
    const local = { jurisdiction_kind: 'county', jurisdiction_key: 'fixture' };
    const magistrates = new Set([
      1, 2, 4, 5, 6, 8, 11, 12, 13, 14, 15, 16, 17, 20, 21, 22, 23, 24, 25, 26, 28, 30, 31,
    ]);
    for (let district = 1; district <= 32; district++) {
      const key = 'district-magistrate-judge-district-' + String(district);
      expect(rate(key, 'trial-judge', '2026-12-20', local).columns.pay_annual_cents).toBe(
        magistrates.has(district) ? 10_308_400 : null,
      );
      expect(
        rate('district-judge-district-' + String(district), 'trial-judge', '2026-12-20').columns
          .pay_annual_cents,
      ).toBe([12, 17, 24, 32].includes(district) ? null : 18_742_500);
    }
    const city = {
      jurisdiction_kind: 'city',
      jurisdiction_key: 'fixture',
      unit_name: 'Greeley County unified government',
    };
    expect(
      rate('district-magistrate-judge-greeley', 'trial-judge', '2026-12-20', city).columns
        .pay_annual_cents,
    ).toBe(10_308_400);
    expect(
      rate('district-magistrate-judge-greeley', 'trial-judge', '2026-12-20', {
        ...city,
        unit_name: 'Greeley city',
      }).columns.pay_annual_cents,
    ).toBeNull();
  });
  it('requires both the statute and the dated district rate, retaining the older evidence date', () => {
    const key = 'district-magistrate-judge-district-1';
    const read = (statute: StatutePayRow[]) =>
      rate(
        key,
        'trial-judge',
        '2026-12-20',
        { jurisdiction_kind: 'county', jurisdiction_key: 'fixture' },
        statute,
      );
    const changed = (key: string, mutate: (r: StatutePayRow) => StatutePayRow) =>
      rows.map((r) => (r.key === key ? mutate(r) : r));
    const proof = read(
      changed('district-judge', (r) => ({
        ...r,
        grounded: {
          pay: { grounded: true, reason: 'carried', checked_at: '2026-12-19T12:00:00.000Z' },
        },
      })),
    ).meta['pay_annual_cents'];
    expect(proof?.source_url).toBe(KS_JUDICIARY);
    expect(proof?.rule_citation).toContain(KS_BRIEF);
    expect(proof?.checked_at).toBe('2026-12-19T12:00:00.000Z');
    expect(proof?.quote).toContain("55% of a district judge's salary");
    for (const target of ['district-magistrate', 'district-judge']) {
      expect(read(rows.filter((r) => r.key !== target)).columns.pay_kind).toBeNull();
      expect(read(changed(target, (r) => ({ ...r, grounded: {} }))).columns.pay_kind).toBeNull();
      expect(
        read(
          changed(target, (r) => ({
            ...r,
            pay: r.pay && { ...r.pay, amount_cents: r.pay.amount_cents + 100 },
          })),
        ).columns.pay_kind,
      ).toBeNull();
    }
    expect(
      read([...rows, ...rows.filter((r) => r.key === 'district-judge')]).columns.pay_kind,
    ).toBeNull();
  });
  it('leaves leadership, estimates and unresolved or mismatched offices unpriced', () => {
    for (const [key, type] of [
      ['district-judge-district-4-chief', 'trial-judge'],
      ['chief-justice', 'state-appellate-judge'],
      ['lieutenant-governor', 'statewide-executive-other'],
      ['state-house', 'state-house'],
      ['state-senate', 'state-senate'],
      ['district-magistrate-judge-district-1', 'trial-judge'],
    ] as const)
      expect(rate(key, type, '2026-12-20').columns.pay_kind).toBeNull();
    expect(
      rate('district-judge-district-28', 'trial-judge', '2026-12-20', { placeholder: true }).columns
        .pay_kind,
    ).toBeNull();
    expect(
      rate('district-judge-district-28', 'trial-judge', '2026-12-20', {
        jurisdiction_key: 'state:AZ',
      }).columns.pay_kind,
    ).toBeNull();
  });
});

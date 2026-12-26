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
  const file = await loadStatutePayFile('NV');
  if (!file) throw new Error('Missing Nevada judicial bases');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'NV',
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
      jurisdiction_key: 'state:NV',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Nevada',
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

describe('Nevada district and appellate bases', () => {
  it('covers exactly the district and Court of Appeals templates, without presuming a Supreme Court rate', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/nv/courts.yaml'),
    );
    const covered = new Map<number, number>();
    for (const office of template.statewide) {
      const { columns, meta } = rate(office.key, office.office_type);
      if (office.key.startsWith('supreme-court-')) {
        expect(columns.pay_kind).toBeNull();
        continue;
      }
      const appeals = office.office_type === 'state-appellate-judge';
      const amount = appeals ? 16_500_000 : 16_000_000;
      expect(columns, office.key).toMatchObject({
        pay_kind: 'salary',
        pay_amount_cents: amount,
        pay_annual_cents: amount,
        pay_period: 'year',
        pay_max_cents: null,
      });
      const source = meta['pay_annual_cents'];
      expect(source?.quote).toContain(appeals ? 'Court of Appeals' : 'each district judge');
      expect(source?.rule_citation).toContain('excluding individual service increments');
      expect(source?.checked_at).toBe(checked);
      expect(payForRules(amount, source?.source_url)).toBeNull();
      covered.set(amount, (covered.get(amount) ?? 0) + 1);
    }
    expect(covered.get(16_000_000)).toBe(83);
    expect(covered.get(16_500_000)).toBe(3);
  });

  it.each([
    ['district-court-judge-2-department-1', 'trial-judge', '2027-01-03', '2027-01-04'],
    ['court-of-appeals-department-1', 'state-appellate-judge', '2028-12-31', '2029-01-01'],
  ])(
    'applies %s pay through its statutory end date and clears expired rates on %s',
    (key, type, last, next) => {
      const { columns, meta } = rate(key, type, last);
      const proof = meta['pay_annual_cents'];
      expect(columns.pay_annual_cents).not.toBeNull();
      expect(cachedPayInForce(proof, last, columns.pay_annual_cents, type)).toBe(true);
      expect(cachedPayInForce(proof, next, columns.pay_annual_cents, type)).toBe(false);
      expect(rate(key, type, next).columns.pay_kind).toBeNull();
      expect(rate(key, type, '2025-12-31').columns.pay_kind).toBeNull();
      expect(rate(key, type, last, { placeholder: true }).columns.pay_kind).toBeNull();
      expect(
        rate(key, type, last, { jurisdiction_kind: 'county', jurisdiction_key: 'census:fixture' })
          .columns.pay_kind,
      ).toBeNull();
      const unproved = rows.map((row) => ({ ...row, grounded: {} }));
      expect(rate(key, type, last, {}, unproved).columns.pay_kind).toBeNull();
    },
  );

  it('does not expand a new department, local court or mismatched role', () => {
    for (const key of [
      'district-court-judge-8-department-33',
      'district-court-judge-2-department-17',
      'district-court-judge-8-family-department-aa',
      'justice-of-the-peace',
      'municipal-judge',
      'court-of-appeals-department-1',
    ]) {
      expect(rate(key, 'trial-judge').columns.pay_kind).toBeNull();
    }
    expect(
      rate('court-of-appeals-department-4', 'state-appellate-judge').columns.pay_kind,
    ).toBeNull();
    expect(rate('district-court-judges-1', 'state-appellate-judge').columns.pay_kind).toBeNull();
  });

  it('ends Supreme Court Seats B and D on 2027-01-03 while keeping Seats A and E through 2028-12-31', async () => {
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/nv/courts.yaml'),
    );
    const byKey = new Map(template.statewide.map((o) => [o.key, o]));
    for (const key of ['supreme-court-seat-b', 'supreme-court-seat-d']) {
      const pay = byKey.get(key)?.pay;
      if (!pay || !('amount_cents' in pay)) throw new Error(`Missing pay for ${key}`);
      expect(cachedPayInForce(pay, '2027-01-03', pay.amount_cents, 'state-appellate-judge')).toBe(
        true,
      );
      expect(cachedPayInForce(pay, '2027-01-04', pay.amount_cents, 'state-appellate-judge')).toBe(
        false,
      );
      expect(
        cachedPayInForce(pay, '2027-01-04', pay.amount_cents, 'state-appellate-judge', {
          allowCarryForward: true,
        }),
      ).toBe(false);
      expect(
        cachedPayInForce(
          { ...pay, source_url: 'https://www.leg.state.nv.us/NRS/NRS-002.html' },
          '2027-01-03',
          pay.amount_cents,
          'state-appellate-judge',
        ),
      ).toBe(true);
      expect(
        cachedPayInForce(
          { ...pay, source_url: 'https://www.leg.state.nv.us/NRS/NRS-002.html' },
          '2027-01-04',
          pay.amount_cents,
          'state-appellate-judge',
        ),
      ).toBe(false);
    }
    for (const key of ['supreme-court-seat-a', 'supreme-court-seat-e']) {
      const pay = byKey.get(key)?.pay;
      if (!pay || !('amount_cents' in pay)) throw new Error(`Missing pay for ${key}`);
      expect(cachedPayInForce(pay, '2027-01-04', pay.amount_cents, 'state-appellate-judge')).toBe(
        true,
      );
      expect(cachedPayInForce(pay, '2028-12-31', pay.amount_cents, 'state-appellate-judge')).toBe(
        true,
      );
      expect(cachedPayInForce(pay, '2029-01-01', pay.amount_cents, 'state-appellate-judge')).toBe(
        false,
      );
    }
  });
});

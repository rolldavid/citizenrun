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
  const file = await loadStatutePayFile('WY');
  if (!file) throw new Error('Missing Wyoming salary schedule');
  rows = file.entries
    .filter((r) => r.pay !== null)
    .map((entry) => ({
      ...entry,
      state: 'WY',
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
      jurisdiction_key: 'state:WY',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Wyoming',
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

const courts = [
  ['supreme-court-justice', 18_725_000, 5],
  ['district-court-', 17_120_000, 27],
  ['circuit-court-', 15_370_000, 24],
  ['chancery-court-judge', 17_120_000, 1],
] as const;
const county = {
  jurisdiction_kind: 'county',
  jurisdiction_key: 'census:fixture',
  unit_name: 'Natrona County',
} as const;
describe('Wyoming LSO current annual rates in Table 2', () => {
  it('checks the amount and seat count of each column, excluding the proposed budget row', async () => {
    expect(rows.filter((r) => r.key.endsWith('-current'))).toHaveLength(5);
    const { template } = await fragmentTemplateForTest(
      join(import.meta.dirname, '../../data/templates/wy/courts.yaml'),
    );
    let total = 0;
    for (const [prefix, amount, count] of courts) {
      let seats = 0;
      for (const office of template.statewide.filter((o) => o.key.startsWith(prefix))) {
        const result = rate(office.key, office.office_type);
        expect(result.columns, office.key).toMatchObject({
          pay_kind: 'salary',
          pay_period: 'year',
          pay_annual_cents: amount,
          pay_max_cents: null,
        });
        const proof = result.meta['pay_annual_cents'];
        expect(proof?.quote).toContain(
          'Current salary $187,250 $171,200 $153,700 $171,200 $145,000 Count 5 27 24 1 2',
        );
        expect(proof?.rule_citation).toContain('Table 2');
        expect(proof?.source_url).toMatch(/FollowUpfinal\.pdf#page=4$/);
        expect(payForRules(result.columns.pay_annual_cents, proof?.source_url)).toBeNull();
        seats += office.seats.count?.value ?? 0;
      }
      expect(seats, prefix).toBe(count);
      total += seats;
    }
    expect(total).toBe(57);
  });

  it('covers only the two district attorneys, with a separate full-time citation', () => {
    for (const unit_name of ['Natrona County', 'Laramie County']) {
      const y = rate('district-attorney', 'district-attorney', checked, { ...county, unit_name });
      expect(y.columns).toMatchObject({
        pay_annual_cents: 14_500_000,
        full_time: true,
        hours_per_week: null,
      });
      expect(y.meta['full_time']).toMatchObject({
        source_url: 'https://wyoleg.gov/statutes/compress/title09.pdf#page=97',
        quote: expect.stringContaining('Each district attorney shall devote full time'),
        checked_at: checked,
      });
    }
    for (const [key, name] of [
      ['county-and-prosecuting-attorney', 'Natrona County'],
      ['district-attorney', 'Platte County'],
    ] as const) {
      const y = rate(key, 'district-attorney', checked, { ...county, unit_name: name });
      expect(y.columns).toMatchObject({ pay_kind: null, full_time: null });
    }
    const noPay = rows.map((r) => ({ ...r, grounded: { full_time: mark } }));
    expect(
      rate('district-attorney', 'district-attorney', checked, county, noPay).columns,
    ).toMatchObject({ pay_kind: null, full_time: true });
    const noDuty = rows.map((r) => ({ ...r, grounded: { pay: mark } }));
    expect(
      rate('district-attorney', 'district-attorney', checked, county, noDuty).columns,
    ).toMatchObject({ pay_annual_cents: 14_500_000, full_time: null });
  });

  it('rejects magistrates, uncertain districts, unverified rows and claims outside the review window', () => {
    for (const role of [
      'circuit-court-magistrate',
      'district-court-10',
      'circuit-court-0',
      'supreme-court-justice',
    ]) {
      expect(rate(role, 'trial-judge').columns.pay_kind).toBeNull();
    }
    const role = 'district-court-5';
    for (const extra of [county, { placeholder: true }, { jurisdiction_key: 'state:UT' }]) {
      expect(rate(role, 'trial-judge', checked, extra).columns.pay_kind).toBeNull();
    }
    expect(
      rate(
        role,
        'trial-judge',
        checked,
        {},
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const proof = rate(role, 'trial-judge').meta['pay_annual_cents'];
    for (const [date, active] of [
      ['2026-10-01', false],
      ['2026-10-02', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate(role, 'trial-judge', date).columns.pay_annual_cents).toBe(
        active ? 17_120_000 : null,
      );
      expect(cachedPayInForce(proof, date, 17_120_000, 'trial-judge')).toBe(active);
    }
  });
});

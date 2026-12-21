import { paySort } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay, type DraftOfficeForPay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payInForce } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const url = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=49406';
const checked_at = '2026-12-20T00:00:00.000Z';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('KY');
  if (!file) throw new Error('Missing Kentucky pay limits');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'KY',
    grounded: { pay_max: { grounded: true, reason: 'grounded', checked_at } },
  }));
});

function result(template_key: string, change: Partial<DraftOfficeForPay> = {}, statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: 'census:fixture',
      jurisdiction_kind: 'school_district',
      special_district_function: null,
      unit_name: 'Fixture County School District',
      population: null,
      office_type_id: 'school-board',
      template_key,
      title: 'Fixture Board of Education Member',
      placeholder: false,
      ...change,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(checked_at),
  });
}

describe('Kentucky KRS 160.280 attendance limits', () => {
  it.each([
    'county-board-of-education',
    'independent-board-of-education',
    ...[1, 2, 3, 4, 5].map((n) => 'jefferson-county-board-of-education-division-' + String(n)),
  ])('distinguishes the optional daily allowance from actual pay on %s', (key) => {
    const { columns, meta, years } = result(key);
    expect(columns).toMatchObject({
      pay_kind: null,
      pay_period: null,
      pay_annual_cents: null,
      pay_amount_cents: null,
      pay_max_cents: 15000,
      pay_max_period: 'day',
      pay_max_annual_cents: 600000,
    });
    expect(
      paySort(columns.pay_annual_cents, columns.pay_kind, columns.pay_max_annual_cents ?? null),
    ).toEqual({ basis: 'up_to', cents: 600000 });
    expect(years).toEqual([]);
    expect(meta['pay_max_cents']?.source_url).toBe(url);
    expect(meta['pay_max_cents']?.quote).toContain('may receive, for each day');
    expect(meta['pay_max_cents']?.quote).toContain('same per diem for training required');
    expect(meta['pay_max_cents']?.quote).toContain(
      'six thousand dollars ($6,000) in any calendar year',
    );
    expect(meta['pay_kind']).toBeUndefined();
  });

  it('requires a checked quote and a modeled school district board position', () => {
    const key = 'county-board-of-education';
    for (const out of [
      result('jefferson-county-board-of-education-division-6'),
      result('county-board-of-education-chair'),
      result(key, { jurisdiction_kind: 'county' }),
      result(key, { office_type_id: 'school-superintendent' }),
      result(key, { placeholder: true }),
      result(
        key,
        {},
        rows.map((row) => ({ ...row, grounded: {} })),
      ),
    ])
      expect(out.columns.pay_max_cents).toBeNull();
  });

  it('rejects the old per-meeting citation on both template and bundle reuse', () => {
    const day = '2026-12-20';
    const old = { source_url: url, quote: 'members of boards of education may receive' };
    expect(payInForce(url, day)).toBe(false);
    expect(cachedPayInForce(old, day, null, 'school-board')).toBe(false);
    expect(
      cachedPayInForce(
        { ...old, source_url: 'https://example.test/board-policy' },
        day,
        null,
        'school-board',
      ),
    ).toBe(true);
  });
});

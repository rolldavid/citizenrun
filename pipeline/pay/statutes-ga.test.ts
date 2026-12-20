import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import type { DraftOfficeForPay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

const source = 'https://gov.georgia.gov/document/2026-signed-legislation/hb-974/download';
let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('GA');
  if (!file) throw Error('Missing Georgia schedules');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'GA',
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
      jurisdiction_key: 'state:GA',
      jurisdiction_kind: 'state',
      special_district_function: null,
      unit_name: 'Georgia',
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

describe('signed Georgia HB 974, fiscal year 2027, salary adjustments', () => {
  it.each([
    ['supreme-court-justice', 'state-appellate-judge', 23000000],
    ['court-of-appeals-judge', 'state-appellate-judge', 22770000],
    ['superior-court-judge-alapaha', 'trial-judge', 20106000],
    ['superior-court-judge-lookout-mountain', 'trial-judge', 20106000],
    ['superior-court-judge-west-georgia', 'trial-judge', 20106000],
    ['district-attorney-coweta', 'district-attorney', 17500000],
    ['district-attorney-middle', 'district-attorney', 17500000],
    ['district-attorney-western', 'district-attorney', 17500000],
  ] as const)(
    'prices %s on the right effective date and never prices other filing years',
    (key, type, cents) => {
      const proof = rate(key, type, '2027-01-01').meta['pay_annual_cents'];
      expect(proof?.source_url).toBe(source);
      expect(proof?.rule_citation).toContain('Excludes local supplements');
      expect(proof?.quote).toContain('$' + (cents / 100).toLocaleString('en-US'));
      expect(payForRules(cents, source)).toBeNull();
      expect(cachedPayInForce(proof, '2027-01-01', cents)).toBe(false);
      for (const [date, valid] of [
        ['2026-06-30', false],
        ['2026-07-01', type !== 'district-attorney'],
        ['2026-12-31', type !== 'district-attorney'],
        ['2027-01-01', true],
        ['2027-06-30', true],
        ['2027-07-01', false],
      ] as const) {
        expect(rate(key, type, date).columns.pay_annual_cents, date).toBe(valid ? cents : null);
        expect(cachedPayInForce(proof, date, cents, type), date).toBe(valid);
      }
    },
  );
  it('withholds unrelated, local and unverified rates', () => {
    for (const [key, type] of [
      ['state-court-judge', 'trial-judge'],
      ['probate-court-judge', 'trial-judge'],
      ['superior-court-judge-atlanta-chief', 'trial-judge'],
      ['superior-court-judge-unknown', 'trial-judge'],
      ['district-attorney-atlanta', 'trial-judge'],
      ['district-attorney-unknown', 'district-attorney'],
    ] as const)
      expect(rate(key, type, '2027-01-01').columns.pay_kind).toBeNull();
    const args = ['superior-court-judge-atlanta', 'trial-judge', '2027-01-01'] as const;
    for (const scope of [
      { jurisdiction_kind: 'county' },
      { jurisdiction_key: 'state:FL' },
      { placeholder: true },
    ])
      expect(rate(...args, scope).columns.pay_kind).toBeNull();
    expect(
      rate(
        ...args,
        {},
        rows.map((row) => ({ ...row, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
  });
});

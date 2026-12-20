import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('NM');
  if (!file) throw new Error('Missing New Mexico schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'NM',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(template: string, county: string | null, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: county === null ? 'state:NM' : 'census:fixture',
      jurisdiction_kind: county === null ? 'state' : 'county',
      special_district_function: null,
      unit_name: county ?? 'New Mexico',
      population: null,
      office_type_id: ['supreme-court', 'court-of-appeals'].includes(template)
        ? 'state-appellate-judge'
        : 'trial-judge',
      template_key: template,
      title: 'Fixture',
      placeholder: false,
    },
    template: [],
    county: null,
    inputs: { register: [], statute },
    now: new Date(today),
  });
}

describe('New Mexico FY2027 judicial rates', () => {
  it('uses regular rates and retains the source precision for magistrates in the quote', () => {
    for (const [key, county, expected] of [
      ['supreme-court', null, 25_165_483],
      ['court-of-appeals', null, 23_907_209],
      ['district-court-1', null, 22_711_849],
      ['district-court-13', null, 22_711_849],
      ['district-court-2', 'Bernalillo County', 22_711_849],
      ['district-court-3', 'Doña Ana County', 22_711_849],
      ['metropolitan-court', 'Bernalillo County', 21_576_256],
      ['magistrate-court-lea', 'Lea County', 13_335_878],
      ['magistrate-court-san-juan', 'San Juan County', 13_335_878],
    ] as const) {
      const result = rate(key, county);
      expect(result.columns.pay_annual_cents, key).toBe(expected);
      expect(result.conflicts).toEqual([]);
      const proof = result.meta['pay_annual_cents'];
      expect(proof?.source_url).toBe(
        'https://humanresources.nmcourts.gov/wp-content/uploads/sites/63/2026/05/Judges-Job-Classification-and-Pay-Schedule-FY2027-1.pdf',
      );
      if (key.startsWith('magistrate-')) expect(proof?.quote).toContain('133,358.784');
      expect(payForRules(expected, proof?.source_url)).toBeNull();
    }
  });
  it('excludes chiefs, commissioners, other local judges and mismatched scopes', () => {
    for (const [key, county] of [
      ['supreme-court-chief', null],
      ['district-court-14', null],
      ['district-court-2', null],
      ['district-court-2', 'Lea County'],
      ['district-court-3', 'Bernalillo County'],
      ['metropolitan-court', 'Valencia County'],
      ['magistrate-court-chief', 'Lea County'],
      ['special-commissioner', null],
      ['probate-judge', 'Lea County'],
      ['municipal-judge', 'Lea County'],
    ] as const)
      expect(rate(key, county).columns.pay_kind, key).toBeNull();
  });
  it('requires proof and observes both ends of the fiscal schedule including reused rows', () => {
    expect(
      rate(
        'supreme-court',
        null,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const meta = rate('supreme-court', null).meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2026-07-03', false],
      ['2026-07-04', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(rate('supreme-court', null, day).columns.pay_annual_cents).toBe(
        active ? 25_165_483 : null,
      );
      expect(cachedPayInForce(meta, day, 25_165_483)).toBe(active);
    }
  });
});

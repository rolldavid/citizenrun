import { join } from 'node:path';
import { fragmentTemplateForTest } from '../templates/testing.ts';
import { repoRoot } from '../stages/shared/repo.ts';
import { beforeAll, describe, expect, it } from 'vitest';
import { officePay } from '../stages/expand/pay.ts';
import { cachedPayInForce, payForRules } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import type { StatutePayRow } from './schema.ts';

let rows: StatutePayRow[];
beforeAll(async () => {
  const file = await loadStatutePayFile('NY');
  if (!file) throw new Error('Missing New York schedule');
  rows = file.entries.map((entry) => ({
    ...entry,
    state: 'NY',
    grounded: {
      pay: { grounded: true, reason: 'grounded', checked_at: '2026-12-20T00:00:00.000Z' },
    },
  }));
});

function rate(template: string, city: string | null, today = '2026-12-20', statute = rows) {
  return officePay({
    office: {
      source_key: 'fixture',
      jurisdiction_key: city === null ? 'state:NY' : 'census:fixture',
      jurisdiction_kind: city === null ? 'state' : 'city',
      special_district_function: null,
      unit_name: city ?? 'New York',
      population: null,
      office_type_id: 'trial-judge',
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

describe('New York Unified Court System bulletin UCS-360', () => {
  it('uses the new column for Supreme Court justices, excluding administrative roles', () => {
    for (let jd = 1; jd <= 13; jd++) {
      const result = rate('supreme-court-jd-' + String(jd), null);
      expect(result.columns.pay_annual_cents).toBe(23_730_000);
      expect(result.conflicts).toEqual([]);
      const proof = result.meta['pay_annual_cents'];
      expect(proof?.source_url).toBe(
        'https://www.osc.ny.gov/state-agencies/payroll-bulletins/unified-court-system/ucs-360-april-2026-salary-increase-judges-justices-and-new-york-city',
      );
      expect(proof?.quote).toContain('Justice | $232,600 | $237,300');
      expect(payForRules(23_730_000, proof?.source_url)).toBeNull();
    }
  });
  it('matches the ten-year seats in § 2104(d) and leaves part-time judges unpriced', async () => {
    const { template } = await fragmentTemplateForTest(
      join(repoRoot(), 'data', 'templates', 'ny', 'courts.yaml'),
    );
    const cities = template.government_types
      .filter((u) => u.kind === 'city')
      .flatMap((u) => u.offices)
      .filter((o) => o.key.startsWith('city-court-'));
    let seats = 0;
    let partial = 0;
    for (const city of cities) {
      const name = /^\^(.+ city)\$$/.exec(city.applies_to?.name_pattern ?? '')?.[1] ?? '';
      const result = rate(city.key, name);
      if (city.term_years?.value === 6) {
        expect(result.columns.pay_kind, city.key).toBeNull();
        partial++;
        continue;
      }
      expect(city.term_years?.value).toBe(10);
      expect(city.seats.count?.quote).toContain('full-time');
      expect(result.columns.pay_annual_cents, city.key).toBe(22_080_000);
      expect(result.meta['pay_annual_cents']?.quote).toContain('City Court Judge 100%');
      seats += city.seats.count?.value ?? 0;
    }
    expect([cities.length, partial, seats]).toEqual([40, 3, 97]);
  });
  it('leaves unknown, variable and different court roles unresolved', () => {
    for (const [key, city] of [
      ['supreme-court-jd-14', null],
      ['supreme-court-jd-1', 'Albany city'],
      ['city-court-albany', null],
      ['city-court-unknown', 'Yonkers city'],
      ['city-court-albany', 'New York city'],
      ['town-justice', 'Albany city'],
      ['surrogate-new-york-county', 'New York city'],
      ['family-court-orange', null],
    ] as const)
      expect(rate(key, city).columns.pay_kind, key).toBeNull();
  });
  it('requires proof and observes both ends of the fiscal schedule including reused rows', () => {
    expect(
      rate(
        'supreme-court-jd-1',
        null,
        '2026-12-20',
        rows.map((r) => ({ ...r, grounded: {} })),
      ).columns.pay_kind,
    ).toBeNull();
    const meta = rate('supreme-court-jd-1', null).meta['pay_annual_cents'];
    for (const [day, active] of [
      ['2026-03-31', false],
      ['2026-04-01', true],
      ['2027-03-31', true],
      ['2027-04-01', true],
      ['2028-03-31', true],
      ['2028-04-01', false],
    ] as const) {
      expect(rate('supreme-court-jd-1', null, day).columns.pay_annual_cents).toBe(
        active ? 23_730_000 : null,
      );
      expect(cachedPayInForce(meta, day, 23_730_000)).toBe(active);
    }
  });
});
